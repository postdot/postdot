import { expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { IDataObject, IHookFunctions, IWebhookFunctions } from 'n8n-workflow'

import {
    PostdotTrigger,
    verifyPostdotWebhookSignature,
} from '../n8n/nodes/PostdotTrigger/PostdotTrigger.node'

interface RecordedHttpCall {
    credentialType: string
    options: Record<string, unknown>
}

function createMockHookContext(input: {
    staticData?: IDataObject
    parameters?: Record<string, unknown>
    webhookUrl?: string | undefined
    httpHandler?: (call: RecordedHttpCall) => Promise<unknown>
}) {
    const staticData: IDataObject = input.staticData ?? {}
    const parameters = input.parameters ?? {
        projectId: 'proj_123',
        events: ['publication.due', 'publication.published', 'publication.failed'],
    }
    const calls: RecordedHttpCall[] = []
    const warnings: Array<{ message: string; meta?: unknown }> = []

    const httpRequestWithAuthentication = async function (
        credentialType: string,
        options: Record<string, unknown>
    ) {
        const call = { credentialType, options }
        calls.push(call)
        if (input.httpHandler) {
            return await input.httpHandler(call)
        }
        return {}
    }

    const context = {
        getWorkflowStaticData() {
            return staticData
        },
        getNodeParameter(name: string, fallback?: unknown) {
            return name in parameters ? parameters[name] : fallback
        },
        getNodeWebhookUrl() {
            return 'webhookUrl' in input
                ? input.webhookUrl
                : 'https://n8n.example.com/webhook/postdot'
        },
        async getCredentials() {
            return {
                url: 'https://postdot.example.com/',
                apiKey: 'pdk_test_fixture',
            }
        },
        getNode() {
            return {
                id: 'node_1',
                name: 'Postdot Trigger',
                type: 'postdotTrigger',
                typeVersion: 1,
                position: [0, 0],
                parameters: {},
            }
        },
        logger: {
            warn(message: string, meta?: unknown) {
                warnings.push({ message, meta })
            },
        },
        helpers: {
            httpRequestWithAuthentication,
        },
    } as unknown as IHookFunctions

    return { context, staticData, calls, warnings }
}

function createMockWebhookContext(input: {
    rawBody: string
    bodyData?: IDataObject
    headers: Record<string, string | string[] | undefined>
    staticData: IDataObject
}) {
    let statusCode = 200
    let jsonBody: unknown = null

    const req = {
        rawBody: Buffer.from(input.rawBody, 'utf8'),
        body: input.bodyData ?? (JSON.parse(input.rawBody) as IDataObject),
    }
    const res = {
        status(code: number) {
            statusCode = code
            return res
        },
        json(payload: unknown) {
            jsonBody = payload
            return res
        },
    }

    const context = {
        getRequestObject() {
            return req
        },
        getResponseObject() {
            return res
        },
        getHeaderData() {
            return input.headers
        },
        getBodyData() {
            return input.bodyData ?? (JSON.parse(input.rawBody) as IDataObject)
        },
        getWorkflowStaticData() {
            return input.staticData
        },
        helpers: {
            returnJsonArray(item: IDataObject | IDataObject[]) {
                const items = Array.isArray(item) ? item : [item]
                return items.map(json => ({ json }))
            },
        },
    } as unknown as IWebhookFunctions

    return {
        context,
        getStatusCode: () => statusCode,
        getJsonBody: () => jsonBody,
    }
}

test('PostdotTrigger exposes project selector and all non-test webhook events with required defaults', () => {
    const node = new PostdotTrigger()
    expect(node.description.displayName).toBe('Postdot Trigger')
    expect(node.description.name).toBe('postdotTrigger')
    expect(node.description.credentials).toEqual([{ name: 'postdotApi', required: true }])

    const projectProp = node.description.properties.find(prop => prop.name === 'projectId')
    expect(projectProp?.type).toBe('options')
    expect(projectProp?.required).toBe(true)

    const eventsProp = node.description.properties.find(prop => prop.name === 'events')
    expect(eventsProp?.type).toBe('multiOptions')
    expect(eventsProp?.default).toEqual([
        'publication.due',
        'publication.published',
        'publication.failed',
    ])

    const values = (eventsProp?.options ?? []).map(option =>
        'value' in option ? option.value : ''
    )
    expect(values).toContain('post.created')
    expect(values).toContain('post.updated')
    expect(values).toContain('publication.scheduled')
    expect(values).toContain('publication.cancelled')
    expect(values).toContain('publication.review_requested')
    expect(values).toContain('publication.review_decided')
    expect(values).toContain('publication.due')
    expect(values).toContain('publication.published')
    expect(values).toContain('publication.failed')
    expect(values).toContain('publication.needs_review')
    expect(values).not.toContain('webhook.test')
    expect(values).toHaveLength(10)

    const n8nDir = resolve(import.meta.dir, '../n8n')
    const pkg = JSON.parse(readFileSync(resolve(n8nDir, 'package.json'), 'utf8'))
    expect(pkg.n8n.nodes).toContain('dist/nodes/PostdotTrigger/PostdotTrigger.node.js')
    const codex = JSON.parse(
        readFileSync(resolve(n8nDir, 'nodes/PostdotTrigger/PostdotTrigger.node.json'), 'utf8')
    )
    expect(codex.node).toBe('@postdot/n8n-nodes-postdot.postdotTrigger')
    expect(existsSync(resolve(n8nDir, 'nodes/Postdot/postdot.svg'))).toBe(true)
    expect(existsSync(resolve(n8nDir, 'nodes/Postdot/postdot.dark.svg'))).toBe(true)
})

test('webhookMethods lifecycle creates, checks and deletes the Postdot webhook subscription', async () => {
    const node = new PostdotTrigger()
    const staticData: IDataObject = {}

    // Initially no stored webhook ID -> checkExists is false without network call
    const initialCheck = createMockHookContext({ staticData })
    expect(await node.webhookMethods.default.checkExists.call(initialCheck.context)).toBe(false)
    expect(initialCheck.calls).toHaveLength(0)

    // Create stores webhookId and webhookSecret in static data
    const createHook = createMockHookContext({
        staticData,
        async httpHandler() {
            return {
                webhook: { id: 'wh_abc123' },
                secret: 'whsec_signing_secret_value',
            }
        },
    })
    expect(await node.webhookMethods.default.create.call(createHook.context)).toBe(true)
    expect(staticData.webhookId).toBe('wh_abc123')
    expect(staticData.webhookSecret).toBe('whsec_signing_secret_value')
    expect(createHook.calls).toHaveLength(1)
    expect(createHook.calls[0]?.options).toMatchObject({
        method: 'POST',
        baseURL: 'https://postdot.example.com',
        url: '/api/projects/proj_123/webhooks',
        body: {
            url: 'https://n8n.example.com/webhook/postdot',
            events: ['publication.due', 'publication.published', 'publication.failed'],
        },
    })

    // checkExists GETs the stored webhook ID and returns true when present
    const existingCheck = createMockHookContext({
        staticData,
        async httpHandler() {
            return { webhook: { id: 'wh_abc123', state: 'active' } }
        },
    })
    expect(await node.webhookMethods.default.checkExists.call(existingCheck.context)).toBe(true)
    expect(existingCheck.calls[0]?.options).toMatchObject({
        method: 'GET',
        url: '/api/projects/proj_123/webhooks/wh_abc123',
    })

    // A webhook Postdot paused after failed deliveries resumes when the workflow is activated
    const pausedCheck = createMockHookContext({
        staticData,
        async httpHandler() {
            return { webhook: { id: 'wh_abc123', state: 'paused' } }
        },
    })
    expect(await node.webhookMethods.default.checkExists.call(pausedCheck.context)).toBe(true)
    expect(pausedCheck.calls[1]?.options).toMatchObject({
        method: 'POST',
        url: '/api/projects/proj_123/webhooks/wh_abc123/resume',
    })

    // checkExists returns false and clears static data when the webhook is gone (404)
    const missingCheck = createMockHookContext({
        staticData: {
            webhookId: 'wh_gone',
            webhookSecret: 'whsec_old',
        },
        async httpHandler() {
            const notFound = new Error('Not found') as Error & { statusCode?: number }
            notFound.statusCode = 404
            throw notFound
        },
    })
    expect(await node.webhookMethods.default.checkExists.call(missingCheck.context)).toBe(false)
    expect(missingCheck.staticData.webhookId).toBeUndefined()
    expect(missingCheck.staticData.webhookSecret).toBeUndefined()

    // delete sends DELETE and clears static data
    const deleteHook = createMockHookContext({
        staticData,
        async httpHandler() {
            return { deleted: true }
        },
    })
    expect(await node.webhookMethods.default.delete.call(deleteHook.context)).toBe(true)
    expect(deleteHook.calls[0]?.options).toMatchObject({
        method: 'DELETE',
        url: '/api/projects/proj_123/webhooks/wh_abc123',
    })
    expect(staticData.webhookId).toBeUndefined()
    expect(staticData.webhookSecret).toBeUndefined()
})

test('webhook() verifies x-postdot-signature, rejects stale or invalid signatures with 401 and emits the event item', async () => {
    const node = new PostdotTrigger()
    const secret = 'whsec_live_secret_123456'
    const eventPayload: IDataObject = {
        id: 'evt_001',
        type: 'publication.due',
        createdAt: '2026-11-19T10:00:00Z',
        projectId: 'proj_123',
        data: {
            postId: 'post_1',
            publicationId: 'pub_1',
            channelId: 'ch_1',
            state: 'ready',
            scheduledAt: '2026-11-19T10:00:00Z',
            deliveryMode: 'manual',
            externalUrl: null,
        },
    }
    const rawBody = JSON.stringify(eventPayload)
    const nowSeconds = Math.floor(Date.now() / 1000)
    const timestamp = String(nowSeconds)
    const validSignature = `sha256=${createHmac('sha256', secret)
        .update(`${timestamp}.${rawBody}`)
        .digest('hex')}`

    // Valid signature within 5 minutes succeeds and outputs one workflow item
    const validRun = createMockWebhookContext({
        rawBody,
        headers: {
            'x-postdot-timestamp': timestamp,
            'x-postdot-signature': validSignature,
        },
        staticData: {
            webhookId: 'wh_abc123',
            webhookSecret: secret,
        },
    })
    const validResult = await node.webhook.call(validRun.context)
    expect(validRun.getStatusCode()).toBe(200)
    expect(validResult.noWebhookResponse).toBeUndefined()
    expect(validResult.workflowData).toEqual([[{ json: eventPayload }]])

    // Wrong signature returns 401 and no workflow items
    const badSignatureRun = createMockWebhookContext({
        rawBody,
        headers: {
            'x-postdot-timestamp': timestamp,
            'x-postdot-signature': 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
        },
        staticData: {
            webhookId: 'wh_abc123',
            webhookSecret: secret,
        },
    })
    const badSignatureResult = await node.webhook.call(badSignatureRun.context)
    expect(badSignatureRun.getStatusCode()).toBe(401)
    expect(badSignatureResult).toEqual({ noWebhookResponse: true })

    // Timestamp older than 5 minutes returns 401 even when HMAC matches
    const staleTimestamp = String(nowSeconds - 301)
    const staleSignature = `sha256=${createHmac('sha256', secret)
        .update(`${staleTimestamp}.${rawBody}`)
        .digest('hex')}`
    expect(
        verifyPostdotWebhookSignature({
            rawBody,
            timestampHeader: staleTimestamp,
            signatureHeader: staleSignature,
            secret,
            nowMs: nowSeconds * 1000,
        })
    ).toBe(false)

    const staleRun = createMockWebhookContext({
        rawBody,
        headers: {
            'x-postdot-timestamp': staleTimestamp,
            'x-postdot-signature': staleSignature,
        },
        staticData: {
            webhookId: 'wh_abc123',
            webhookSecret: secret,
        },
    })
    const staleResult = await node.webhook.call(staleRun.context)
    expect(staleRun.getStatusCode()).toBe(401)
    expect(staleResult).toEqual({ noWebhookResponse: true })
})
