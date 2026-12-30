import type { PublicationSummary } from '@postdot/client'

import { metricsHelp, postMetrics, type PostReading } from './post-results'
import { studioKey, type StudioMessageKey } from './studio-messages'

/**
 * The full report: the readings the Performance page is made of, post by post, as Studio's
 * `/report` lists them.
 */

/** These are known by the profile of the channel, however it publishes. */
const KNOWN_BY_PROFILE = new Set(['bluesky', 'dailydev', 'devto'])

/** The network whose numbers a channel can show, or null. */
export function analyticsProvider(channel: { readonly profileId?: string } | undefined) {
    // The shared type leaves out what the server says of how a channel publishes.
    const { execution } = (channel ?? {}) as { readonly execution?: BuiltIn | { kind: 'other' } }
    if (execution?.kind === 'built_in') {
        const { contractId } = execution
        if (postMetrics[contractId] !== undefined && !KNOWN_BY_PROFILE.has(contractId))
            return contractId
    }
    const profile = channel?.profileId ?? ''
    return KNOWN_BY_PROFILE.has(profile) ? profile : null
}

interface BuiltIn {
    readonly kind: 'built_in'
    readonly contractId: string
}

/** What an account must have agreed to, in one of these forms, before its numbers are read. */
const insightScopes: Readonly<Record<string, readonly string[]>> = {
    facebook: ['read_insights'],
    instagram: ['instagram_business_manage_insights', 'instagram_manage_insights'],
}

/** Whether the account was connected before Postdot asked to read its numbers. */
export function mustReconnect(
    provider: string,
    connection:
        | { readonly state: string; readonly scopes?: readonly string[] | null | undefined }
        | undefined
): boolean {
    const wanted = insightScopes[provider]
    if (wanted === undefined || connection?.state !== 'active') return false
    return !wanted.some(scope => connection.scopes?.includes(scope))
}

const refusals: Readonly<Partial<Record<PostReading['availability'], StudioMessageKey>>> = {
    not_configured: studioKey('performance_status_not_configured'),
    not_authorized: studioKey('performance_reconnect_for_insights'),
    blocked: studioKey('performance_status_not_authorized'),
    rate_limited: studioKey('performance_status_rate_limited'),
    not_found: studioKey('performance_status_not_found'),
    temporarily_unavailable: studioKey('performance_status_temporarily_unavailable'),
    invalid_response: studioKey('performance_status_invalid_response'),
    partial_response: studioKey('performance_status_invalid_response'),
    not_reported: studioKey('performance_status_default'),
    not_supported: studioKey('performance_status_default'),
}

/** Why the last look at a post or an account brought less than everything. Null when it did not. */
export function readingRefusal(
    provider: string,
    observations: readonly PostReading[]
): StudioMessageKey | null {
    const latest = new Map<string, PostReading>()
    for (const reading of observations) {
        const known = latest.get(reading.metricName)
        if (known === undefined || reading.fetchedAt > known.fetchedAt)
            latest.set(reading.metricName, reading)
    }
    const refused = [...latest.values()].find(({ availability }) => availability !== 'measured')
    if (refused === undefined) return null
    if (refused.availability === 'disabled')
        return metricsHelp[provider] ?? studioKey('performance_status_temporarily_unavailable')
    return refusals[refused.availability] ?? studioKey('performance_status_default')
}

export interface ReportPost {
    readonly postId: string
    readonly publications: readonly PublicationSummary[]
}

/** One entry for each post, with the channels it went out on, in the order they came. */
export function reportPosts(publications: readonly PublicationSummary[]): readonly ReportPost[] {
    const posts = new Map<string, PublicationSummary[]>()
    for (const publication of publications) {
        const known = posts.get(publication.postId)
        if (known === undefined) posts.set(publication.postId, [publication])
        else known.push(publication)
    }
    return [...posts].map(([postId, items]) => ({ postId, publications: items }))
}

/** The posts of each network, to read their numbers at once. */
export function publicationsByProvider(
    publications: readonly PublicationSummary[],
    providerOf: (channelId: string) => string | null
): ReadonlyMap<string, readonly string[]> {
    const found = new Map<string, string[]>()
    for (const { id, channelId } of publications) {
        const provider = providerOf(channelId)
        if (provider === null) continue
        found.set(provider, [...(found.get(provider) ?? []), id])
    }
    return found
}
