import type { ExternalEffectOutcome } from '@postdot/core'

import type { BodySegment } from '../messages'
import type { WeeklyDigestEmailModel } from '../weekly-digest-message'

export interface PersonalNotificationMessage {
    readonly title: string
    readonly body: string
    /**
     * The body as the reader's sentences plus the user's own words, so an email can isolate
     * a Latin name inside a right-to-left line. Channels that send plain text use `body`.
     */
    readonly bodySegments?: readonly BodySegment[]
    /** The alert button in the reader's language; channels without one ignore it. */
    readonly actionLabel?: string
    readonly url: string
    readonly severity: 'success' | 'warning' | 'error'
    /** Personal event kind (`approval_waiting`, ...), or `test` for test sends. */
    readonly kind?: string
    /** Source event id for stable collapse ids; `test` for test sends. */
    readonly eventId?: string
    /** The face of the bot that speaks, for a phone to draw it. */
    readonly face?: string
    /**
     * The weekly digest, already rendered in the recipient's language. Email lays it out as
     * HTML plus plain text; every other channel sends `body`, the compact text.
     */
    readonly digest?: WeeklyDigestEmailModel
    /** The reader's language, so a right-to-left digest is written right to left. */
    readonly lang?: string
    readonly dir?: 'ltr' | 'rtl'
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
        readonly headers?: Readonly<Record<string, string>>
        readonly body: string
        readonly sensitivePath?: boolean
    }): Promise<PersonalChannelHttpResult>
}

/** One registered mobile device a push can be encrypted and sent to (ADR-115). */
export interface PushDeviceTarget {
    readonly deviceId: string
    readonly platform: 'android' | 'ios'
    readonly deviceToken: string
    readonly publicKey: string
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
        /** Mobile channel only: the recipient's registered devices. */
        readonly resolvePushDevices?: () => Promise<readonly PushDeviceTarget[]>
        /** Mobile channel only: delete a device the relay reports as gone. */
        readonly invalidatePushDevice?: (deviceId: string) => Promise<void>
        /** Mobile channel only: stamp a device seen after an accepted send. */
        readonly touchPushDevice?: (deviceId: string) => Promise<void>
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
