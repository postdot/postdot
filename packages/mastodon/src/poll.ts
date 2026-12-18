import { quoteUrlIssues, quoteValidationIssue, threadValidationIssues } from '@postdot/core'
import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import { MASTODON_QUOTE_EXECUTION_CONTRACT_REVISION } from './contract'
import { parseMastodonQuoteUrl } from './quote-url'

export const MASTODON_POLL_LIMITS = {
    maxOptions: 4,
    maxCharactersPerOption: 50,
    minExpiration: 300,
    maxExpiration: 2_629_746,
} as const
export interface MastodonPollLimits {
    readonly maxOptions: number
    readonly maxCharactersPerOption: number
    readonly minExpiration: number
    readonly maxExpiration: number
}
export interface MastodonPollInput {
    readonly options: readonly string[]
    readonly expiresIn: number
    readonly multiple?: boolean
    readonly hideTotals?: boolean
}
export function mastodonPollOptionLength(value: string): number {
    return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)].length
}
export function readMastodonPoll(value: unknown): MastodonPollInput | null {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
    const poll = value as Record<string, unknown>
    if (
        !Array.isArray(poll.options) ||
        !poll.options.every(option => typeof option === 'string') ||
        typeof poll.expiresIn !== 'number' ||
        (poll.multiple !== undefined && typeof poll.multiple !== 'boolean') ||
        (poll.hideTotals !== undefined && typeof poll.hideTotals !== 'boolean')
    )
        return null
    return {
        options: poll.options,
        expiresIn: poll.expiresIn,
        ...(typeof poll.multiple === 'boolean' ? { multiple: poll.multiple } : {}),
        ...(typeof poll.hideTotals === 'boolean' ? { hideTotals: poll.hideTotals } : {}),
    }
}
export function mastodonPollError(
    poll: MastodonPollInput,
    limits: MastodonPollLimits = MASTODON_POLL_LIMITS
): string | null {
    if (poll.options.length < 2 || poll.options.length > limits.maxOptions)
        return 'The poll option count exceeds the supported range'
    if (
        poll.options.some(
            option =>
                !option.trim() || mastodonPollOptionLength(option) > limits.maxCharactersPerOption
        )
    )
        return 'Poll options must be nonblank and within the advertised character limit'
    if (new Set(poll.options).size !== poll.options.length) return 'Poll options must be distinct'
    if (
        !Number.isSafeInteger(poll.expiresIn) ||
        poll.expiresIn < limits.minExpiration ||
        poll.expiresIn > limits.maxExpiration
    )
        return 'The poll duration exceeds the supported range'
    return null
}
/**
 * A thread publishes as public, unlisted or followers-only. An absent visibility is the
 * channel's own default, which the worker applies to a single status the same way, so it is
 * never a refusal: a person must not be blocked by a default they did not choose.
 */
function threadVisibilityAccepted(visibility: unknown): boolean {
    if (visibility === undefined) return true
    return typeof visibility === 'string' && ['public', 'unlisted', 'private'].includes(visibility)
}

export const mastodonChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: 'mastodon',
    validate(profile, content) {
        const threads =
            profile.execution.kind === 'built_in' &&
            ['status-v4', MASTODON_QUOTE_EXECUTION_CONTRACT_REVISION].includes(
                profile.execution.revision
            )
                ? threadValidationIssues(content, text => text.length <= 500)
                : []
        // A version that never set a visibility publishes with the channel's default, exactly
        // as a single status does. Only a choice a thread cannot publish as is refused, so an
        // edit never dead-ends on a default the product itself applied (ADR-103 §5).
        if (
            threads.length === 0 &&
            Array.isArray(content.thread) &&
            content.thread.length &&
            !threadVisibilityAccepted(content.visibility)
        )
            threads.push({
                path: '/visibility',
                code: 'mastodon.thread_visibility',
                message: 'Choose public, unlisted or followers-only visibility for the thread',
                severity: 'error',
                source: 'capability',
            })
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== 'mastodon' ||
            !['status-v3', 'status-v4', MASTODON_QUOTE_EXECUTION_CONTRACT_REVISION].includes(
                profile.execution.revision
            ) ||
            content.poll === undefined
        )
            return [...threads, ...quoteIssues(profile, content)]
        const poll = readMastodonPoll(content.poll)
        const message = poll === null ? 'Enter a valid Mastodon poll' : mastodonPollError(poll)
        if (!message && (!Array.isArray(content.media) || content.media.length === 0))
            return [...threads, ...quoteIssues(profile, content)]
        return [
            ...threads,
            {
                path: '/poll',
                severity: 'error',
                source: 'capability',
                code: 'mastodon.poll_invalid',
                message: message ?? 'Choose a poll or attachments for this publication',
            },
            ...quoteIssues(profile, content),
        ]
    },
}

function quoteIssues(
    profile: ChannelProfileDefinition,
    content: Readonly<Record<string, unknown>>
): ValidationIssue[] {
    if (
        profile.execution.kind !== 'built_in' ||
        profile.execution.revision !== MASTODON_QUOTE_EXECUTION_CONTRACT_REVISION ||
        content.quoteUrl === undefined
    )
        return []
    const issues = quoteUrlIssues(content, parseMastodonQuoteUrl)
    if (
        issues.length === 0 &&
        ((Array.isArray(content.media) && content.media.length > 0) || content.poll !== undefined)
    )
        issues.push(
            quoteValidationIssue(
                'quote.combination',
                'A Mastodon quote cannot include attachments or a poll. Remove them or the post to quote.'
            )
        )
    if (issues.length === 0 && content.visibility === 'direct')
        issues.push(
            quoteValidationIssue(
                'quote.combination',
                'A Mastodon quote cannot be a private mention. Choose another visibility or remove the post to quote.'
            )
        )
    return issues
}
