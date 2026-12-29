import type { PostdotClient } from '@postdot/client'
import type { GifReference } from '@postdot/core'

import { MobileApiError, unwrap, type TreatyLikeResult } from './api'
import { sameMinute, withPlan, type ChannelPlans } from './channel-plans'
import { isEmptyComposeDraft, type ComposeDraft } from './compose-draft'
import { libraryMediaKey, pickedMediaKey } from './compose-media'
import { withVersion, type ChannelVersions } from './compose-versions'
import { timestampFromCivil, type CivilDateTime } from './dates'

/**
 * The post being written, shared with Studio.
 *
 * The server keeps one new post per person and project, which Studio saves as they type. The
 * phone reads and writes the same one, so a post begun on one is finished on the other. The
 * phone's own copy stays the first to be written: it holds without a network, and it holds the
 * pictures that are not on the server yet.
 */
export interface SharedDraftContent {
    readonly postTitle: string
    readonly postContent: string
    readonly sourceMedia: readonly {
        readonly assetId: string
        readonly accessibilityText?: string
    }[]
    readonly sourceGif?: GifReference
    readonly publicationTargets: readonly {
        readonly id: string
        readonly channelId: string
        readonly content: string
        readonly deliveryMode: 'manual' | 'automatic'
        readonly scheduledAt: string
        readonly thread?: readonly { readonly text: string }[]
        readonly fields?: Readonly<Record<string, unknown>>
    }[]
    readonly publicationTagIds: readonly string[]
    readonly defaultDeliveryMode: 'manual' | 'automatic'
    readonly defaultScheduledAt: string
    readonly customizedTargetIds: readonly string[]
    readonly customizedContentTargetIds: readonly string[]
    readonly activePublicationTabId: string
    readonly activeContentScopeId?: string
    readonly publishNow?: boolean
}

export interface SharedDraft {
    readonly id: string
    readonly revision: number
    readonly content: SharedDraftContent
}

/**
 * What this phone and the server last agreed on, in this phone's own terms, and the pictures it
 * already sent.
 */
export interface SharedDraftBase {
    readonly draft: SharedDraft | null
    /** Thrown away here, while the server could not be told. */
    readonly discarded?: boolean
    readonly uploads: Readonly<Record<string, string>>
}

export const EMPTY_BASE: SharedDraftBase = { draft: null, uploads: {} }

const pad = (part: number) => String(part).padStart(2, '0')

function writeCivil(civil: CivilDateTime): string {
    return `${civil.year}-${pad(civil.month)}-${pad(civil.day)}T${pad(civil.hour)}:${pad(civil.minute)}`
}

function readCivil(value: string): CivilDateTime | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value)
    if (match === null) return null
    const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
        number,
        number,
        number,
        number,
        number,
    ]
    return { year, month, day, hour, minute }
}

/** The composer as the server keeps it. A picture that is not sent yet is left out. */
export function contentFromDraft(
    draft: ComposeDraft,
    input: {
        /** The time a schedule would open on, for a post meant to go out at once. */
        readonly civil: CivilDateTime
        readonly automatic: ReadonlySet<string>
        readonly assetOf: (uri: string) => string | undefined
        /** The names the targets already have on the server, by channel. */
        readonly targetIds?: ReadonlyMap<string, string>
    }
): SharedDraftContent {
    const alt = (text: string | undefined) =>
        text === undefined || text.trim() === '' ? {} : { accessibilityText: text.trim() }
    const media = new Map(
        [
            ...draft.media.map(file => {
                const assetId = input.assetOf(file.uri)
                return [
                    pickedMediaKey(file.uri),
                    assetId === undefined ? null : { assetId, ...alt(file.accessibilityText) },
                ] as const
            }),
            ...(draft.libraryMedia ?? []).map(
                item =>
                    [
                        libraryMediaKey(item.assetId),
                        { assetId: item.assetId, ...alt(item.accessibilityText) },
                    ] as const
            ),
        ].flatMap(([key, value]) => (value === null ? [] : [[key, value] as const]))
    )
    const order = [...new Set([...(draft.mediaOrder ?? []), ...media.keys()])]
    const shared = writeCivil(draft.civil ?? input.civil)
    const byHand = draft.byHand === true
    const targets = draft.channelIds.map(channelId => {
        const plan = draft.plans?.[channelId]
        const version = draft.versions?.[channelId]
        const own = plan?.civil
        return {
            customizedPlan: plan !== undefined,
            customizedText: version?.text != null,
            target: {
                id: input.targetIds?.get(channelId) ?? `phone-${channelId}`,
                channelId,
                // Empty follows the post: a copy of its text would stay behind when Studio edits it.
                content: version?.text ?? '',
                deliveryMode: input.automatic.has(channelId)
                    ? (plan?.delivery ?? (byHand ? 'manual' : 'automatic'))
                    : ('manual' as const),
                scheduledAt: own == null ? shared : writeCivil(own),
                ...(version === undefined || version.thread.length === 0
                    ? {}
                    : { thread: version.thread.map(text => ({ text })) }),
                ...(version?.fields === undefined ? {} : { fields: version.fields }),
            },
        }
    })
    return {
        postTitle: draft.title,
        postContent: draft.text,
        sourceMedia: order.flatMap(key => media.get(key) ?? []),
        ...(draft.gif == null ? {} : { sourceGif: draft.gif }),
        publicationTargets: targets.map(({ target }) => target),
        publicationTagIds: [...(draft.tagIds ?? [])],
        defaultDeliveryMode: byHand ? 'manual' : 'automatic',
        defaultScheduledAt: shared,
        customizedTargetIds: targets.flatMap(({ customizedPlan, target }) =>
            customizedPlan ? [target.id] : []
        ),
        customizedContentTargetIds: targets.flatMap(({ customizedText, target }) =>
            customizedText ? [target.id] : []
        ),
        activePublicationTabId: targets[0]?.target.id ?? '',
        ...(draft.mode === 'now' ? { publishNow: true } : {}),
    }
}

