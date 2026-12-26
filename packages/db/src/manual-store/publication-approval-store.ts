import {
    DomainInvariantError,
    requireNonBlank,
    requireTimestamp,
    readActedThrough,
    type PublicationApprovalRequest,
} from '@postdot/core'
import type { Publication } from '@postdot/core'

import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from '../client'
import type { PromotePublicationDraftInput } from '../manual-store'
import type { ProjectMemberApprovalPolicy } from './project-approval-policy'
import type { ActorRow } from './rows'

export interface DecidePublicationApprovalRequestInput {
    readonly projectId: string
    readonly publicationId: string
    readonly requestId: string
    readonly subjectId: string
    readonly throughAgent: boolean
    readonly rejectionReason?: string | null
}

export interface SubmitPublicationForApprovalInput {
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
    readonly expectedDraftRevision: number
    readonly proposedScheduledAt: number
}

export interface ApprovePublicationRequestInput {
    readonly cadenceConfirmation?: string
    readonly projectId: string
    readonly publicationId: string
    readonly requestId: string
    readonly subjectId: string
    /** The person did not sign in themselves: a key, a connected client or the Assistant decides. */
    readonly throughAgent: boolean
    readonly scheduledAt?: number
    readonly publishNow?: boolean
}

export interface PublicationApprovalRequestRow extends PublicationApprovalRequest {}

/**
 * A pending request as the caller may act on it. Approval requests form one
 * project-wide pool, but nobody decides their own: the person who submitted a
 * request sees it without a decision, and a member without approval rights
 * sees the pool as read-only work in flight. A request that somebody's agent made
 * is theirs to decide once they sign in themselves, unless their own posts need
 * somebody else's approval; no agent ever decides for the person it acts for.
 */
export interface PendingPublicationApprovalRequest {
    readonly request: PublicationApprovalRequest
    readonly requestedByName: string
    readonly requestedByCaller: boolean
    readonly canDecide: boolean
}

export interface PublicationApprovalStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly promotePublicationDraft: (
        input: PromotePublicationDraftInput
    ) => Promise<Publication | null>
    readonly loadApprovalPolicy: (
        projectId: string,
        userId: string
    ) => Promise<ProjectMemberApprovalPolicy>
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

