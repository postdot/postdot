import type {
    PostdotClient,
    PublicationApprovalRequest,
    PublicationEditorState,
    PublicationRemoteRemoval,
    SourcePost,
} from '@postdot/client'
import { publishedLinkDecision, type RemoteEditContent } from '@postdot/core'

import { MobileApiError, parseApiError, restorePost, restorePublications } from './api'
import type { MobileLocale } from './i18n'
import { studioKey, type StudioMessageKey, type StudioMessageParams } from './studio-messages'

/**
 * Post and publication actions added for Studio parity. Each route path, HTTP
 * method and body matches `apps/api/src/modules/projects/*-routes.ts`.
 */

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

function read<T>({ data, error, status }: Answer<T>): T {
    if (error !== null || data === null) throw parseApiError(status, error)
    return data
}

function readOptions(signal: AbortSignal | undefined) {
    return signal === undefined ? {} : { fetch: { signal } }
}

async function withSignal<T>(signal: AbortSignal | undefined, load: () => Promise<T>): Promise<T> {
    try {
        return await load()
    } catch (caught) {
        if (signal !== undefined && signal.aborted) {
            const abort = new Error('request canceled')
            abort.name = 'AbortError'
            throw abort
        }
        throw caught
    }
}

export type RemoteEditField = keyof RemoteEditContent

export interface PublicationPlatformEditDetails {
    readonly fields: readonly RemoteEditField[]
    readonly content: RemoteEditContent
    readonly maxTextLength?: number
    readonly notice?: 'poll_votes' | 'caption' | 'one_edit'
    readonly revision: string | null
    readonly externalId: string
}

export type PublicationPlatformEditOutcome =
    | { readonly state: 'updated' }
    | {
          readonly state: 'failed' | 'uncertain'
          readonly code: string
          readonly message: string
      }

export interface PublicationPlatformPinDetails {
    readonly pinned: boolean
    readonly revision: string | null
    readonly externalId: string | null
    readonly reason: string | null
    readonly replacesPrevious: boolean
}

export type PublicationPlatformPinOutcome =
    | { readonly state: 'updated'; readonly pinned: boolean }
    | {
          readonly state: 'failed' | 'uncertain'
          readonly code: string
          readonly message: string
          readonly pinned?: boolean
      }

export type UncertainPlatformActionKind =
    | 'edit'
    | 'pin'
    | 'like'
    | 'repost'
    | 'remove'
    | 'comment'
    | 'reply'
    | 'quote'

export interface UncertainPlatformAction {
    readonly action: UncertainPlatformActionKind
    readonly id: string
    readonly text: string | null
    readonly requestedActive: boolean | null
}

export interface PublicationReviewLink {
    readonly id: string
    readonly projectId: string
    readonly publicationId: string
    readonly requestId: string | null
    readonly reviewerName: string
    readonly reviewerEmail: string | null
    readonly expiresAt: number
    readonly draftRevision: number
    readonly state: 'active' | 'decided' | 'revoked' | 'expired'
    readonly decision: 'approved' | 'changes_requested' | null
    readonly comment: string | null
    readonly decidedAt: number | null
    readonly revokedAt: number | null
    readonly createdAt: number
}

export interface CreatedPublicationReviewLink {
    readonly link: PublicationReviewLink
    readonly token: string
    readonly path: string
    readonly url: string
}

export interface ReconcileAmbiguousInput {
    readonly resolution: 'published' | 'failed'
    readonly threadMessagePosition?: number
    readonly externalCid?: string
    readonly externalId?: string
    readonly externalUrl?: string
    readonly errorMessage?: string
}

export interface MovePublicationInput {
    readonly targetChannelId: string
    readonly deliveryMode: 'manual' | 'automatic'
    readonly expectedPublicationUpdatedAt: number
    readonly expectedDraftRevision: number
    readonly expectedSourceRevision: number
    readonly expectedTargetRevisionId: string | null
    readonly expectedScheduledAt: number | null
    readonly expectedTargetProfileVersionId: string
    readonly cadenceConfirmation?: string
}

