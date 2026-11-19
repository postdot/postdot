import { NodeConnectionTypes } from 'n8n-workflow'
import type {
    IHookFunctions,
    INodeType,
    INodeTypeDescription,
    IWebhookFunctions,
    IWebhookResponseData,
} from 'n8n-workflow'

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
                return false
            },

            async create(this: IHookFunctions): Promise<boolean> {
                return true
            },

            async delete(this: IHookFunctions): Promise<boolean> {
                return true
            },
        },
    }

    async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
        return {
            workflowData: [this.helpers.returnJsonArray(this.getBodyData())],
        }
    }
}