interface ApprovalRequestDbRow {
    readonly id: string
    readonly projectId: string
    readonly publicationId: string
    readonly targetRevisionId: string
    readonly draftRevision: number
    readonly proposedScheduledAt: number
    readonly state: PublicationApprovalRequest['state']
    readonly requestedByActorId: string
    readonly requestedViaKind: string | null
    readonly requestedViaName: string | null
    readonly decidedByActorId: string | null
    readonly decidedAt: number | null
    readonly scheduledAt: number | null
    readonly rejectionReason: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

function toApprovalRequest(row: ApprovalRequestDbRow): PublicationApprovalRequest {
    return {
        id: row.id,
        projectId: row.projectId,
        publicationId: row.publicationId,
        targetRevisionId: row.targetRevisionId,
        draftRevision: row.draftRevision,
        proposedScheduledAt: row.proposedScheduledAt,
        state: row.state,
        requestedByActorId: row.requestedByActorId,
        requestedVia: readActedThrough(row.requestedViaKind, row.requestedViaName),
        decidedByActorId: row.decidedByActorId,
        decidedAt: row.decidedAt,
        scheduledAt: row.scheduledAt,
        rejectionReason: row.rejectionReason,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function createPublicationApprovalStore(
    database: DatabaseHandle,
    options: PublicationApprovalStoreOptions
) {
    const sql = database.sql
    const approvalRequestColumns = `id,
               project_id as projectId,
               publication_id as publicationId,
               target_revision_id as targetRevisionId,
               draft_revision as draftRevision,
               proposed_scheduled_at as proposedScheduledAt,
               state,
               requested_by_actor_id as requestedByActorId,
               requested_via_kind as requestedViaKind,
               requested_via_name as requestedViaName,
               decided_by_actor_id as decidedByActorId,
               decided_at as decidedAt,
               scheduled_at as scheduledAt,
               rejection_reason as rejectionReason,
               created_at as createdAt,
               updated_at as updatedAt`
    const loadRequestStatement = sql.statement<
        ApprovalRequestDbRow,
        [projectId: string, requestId: string, publicationId: string]
    >(`select ${approvalRequestColumns}
        from publication_approval_requests
        where project_id = ?1
          and id = ?2
          and publication_id = ?3`)
    const listPendingRequestsStatement = sql.statement<
        ApprovalRequestDbRow & { readonly requestedByName: string | null },
        [projectId: string]
    >(`select ${approvalRequestColumns},
               (select display_name from actors
                 where actors.id = publication_approval_requests.requested_by_actor_id
               ) as requestedByName
        from publication_approval_requests
        where project_id = ?1
          and state = 'pending'
          -- Requests of posts in the trash wait there with their post (ADR-107).
          and not exists (
              select 1
              from publications
              inner join posts
                  on posts.project_id = publications.project_id
                 and posts.id = publications.post_id
              where publications.project_id = publication_approval_requests.project_id
                and publications.id = publication_approval_requests.publication_id
                and posts.deleted_at is not null
          )
        order by proposed_scheduled_at, created_at, id`)
    const rejectRequestStatement = sql.statement<
        { changes: number },
        [
            reason: string | null,
            decidedByActorId: string,
            decidedAt: number,
            updatedAt: number,
            projectId: string,
            requestId: string,
            publicationId: string,
        ]
    >(`
        update publication_approval_requests
        set state = 'rejected',
            rejection_reason = ?1,
            decided_by_actor_id = ?2,
            decided_at = ?3,
            updated_at = ?4
        where project_id = ?5
          and id = ?6
          and publication_id = ?7
          and state = 'pending'
    `)

    /** Why the caller may not decide this request, or null when they may. */
    function decisionRefusal(
        throughAgent: boolean,
        actor: ActorRow,
        policy: ProjectMemberApprovalPolicy,
        request: ApprovalRequestDbRow
    ): DomainInvariantError | null {
        if (request.requestedByActorId === actor.id) {
            if (throughAgent)
                return new DomainInvariantError(
                    'self_approval_forbidden',
                    'An agent cannot decide a request made by the person it acts for or by another of their agents. They decide it signed in to Postdot'
                )
            const askedByAgent =
                readActedThrough(request.requestedViaKind, request.requestedViaName) !== null
            if (!askedByAgent || policy.requiresApproval)
                return new DomainInvariantError(
                    'self_approval_forbidden',
                    'The member who submitted an approval request cannot decide it'
                )
        }
        return policy.canApprove
            ? null
            : new DomainInvariantError(
                  'approval_not_allowed',
                  'Your project membership does not include approval rights'
              )
    }

    async function refuseUnauthorizedDecision(
        input: {
            readonly projectId: string
            readonly subjectId: string
            readonly throughAgent: boolean
        },
        actor: ActorRow,
        request: ApprovalRequestDbRow
    ): Promise<void> {
        const policy = await options.loadApprovalPolicy(input.projectId, input.subjectId)
        const refusal = decisionRefusal(input.throughAgent, actor, policy, request)
        if (refusal !== null) throw refusal
    }

    const rejectRequestTransaction = defineTransaction(
        database,
        async (
            input: DecidePublicationApprovalRequestInput
        ): Promise<PublicationApprovalRequest | null> => {
            const actor = await options.loadActor(input.projectId, input.subjectId)
            if (actor === null) return null
            const request = await loadRequestStatement.get(
                input.projectId,
                input.requestId,
                input.publicationId
            )
            if (request === null) return null
            if (request.state !== 'pending') {
                throw new DomainInvariantError(
                    'invalid_transition',
                    `Cannot reject a ${request.state} approval request`
                )
            }
            await refuseUnauthorizedDecision(input, actor, request)
            const reason = input.rejectionReason?.trim() || null
            if (reason !== null && reason.length > 500) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'The rejection reason must be at most 500 characters'
                )
            }
            const timestamp = requireTimestamp(options.now(), 'now')
            const result = await rejectRequestStatement.run(
                reason,
                actor.id,
                timestamp,
                timestamp,
                input.projectId,
                input.requestId,
                input.publicationId
            )
            if (result.changes !== 1) {
                throw new DomainInvariantError(
                    'claim_mismatch',
                    `Could not reject approval request ${input.requestId}`
                )
            }
            recordDatabaseCommitProject(database, input.projectId)
            await options.insertAuditEvent({
                id: options.createId(),
                projectId: input.projectId,
                actorId: actor.id,
                action: 'publication.approval_rejected',
                entityType: 'publication',
                entityId: input.publicationId,
                metadataJson: JSON.stringify({
                    requestId: input.requestId,
                    targetRevisionId: request.targetRevisionId,
                    rejectionReason: reason,
                }),
                createdAt: timestamp,
            })
            return {
                ...toApprovalRequest(request),
                state: 'rejected',
                decidedByActorId: actor.id,
                decidedAt: timestamp,
                rejectionReason: reason,
                updatedAt: timestamp,
            }
        }
    )

    return {
        async submitPublicationForApproval(input: SubmitPublicationForApprovalInput) {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const publicationId = requireNonBlank(input.publicationId, 'publicationId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                const proposedScheduledAt = requireTimestamp(
                    input.proposedScheduledAt,
                    'proposedScheduledAt'
                )
                if (proposedScheduledAt <= requireTimestamp(options.now(), 'now')) {
                    throw new DomainInvariantError(
                        'invalid_time',
                        'The proposed schedule must be in the future'
                    )
                }
                const requestId = requireNonBlank(options.createId(), 'approval request id')
                const publication = await options.promotePublicationDraft({
                    projectId,
                    publicationId,
                    subjectId,
                    expectedRevision: input.expectedDraftRevision,
                    scheduledAt: null,
                    approvalRequest: { id: requestId, proposedScheduledAt },
                })
                if (publication === null) return null
                const request = await loadRequestStatement.get(projectId, requestId, publicationId)
                if (request === null) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not load approval request ${requestId} after submission`
                    )
                }
                return toApprovalRequest(request)
            }, 'immediate')
        },
        async listPendingPublicationApprovalRequests(
            projectId: string,
            subjectId: string,
            caller: { readonly throughAgent: boolean }
        ): Promise<PendingPublicationApprovalRequest[] | null> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
                const actor = await options.loadActor(normalizedProjectId, normalizedSubjectId)
                if (actor === null) return null
                const policy = await options.loadApprovalPolicy(
                    normalizedProjectId,
                    normalizedSubjectId
                )
                return (await listPendingRequestsStatement.all(normalizedProjectId)).map(row => {
                    return {
                        request: toApprovalRequest(row),
                        requestedByName: row.requestedByName ?? '',
                        requestedByCaller: row.requestedByActorId === actor.id,
                        canDecide:
                            decisionRefusal(caller.throughAgent, actor, policy, row) === null,
                    }
                })
            }, 'deferred')
        },
        async approvePublicationApprovalRequest(input: ApprovePublicationRequestInput) {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const publicationId = requireNonBlank(input.publicationId, 'publicationId')
                const requestId = requireNonBlank(input.requestId, 'requestId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                const actor = await options.loadActor(projectId, subjectId)
                const request = await loadRequestStatement.get(projectId, requestId, publicationId)
                if (actor === null || request === null) return null
                if (request.state !== 'pending') {
                    throw new DomainInvariantError(
                        'invalid_transition',
                        `Cannot approve an approval request in the ${request.state} state`
                    )
                }
                await refuseUnauthorizedDecision(input, actor, request)
                const timestamp = requireTimestamp(options.now(), 'now')
                if (input.publishNow === true && input.scheduledAt !== undefined) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        'Choose either an explicit schedule or publish now, not both'
                    )
                }
                if (
                    request.proposedScheduledAt <= timestamp &&
                    input.scheduledAt === undefined &&
                    input.publishNow !== true
                ) {
                    throw new DomainInvariantError(
                        'invalid_time',
                        'The proposed time has passed; choose a new time or explicitly publish now'
                    )
                }
                const scheduledAt =
                    input.scheduledAt === undefined
                        ? request.proposedScheduledAt
                        : requireTimestamp(input.scheduledAt, 'scheduledAt')
                if (input.publishNow !== true && scheduledAt < timestamp) {
                    throw new DomainInvariantError(
                        'invalid_time',
                        'The approved schedule must not be before now'
                    )
                }
                return options.promotePublicationDraft({
                    projectId,
                    publicationId,
                    subjectId,
                    expectedRevision: request.draftRevision,
                    ...(input.publishNow === true ? { publishNow: true } : { scheduledAt }),
                    cadenceConfirmation: input.cadenceConfirmation,
                    approvalRequestId: requestId,
                })
            }, 'immediate')
        },
        rejectPublicationApprovalRequest(input: DecidePublicationApprovalRequestInput) {
            return rejectRequestTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                publicationId: requireNonBlank(input.publicationId, 'publicationId'),
                requestId: requireNonBlank(input.requestId, 'requestId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },
    }
}