interface PostActionRoutes {
    (args: { readonly postId: string }): {
        readonly duplicate: {
            post(body?: { readonly locale?: MobileLocale }): Promise<
                Answer<{
                    readonly post: SourcePost
                    readonly publications: readonly { id: string }[]
                }>
            >
        }
        readonly cancel: {
            post(body?: {
                readonly expectedPublicationIds?: readonly string[]
            }): Promise<Answer<{ readonly publications: readonly { readonly id: string }[] }>>
        }
    }
}

interface PublicationActionRoutes {
    (args: { readonly publicationId: string }): {
        delete(): Promise<Answer<{ readonly deleted: true; readonly postDeleted: boolean }>>
        readonly duplicate: {
            post(body?: {
                readonly locale?: MobileLocale
            }): Promise<Answer<{ readonly post: SourcePost; readonly publication: { id: string } }>>
        }
        readonly 'edit-remote': {
            get(args?: {
                readonly fetch?: { readonly signal?: AbortSignal }
            }): Promise<Answer<PublicationPlatformEditDetails>>
            post(body: {
                readonly requestId: string
                readonly expectedExternalId: string
                readonly expectedRevision: string | null
                readonly content: RemoteEditContent
            }): Promise<Answer<PublicationPlatformEditOutcome>>
        }
        readonly 'remove-remote': {
            post(body?: { readonly expectedExternalId?: string }): Promise<
                Answer<{
                    readonly remoteRemoval: PublicationRemoteRemoval
                    readonly alreadyGone: boolean
                }>
            >
        }
        readonly 'pin-remote': {
            get(args?: {
                readonly query?: { readonly refresh?: 'true' }
                readonly fetch?: { readonly signal?: AbortSignal }
            }): Promise<Answer<PublicationPlatformPinDetails>>
            post(body: {
                readonly requestId: string
                readonly expectedExternalId: string
                readonly expectedRevision: string | null
                readonly pinned: boolean
            }): Promise<Answer<PublicationPlatformPinOutcome>>
        }
        readonly 'platform-review': {
            get(args?: {
                readonly fetch?: { readonly signal?: AbortSignal }
            }): Promise<Answer<{ readonly actions: readonly UncertainPlatformAction[] }>>
            post(body: {
                readonly action: UncertainPlatformActionKind
                readonly attemptId: string
                readonly observed: 'done' | 'not_done'
                readonly externalId?: string
                readonly externalUrl?: string
            }): Promise<Answer<{ readonly resolved: true }>>
        }
        readonly reconcile: {
            post(body: ReconcileAmbiguousInput): Promise<Answer<{ readonly publication: unknown }>>
        }
        readonly 'review-links': {
            get(args?: {
                readonly fetch?: { readonly signal?: AbortSignal }
            }): Promise<Answer<{ readonly links: readonly PublicationReviewLink[] }>>
            post(body: {
                readonly requestId?: string | null
                readonly reviewerName: string
                readonly reviewerEmail?: string | null
                readonly expiresInDays: 1 | 7 | 30
            }): Promise<Answer<CreatedPublicationReviewLink>>
            (args: { readonly reviewLinkId: string }): {
                delete(): Promise<Answer<{ readonly link: PublicationReviewLink }>>
            }
        }
        readonly 'approval-request': {
            post(body: {
                readonly expectedDraftRevision: number
                readonly proposedScheduledAt: number
            }): Promise<Answer<{ readonly request: PublicationApprovalRequest }>>
        }
        readonly move: {
            post(
                body: MovePublicationInput
            ): Promise<Answer<{ readonly editor: PublicationEditorState }>>
        }
    }
}

const postsOf = (client: PostdotClient, projectId: string) =>
    client.api.projects({ projectId }).posts as unknown as PostActionRoutes

const publicationsOf = (client: PostdotClient, projectId: string) =>
    client.api.projects({ projectId }).publications as unknown as PublicationActionRoutes

/** Create a new draft post copied from an existing post's active channels. */
export async function duplicatePost(
    client: PostdotClient,
    projectId: string,
    postId: string,
    locale?: MobileLocale
) {
    return read(
        await postsOf(
            client,
            projectId
        )({ postId }).duplicate.post(locale === undefined ? {} : { locale })
    )
}

