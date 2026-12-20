// cspell:words cópia kopie kopia
import {
    DomainInvariantError,
    omitTargetMediaAssets,
    requireNonBlank,
    type ChannelProfileDefinition,
    type Post,
    type Publication,
    type SourceContent,
    type TargetContent,
} from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from '../client'
import type { CreatePostInput, CreatedPost, PublicationEditorState } from '../manual-store'
import { toActor } from './mappers'
import type { ActorRow, PublicationRow } from './rows'

interface AuditEventInsert {
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: number
}

export interface PublicationDraftLifecycleStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadPublication: (
        projectId: string,
        publicationId: string
    ) => Promise<PublicationRow | null>
    readonly getPublicationEditorState: (
        projectId: string,
        publicationId: string,
        subjectId: string
    ) => Promise<PublicationEditorState | null>
    readonly createPost: (input: CreatePostInput) => Promise<CreatedPost | null>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
    readonly prepareDuplicateContent?: (
        profile: ChannelProfileDefinition,
        content: TargetContent
    ) => TargetContent
}

export interface DeleteDraftPublicationInput {
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
}

export interface DuplicateDraftPublicationInput {
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
    /** The requester's locale: the copy marker is written in it (PUB-19). */
    readonly locale?: string
}

export interface DuplicatePostInput {
    readonly projectId: string
    readonly postId: string
    readonly subjectId: string
    /** The requester's locale: the copy marker is written in it (PUB-19). */
    readonly locale?: string
}

export type DuplicatePostResult =
    | {
          readonly kind: 'duplicated'
          readonly post: CreatedPost['post']
          readonly publications: readonly Publication[]
          /** Which original each new publication copies, for data kept outside the post. */
          readonly copiedFrom: readonly {
              readonly sourcePublicationId: string
              readonly publicationId: string
          }[]
      }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'no_channels' }

export type DeleteDraftPublicationResult =
    | {
          readonly kind: 'deleted'
          readonly postDeleted: boolean
      }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'not_draft' }

export type DuplicateDraftPublicationResult =
    | {
          readonly kind: 'duplicated'
          readonly post: CreatedPost['post']
          readonly publication: Publication
      }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'not_draft' }

const duplicateSuffixByLocale: Readonly<Record<string, string>> = {
    en: '(copy)',
    fr: '(copie)',
    es: '(copia)',
    de: '(Kopie)',
    it: '(copia)',
    pt: '(cópia)',
    nl: '(kopie)',
    pl: '(kopia)',
}
const duplicateSuffixPattern = /\s+\((?:copy|copie|copia|Kopie|cópia|kopie|kopia)\)$/

/**
 * The title a duplicate carries (PUB-19): the original title with one localized copy
 * marker, chosen from the requester's locale. Markers already present in any locale are
 * stripped first, so duplicating a copy replaces its marker instead of stacking another.
 * Untitled posts stay untitled. The marker must not push the title past the smallest
 * headline limit of the copied channels (a YouTube title caps at 100): the base trims
 * to fit, and a limit too small for the marker drops the marker instead.
 */
export function duplicateTitle(
    title: string | null | undefined,
    locale?: string,
    maxLength?: number | null
): string | null | undefined {
    if (title === null || title === undefined) return title
    let base = title.trim()
    if (base === '') return title
    while (duplicateSuffixPattern.test(base)) {
        base = base.replace(duplicateSuffixPattern, '').trim()
    }
    if (base === '') return title
    const language = (locale ?? 'en').slice(0, 2).toLowerCase()
    const suffix = duplicateSuffixByLocale[language] ?? '(copy)'
    const marked = `${base} ${suffix}`
    if (maxLength === null || maxLength === undefined || marked.length <= maxLength) {
        return marked
    }
    const budget = maxLength - suffix.length - 1
    if (budget < 1) return base.slice(0, Math.max(0, maxLength))
    return `${base.slice(0, budget).trimEnd()} ${suffix}`
}

