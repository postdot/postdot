import { createHmac, timingSafeEqual } from 'node:crypto'

import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow'
import type {
    IDataObject,
    IHookFunctions,
    INodeType,
    INodeTypeDescription,
    IWebhookFunctions,
    IWebhookResponseData,
    JsonObject,
} from 'n8n-workflow'

const WEBHOOK_SIGNATURE_MAX_AGE_SECONDS = 300

interface PostdotCredential {
    url: string
    apiKey: string
}

interface CreatedWebhookResponse {
    webhook?: {
        id?: string
    }
    secret?: string
}

function getBaseUrl(credentials: PostdotCredential): string {
    return String(credentials.url ?? '').replace(/\/+$/, '')
}

function getHeaderString(value: string | string[] | undefined): string {
    if (Array.isArray(value)) {
        return value[0] ?? ''
    }
    return typeof value === 'string' ? value : ''
}

function isNotFoundError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) {
        return false
    }
    const candidate = error as {
        httpCode?: string | number
        statusCode?: number
        status?: number
        response?: { status?: number; statusCode?: number }
        cause?: {
            statusCode?: number
            status?: number
            response?: { status?: number; statusCode?: number }
        }
    }
    const codes = [
        candidate.httpCode,
        candidate.statusCode,
        candidate.status,
        candidate.response?.status,
        candidate.response?.statusCode,
        candidate.cause?.statusCode,
        candidate.cause?.status,
        candidate.cause?.response?.status,
        candidate.cause?.response?.statusCode,
    ]
    return codes.some(code => code === 404 || code === '404')
}

export function verifyPostdotWebhookSignature(input: {
    rawBody: string
    timestampHeader: string
    signatureHeader: string
    secret: string
    nowMs?: number
}): boolean {
    const { rawBody, timestampHeader, signatureHeader, secret, nowMs = Date.now() } = input
    if (!timestampHeader || !signatureHeader || !secret) {
        return false
    }
    const timestamp = Number(timestampHeader)
    if (!Number.isFinite(timestamp)) {
        return false
    }
    if (Math.abs(nowMs / 1000 - timestamp) > WEBHOOK_SIGNATURE_MAX_AGE_SECONDS) {
        return false
    }
    const expected = Buffer.from(
        `sha256=${createHmac('sha256', secret).update(`${timestampHeader}.${rawBody}`).digest('hex')}`,
        'utf8'
    )
    const received = Buffer.from(signatureHeader, 'utf8')
    return expected.byteLength === received.byteLength && timingSafeEqual(expected, received)
}

export class PostdotTrigger implements INodeType {
    description: INodeTypeDescription = {
        displayName: 'Postdot Trigger',
        name: 'postdotTrigger',
        icon: {
            light: 'file:../Postdot/postdot.svg',
            dark: 'file:../Postdot/postdot.dark.svg',
        },
        group: ['trigger'],
        version: 1,
        subtitle: '={{ ($parameter["events"] || []).join(", ") }}',
        description: 'Start a workflow when Postdot project and publication events occur',
        defaults: { name: 'Postdot Trigger' },
        inputs: [],
        outputs: [NodeConnectionTypes.Main],
        credentials: [{ name: 'postdotApi', required: true }],
        requestDefaults: {
            baseURL: '={{ $credentials.url.replace(/\\/+$/, "") }}',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            disableFollowRedirect: true,
            timeout: 30000,
        },
        webhooks: [
            {
                name: 'default',
                httpMethod: 'POST',
                responseMode: 'onReceived',
                path: 'webhook',
            },
        ],
        properties: [
            {
                displayName: 'Project Name or ID',
                name: 'projectId',
                type: 'options',
                default: '',
                required: true,
                typeOptions: {
                    loadOptions: {
                        routing: {
                            request: { method: 'GET', url: '/api/projects' },
                            output: {
                                postReceive: [
                                    { type: 'rootProperty', properties: { property: 'projects' } },
                                    {
                                        type: 'setKeyValue',
                                        properties: {
                                            name: '={{$responseItem.name}}',
                                            value: '={{$responseItem.id}}',
                                        },
                                    },
                                ],
                            },
                        },
                    },
                },
                description: 'Choose from the list, or specify an ID using an expression',
            },
            {
                displayName: 'Events',
                name: 'events',
                type: 'multiOptions',
                required: true,
                default: ['publication.due', 'publication.published', 'publication.failed'],
                options: [
                    {
                        name: 'Post Created',
                        value: 'post.created',
                        description: 'A post and its first publications were created',
                    },
                    {
                        name: 'Post Deleted',
                        value: 'post.deleted',
                        description: 'A post was moved to the trash',
                    },
                    {
                        name: 'Post Restored',
                        value: 'post.restored',
                        description: 'A post was restored from the trash',
                    },
                    {
                        name: 'Post Updated',
                        value: 'post.updated',
                        description: 'The post text, title or media changed',
                    },
                    {
                        name: 'Publication Cancelled',
                        value: 'publication.cancelled',
                        description: 'A scheduled publication was cancelled',
                    },
                    {
                        name: 'Publication Due',
                        value: 'publication.due',
                        description: 'A manual publication reached its time',
                    },
                    {
                        name: 'Publication Failed',
                        value: 'publication.failed',
                        description: 'An automatic delivery failed with no retry left',
                    },
                    {
                        name: 'Publication Needs Review',
                        value: 'publication.needs_review',
                        description: 'Postdot could not confirm whether a delivery happened',
                    },
                    {
                        name: 'Publication Published',
                        value: 'publication.published',
                        description: 'A publication went out, or was recorded as published by hand',
                    },
                    {
                        name: 'Publication Removed',
                        value: 'publication.removed',
                        description: 'A published publication was deleted on its platform',
                    },
                    {
                        name: 'Publication Review Decided',
                        value: 'publication.review_decided',
                        description: 'An approval request was approved or rejected',
                    },
                    {
                        name: 'Publication Review Requested',
                        value: 'publication.review_requested',
                        description: 'A publication was submitted for approval',
                    },
                    {
                        name: 'Publication Scheduled',
                        value: 'publication.scheduled',
                        description: 'A publication got a date, or its date changed',
                    },
                ],
                description: 'Project event types that trigger this workflow',
            },
        ],
    }

