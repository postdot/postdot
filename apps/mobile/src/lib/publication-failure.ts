import { latePostErrorMessage } from '@postdot/core/late-posts'

import { translate, type MessageKey, type MobileLocale } from './i18n'
import { studioKey, studioMessage } from './studio-messages'

/**
 * Canonical failure sentences the summaries carry today, keyed by a stable
 * code. The API exposes only the message, so the known sentences are
 * recognized exactly and read from the catalog; anything else is raw
 * provider text and is shown unchanged.
 */
export const publicationFailureCodes = {
    media_rejected: 'The provider rejected the media file.',
    channel_unreachable: 'The provider could not reach the channel.',
    outcome_unconfirmed: 'The provider did not confirm the outcome.',
} as const

export type PublicationFailureCode = keyof typeof publicationFailureCodes

export const publicationFailureMessageKeys: Record<PublicationFailureCode, MessageKey> = {
    media_rejected: 'pub_failure_media_rejected',
    channel_unreachable: 'pub_failure_channel_unreachable',
    outcome_unconfirmed: 'pub_failure_outcome_unconfirmed',
}

const failureKeyByMessage = new Map<string, MessageKey>(
    (
        Object.entries(publicationFailureCodes) as readonly (readonly [
            PublicationFailureCode,
            string,
        ])[]
    ).map(([code, message]) => [message, publicationFailureMessageKeys[code]])
)

/** The catalog key for a known failure sentence, or null for raw provider text. */
export function publicationFailureKey(message: string | null | undefined): MessageKey | null {
    if (message === null || message === undefined) return null
    return failureKeyByMessage.get(message.trim()) ?? null
}

/** A failure reason in the locale when it is a known sentence, else the raw text. */
export function localizedPublicationFailure(
    locale: MobileLocale,
    message: string | null | undefined
): string | null {
    if (message === null || message === undefined) return null
    const text = message.trim()
    if (text.length === 0) return null
    if (text === latePostErrorMessage)
        return studioMessage(locale, studioKey('post_late_message'), {}, String)
    const key = failureKeyByMessage.get(text)
    return key === undefined ? text : translate(locale, key)
}