/**
 * The title a duplicate of an untitled post carries (PUB-19): posts written
 * for channels without a headline (Mastodon, LinkedIn) have neither a title
 * nor a headline, so there is nothing to mark and every list names the copy
 * by its first line, indistinguishable from the original. The copy's title
 * is that first line with the marker; its content keeps the exact original
 * words, so nothing marked is ever published by accident.
 */
function duplicateFallbackTitle(
    source: SourceContent,
    targets: readonly TargetContent[],
    locale?: string,
    maxLength?: number | null
): string | null {
    const targetTitle = targets.find(
        target => typeof target.title === 'string' && target.title.trim()
    )?.title
    const base: string | null =
        source.headline?.trim() ||
        source.body?.text.split('\n', 1)[0]?.trim() ||
        (typeof targetTitle === 'string' ? targetTitle : null)
    if (base === null || base === '') return null
    return duplicateTitle(base.slice(0, 200), locale, maxLength) ?? null
}

/** The headline length limit one channel profile imposes, when it declares one. */
function headlineMaxLength(profile: ChannelProfileDefinition | undefined): number | null {
    if (profile === undefined) return null
    const limits: number[] = []
    const binding = profile.fieldBindings.find(field => field.semantic === 'headline')
    if (binding === undefined) return null
    const capability = profile.capabilities.textFields.find(field => field.bindingId === binding.id)
    if (capability?.maxLength !== null && capability?.maxLength !== undefined) {
        limits.push(capability.maxLength)
    }
    let node: unknown = profile.contentSchema
    for (const segment of binding.path.split('/').filter(Boolean)) {
        if (typeof node !== 'object' || node === null) break
        const properties = (node as { readonly properties?: Record<string, unknown> }).properties
        node = properties?.[segment]
    }
    const schemaMaxLength =
        typeof node === 'object' && node !== null
            ? (node as { readonly maxLength?: unknown }).maxLength
            : undefined
    if (typeof schemaMaxLength === 'number') limits.push(schemaMaxLength)
    return limits.length === 0 ? null : Math.min(...limits)
}

/** The profile a copy is written against, mirroring copyTarget's own choice. */
function selectedEditorProfile(editor: PublicationEditorState): ChannelProfileDefinition {
    const selected = editor.publication.state === 'draft' ? null : editor.selectedTarget
    return (
        selected && editor.selectedTargetProfile ? editor.selectedTargetProfile : editor.profile
    ).profile
}

/** A source or target headline that was the post title takes the duplicate's title. */
function withDuplicateHeadline<T extends { readonly headline?: string | null }>(
    content: T,
    originalTitle: string | null | undefined,
    title: string | null | undefined
): T {
    if (
        title === undefined ||
        title === null ||
        originalTitle === null ||
        originalTitle === undefined ||
        content.headline !== originalTitle
    ) {
        return content
    }
    return { ...content, headline: title }
}

/** A target title that was the post title takes the duplicate's title. */
function withDuplicateTargetTitle(
    content: TargetContent,
    originalTitle: string | null | undefined,
    title: string | null | undefined
): TargetContent {
    if (
        title === undefined ||
        title === null ||
        originalTitle === null ||
        originalTitle === undefined ||
        content.title !== originalTitle
    ) {
        return content
    }
    return { ...content, title }
}

