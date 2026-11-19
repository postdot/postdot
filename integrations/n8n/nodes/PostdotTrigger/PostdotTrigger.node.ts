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
        properties: [],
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
