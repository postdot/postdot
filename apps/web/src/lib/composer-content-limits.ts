import { useQueries } from '@tanstack/react-query'

import { api, ApiError, type ChannelListItem } from '@/lib/api'
import { countComposerText, getComposerTextFields } from '@/lib/composer-text-constraints'
import { formatNumber } from '@/lib/format'
import * as m from '@/paraglide/messages.js'

export type ComposerTextFields = ReturnType<typeof getComposerTextFields>
export type ComposerBodyConstraint = NonNullable<ComposerTextFields['body']>

/** The writing rules of one channel, for the text that channel will receive. */
export interface ChannelTextConstraint {
    readonly channelId: string
    readonly channelName: string
    readonly fields: ComposerTextFields
}

export function channelTextConstraint(
    channel: Pick<ChannelListItem, 'id' | 'name'>,
    profile: unknown,
    media: readonly { readonly assetId: string }[]
): ChannelTextConstraint {
    return {
        channelId: channel.id,
        channelName: channel.name,
        fields: getComposerTextFields(profile, { media }),
    }
}

/** The profile a channel writes against; the composer reads limits from it, not from guesses. */
export function composerProfileQueryKey(
    projectId: string,
    channel: Pick<ChannelListItem, 'id' | 'profileVersionId'>
) {
    return [
        'project',
        projectId,
        'composer-channel-profile',
        channel.id,
        channel.profileVersionId,
    ] as const
}

export interface ComposerChannelProfile {
    readonly profile: unknown | undefined
    readonly pending: boolean
    readonly failed: boolean
    readonly fetching: boolean
    readonly refetch: () => void
}

/**
 * Reads the profiles of the channels a composition will publish to, so the composer can
 * show their limits while someone writes instead of letting the server refuse the text
 * afterwards (QA1A-17). Only selected channels are read.
 */
export function useComposerChannelProfiles(
    projectId: string,
    channels: readonly ChannelListItem[]
): ReadonlyMap<string, ComposerChannelProfile> {
    const queries = useQueries({
        queries: channels.map(channel => ({
            queryKey: composerProfileQueryKey(projectId, channel),
            queryFn: () => api.getChannelProfileState(projectId, channel.id),
            staleTime: Number.POSITIVE_INFINITY,
            retry: false,
            refetchOnMount: false,
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
        })),
    })

    return new Map(
        channels.map((channel, index) => {
            const query = queries[index]
            return [
                channel.id,
                {
                    profile: query?.data?.active.profile,
                    pending: query?.isPending ?? true,
                    failed: query?.isError ?? false,
                    fetching: query?.isFetching ?? false,
                    refetch: () => void query?.refetch(),
                },
            ] as const
        })
    )
}

export interface ComposerTargetText {
    readonly targetId: string
    readonly channelId: string
    /** The channel's own text, or empty when the channel uses the shared text. */
    readonly content: string
    readonly customized: boolean
}

export interface ContentLimitBreach {
    readonly channelName: string
    readonly field: 'body' | 'headline'
    readonly count: number
    readonly limit: number
}

/** The measure a counter should show: whichever of the channel's limits is closest. */
export function strictestTextMeasure(
    result: ReturnType<typeof countComposerText>,
    constraint: ComposerBodyConstraint
): { readonly count: number; readonly limit: number } | null {
    const measures = [
        result.weighted === undefined || constraint.field.maxWeightedLength === null
            ? null
            : { count: result.weighted, limit: constraint.field.maxWeightedLength },
        constraint.field.maxLength === null
            ? null
            : { count: result.characters, limit: constraint.field.maxLength },
        result.graphemes === null || constraint.maxGraphemes === null
            ? null
            : { count: result.graphemes, limit: constraint.maxGraphemes },
    ].filter(
        (measure): measure is { count: number; limit: number } =>
            measure !== null && Number.isFinite(measure.limit) && measure.limit > 0
    )
    if (measures.length === 0) return null

    return measures.reduce((strictest, measure) =>
        measure.count / measure.limit > strictest.count / strictest.limit ? measure : strictest
    )
}

function overLimitMeasure(
    text: string,
    constraint: ComposerBodyConstraint
): { readonly count: number; readonly limit: number } | null {
    if (text.trim() === '') return null
    const result = countComposerText(text, constraint)
    if (!result.invalid) return null
    const measure = strictestTextMeasure(result, constraint)
    return measure !== null && measure.count > measure.limit ? measure : null
}

/**
 * The first channel that would refuse this composition for its length, with that channel's
 * own limit (ADR-103 §1: name the channel and say what to do next). Reads only channels
 * whose rules are known, so an unloaded profile never blocks a submit.
 */
export function findContentLimitBreach({
    postTitle,
    postContent,
    targets,
    constraints,
}: {
    readonly postTitle: string
    readonly postContent: string
    readonly targets: readonly ComposerTargetText[]
    readonly constraints: ReadonlyMap<string, ChannelTextConstraint>
}): ContentLimitBreach | null {
    let breach: ContentLimitBreach | null = null
    let worstRatio = 0
    const consider = (
        channelName: string,
        field: 'body' | 'headline',
        measure: { readonly count: number; readonly limit: number } | null
    ) => {
        if (measure === null) return
        const ratio = measure.count / measure.limit
        if (ratio <= worstRatio) return
        worstRatio = ratio
        breach = { channelName, field, count: measure.count, limit: measure.limit }
    }

    for (const target of targets) {
        const constraint = constraints.get(target.channelId)
        if (constraint === undefined) continue
        const body = target.customized ? target.content : postContent
        if (constraint.fields.body !== null) {
            consider(constraint.channelName, 'body', overLimitMeasure(body, constraint.fields.body))
        }
        if (constraint.fields.headline !== null && postTitle.trim() !== '') {
            consider(
                constraint.channelName,
                'headline',
                overLimitMeasure(postTitle, constraint.fields.headline)
            )
        }
    }

    return breach
}

/** A channel's rules refused the text: say what to do about it, never the server's words. */
export function contentRefusedMessage(): string {
    return m.composer_content_refused_message()
}

export function contentLimitMessage(
    breach: Pick<ContentLimitBreach, 'channelName' | 'field' | 'limit'>,
    locale: string
): string {
    const values = { channel: breach.channelName, limit: formatNumber(breach.limit, locale) }
    return breach.field === 'headline'
        ? m.composer_title_too_long_message(values)
        : m.composer_content_too_long_message(values)
}

/**
 * `invalid_content` covers any text a channel's rules reject, including limits this browser
 * has not loaded yet. It is mapped here so Studio never shows the storage sentence behind it.
 */
export function isContentRefusal(error: unknown): boolean {
    return error instanceof ApiError && error.code === 'invalid_content'
}
