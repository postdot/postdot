/**
 * Misskey native poll contract.
 *
 * The limits mirror the Misskey `notes/create` documentation: up to 10
 * choices, an optional multiple-choice flag, and an optional expiration
 * either as an absolute date (`expiresAt`) or a duration in milliseconds
 * (`expiredAfter`). The question is the note text, checked next to the
 * choices.
 */
export const MISSKEY_POLL_LIMITS = {
    minOptions: 2,
    maxOptions: 10,
    maxOptionLength: 100,
    minExpiredAfterMs: 60_000,
    maxExpiredAfterMs: 2_629_746_000,
} as const

export interface MisskeyPollInput {
    readonly choices: readonly string[]
    readonly multiple?: boolean
    readonly expiredAfter?: number
}

const pollKeys = new Set(['choices', 'multiple', 'expiredAfter'])

/**
 * Read a poll draft without judging its content.
 *
 * The reader keeps editable values, including blank choice strings, so an
 * editor can hold an incomplete draft and show a precise validation message
 * instead of silently dropping it. Anything that is not a poll shape at all,
 * including unknown fields, wrong types, or an impossible choice count, reads
 * as `null`.
 */
export function readMisskeyPoll(value: unknown): MisskeyPollInput | null {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
    const poll = value as Record<string, unknown>
    if (Object.keys(poll).some(key => !pollKeys.has(key))) return null
    if (!Array.isArray(poll.choices)) return null
    if (!poll.choices.every(choice => typeof choice === 'string')) return null
    if (poll.choices.length < MISSKEY_POLL_LIMITS.minOptions) return null
    if (poll.choices.length > MISSKEY_POLL_LIMITS.maxOptions) return null
    if (poll.multiple !== undefined && typeof poll.multiple !== 'boolean') return null
    if (poll.expiredAfter !== undefined && typeof poll.expiredAfter !== 'number') return null
    return {
        choices: [...poll.choices],
        ...(typeof poll.multiple === 'boolean' ? { multiple: poll.multiple } : {}),
        ...(typeof poll.expiredAfter === 'number' ? { expiredAfter: poll.expiredAfter } : {}),
    }
}

/**
 * Validate a poll against the Misskey bounds.
 *
 * Lengths use the conservative UTF-16 code-unit budget the note path already
 * applies to Misskey text.
 */
export function misskeyPollError(poll: MisskeyPollInput): string | null {
    if (poll === null || typeof poll !== 'object' || !Array.isArray(poll.choices))
        return 'Enter a valid Misskey poll'
    if (Object.keys(poll).some(key => !pollKeys.has(key))) return 'Enter a valid Misskey poll'
    if (!poll.choices.every(choice => typeof choice === 'string'))
        return 'Enter a valid Misskey poll'
    if (
        poll.choices.length < MISSKEY_POLL_LIMITS.minOptions ||
        poll.choices.length > MISSKEY_POLL_LIMITS.maxOptions
    )
        return 'A Misskey poll needs between 2 and 10 choices'
    if (poll.choices.some(choice => !choice.trim())) return 'Poll choices must not be blank'
    if (poll.choices.some(choice => choice.length > MISSKEY_POLL_LIMITS.maxOptionLength))
        return 'Poll choices exceed the 100 UTF-16 code-unit budget'
    if (new Set(poll.choices).size !== poll.choices.length)
        return 'Poll choices must be distinct'
    if (poll.multiple !== undefined && typeof poll.multiple !== 'boolean')
        return 'Enter a valid Misskey poll'
    if (
        poll.expiredAfter !== undefined &&
        (!Number.isSafeInteger(poll.expiredAfter) ||
            poll.expiredAfter < MISSKEY_POLL_LIMITS.minExpiredAfterMs ||
            poll.expiredAfter > MISSKEY_POLL_LIMITS.maxExpiredAfterMs)
    )
        return 'The poll duration must be a whole number of milliseconds within the supported range'
    return null
}
