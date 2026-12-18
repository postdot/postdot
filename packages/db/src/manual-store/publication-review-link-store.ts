import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import {
    DomainInvariantError,
    extractTargetMediaReferences,
    publicationReviewLinkState,
    readJsonPointer,
    readPrimaryTargetText,
    requireNonBlank,
    requireTimestamp,
    type Publication,
    type PublicationApprovalRequest,
    type PublicationApprovalReviewLink,
    type PublicationReviewLinkDecision,
    type PublicationReviewLinkState,
} from '@postdot/core'

import type { DatabaseHandle } from '../client'
import type { PublicationEditorState } from '../manual-store'
import type { ProjectMemberApprovalPolicy } from './project-approval-policy'
import type {
    ApprovePublicationRequestInput,
    DecidePublicationApprovalRequestInput,
} from './publication-approval-store'
import type { ActorRow } from './rows'

/**
 * Review links: one post, one external reviewer, one decision.
 *
 * A member who could decide a pending approval request shares a link from it.
 * The reviewer opens it without an account, sees the publication through the
 * same editor state the Studio preview renders, and either approves it or asks
 * for changes with a comment. Only a hash of the token is stored, so a copy of
 * the database cannot be replayed as a working link.
 *
 * A link is usable while it has not expired, was not revoked, has not decided,
 * and its request still waits unchanged. The request's draft revision at
 * creation is the version the reviewer was shown: a post edited afterwards
 * answers that the post changed instead of showing content nobody reviewed.
 */

const reviewLinkTokenPattern = /^[A-Za-z0-9_-]{43}$/
export const reviewLinkCommentLimit = 500
export const reviewLinkExpiryChoices = [1, 7, 30] as const
export const reviewLinkDefaultExpiryDays = 7
export const reviewLinkReviewerNameLimit = 120
export const reviewLinkReviewerEmailLimit = 320

export type ReviewLinkExpiryDays = (typeof reviewLinkExpiryChoices)[number]

export interface CreatePublicationReviewLinkInput {
    readonly projectId: string
    readonly publicationId: string
    readonly requestId: string
    readonly subjectId: string
    readonly reviewerName: string
    readonly reviewerEmail?: string | null
    readonly expiresInDays: ReviewLinkExpiryDays
}

export interface DecidePublicationReviewLinkInput {
    readonly token: string
    readonly decision: PublicationReviewLinkDecision
    /** Required for `changes_requested` and refused for `approved`. */
    readonly comment?: string | null
}

export interface ReviewLinkMedia {
    readonly assetId: string
    readonly representationId: string
    readonly accessibilityText: string | null
    readonly contentType: string | null
    readonly family: string | null
    readonly height: number | null
    readonly width: number | null
}

/** The reviewed post as the destination that waits for a decision renders it. */
export interface ReviewLinkDestination {
    readonly channelName: string
    readonly platform: string | null
    readonly headline: string | null
    readonly body: string
    readonly media: readonly ReviewLinkMedia[]
}

export interface ReviewLinkPageIdentity {
    readonly projectName: string
    readonly timeZone: string
}

/** What the public page may show, and nothing else. */
export type PublicationReviewLinkView =
    | {
          readonly state: 'ready'
          readonly linkId: string
          readonly projectId: string
          readonly reviewerName: string
          readonly project: ReviewLinkPageIdentity
          readonly postTitle: string
          readonly destination: ReviewLinkDestination
          readonly scheduledAt: number
          readonly expiresAt: number
      }
    | {
          readonly state: 'decided'
          readonly linkId: string
          readonly reviewerName: string
          readonly project: ReviewLinkPageIdentity
          readonly decision: PublicationReviewLinkDecision
          readonly comment: string | null
      }
    | {
          readonly state: 'expired' | 'revoked' | 'closed' | 'changed'
          readonly project: ReviewLinkPageIdentity
      }

export interface PublicationReviewLinkStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadApprovalPolicy: (
        projectId: string,
        userId: string
    ) => Promise<ProjectMemberApprovalPolicy>
    readonly loadPublicationEditorState: (
        projectId: string,
        publicationId: string
    ) => Promise<PublicationEditorState | null>
    readonly approvePublicationApprovalRequest: (
        input: ApprovePublicationRequestInput
    ) => Promise<Publication | null>
    readonly rejectPublicationApprovalRequest: (
        input: DecidePublicationApprovalRequestInput
    ) => Promise<PublicationApprovalRequest | null>
    readonly insertAuditEvent: (input: {
        readonly id: string
        readonly projectId: string
        readonly actorId: string
        readonly action: string
        readonly entityType: string
        readonly entityId: string
        readonly metadataJson: string | null
        readonly createdAt: number
    }) => Promise<unknown>
}

