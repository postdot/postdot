import * as m from '@/paraglide/messages.js'

export interface PersonalChannelFieldDescriptor {
    readonly key: string
    readonly label: () => string
    readonly secret?: boolean
    /** Required fields are checked here, beside the input, before any request leaves Studio. */
    readonly requiredMessage?: () => string
}

export interface PersonalChannelDescriptor {
    readonly id: string
    readonly kind: 'account' | 'form'
    readonly label: () => string
    readonly fields: readonly PersonalChannelFieldDescriptor[]
    readonly summary: (configuration: Readonly<Record<string, string>>) => string
}

export const ntfyPersonalChannel: PersonalChannelDescriptor = {
    id: 'ntfy',
    kind: 'form',
    label: m.personal_notifications_channel_ntfy_label,
    fields: [
        { key: 'serverUrl', label: m.personal_notifications_ntfy_server },
        {
            key: 'topic',
            label: m.personal_notifications_ntfy_topic_label,
            requiredMessage: m.personal_notifications_ntfy_topic_required,
        },
        {
            key: 'secret',
            label: m.personal_notifications_ntfy_token_optional,
            secret: true,
        },
    ],
    summary(configuration) {
        let host = configuration.serverUrl ?? ''
        try {
            host = new URL(configuration.serverUrl ?? '').host
        } catch {
            // Keep the raw value when it is not a URL yet.
        }
        const topic = configuration.topic ?? ''
        return topic.length > 0 ? `${host} / ${topic}` : host
    },
}