    webhookMethods = {
        default: {
            async checkExists(this: IHookFunctions): Promise<boolean> {
                const webhookData = this.getWorkflowStaticData('node')
                const webhookId =
                    typeof webhookData.webhookId === 'string' ? webhookData.webhookId.trim() : ''
                const secret =
                    typeof webhookData.webhookSecret === 'string'
                        ? webhookData.webhookSecret.trim()
                        : ''
                if (!webhookId || !secret) {
                    return false
                }
                const projectId = String(this.getNodeParameter('projectId', '')).trim()
                if (!projectId) {
                    return false
                }
                const credentials = await this.getCredentials<PostdotCredential>('postdotApi')
                const baseURL = getBaseUrl(credentials)
                const webhookPath = `/api/projects/${encodeURIComponent(projectId)}/webhooks/${encodeURIComponent(webhookId)}`
                try {
                    const existing = (await this.helpers.httpRequestWithAuthentication.call(
                        this,
                        'postdotApi',
                        {
                            method: 'GET',
                            baseURL,
                            url: webhookPath,
                            headers: { Accept: 'application/json' },
                            json: true,
                            disableFollowRedirect: true,
                            timeout: 30000,
                        }
                    )) as { webhook?: { state?: string } }
                    // Postdot pauses a webhook after 3 days of failed deliveries (n8n down).
                    // Activating the workflow again means the events are wanted: resume from
                    // the first event not delivered.
                    if (existing?.webhook?.state === 'paused') {
                        await this.helpers.httpRequestWithAuthentication.call(this, 'postdotApi', {
                            method: 'POST',
                            baseURL,
                            url: `${webhookPath}/resume`,
                            headers: { Accept: 'application/json' },
                            json: true,
                            disableFollowRedirect: true,
                            timeout: 30000,
                        })
                    }
                    return true
                } catch (error) {
                    if (isNotFoundError(error)) {
                        delete webhookData.webhookId
                        delete webhookData.webhookSecret
                        return false
                    }
                    throw new NodeApiError(this.getNode(), error as JsonObject)
                }
            },

            async create(this: IHookFunctions): Promise<boolean> {
                const webhookUrl = this.getNodeWebhookUrl('default')
                if (!webhookUrl) {
                    throw new NodeOperationError(
                        this.getNode(),
                        'Could not determine the n8n webhook URL for Postdot Trigger'
                    )
                }
                const projectId = String(this.getNodeParameter('projectId', '')).trim()
                if (!projectId) {
                    throw new NodeOperationError(
                        this.getNode(),
                        'Select a project before activating Postdot Trigger'
                    )
                }
                const events = this.getNodeParameter('events', []) as string[]
                if (!Array.isArray(events) || events.length === 0) {
                    throw new NodeOperationError(
                        this.getNode(),
                        'Select at least one event before activating Postdot Trigger'
                    )
                }
                const credentials = await this.getCredentials<PostdotCredential>('postdotApi')
                const baseURL = getBaseUrl(credentials)
                try {
                    const response = (await this.helpers.httpRequestWithAuthentication.call(
                        this,
                        'postdotApi',
                        {
                            method: 'POST',
                            baseURL,
                            url: `/api/projects/${encodeURIComponent(projectId)}/webhooks`,
                            headers: {
                                Accept: 'application/json',
                                'Content-Type': 'application/json',
                            },
                            body: {
                                url: webhookUrl,
                                events,
                            },
                            json: true,
                            disableFollowRedirect: true,
                            timeout: 30000,
                        }
                    )) as CreatedWebhookResponse

                    const createdId = response?.webhook?.id
                    const secret = response?.secret
                    if (
                        typeof createdId !== 'string' ||
                        createdId.length === 0 ||
                        typeof secret !== 'string' ||
                        secret.length === 0
                    ) {
                        return false
                    }
                    const webhookData = this.getWorkflowStaticData('node')
                    webhookData.webhookId = createdId
                    webhookData.webhookSecret = secret
                    return true
                } catch (error) {
                    throw new NodeApiError(this.getNode(), error as JsonObject)
                }
            },

            async delete(this: IHookFunctions): Promise<boolean> {
                const webhookData = this.getWorkflowStaticData('node')
                const webhookId =
                    typeof webhookData.webhookId === 'string' ? webhookData.webhookId.trim() : ''
                if (!webhookId) {
                    delete webhookData.webhookId
                    delete webhookData.webhookSecret
                    return true
                }
                const projectId = String(this.getNodeParameter('projectId', '')).trim()
                if (!projectId) {
                    delete webhookData.webhookId
                    delete webhookData.webhookSecret
                    return true
                }
                const credentials = await this.getCredentials<PostdotCredential>('postdotApi')
                const baseURL = getBaseUrl(credentials)
                try {
                    await this.helpers.httpRequestWithAuthentication.call(this, 'postdotApi', {
                        method: 'DELETE',
                        baseURL,
                        url: `/api/projects/${encodeURIComponent(projectId)}/webhooks/${encodeURIComponent(webhookId)}`,
                        headers: { Accept: 'application/json' },
                        json: true,
                        disableFollowRedirect: true,
                        timeout: 30000,
                    })
                } catch (error) {
                    if (!isNotFoundError(error)) {
                        delete webhookData.webhookId
                        delete webhookData.webhookSecret
                        this.logger.warn('Failed to delete Postdot webhook subscription', {
                            projectId,
                            webhookId,
                        })
                        return false
                    }
                }
                delete webhookData.webhookId
                delete webhookData.webhookSecret
                return true
            },
        },
    }