export function createPublicationDraftLifecycleStore(
    database: DatabaseHandle,
    options: PublicationDraftLifecycleStoreOptions
) {
    const sql = database.sql
    const listExpiredPostVideos = sql.statement<{ assetId: string }, [string, string]>(`
        select distinct m.asset_id as assetId
        from publications p
        join jobs j on j.project_id = p.project_id and j.publication_id = p.id
        join publication_execution_revisions r
          on r.project_id = j.project_id and r.job_id = j.id
        join publication_execution_revision_media m
          on m.project_id = r.project_id and m.execution_revision_id = r.id
        join temporary_video_retention t on t.project_id = m.project_id and t.asset_id = m.asset_id
        where p.project_id = ?1 and p.post_id = ?2 and t.trashed_at is not null
    `)

    const loadPostUtmOptOutStatement = sql.statement<
        { readonly utmOptOut: number },
        [projectId: string, postId: string]
    >(`select utm_opt_out as utmOptOut from posts where project_id = ?1 and id = ?2`)
    const setPostUtmOptOutStatement = sql.statement<
        { changes: number },
        [utmOptOut: number, projectId: string, postId: string]
    >(`update posts set utm_opt_out = ?1 where project_id = ?2 and id = ?3`)

    /**
     * A duplicate is a new post, and a new post starts tracked. Copy the
     * source post's link-tracking opt-out onto it so duplicating an
     * opted-out post never silently re-enables tracking on its links.
     */
    async function preserveUtmOptOutOnDuplicate(
        projectId: string,
        sourcePostId: string,
        newPostId: string
    ): Promise<void> {
        const source = await loadPostUtmOptOutStatement.get(projectId, sourcePostId)
        if (source !== null && source.utmOptOut === 1) {
            await setPostUtmOptOutStatement.run(1, projectId, newPostId)
        }
    }

    function copyTarget(
        editor: PublicationEditorState,
        expired: ReadonlySet<string> = new Set()
    ): TargetContent {
        const selected = editor.publication.state === 'draft' ? null : editor.selectedTarget
        const profile = (
            selected && editor.selectedTargetProfile ? editor.selectedTargetProfile : editor.profile
        ).profile
        const content = omitTargetMediaAssets(
            profile,
            selected?.content ?? editor.draft.content,
            expired
        )
        return options.prepareDuplicateContent
            ? options.prepareDuplicateContent(profile, content)
            : content
    }

    function copySource(
        post: Post,
        expired: ReadonlySet<string>,
        targets: readonly TargetContent[]
    ) {
        const source = post.sourceContent
        const media = source.media.filter(item => !expired.has(item.assetId))
        if (media.length === source.media.length) return source
        if (source.body || media.length > 0) return { ...source, media }
        // The source requires text once its only attachment has expired. Use existing copy.
        const title =
            source.headline ??
            post.title ??
            targets.find(target => typeof target.title === 'string' && target.title.trim())?.title
        return typeof title === 'string' && title.trim()
            ? { ...source, media, body: { format: 'plain_text' as const, text: title } }
            : source
    }
    const deletePublicationStatement = sql.statement<
        { changes: number },
        [projectId: string, publicationId: string]
    >(`
        delete from publications
        where project_id = ?1
          and id = ?2
          and state = 'draft'
    `)
    const countPostPublicationsStatement = sql.statement<
        { count: number },
        [projectId: string, postId: string]
    >(`
        select count(*) as count
        from publications
        where project_id = ?1
          and post_id = ?2
    `)
    const listPostPublicationIdsStatement = sql.statement<
        { readonly id: string },
        [projectId: string, postId: string]
    >(`
        select id
        from publications
        where project_id = ?1
          and post_id = ?2
        order by created_at, id
    `)
    const deletePostStatement = sql.statement<
        { changes: number },
        [projectId: string, postId: string]
    >(`
        delete from posts
        where project_id = ?1
          and id = ?2
    `)
    const listActivePublicationTagIdsStatement = sql.statement<
        { readonly tagId: string },
        [projectId: string, publicationId: string]
    >(`
        select assignments.tag_id as tagId
        from publication_tags as assignments
        inner join project_tags as tags
            on tags.project_id = assignments.project_id
           and tags.id = assignments.tag_id
        where assignments.project_id = ?1
          and assignments.publication_id = ?2
          and tags.state = 'active'
        order by tags.normalized_name, tags.id
    `)

    const deleteDraftPublicationTransaction = defineTransaction(
        database,
        async (input: DeleteDraftPublicationInput): Promise<DeleteDraftPublicationResult> => {
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            if (actorRow === null) return { kind: 'not_found' }

            const currentRow = await options.loadPublication(input.projectId, input.publicationId)
            if (currentRow === null) return { kind: 'not_found' }
            if (currentRow.state !== 'draft') return { kind: 'not_draft' }

            const deleted = await deletePublicationStatement.run(
                input.projectId,
                input.publicationId
            )
            if (deleted.changes < 1) {
                throw new DomainInvariantError(
                    'claim_mismatch',
                    `Could not delete draft publication ${input.publicationId}`
                )
            }

            const remaining = await countPostPublicationsStatement.get(
                input.projectId,
                currentRow.postId
            )
            if (remaining === null) {
                throw new DomainInvariantError(
                    'claim_mismatch',
                    `Could not verify post ${currentRow.postId} after deleting its publication`
                )
            }
            const postDeleted = remaining.count === 0
            if (postDeleted) {
                const deletedPost = await deletePostStatement.run(
                    input.projectId,
                    currentRow.postId
                )
                if (deletedPost.changes < 1) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not delete orphaned post ${currentRow.postId}`
                    )
                }
            }

            const actor = toActor(actorRow)
            const timestamp = options.now()
            await options.insertAuditEvent({
                id: options.createId(),
                projectId: input.projectId,
                actorId: actor.id,
                action: 'publication.deleted',
                entityType: 'publication',
                entityId: input.publicationId,
                metadataJson: JSON.stringify({
                    fromState: currentRow.state,
                    postDeleted,
                }),
                createdAt: timestamp,
            })

            return { kind: 'deleted', postDeleted }
        }
    )

    return {
        /**
         * Starts a new post from an existing one: the same text and, for every channel still
         * active, an unscheduled draft with the content that channel had. The original post and
         * its history are untouched, so a cancelled or published post can be reused safely.
         */
        async duplicatePost(input: DuplicatePostInput): Promise<DuplicatePostResult> {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const postId = requireNonBlank(input.postId, 'postId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                if ((await options.loadActor(projectId, subjectId)) === null)
                    return { kind: 'not_found' }
                const ids = (await listPostPublicationIdsStatement.all(projectId, postId)).map(
                    row => row.id
                )
                if (ids.length === 0) return { kind: 'not_found' }
                const editors: PublicationEditorState[] = []
                for (const id of ids) {
                    const editor = await options.getPublicationEditorState(projectId, id, subjectId)
                    if (editor === null) return { kind: 'not_found' }
                    editors.push(editor)
                }
                const expired = new Set(
                    (await listExpiredPostVideos.all(projectId, postId)).map(row => row.assetId)
                )
                const copies = []
                const sources: { readonly id: string; readonly channelId: string }[] = []
                let titleMaxLength: number | null = null
                for (const editor of editors) {
                    // A moved original lives on as its replacement; copy the destination once.
                    if (editor.movement?.toPublicationId) continue
                    if (editor.channel.state !== 'active') continue
                    const limit = headlineMaxLength(selectedEditorProfile(editor))
                    if (limit !== null) {
                        titleMaxLength =
                            titleMaxLength === null ? limit : Math.min(titleMaxLength, limit)
                    }
                    sources.push({
                        id: editor.publication.id,
                        channelId: editor.publication.channelId,
                    })
                    copies.push({
                        channelId: editor.publication.channelId,
                        // A draft's latest words, otherwise what the channel had (or published).
                        targetContent: copyTarget(editor, expired),
                        deliveryMode: editor.publication.deliveryMode,
                        scheduledAt: null,
                        tagIds: (
                            await listActivePublicationTagIdsStatement.all(
                                projectId,
                                editor.publication.id
                            )
                        ).map(tag => tag.tagId),
                    })
                }
                if (copies.length === 0) return { kind: 'no_channels' }
                const source = editors[0]!.post
                const marked = duplicateTitle(source.title, input.locale, titleMaxLength)
                const title = marked?.trim()
                    ? marked
                    : duplicateFallbackTitle(
                          source.sourceContent,
                          copies.map(copy => copy.targetContent),
                          input.locale,
                          titleMaxLength
                      )
                // When the fallback supplied the title, a headline that was
                // the fallback base takes the marker with it; body text and
                // target bodies never do.
                const originalTitle = marked?.trim()
                    ? source.title
                    : (source.sourceContent.headline ?? source.title)
                for (const copy of copies) {
                    copy.targetContent = withDuplicateTargetTitle(
                        copy.targetContent,
                        originalTitle,
                        title
                    )
                }
                const copiedSource = withDuplicateHeadline(
                    copySource(
                        source,
                        expired,
                        copies.map(copy => copy.targetContent)
                    ),
                    originalTitle,
                    title
                )
                const created = await options.createPost({
                    projectId,
                    subjectId,
                    title,
                    sourceContent: copiedSource,
                    publications: copies,
                })
                if (created === null) return { kind: 'not_found' }
                await preserveUtmOptOutOnDuplicate(projectId, source.id, created.post.id)
                // Each copy has its own channel, so the channel pairs a copy with its original.
                const copiedFrom = created.publications.flatMap(publication => {
                    const source = sources.find(item => item.channelId === publication.channelId)
                    return source === undefined
                        ? []
                        : [{ sourcePublicationId: source.id, publicationId: publication.id }]
                })
                return {
                    kind: 'duplicated',
                    post: created.post,
                    publications: created.publications,
                    copiedFrom,
                }
            }, 'immediate')
        },

        async deleteDraftPublication(
            input: DeleteDraftPublicationInput
        ): Promise<DeleteDraftPublicationResult> {
            return deleteDraftPublicationTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                publicationId: requireNonBlank(input.publicationId, 'publicationId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },

        async duplicateDraftPublication(
            input: DuplicateDraftPublicationInput
        ): Promise<DuplicateDraftPublicationResult> {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const publicationId = requireNonBlank(input.publicationId, 'publicationId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                const editor = await options.getPublicationEditorState(
                    projectId,
                    publicationId,
                    subjectId
                )
                if (editor === null) return { kind: 'not_found' }
                if (editor.publication.state !== 'draft') return { kind: 'not_draft' }
                const tagIds = (
                    await listActivePublicationTagIdsStatement.all(projectId, publicationId)
                ).map(tag => tag.tagId)

                const target = copyTarget(editor)
                const maxLength = headlineMaxLength(selectedEditorProfile(editor))
                const marked = duplicateTitle(editor.post.title, input.locale, maxLength)
                const title = marked?.trim()
                    ? marked
                    : duplicateFallbackTitle(
                          editor.post.sourceContent,
                          [target],
                          input.locale,
                          maxLength
                      )
                const originalTitle = marked?.trim()
                    ? editor.post.title
                    : (editor.post.sourceContent.headline ?? editor.post.title)
                const created = await options.createPost({
                    projectId,
                    subjectId,
                    title,
                    sourceContent: withDuplicateHeadline(
                        editor.post.sourceContent,
                        originalTitle,
                        title
                    ),
                    publications: [
                        {
                            channelId: editor.publication.channelId,
                            targetContent: withDuplicateTargetTitle(target, originalTitle, title),
                            deliveryMode: editor.publication.deliveryMode,
                            scheduledAt: null,
                            tagIds,
                        },
                    ],
                })
                if (created === null) return { kind: 'not_found' }
                await preserveUtmOptOutOnDuplicate(projectId, editor.post.id, created.post.id)

                const publication = created.publications[0]
                if (publication === undefined) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Duplicated post ${created.post.id} has no publication`
                    )
                }

                return { kind: 'duplicated', post: created.post, publication }
            }, 'immediate')
        },
    }
}
