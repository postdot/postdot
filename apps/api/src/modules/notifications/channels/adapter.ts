import type { ExternalEffectOutcome } from '@postdot/core'

export interface PersonalNotificationMessage {
    readonly title: string
    readonly body: string
    readonly url: string
    readonly severity: 'success' | 'warning' | 'error'
}

export interface PersonalChannelHttpResult {
    readonly status: number | null
    readonly body: string
    readonly message: string | null
}

export interface PersonalChannelHttp {
    postText(input: {
        readonly url: string
        readonly origin: string
        readonly headers: Readonly<Record<string, string>>
        readonly body: string
        readonly sensitivePath?: boolean
    }): Promise<PersonalChannelHttpResult>
    postJson(input: {
        readonly url: string
        readonly origin: string
        readonly body: string
        readonly sensitivePath?: boolean
    }): Promise<PersonalChannelHttpResult>
}

/**
 * One personal alert channel, registered by id in the API composition. The
 * shared sender and store only know the id; provider names, addresses, and
 * setup rules live in the adapter that owns the channel.
 */
export interface PersonalChannelAdapter {
    readonly id: string
    readonly secretRequired: boolean
    readonly testHint?: string
    validateConfiguration(configuration: Readonly<Record<string, string>>): Record<string, string>
    /** The scope a stored secret is bound to; secrets never cross scopes. */
    secretScope(configuration: Readonly<Record<string, string>>): string
    send(input: {
        readonly configuration: Readonly<Record<string, string>>
        readonly secret: string | null
        readonly message: PersonalNotificationMessage
        readonly resolveEmail: () => Promise<string | null>
        readonly http: PersonalChannelHttp
    }): Promise<ExternalEffectOutcome>
}

export function classifyHttpOutcome(result: PersonalChannelHttpResult): ExternalEffectOutcome {
    if (result.status !== null && result.status >= 200 && result.status <= 299) {
        return { type: 'published' }
    }
    const message =
        result.message ?? `The notification server answered with status ${result.status}`
    if (result.status === null || result.status === 429 || result.status >= 500) {
        return { type: 'retryable_failure', effectOccurred: false, errorMessage: message }
    }
    return { type: 'permanent_failure', effectOccurred: false, errorMessage: message }
}