    async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
        const req = this.getRequestObject()
        const res = this.getResponseObject()
        const headers = this.getHeaderData()
        const webhookData = this.getWorkflowStaticData('node')
        const secret =
            typeof webhookData.webhookSecret === 'string' ? webhookData.webhookSecret : ''

        const signatureHeader = getHeaderString(headers['x-postdot-signature'])
        const timestampHeader = getHeaderString(headers['x-postdot-timestamp'])
        const rawBody = Buffer.isBuffer(req.rawBody)
            ? req.rawBody.toString('utf8')
            : typeof req.body === 'string'
              ? req.body
              : JSON.stringify(this.getBodyData() ?? {})

        const verified = verifyPostdotWebhookSignature({
            rawBody,
            timestampHeader,
            signatureHeader,
            secret,
        })

        if (!verified) {
            res.status(401).json({
                error: {
                    code: 'invalid_signature',
                    message: 'Invalid or expired Postdot webhook signature',
                },
            })
            return {
                noWebhookResponse: true,
            }
        }

        const bodyData = this.getBodyData()
        let eventPayload: IDataObject = bodyData
        if (
            (!eventPayload || Object.keys(eventPayload).length === 0) &&
            rawBody.trim().length > 0
        ) {
            try {
                const parsed = JSON.parse(rawBody) as unknown
                if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
                    eventPayload = parsed as IDataObject
                }
            } catch {
                // Keep parsed bodyData if rawBody is not valid JSON
            }
        }

        return {
            workflowData: [this.helpers.returnJsonArray(eventPayload)],
        }
    }
}
