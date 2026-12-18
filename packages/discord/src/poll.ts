/**
 * Discord native poll contract.
 *
 * The limits mirror the Discord API poll resource: a question of 1 to 300
 * characters, 1 to 10 answers of up to 55 characters each, a duration of 1
 * to 768 hours (32 days), and an optional multiple-choice flag. The layout
 * type is always the default (1).
 */
export const DISCORD_POLL_LIMITS = {
    minAnswers: 1,
    maxAnswers: 10,
    maxQuestionLength: 300,
    maxAnswerLength: 55,
    minDurationHours: 1,
    maxDurationHours: 768,
} as const

export interface DiscordPollInput {
    readonly question: string
    readonly answers: readonly string[]
    readonly durationHours: number
    readonly allowMultiselect?: boolean
}

const pollKeys = new Set(['question', 'answers', 'durationHours', 'allowMultiselect'])

/**
 * Read a poll draft without judging its content.
 *
 * The reader keeps editable values, including blank answer strings, so an
 * editor can hold an incomplete draft and show a precise validation message
 * instead of silently dropping it. Anything that is not a poll shape at all,
 * including unknown fields, wrong types, or an impossible answer count, reads
 * as `null`.
 */
export function readDiscordPoll(value: unknown): DiscordPollInput | null {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
    const poll = value as Record<string, unknown>
    if (Object.keys(poll).some(key => !pollKeys.has(key))) return null
    if (typeof poll.question !== 'string') return null
    if (!Array.isArray(poll.answers)) return null
    if (!poll.answers.every(answer => typeof answer === 'string')) return null
    if (poll.answers.length < DISCORD_POLL_LIMITS.minAnswers) return null
    if (poll.answers.length > DISCORD_POLL_LIMITS.maxAnswers) return null
    if (typeof poll.durationHours !== 'number') return null
    if (poll.allowMultiselect !== undefined && typeof poll.allowMultiselect !== 'boolean')
        return null
    return {
        question: poll.question,
        answers: [...poll.answers],
        durationHours: poll.durationHours,
        ...(typeof poll.allowMultiselect === 'boolean'
            ? { allowMultiselect: poll.allowMultiselect }
            : {}),
    }
}

/**
 * Validate a poll against the Discord API bounds.
 *
 * Lengths use the conservative UTF-16 code-unit budget the message path
 * already applies to Discord text.
 */
export function discordPollError(poll: DiscordPollInput): string | null {
    if (poll === null || typeof poll !== 'object') return 'Enter a valid Discord poll'
    if (Object.keys(poll).some(key => !pollKeys.has(key))) return 'Enter a valid Discord poll'
    if (typeof poll.question !== 'string' || !poll.question.trim())
        return 'Enter a poll question'
    if (poll.question.length > DISCORD_POLL_LIMITS.maxQuestionLength)
        return 'The poll question exceeds the 300 UTF-16 code-unit budget'
    if (!Array.isArray(poll.answers) || !poll.answers.every(a => typeof a === 'string'))
        return 'Enter a valid Discord poll'
    if (
        poll.answers.length < DISCORD_POLL_LIMITS.minAnswers ||
        poll.answers.length > DISCORD_POLL_LIMITS.maxAnswers
    )
        return 'A Discord poll needs between 1 and 10 answers'
    if (poll.answers.some(answer => !answer.trim())) return 'Poll answers must not be blank'
    if (poll.answers.some(answer => answer.length > DISCORD_POLL_LIMITS.maxAnswerLength))
        return 'Poll answers exceed the 55 UTF-16 code-unit budget'
    if (new Set(poll.answers).size !== poll.answers.length)
        return 'Poll answers must be distinct'
    if (
        !Number.isSafeInteger(poll.durationHours) ||
        poll.durationHours < DISCORD_POLL_LIMITS.minDurationHours ||
        poll.durationHours > DISCORD_POLL_LIMITS.maxDurationHours
    )
        return 'The poll duration must be a whole number of hours between 1 and 768'
    if (poll.allowMultiselect !== undefined && typeof poll.allowMultiselect !== 'boolean')
        return 'Enter a valid Discord poll'
    return null
}