/** The composer on what the server keeps. A time that has passed is not proposed again. */
export function draftFromContent(
    content: SharedDraftContent,
    input: {
        readonly timeZone: string
        readonly now: number
        readonly automatic: ReadonlySet<string>
    }
): ComposeDraft {
    const ahead = (value: string): { civil: CivilDateTime; at: number } | null => {
        const civil = readCivil(value)
        const at = civil === null ? null : timestampFromCivil(civil, input.timeZone)
        return civil === null || typeof at !== 'number' || at <= input.now ? null : { civil, at }
    }
    const shared = ahead(content.defaultScheduledAt)
    const targets = content.publicationTargets.filter(({ channelId }) => channelId !== '')
    const automatic = targets.filter(({ channelId }) => input.automatic.has(channelId))
    const byHand =
        automatic.length > 0 && automatic.every(({ deliveryMode }) => deliveryMode === 'manual')
    const customText = new Set(content.customizedContentTargetIds)
    const versions = targets.reduce<ChannelVersions>(
        (all, target) =>
            withVersion(all, target.channelId, {
                text: customText.has(target.id) ? target.content : null,
                thread: (target.thread ?? []).map(({ text }) => text),
                ...(target.fields === undefined ? {} : { fields: target.fields }),
            }),
        {}
    )
    const plans = targets.reduce<ChannelPlans>((all, target) => {
        const own = ahead(target.scheduledAt)
        return withPlan(all, target.channelId, {
            civil:
                own === null || shared === null || sameMinute(own.at, shared.at)
                    ? undefined
                    : own.civil,
            delivery:
                input.automatic.has(target.channelId) && !byHand && target.deliveryMode === 'manual'
                    ? 'manual'
                    : undefined,
        })
    }, {})
    return {
        title: content.postTitle,
        showTitle: content.postTitle !== '',
        text: content.postContent,
        channelIds: [...new Set(targets.map(({ channelId }) => channelId))],
        versions,
        tagIds: content.publicationTagIds,
        mode: shared === null || content.publishNow === true ? 'now' : 'later',
        civil: shared?.civil ?? null,
        plans,
        byHand,
        media: [],
        gif: content.sourceGif ?? null,
        libraryMedia: content.sourceMedia.map(({ assetId, accessibilityText }) => ({
            assetId,
            fileName: assetId,
            ...(accessibilityText === undefined ? {} : { accessibilityText }),
        })),
        mediaOrder: content.sourceMedia.map(({ assetId }) => libraryMediaKey(assetId)),
    }
}

function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
    if (typeof value === 'object' && value !== null)
        return `{${Object.entries(value)
            .filter(([, item]) => item !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
            .join(',')}}`
    return JSON.stringify(value) ?? 'null'
}

/** Whether two versions of the post say the same, whatever tab was open and how targets are named. */
export function sameContent(a: SharedDraftContent, b: SharedDraftContent): boolean {
    const essence = (content: SharedDraftContent) => {
        const customText = new Set(content.customizedContentTargetIds)
        return canonical({
            title: content.postTitle.trim(),
            text: content.postContent.trim(),
            media: content.sourceMedia.map(({ assetId, accessibilityText }) => [
                assetId,
                accessibilityText?.trim() ?? '',
            ]),
            gif: content.sourceGif?.id ?? null,
            tags: [...content.publicationTagIds].sort(),
            now: content.publishNow === true,
            // What a post published at once would open a schedule on is nobody's choice.
            at: content.publishNow === true ? null : content.defaultScheduledAt,
            targets: content.publicationTargets
                .filter(({ channelId }) => channelId !== '')
                .map(target => ({
                    channelId: target.channelId,
                    text: customText.has(target.id) ? target.content.trim() : null,
                    delivery: target.deliveryMode,
                    at: content.publishNow === true ? null : target.scheduledAt,
                    thread: (target.thread ?? []).map(({ text }) => text),
                    fields: target.fields ?? {},
                }))
                .sort((x, y) => (x.channelId < y.channelId ? -1 : 1)),
        })
    }
    return essence(a) === essence(b)
}