/** Cancel every scheduled channel of a post in one transaction. */
export async function cancelPost(
    client: PostdotClient,
    projectId: string,
    postId: string,
    expectedPublicationIds?: readonly string[]
) {
    return read(
        await postsOf(
            client,
            projectId
        )({ postId }).cancel.post(
            expectedPublicationIds === undefined ? {} : { expectedPublicationIds }
        )
    )
}

/** Create an independent copy of one draft publication. */
export async function duplicateDraftPublication(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    locale?: MobileLocale
) {
    return read(
        await publicationsOf(
            client,
            projectId
        )({ publicationId }).duplicate.post(locale === undefined ? {} : { locale })
    )
}

/** Permanently delete one draft publication. */
export async function deleteDraftPublication(
    client: PostdotClient,
    projectId: string,
    publicationId: string
) {
    return read(await publicationsOf(client, projectId)({ publicationId }).delete())
}

/** Read editable fields, limits and revision for a live published post. */
export async function getPublicationPlatformEdit(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    signal?: AbortSignal
): Promise<PublicationPlatformEditDetails> {
    return withSignal(signal, async () =>
        read(
            await publicationsOf(
                client,
                projectId
            )({ publicationId })['edit-remote'].get(readOptions(signal))
        )
    )
}

/** Apply an edit to a published post on its platform. Reuse `requestId` for retries of the same edit. */
export async function editPublicationOnPlatform(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    body: {
        readonly requestId: string
        readonly expectedExternalId: string
        readonly expectedRevision: string | null
        readonly content: RemoteEditContent
    }
): Promise<PublicationPlatformEditOutcome> {
    return read(
        await publicationsOf(client, projectId)({ publicationId })['edit-remote'].post(body)
    )
}

/** Remove, unpublish or retract a published publication from its platform. */
export async function removePublicationFromPlatform(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    expectedExternalId?: string
) {
    return read(
        await publicationsOf(
            client,
            projectId
        )({ publicationId })['remove-remote'].post(
            expectedExternalId === undefined ? {} : { expectedExternalId }
        )
    )
}

/** Read pin state and availability for a published publication. */
export async function getPublicationPlatformPin(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    options: { readonly refresh?: boolean; readonly signal?: AbortSignal } = {}
): Promise<PublicationPlatformPinDetails> {
    return withSignal(options.signal, async () =>
        read(
            await publicationsOf(
                client,
                projectId
            )({ publicationId })['pin-remote'].get({
                ...(options.refresh === true ? { query: { refresh: 'true' as const } } : {}),
                ...readOptions(options.signal),
            })
        )
    )
}

/** Pin or unpin a published post on its platform. */
export async function setPublicationPlatformPin(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    body: {
        readonly requestId: string
        readonly expectedExternalId: string
        readonly expectedRevision: string | null
        readonly pinned: boolean
    }
): Promise<PublicationPlatformPinOutcome> {
    return read(await publicationsOf(client, projectId)({ publicationId })['pin-remote'].post(body))
}

/** List uncertain platform actions waiting for a human check. */
export async function listUncertainPlatformActions(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    signal?: AbortSignal
): Promise<readonly UncertainPlatformAction[]> {
    return withSignal(
        signal,
        async () =>
            read(
                await publicationsOf(
                    client,
                    projectId
                )({ publicationId })['platform-review'].get(readOptions(signal))
            ).actions
    )
}

/** Record whether an uncertain platform action happened on the platform. */
export async function resolveUncertainPlatformAction(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    body: {
        readonly action: UncertainPlatformActionKind
        readonly attemptId: string
        readonly observed: 'done' | 'not_done'
        readonly externalId?: string
        readonly externalUrl?: string
    }
): Promise<void> {
    if (body.action === 'quote' && body.observed === 'done' && body.externalUrl !== undefined) {
        const link = publishedLinkDecision(body.externalUrl)
        if (link.kind === 'refuse') throw new MobileApiError(0, 'invalid_published_url', '')
        read(
            await publicationsOf(
                client,
                projectId
            )({ publicationId })['platform-review'].post({
                ...body,
                ...(link.externalUrl === undefined
                    ? { externalUrl: undefined }
                    : { externalUrl: link.externalUrl }),
            })
        )
        return
    }
    read(await publicationsOf(client, projectId)({ publicationId })['platform-review'].post(body))
}

