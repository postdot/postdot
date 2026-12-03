import {
    fetchQuoteData,
    parseQuoteUrl,
    QuoteTargetError,
    QuoteTargetForbiddenError,
    quoteUrlIssues,
    quoteValidationIssue,
    type ChannelProfileValidationAdapter,
    type QuoteFetcher,
} from '@postdot/core'

import { LINKEDIN_QUOTE_EXECUTION_CONTRACT_REVISION } from './channel-profile'
import {
    LINKEDIN_API_BASE_URL,
    LINKEDIN_DEFAULT_API_VERSION,
    LINKEDIN_RESTLI_PROTOCOL_VERSION,
} from './contract'

/** URN kinds that `reshareContext.parent` accepts on `POST /rest/posts`. */
const RESHARE_URN = /^urn:li:(?:share|ugcPost):\d{1,20}$/

export interface LinkedInQuoteCandidates {
    /** Reshare URNs to try, in order. */
    readonly urns: readonly string[]
    /** True when the link names the post's own URN rather than its feed activity. */
    readonly exact: boolean
}

/**
 * Reads a LinkedIn post link. `/feed/update/urn:li:share:…` and the embed link name the post
 * exactly. `/posts/…-activity-…` and `urn:li:activity:…` name the feed activity, whose number
 * the post sometimes shares as a `share` or `ugcPost` URN, so both are tried before asking
 * for the exact link.
 */
export function parseLinkedInQuoteUrl(value: unknown): LinkedInQuoteCandidates {
    const url = parseQuoteUrl(value)
    if (!url || !/^(?:[a-z]{2,3}\.|www\.)?linkedin\.com$/.test(url.hostname))
        throw new QuoteTargetError('Enter the link of a LinkedIn post')
    const path = url.pathname.replaceAll(/%3a/gi, ':')
    const feed = /^\/(?:embed\/)?feed\/update\/urn:li:(share|ugcPost|activity):(\d{1,20})\/?$/.exec(
        path
    )
    if (feed && feed[1] !== 'activity')
        return { urns: [`urn:li:${feed[1]}:${feed[2]}`], exact: true }
    const named = feed
        ? null
        : /^\/posts\/[^/]+-(activity|share|ugcPost)-(\d{1,20})(?:-[^/]*)?\/?$/.exec(path)
    if (named && named[1] !== 'activity')
        return { urns: [`urn:li:${named[1]}:${named[2]}`], exact: true }
    const activity = feed?.[2] ?? named?.[2]
    if (!activity) throw new QuoteTargetError('Enter the link of a LinkedIn post')
    return { urns: [`urn:li:share:${activity}`, `urn:li:ugcPost:${activity}`], exact: false }
}

export interface LinkedInQuoteContext {
    readonly accessToken: string
    readonly fetcher?: QuoteFetcher
    readonly baseUrl?: string
    readonly apiVersion?: string
}

/**
 * Resolves a LinkedIn post link into the URN `reshareContext.parent` needs. Reading a post
 * needs read access that many LinkedIn applications lack. Without it, a link that names the
 * post exactly is passed on unread and LinkedIn decides at publication. A feed activity link
 * cannot be told apart from a share without reading, so the author is asked for the exact link.
 */
export async function resolveLinkedInQuote(
    value: unknown,
    context: LinkedInQuoteContext
): Promise<string> {
    const target = parseLinkedInQuoteUrl(value)
    let forbidden = false
    for (const urn of target.urns) {
        let post: LinkedInQuotedPost | null
        try {
            post = (await fetchQuoteData(
                new URL(
                    `/rest/posts/${encodeURIComponent(urn)}`,
                    context.baseUrl ?? LINKEDIN_API_BASE_URL
                ),
                context.fetcher ?? fetch,
                {
                    accessToken: context.accessToken,
                    absentStatuses: [404],
                    headers: {
                        'linkedin-version': context.apiVersion ?? LINKEDIN_DEFAULT_API_VERSION,
                        'x-restli-protocol-version': LINKEDIN_RESTLI_PROTOCOL_VERSION,
                    },
                }
            )) as LinkedInQuotedPost | null
        } catch (error) {
            if (!(error instanceof QuoteTargetForbiddenError)) throw error
            forbidden = true
            break
        }
        if (post?.id !== urn || post.lifecycleState !== 'PUBLISHED') continue
        if (post.isReshareDisabledByAuthor === true)
            throw new QuoteTargetError('The author of this LinkedIn post has turned off reposts')
        return urn
    }
    if (forbidden && target.exact && RESHARE_URN.test(target.urns[0]!)) return target.urns[0]!
    if (forbidden)
        throw new QuoteTargetError(
            'This LinkedIn connection cannot read posts. Use the link from Embed this post on LinkedIn, which names the post exactly.'
        )
    // A feed activity number often differs from the post's own URN number.
    if (!target.exact)
        throw new QuoteTargetError(
            'The LinkedIn post could not be found from this link. Use the link from Embed this post on LinkedIn, which names the post exactly.'
        )
    throw new QuoteTargetError('The LinkedIn post could not be found')
}

/** The author-facing reason when LinkedIn refuses a reshare at publication. */
export const LINKEDIN_QUOTE_REFUSED_MESSAGE =
    'LinkedIn refused the repost. The post may be private, deleted, or closed to reposts by its author.'

interface LinkedInQuotedPost {
    readonly id?: string
    readonly lifecycleState?: string
    readonly isReshareDisabledByAuthor?: boolean
}

/** Authoring checks for the LinkedIn quote profile: a readable post link and no attachments. */
export const linkedinChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: 'linkedin',
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.revision !== LINKEDIN_QUOTE_EXECUTION_CONTRACT_REVISION ||
            content.quoteUrl === undefined
        )
            return []
        const issues = quoteUrlIssues(content, parseLinkedInQuoteUrl)
        if (issues.length === 0 && Array.isArray(content.media) && content.media.length > 0)
            issues.push(
                quoteValidationIssue(
                    'quote.combination',
                    'A LinkedIn repost cannot include attachments. Remove the attachments or the post to quote.'
                )
            )
        return issues
    },
}