export type DraftResolution =
    /** Go on with what this phone holds. */
    | 'local'
    /** Show what the server holds. */
    | 'remote'
    /** The post was published or thrown away elsewhere: start empty. */
    | 'gone'
    /** Thrown away here while the server could not be told: tell it now. */
    | 'discard'
    /** Both changed. Only the person can choose. */
    | 'ask'

/** Which version of the post to go on with, from what each side holds and last agreed on. */
export function resolveDrafts(input: {
    readonly local: SharedDraftContent | null
    /** Something the server cannot hold yet, such as a picture still on the phone. */
    readonly localOnly: boolean
    readonly base: SharedDraftBase
    readonly remote: SharedDraft | null
}): DraftResolution {
    const { base, local, localOnly, remote } = input
    const agreed = base.draft
    const remoteMoved =
        remote !== null &&
        (agreed === null || remote.id !== agreed.id || remote.revision !== agreed.revision)
    if (remote !== null && base.discarded === true && !remoteMoved) return 'discard'
    if (local === null) return remote === null ? 'local' : 'remote'
    const localMoved = localOnly || agreed === null || !sameContent(local, agreed.content)
    if (remote === null) return agreed !== null && !localMoved ? 'gone' : 'local'
    if (!remoteMoved) return 'local'
    if (!localMoved) return 'remote'
    return !localOnly && sameContent(local, remote.content) ? 'local' : 'ask'
}

/** The draft worth keeping on the server, or null when nothing is written. */
export function sharedContentOf(
    draft: ComposeDraft,
    input: Parameters<typeof contentFromDraft>[1]
): SharedDraftContent | null {
    return isEmptyComposeDraft(draft) ? null : contentFromDraft(draft, input)
}

/** The draft a submission may consume after pending sync work finishes. */
export function draftForCreation(
    submitted: ComposeDraft,
    current: ComposeDraft,
    known: SharedDraft | null,
    conflicting: boolean
) {
    // A server read may have replaced the post while the phone was uploading media.
    if (submitted !== current && canonical(submitted) !== canonical(current))
        throw new Error('The draft changed during submission')
    return known === null || conflicting
        ? undefined
        : { expectedRevision: known.revision, expectedDraftId: known.id }
}

export function isDraftConflict(error: unknown): boolean {
    return error instanceof MobileApiError && error.code === 'write_conflict'
}

interface DraftRoute {
    get(): Promise<TreatyLikeResult<{ readonly draft: SharedDraft | null }>>
    put(input: object): Promise<TreatyLikeResult<{ readonly draft: SharedDraft }>>
    delete(input: undefined, options: object): Promise<TreatyLikeResult<unknown>>
}

function route(client: PostdotClient, projectId: string): DraftRoute {
    // The client's types leave this route out; Studio uses it under the same name.
    return (client.api.projects({ projectId }) as unknown as Record<string, DraftRoute>)[
        'publication-composer-draft'
    ]!
}

export async function readSharedDraft(
    client: PostdotClient,
    projectId: string
): Promise<SharedDraft | null> {
    return unwrap(await route(client, projectId).get()).draft
}

export async function writeSharedDraft(
    client: PostdotClient,
    projectId: string,
    content: SharedDraftContent,
    known: SharedDraft | null
): Promise<SharedDraft> {
    return unwrap(
        await route(client, projectId).put({
            content,
            expectedRevision: known?.revision ?? 0,
            ...(known === null ? {} : { expectedDraftId: known.id }),
        })
    ).draft
}

export async function removeSharedDraft(
    client: PostdotClient,
    projectId: string,
    known: SharedDraft
): Promise<void> {
    unwrap(
        await route(client, projectId).delete(undefined, {
            query: { expectedRevision: known.revision, expectedDraftId: known.id },
        })
    )
}

export function parseBase(raw: string | null): SharedDraftBase {
    if (raw === null) return EMPTY_BASE
    try {
        const value = JSON.parse(raw) as Partial<SharedDraftBase> | null
        if (value === null || typeof value !== 'object') return EMPTY_BASE
        const { draft, uploads, discarded } = value
        const usable =
            draft != null &&
            typeof draft.id === 'string' &&
            typeof draft.revision === 'number' &&
            Array.isArray(draft.content?.publicationTargets)
        return {
            draft: usable ? draft : null,
            uploads: Object.fromEntries(
                Object.entries(uploads ?? {}).filter(([, id]) => typeof id === 'string')
            ),
            ...(discarded === true && usable ? { discarded: true } : {}),
        }
    } catch {
        return EMPTY_BASE
    }
}