interface ReviewLinkDbRow {
    readonly id: string
    readonly projectId: string
    readonly publicationId: string
    readonly requestId: string
    readonly reviewerName: string
    readonly reviewerEmail: string | null
    readonly expiresAt: number
    readonly draftRevision: number
    readonly revokedAt: number | null
    readonly revokedByActorId: string | null
    readonly decidedAt: number | null
    readonly decidedByActorId: string | null
    readonly decision: PublicationReviewLinkDecision | null
    readonly comment: string | null
    readonly createdByActorId: string
    readonly createdAt: number
    readonly updatedAt: number
}

interface ReviewLinkRequestRow {
    readonly id: string
    readonly publicationId: string
    readonly state: PublicationApprovalRequest['state']
    readonly draftRevision: number
    readonly proposedScheduledAt: number
    readonly requestedByActorId: string
}

interface ReviewLinkProjectRow {
    readonly id: string
    readonly name: string
    readonly imageUrl: string | null
    readonly timeZone: string
}

interface ReviewLinkMediaRow {
    readonly assetId: string
    readonly representationId: string
    readonly contentType: string | null
    readonly family: string | null
    readonly height: number | null
    readonly width: number | null
}

const selectReviewLink = `
    select id,
           project_id as projectId,
           publication_id as publicationId,
           request_id as requestId,
           reviewer_name as reviewerName,
           reviewer_email as reviewerEmail,
           expires_at as expiresAt,
           draft_revision as draftRevision,
           revoked_at as revokedAt,
           revoked_by_actor_id as revokedByActorId,
           decided_at as decidedAt,
           decided_by_actor_id as decidedByActorId,
           decision,
           comment,
           created_by_actor_id as createdByActorId,
           created_at as createdAt,
           updated_at as updatedAt
    from publication_approval_review_links
`

export function hashReviewLinkToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
}

/** A token is 32 random bytes in URL-safe base64: 256 bits, 43 characters. */
export function isReviewLinkToken(token: string): boolean {
    return reviewLinkTokenPattern.test(token)
}