/** Reconcile an ambiguous delivery outcome as published or failed. */
export async function reconcileAmbiguousPublication(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    input: ReconcileAmbiguousInput
): Promise<void> {
    if (input.resolution === 'published') {
        const link = publishedLinkDecision(input.externalUrl)
        if (link.kind === 'refuse') throw new MobileApiError(0, 'invalid_published_url', '')
        read(
            await publicationsOf(
                client,
                projectId
            )({ publicationId }).reconcile.post({
                ...input,
                ...(link.externalUrl === undefined
                    ? { externalUrl: undefined }
                    : { externalUrl: link.externalUrl }),
            })
        )
        return
    }
    read(await publicationsOf(client, projectId)({ publicationId }).reconcile.post(input))
}

/** List external client review links for one publication. */
export async function listPublicationReviewLinks(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    signal?: AbortSignal
): Promise<readonly PublicationReviewLink[]> {
    return withSignal(
        signal,
        async () =>
            read(
                await publicationsOf(
                    client,
                    projectId
                )({ publicationId })['review-links'].get(readOptions(signal))
            ).links
    )
}

/** Create one external client review link and return its one-time URL. */
export async function createPublicationReviewLink(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    body: {
        readonly requestId?: string | null
        readonly reviewerName: string
        readonly reviewerEmail?: string | null
        readonly expiresInDays: 1 | 7 | 30
    }
): Promise<CreatedPublicationReviewLink> {
    return read(
        await publicationsOf(client, projectId)({ publicationId })['review-links'].post(body)
    )
}

/** Revoke a client review link so it stops opening the post. */
export async function revokePublicationReviewLink(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    reviewLinkId: string
): Promise<PublicationReviewLink> {
    return read(
        await publicationsOf(
            client,
            projectId
        )({ publicationId })
            ['review-links']({
                reviewLinkId,
            })
            .delete()
    ).link
}

/** Submit an unscheduled draft publication for human approval at a proposed time. */
export async function submitPublicationForApproval(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    body: {
        readonly expectedDraftRevision: number
        readonly proposedScheduledAt: number
    }
): Promise<PublicationApprovalRequest> {
    return read(
        await publicationsOf(client, projectId)({ publicationId })['approval-request'].post(body)
    ).request
}

/** Move future work to another active channel without rewriting history. */
export async function movePublication(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    body: MovePublicationInput
): Promise<PublicationEditorState> {
    return read(await publicationsOf(client, projectId)({ publicationId }).move.post(body)).editor
}

/** Resolves a review link address that may be a server-relative path. */
export function resolveShareUrl(url: string, serverUrl: string): string {
    if (/^https?:\/\//i.test(url)) return url
    const base = serverUrl.replace(/\/+$/, '')
    const path = url.startsWith('/') ? url : `/${url}`
    return `${base}${path}`
}

/**
 * Takes a post back from the trash right after it went there. What was scheduled is never
 * rescheduled by itself: it comes back as drafts, where it is seen, rather than cancelled.
 */
export async function undoPostDeletion(
    client: PostdotClient,
    projectId: string,
    postId: string,
    scheduledIds: readonly string[]
): Promise<StudioMessageKey> {
    await restorePost(client, projectId, postId)
    if (scheduledIds.length === 0) return studioKey('post_restore_done')
    await restorePublications(client, projectId, scheduledIds)
    return studioKey('publication_restored')
}

/** The words of the question, with the channels it is about by name. */
export function postDeletionDetail(
    channels: readonly { readonly state: string; readonly channelName: string }[],
    publishedCount: number,
    say: (key: StudioMessageKey, params?: StudioMessageParams) => string
): string {
    const names = channels.filter(({ state }) => stopsWithPost(state)).map(item => item.channelName)
    return [
        say('post_delete_description_default'),
        names.length === 0
            ? ''
            : [
                  say('post_delete_scheduled_label', { count: names.length }),
                  ...names.filter(name => name !== ''),
              ].join('\n'),
        publishedCount === 0 ? '' : say('post_delete_published_stays'),
    ]
        .filter(part => part !== '')
        .join('\n\n')
}

/** What going to the trash cancels, as the server does. */
export const stopsWithPost = (state: string): boolean =>
    state === 'scheduled' || state === 'ready' || state === 'planned'