function toReviewLink(row: ReviewLinkDbRow): PublicationApprovalReviewLink {
    return {
        id: row.id,
        projectId: row.projectId,
        publicationId: row.publicationId,
        requestId: row.requestId,
        reviewerName: row.reviewerName,
        reviewerEmail: row.reviewerEmail,
        expiresAt: row.expiresAt,
        draftRevision: row.draftRevision,
        revokedAt: row.revokedAt,
        revokedByActorId: row.revokedByActorId,
        decision: row.decision,
        decidedAt: row.decidedAt,
        decidedByActorId: row.decidedByActorId,
        comment: row.comment,
        createdByActorId: row.createdByActorId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

/**
 * The reviewer is an actor so the decision keeps the approval request's own
 * foreign key and the history names a person. That actor carries the link's
 * handle as its subject and can never sign in: people resolve by their own user
 * id, and no user id ever starts with this prefix.
 */
export function reviewLinkActorSubject(linkId: string): string {
    return `review-link:${linkId}`
}

function normalizeReviewerName(value: string): string {
    const name = requireNonBlank(value, 'reviewerName').trim()
    if (name.length > reviewLinkReviewerNameLimit) {
        throw new DomainInvariantError(
            'invalid_input',
            `The reviewer name must be at most ${reviewLinkReviewerNameLimit} characters`
        )
    }
    return name
}

/** Optional and display only: the link never sends mail to it. */
function normalizeReviewerEmail(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    const email = value.trim()
    if (email === '') return null
    if (email.length > reviewLinkReviewerEmailLimit || !email.includes('@')) {
        throw new DomainInvariantError('invalid_input', 'The reviewer email is not an address')
    }
    return email
}

function normalizeComment(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    const comment = value.trim()
    if (comment === '') return null
    if (comment.length > reviewLinkCommentLimit) {
        throw new DomainInvariantError(
            'invalid_input',
            `The comment must be at most ${reviewLinkCommentLimit} characters`
        )
    }
    return comment
}

function normalizeExpiryDays(value: number): ReviewLinkExpiryDays {
    if (!(reviewLinkExpiryChoices as readonly number[]).includes(value)) {
        throw new DomainInvariantError(
            'invalid_input',
            'A review link stays valid for one, seven or thirty days'
        )
    }
    return value as ReviewLinkExpiryDays
}

/** The platform a channel publishes to, derived the way the Studio derives it. */
function platformOf(state: PublicationEditorState): string | null {
    const execution = state.profile.profile.execution
    return execution.kind === 'built_in' ? execution.contractId : null
}

export function createPublicationReviewLinkStore(
    database: DatabaseHandle,
    options: PublicationReviewLinkStoreOptions
) {
    const sql = database.sql
    const loadLinkByHashStatement = sql.statement<ReviewLinkDbRow, [tokenHash: string]>(
        `${selectReviewLink} where token_hash = ?1`
    )
    const loadTokenHashStatement = sql.statement<
        { tokenHash: string },
        [projectId: string, id: string]
    >(
        'select token_hash as tokenHash from publication_approval_review_links where project_id = ?1 and id = ?2'
    )
    const loadLinksForPublicationStatement = sql.statement<
        ReviewLinkDbRow,
        [projectId: string, publicationId: string]
    >(`${selectReviewLink}
        where project_id = ?1
          and publication_id = ?2
        order by created_at desc, id`)
    const loadLinkStatement = sql.statement<ReviewLinkDbRow, [projectId: string, id: string]>(
        `${selectReviewLink} where project_id = ?1 and id = ?2`
    )
    const loadRequestStatement = sql.statement<
        ReviewLinkRequestRow,
        [projectId: string, id: string]
    >(`
        select id,
               publication_id as publicationId,
               state,
               draft_revision as draftRevision,
               proposed_scheduled_at as proposedScheduledAt,
               requested_by_actor_id as requestedByActorId
        from publication_approval_requests
        where project_id = ?1
          and id = ?2
    `)
    const loadDraftRevisionStatement = sql.statement<
        { revision: number },
        [projectId: string, publicationId: string]
    >(`
        select revision
        from publication_working_drafts
        where project_id = ?1
          and publication_id = ?2
    `)
    const loadProjectStatement = sql.statement<ReviewLinkProjectRow, [id: string]>(`
        select id, name, image_url as imageUrl, time_zone as timeZone
        from projects
        where id = ?1
    `)
    const insertLinkStatement = sql.statement<
        { changes: number },
        [
            id: string,
            projectId: string,
            publicationId: string,
            requestId: string,
            reviewerName: string,
            reviewerEmail: string | null,
            tokenHash: string,
            expiresAt: number,
            draftRevision: number,
            createdByActorId: string,
            createdAt: number,
            updatedAt: number,
        ]
    >(`
        insert into publication_approval_review_links (
            id,
            project_id,
            publication_id,
            request_id,
            reviewer_name,
            reviewer_email,
            token_hash,
            expires_at,
            draft_revision,
            created_by_actor_id,
            created_at,
            updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
    `)
    const revokeLinkStatement = sql.statement<
        { changes: number },
        [
            revokedAt: number,
            revokedByActorId: string,
            updatedAt: number,
            projectId: string,
            id: string,
        ]
    >(`
        update publication_approval_review_links
        set revoked_at = ?1,
            revoked_by_actor_id = ?2,
            updated_at = ?3
        where project_id = ?4
          and id = ?5
          and revoked_at is null
          and decision is null
    `)
    const decideLinkStatement = sql.statement<
        { changes: number },
        [
            decision: PublicationReviewLinkDecision,
            comment: string | null,
            decidedByActorId: string,
            decidedAt: number,
            updatedAt: number,
            projectId: string,
            id: string,
        ]
    >(`
        update publication_approval_review_links
        set decision = ?1,
            comment = ?2,
            decided_by_actor_id = ?3,
            decided_at = ?4,
            updated_at = ?5
        where project_id = ?6
          and id = ?7
          and decision is null
          and revoked_at is null
    `)
    const insertReviewerActorStatement = sql.statement<
        { changes: number },
        [id: string, projectId: string, subjectId: string, displayName: string, now: number]
    >(`
        insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
        values (?1, ?2, 'human', ?3, ?4, ?5, ?5)
    `)
    const loadMediaRepresentationStatement = sql.statement<
        ReviewLinkMediaRow,
        [projectId: string, assetId: string]
    >(`
        select representations.id as representationId,
               representations.asset_id as assetId,
               representations.detected_content_type as contentType,
               representations.family,
               representations.height,
               representations.width
        from media_representations as representations
        inner join media_assets
            on media_assets.project_id = representations.project_id
           and media_assets.id = representations.asset_id
        where representations.project_id = ?1
          and representations.asset_id = ?2
          and representations.state = 'ready'
          and media_assets.state <> 'deleted'
          and media_assets.archived_at is null
        order by case when representations.kind = 'original' then 0 else 1 end,
                 representations.created_at,
                 representations.id
        limit 1
    `)

    function constantTimeEqual(left: string, right: string): boolean {
        const leftBytes = Buffer.from(left, 'utf8')
        const rightBytes = Buffer.from(right, 'utf8')
        if (leftBytes.byteLength !== rightBytes.byteLength) return false
        return timingSafeEqual(leftBytes, rightBytes)
    }

    async function loadLinkByToken(token: string): Promise<ReviewLinkDbRow | null> {
        if (!isReviewLinkToken(token)) return null
        const tokenHash = hashReviewLinkToken(token)
        const row = await loadLinkByHashStatement.get(tokenHash)
        if (row === null) return null
        // The index found the row by its hash; the comparison stays constant time
        // so no later change can leak the stored value through timing.
        const stored = await loadTokenHashStatement.get(row.projectId, row.id)
        if (stored === null || !constantTimeEqual(stored.tokenHash, tokenHash)) return null
        return row
    }

    async function projectIdentity(projectId: string): Promise<ReviewLinkPageIdentity | null> {
        const project = await loadProjectStatement.get(projectId)
        if (project === null) return null
        return {
            projectName: project.name,
            timeZone: project.timeZone,
        }
    }

    async function loadMedia(
        projectId: string,
        state: PublicationEditorState
    ): Promise<readonly ReviewLinkMedia[]> {
        const references = extractTargetMediaReferences(state.profile.profile, state.draft.content)
        const media: ReviewLinkMedia[] = []
        for (const reference of references) {
            const representation = await loadMediaRepresentationStatement.get(
                projectId,
                reference.assetId
            )
            if (representation === null) continue
            media.push({
                assetId: representation.assetId,
                representationId: representation.representationId,
                accessibilityText: reference.accessibilityText,
                contentType: representation.contentType,
                family: representation.family,
                height: representation.height,
                width: representation.width,
            })
        }
        return media
    }

    /** The destination's own headline, read through the profile's declared binding. */
    function readHeadline(state: PublicationEditorState): string | null {
        const binding = state.profile.profile.fieldBindings.find(
            field => field.semantic === 'headline'
        )
        if (binding === undefined) return null
        const value = readJsonPointer(state.draft.content, binding.path)
        return typeof value === 'string' && value.trim() !== '' ? value : null
    }

    /** The post's own source text, for a destination that carries no own version. */
    function readPostBody(state: PublicationEditorState): string | null {
        const text = state.post.sourceContent.body?.text
        return text !== undefined && text.trim() !== '' ? text : null
    }

    /** The named reviewer as an actor, reused when a decision is retried. */
    async function ensureReviewerActor(row: ReviewLinkDbRow, now: number): Promise<string> {
        const subjectId = reviewLinkActorSubject(row.id)
        const existing = await options.loadActor(row.projectId, subjectId)
        if (existing !== null) return existing.id
        const id = options.createId()
        await insertReviewerActorStatement.run(id, row.projectId, subjectId, row.reviewerName, now)
        return id
    }

    return {
        /** A link is only ever created against a request that is still waiting. */
        async createPublicationReviewLink(input: CreatePublicationReviewLinkInput): Promise<{
            readonly link: PublicationApprovalReviewLink
            readonly token: string
        } | null> {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const publicationId = requireNonBlank(input.publicationId, 'publicationId')
                const requestId = requireNonBlank(input.requestId, 'requestId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                const actor = await options.loadActor(projectId, subjectId)
                if (actor === null) return null
                const request = await loadRequestStatement.get(projectId, requestId)
                if (
                    request === null ||
                    request.publicationId !== publicationId ||
                    request.state !== 'pending'
                ) {
                    return null
                }
                // A link delegates the request's decision, and whoever creates it
                // holds the token, so only a member who could decide the request
                // may create one. The decision itself lands as the reviewer actor,
                // which no policy check would ever refuse: the submitter could
                // approve their own post, and a member without approval rights
                // could mint an approval the project refused them.
                if (request.requestedByActorId === actor.id) {
                    throw new DomainInvariantError(
                        'self_approval_forbidden',
                        'The member who submitted an approval request cannot share it for a decision'
                    )
                }
                const policy = await options.loadApprovalPolicy(projectId, subjectId)
                if (!policy.canApprove) {
                    throw new DomainInvariantError(
                        'approval_not_allowed',
                        'Your project membership does not include approval rights'
                    )
                }
                const createdAt = requireTimestamp(options.now(), 'now')
                const expiresInDays = normalizeExpiryDays(input.expiresInDays)
                const id = requireNonBlank(options.createId(), 'review link id')
                const token = randomBytes(32).toString('base64url')
                const expiresAt = createdAt + expiresInDays * 24 * 60 * 60 * 1_000
                await insertLinkStatement.run(
                    id,
                    projectId,
                    publicationId,
                    requestId,
                    normalizeReviewerName(input.reviewerName),
                    normalizeReviewerEmail(input.reviewerEmail),
                    hashReviewLinkToken(token),
                    expiresAt,
                    request.draftRevision,
                    actor.id,
                    createdAt,
                    createdAt
                )
                const row = await loadLinkStatement.get(projectId, id)
                if (row === null) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not load review link ${id} after creation`
                    )
                }
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId,
                    actorId: actor.id,
                    action: 'publication.review_link_created',
                    entityType: 'publication',
                    entityId: publicationId,
                    metadataJson: JSON.stringify({
                        reviewLinkId: id,
                        requestId,
                        reviewerName: row.reviewerName,
                        expiresAt,
                    }),
                    createdAt,
                })
                return { link: toReviewLink(row), token }
            }, 'immediate')
        },

        async listPublicationReviewLinks(
            projectId: string,
            publicationId: string,
            subjectId: string
        ): Promise<readonly PublicationApprovalReviewLink[] | null> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                if ((await options.loadActor(normalizedProjectId, subjectId)) === null) return null
                const rows = await loadLinksForPublicationStatement.all(
                    normalizedProjectId,
                    requireNonBlank(publicationId, 'publicationId')
                )
                return rows.map(toReviewLink)
            }, 'deferred')
        },

        async revokePublicationReviewLink(input: {
            readonly projectId: string
            readonly publicationId: string
            readonly reviewLinkId: string
            readonly subjectId: string
        }): Promise<PublicationApprovalReviewLink | null> {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const reviewLinkId = requireNonBlank(input.reviewLinkId, 'reviewLinkId')
                const actor = await options.loadActor(projectId, input.subjectId)
                if (actor === null) return null
                const row = await loadLinkStatement.get(projectId, reviewLinkId)
                if (row === null || row.publicationId !== input.publicationId) return null
                const revokedAt = requireTimestamp(options.now(), 'now')
                const result = await revokeLinkStatement.run(
                    revokedAt,
                    actor.id,
                    revokedAt,
                    projectId,
                    reviewLinkId
                )
                if (result.changes !== 1) {
                    throw new DomainInvariantError(
                        'invalid_transition',
                        'Only a link that is still waiting can be revoked'
                    )
                }
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId,
                    actorId: actor.id,
                    action: 'publication.review_link_revoked',
                    entityType: 'publication',
                    entityId: row.publicationId,
                    metadataJson: JSON.stringify({
                        reviewLinkId,
                        reviewerName: row.reviewerName,
                    }),
                    createdAt: revokedAt,
                })
                return {
                    ...toReviewLink(row),
                    revokedAt,
                    revokedByActorId: actor.id,
                    updatedAt: revokedAt,
                }
            }, 'immediate')
        },

        /**
         * What the public page may show for one token: the publication its request
         * is about, or the reason the link no longer leads anywhere.
         */
        async loadPublicationReviewLinkView(
            token: string
        ): Promise<PublicationReviewLinkView | null> {
            const row = await loadLinkByToken(token)
            if (row === null) return null
            const project = await projectIdentity(row.projectId)
            if (project === null) return null
            const now = requireTimestamp(options.now(), 'now')
            const state: PublicationReviewLinkState = publicationReviewLinkState(
                toReviewLink(row),
                now
            )
            if (state === 'revoked') return { state: 'revoked', project }
            if (state === 'decided') {
                return {
                    state: 'decided',
                    linkId: row.id,
                    reviewerName: row.reviewerName,
                    project,
                    decision: row.decision!,
                    comment: row.comment,
                }
            }
            if (state === 'expired') return { state: 'expired', project }
            const request = await loadRequestStatement.get(row.projectId, row.requestId)
            if (request === null) return { state: 'closed', project }
            const draft = await loadDraftRevisionStatement.get(row.projectId, row.publicationId)
            // An edit moves the draft the reviewer was shown, and supersedes the
            // request with it. The reviewer is told the post changed rather than
            // that the review quietly ended.
            if (
                draft === null ||
                draft.revision !== row.draftRevision ||
                request.draftRevision !== row.draftRevision
            ) {
                return { state: 'changed', project }
            }
            if (request.state !== 'pending') return { state: 'closed', project }
            // The planned time passed, so nobody can schedule from this link.
            if (request.proposedScheduledAt <= now) return { state: 'closed', project }
            const editor = await options.loadPublicationEditorState(
                row.projectId,
                row.publicationId
            )
            if (editor === null) return { state: 'closed', project }
            const body =
                readPrimaryTargetText(editor.profile.profile, editor.draft.content) ??
                readPostBody(editor) ??
                ''
            return {
                state: 'ready',
                linkId: row.id,
                projectId: row.projectId,
                reviewerName: row.reviewerName,
                project,
                postTitle: editor.post.title ?? '',
                destination: {
                    channelName: editor.channel.name,
                    platform: platformOf(editor),
                    headline: readHeadline(editor),
                    body,
                    media: await loadMedia(row.projectId, editor),
                },
                scheduledAt: request.proposedScheduledAt,
                expiresAt: row.expiresAt,
            }
        },

        /**
         * Records the reviewer's decision once. It lands on the approval request as
         * a member decision would: the publication is scheduled, or it returns to
         * its author with the comment.
         */
        async decidePublicationReviewLink(
            input: DecidePublicationReviewLinkInput
        ): Promise<PublicationReviewLinkDecision | null> {
            return database.sql.transaction(async () => {
                const row = await loadLinkByToken(input.token)
                if (row === null) return null
                const now = requireTimestamp(options.now(), 'now')
                if (publicationReviewLinkState(toReviewLink(row), now) !== 'active') return null
                const request = await loadRequestStatement.get(row.projectId, row.requestId)
                const draft = await loadDraftRevisionStatement.get(row.projectId, row.publicationId)
                if (
                    request === null ||
                    request.state !== 'pending' ||
                    request.draftRevision !== row.draftRevision ||
                    draft === null ||
                    draft.revision !== row.draftRevision
                ) {
                    return null
                }
                const comment = normalizeComment(input.comment)
                if (input.decision === 'changes_requested' && comment === null) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        'Requesting changes needs a comment'
                    )
                }
                if (input.decision === 'approved' && comment !== null) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        'An approval carries no comment'
                    )
                }
                const reviewerActorId = await ensureReviewerActor(row, now)
                if (input.decision === 'approved') {
                    const publication = await options.approvePublicationApprovalRequest({
                        projectId: row.projectId,
                        publicationId: row.publicationId,
                        requestId: row.requestId,
                        subjectId: reviewLinkActorSubject(row.id),
                    })
                    if (publication === null) {
                        throw new DomainInvariantError(
                            'invalid_transition',
                            'The approval request is no longer waiting'
                        )
                    }
                } else {
                    await options.rejectPublicationApprovalRequest({
                        projectId: row.projectId,
                        publicationId: row.publicationId,
                        requestId: row.requestId,
                        subjectId: reviewLinkActorSubject(row.id),
                        rejectionReason: comment,
                    })
                }
                const decided = await decideLinkStatement.run(
                    input.decision,
                    comment,
                    reviewerActorId,
                    now,
                    now,
                    row.projectId,
                    row.id
                )
                if (decided.changes !== 1) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not record the decision of review link ${row.id}`
                    )
                }
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: row.projectId,
                    actorId: reviewerActorId,
                    action: 'publication.review_link_decided',
                    entityType: 'publication',
                    entityId: row.publicationId,
                    metadataJson: JSON.stringify({
                        reviewLinkId: row.id,
                        requestId: row.requestId,
                        reviewerName: row.reviewerName,
                        decision: input.decision,
                        comment,
                    }),
                    createdAt: now,
                })
                return input.decision
            }, 'immediate')
        },
    }
}
