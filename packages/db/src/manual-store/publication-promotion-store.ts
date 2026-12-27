import {
    createJob,
    DomainInvariantError,
    hasValidationErrors,
    requireNonBlank,
    requireTimestamp,
    trackTargetContent,
    type ChannelProfileCompiler,
    type ChannelProfileDefinition,
    type DeliveryMode,
    type Publication,
    type UtmParams,
    type ValidationIssue,
} from '@postdot/core'

import { actingThrough } from '../acting-through'
import { createChannelCadenceStore } from '../channel-cadence'
import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from '../client'
import type { PromotePublicationDraftInput } from '../manual-store'
import {
    canonicalJson,
    contentHash,
    invalidProfileError,
    invalidTargetContentError,
    parseJsonObject,
    parseProfile,
    requirePositiveRevision,
} from './content-codec'
import { toPublication, toPublisher } from './mappers'
import { createMarketingReader } from './marketing-store'
import type { ProjectMemberApprovalPolicy } from './project-approval-policy'
import type {
    ActorRow,
    PostSourceRow,
    ProfileRow,
    PublicationChannelRow,
    PublicationRow,
    ResolvedTargetMedia,
    WorkingDraftRow,
} from './rows'

interface ActiveJobRow {
    readonly id: string
    readonly state: 'pending' | 'running'
}

interface PendingApprovalRequestRow {
    readonly id: string
    readonly targetRevisionId: string
    readonly draftRevision: number
    readonly proposedScheduledAt: number
}

interface ApprovalTargetRevisionRow {
    readonly sequence: number
    readonly profileVersionId: string
    readonly sourceRevision: number
    readonly deliveryMode: DeliveryMode
    readonly mediaReferenceCount: number
    readonly contentHash: string
    readonly profileHash: string
    readonly schemaHash: string
    readonly utmParamsJson: string | null
}

export interface TargetRevisionInsert {
    readonly id: string
    readonly projectId: string
    readonly publicationId: string
    readonly sequence: number
    readonly profileVersionId: string
    readonly sourceRevision: number
    readonly deliveryMode: DeliveryMode
    readonly mediaReferenceCount: number
    readonly contentJson: string
    readonly contentHash: string
    readonly profileHash: string
    readonly schemaHash: string
    readonly validationIssuesJson: string
    readonly createdByActorId: string
    readonly createdAt: number
    /**
     * The tracking params frozen with this revision. Omit only for system
     * re-pins: the insert then freezes the then-current inputs. Review and
     * scheduling pins pass the snapshot they validated against.
     */
    readonly utmParamsJson?: string | null
}

export interface TargetRevisionMediaInsert {
    readonly id: string
    readonly projectId: string
    readonly targetRevisionId: string
    readonly assetId: string
    readonly representationId: string
    readonly position: number
    readonly contentPath: string
    readonly role: string | null
    readonly accessibilityText: string | null
    /** The continuation message it belongs to; null is the channel's first message. */
    readonly threadPosition: number | null
    readonly createdAt: number
}

interface JobInsert {
    readonly id: string
    readonly projectId: string
    readonly publicationId: string
    readonly runAt: number
    readonly createdAt: number
}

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

export interface PublicationPromotionDependencies {
    readonly now: () => number
    readonly createId: () => string
    readonly profileCompiler: ChannelProfileCompiler
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadPublication: (
        projectId: string,
        publicationId: string
    ) => Promise<PublicationRow | null>
    readonly loadPostSource: (projectId: string, postId: string) => Promise<PostSourceRow | null>
    readonly loadChannel: (
        projectId: string,
        channelId: string
    ) => Promise<PublicationChannelRow | null>
    readonly loadProfile: (projectId: string, profileId: string) => Promise<ProfileRow | null>
    readonly loadActiveJob: (
        projectId: string,
        publicationId: string
    ) => Promise<ActiveJobRow | null>
    readonly assessActiveProfileMedia: (
        profile: ChannelProfileDefinition,
        content: Record<string, unknown>,
        projectId: string,
        subjectId: string
    ) => Promise<readonly ValidationIssue[]>
    readonly resolveTargetMedia: (
        profile: ChannelProfileDefinition,
        content: Record<string, unknown>,
        projectId: string,
        subjectId: string
    ) => Promise<readonly ResolvedTargetMedia[]>
    readonly updatePendingJob: (
        projectId: string,
        jobId: string,
        runAt: number,
        updatedAt: number
    ) => Promise<boolean>
    readonly cancelPendingJob: (
        projectId: string,
        jobId: string,
        completedAt: number
    ) => Promise<boolean>
    readonly insertTargetRevision: (input: TargetRevisionInsert) => Promise<unknown>
    readonly insertTargetRevisionMedia: (input: TargetRevisionMediaInsert) => Promise<unknown>
    readonly insertJob: (input: JobInsert) => Promise<unknown>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
    readonly loadApprovalPolicy: (
        projectId: string,
        userId: string
    ) => Promise<ProjectMemberApprovalPolicy>
}

export interface PublicationPromotionStoreOptions extends PublicationPromotionDependencies {
    readonly loadWorkingDraft: (
        projectId: string,
        publicationId: string
    ) => Promise<WorkingDraftRow | null>
}

export function createPublicationPromotionStore(
    database: DatabaseHandle,
    options: PublicationPromotionStoreOptions
) {
    const cadence = createChannelCadenceStore(database)
    const sql = database.sql
    const nextTargetRevisionSequenceStatement = sql.statement<
        { sequence: number | null },
        [projectId: string, publicationId: string]
    >(`
        select max(sequence) as sequence
        from publication_target_revisions
        where project_id = ?1
          and publication_id = ?2
    `)
    const loadPendingApprovalRequestStatement = sql.statement<
        PendingApprovalRequestRow,
        [projectId: string, publicationId: string]
    >(`
        select id,
               target_revision_id as targetRevisionId,
               draft_revision as draftRevision,
               proposed_scheduled_at as proposedScheduledAt
        from publication_approval_requests
        where project_id = ?1
          and publication_id = ?2
          and state = 'pending'
        limit 1
    `)
    const loadApprovalTargetRevisionStatement = sql.statement<
        ApprovalTargetRevisionRow,
        [projectId: string, publicationId: string, targetRevisionId: string]
    >(`
        select sequence,
               profile_version_id as profileVersionId,
               source_revision as sourceRevision,
               delivery_mode as deliveryMode,
               media_reference_count as mediaReferenceCount,
               content_hash as contentHash,
               profile_hash as profileHash,
               schema_hash as schemaHash,
               utm_params_json as utmParamsJson
        from publication_target_revisions
        where project_id = ?1
          and publication_id = ?2
          and id = ?3
    `)
    const approveRequestStatement = sql.statement<
        { changes: number },
        [
            scheduledAt: number,
            actorId: string,
            decidedAt: number,
            updatedAt: number,
            projectId: string,
            requestId: string,
            publicationId: string,
            targetRevisionId: string,
            draftRevision: number,
        ]
    >(`
        update publication_approval_requests
        set state = 'approved',
            decided_by_actor_id = ?2,
            decided_at = ?3,
            scheduled_at = ?1,
            updated_at = ?4
        where project_id = ?5
          and id = ?6
          and publication_id = ?7
          and target_revision_id = ?8
          and draft_revision = ?9
        and state = 'pending'
    `)
    const insertApprovalRequestStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            publicationId: string,
            targetRevisionId: string,
            draftRevision: number,
            proposedScheduledAt: number,
            requestedByActorId: string,
            createdAt: number,
            viaKind: string | null,
            viaName: string | null,
        ]
    >(`
        insert into publication_approval_requests (
            id,
            project_id,
            publication_id,
            target_revision_id,
            draft_revision,
            proposed_scheduled_at,
            state,
            requested_by_actor_id,
            created_at,
            updated_at,
            requested_via_kind,
            requested_via_name
        ) values (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7, ?8, ?8, ?9, ?10)
    `)
    const loadActorSubjectStatement = sql.statement<{ subjectId: string | null }, [string]>(
        'select subject_id as subjectId from actors where id=?'
    )
    const promotePublicationStatement = sql.statement<
        { changes: number },
        [
            targetRevisionId: string,
            state: 'draft' | 'planned' | 'scheduled',
            scheduledAt: number | null,
            scheduledByActorId: string | null,
            actorId: string,
            updatedAt: number,
            projectId: string,
            publicationId: string,
            deliveryMode: string,
            profileVersionId: string,
        ]
    >(`
        update publications
        set target_revision_id = ?1,
            state = ?2,
            review_state = 'compatible',
            profile_assessment_issues_json = '[]',
            delivery_mode = ?9,
            last_assessed_profile_version_id = ?10,
            scheduled_at = ?3,
            scheduled_by_actor_id = ?4,
            error_message = null,
            state_changed_by_actor_id = ?5,
            updated_at = ?6
        where project_id = ?7
          and id = ?8
          and state in ('draft', 'planned', 'scheduled', 'failed')
        `)

    const changeDraftDeliveryModeStatement = sql.statement<
        { changes: number },
        [
            deliveryMode: string,
            actorId: string,
            updatedAt: number,
            projectId: string,
            publicationId: string,
        ]
    >(`
        update publications
        set delivery_mode = ?1, state_changed_by_actor_id = ?2, updated_at = ?3
        where project_id = ?4 and id = ?5 and state = 'draft' and target_revision_id is null
    `)
    const loadSelectedContentStatement = sql.statement<
        {
            contentJson: string
            profileVersionId: string
            sourceRevision: number
            utmParamsJson: string | null
        },
        [projectId: string, publicationId: string, targetRevisionId: string]
    >(`
        select content_json as contentJson, profile_version_id as profileVersionId,
               source_revision as sourceRevision, utm_params_json as utmParamsJson
        from publication_target_revisions
        where project_id = ?1 and publication_id = ?2 and id = ?3
    `)
    const marketingReader = createMarketingReader(database)

    function parseFrozenUtmParams(json: string | null): UtmParams | null {
        if (json === null) return null
        try {
            const parsed: unknown = JSON.parse(json)
            if (
                parsed === null ||
                typeof parsed !== 'object' ||
                Array.isArray(parsed) ||
                typeof (parsed as { source?: unknown }).source !== 'string' ||
                (parsed as { source: string }).source.trim() === '' ||
                typeof (parsed as { medium?: unknown }).medium !== 'string' ||
                (parsed as { medium: string }).medium.trim() === ''
            ) {
                return null
            }
            const campaign = (parsed as { campaign?: unknown }).campaign
            return {
                source: (parsed as { source: string }).source,
                medium: (parsed as { medium: string }).medium,
                campaign: typeof campaign === 'string' ? campaign : null,
            }
        } catch {
            return null
        }
    }

    function invalidActiveProfileContentError(
        activeProfile: ChannelProfileDefinition,
        ownedProfile: ChannelProfileDefinition,
        issues: readonly ValidationIssue[]
    ): DomainInvariantError {
        const reported = issues
            .filter(issue => issue.severity === 'error')
            .map(issue => issue.message)
            .join('; ')
        return new DomainInvariantError(
            'invalid_content',
            `Publication target content is incompatible with the active channel profile ${activeProfile.id} v${activeProfile.version} while it satisfies ${ownedProfile.id} v${ownedProfile.version}: ${reported}`
        )
    }

    const promotePublicationDraftTransaction = defineTransaction(
        database,
        async (input: PromotePublicationDraftInput): Promise<Publication | null> => {
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            const publicationRow = await options.loadPublication(
                input.projectId,
                input.publicationId
            )
            const draftRow = await options.loadWorkingDraft(input.projectId, input.publicationId)
            if (actorRow === null || publicationRow === null || draftRow === null) return null
            if (
                await sql
                    .statement<{ position: number }, [string, string]>(`
                select m.position from publication_thread_messages m
                join publication_execution_revisions e on e.project_id = m.project_id and e.id = m.execution_revision_id
                where e.project_id = ? and e.publication_id = ? and m.state in ('confirmed','sending','ambiguous') limit 1
            `)
                    .get(input.projectId, input.publicationId)
            )
                throw new DomainInvariantError(
                    'invalid_transition',
                    'A started thread keeps its original version; retry or review the remaining messages'
                )
            if (input.expectedRevision !== draftRow.revision) {
                throw new DomainInvariantError(
                    'write_conflict',
                    `Publication draft ${input.publicationId} changed after revision ${input.expectedRevision}`
                )
            }
            const pendingApprovalRequest = await loadPendingApprovalRequestStatement.get(
                input.projectId,
                input.publicationId
            )
            if (input.approvalRequestId === undefined && pendingApprovalRequest !== null) {
                throw new DomainInvariantError(
                    'invalid_transition',
                    'This publication is awaiting approval and cannot be scheduled directly'
                )
            }
            if (
                input.approvalRequestId !== undefined &&
                (pendingApprovalRequest === null ||
                    pendingApprovalRequest.id !== input.approvalRequestId ||
                    pendingApprovalRequest.targetRevisionId !== publicationRow.targetRevisionId ||
                    pendingApprovalRequest.draftRevision !== draftRow.revision)
            ) {
                throw new DomainInvariantError(
                    'write_conflict',
                    'The approval request no longer matches the current publication draft'
                )
            }
            if (
                input.publishNow === true &&
                (input.scheduledAt !== undefined || input.approvalRequestId === undefined)
            ) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'Immediate publication requires an approval request and cannot include a schedule'
                )
            }
            if (
                pendingApprovalRequest !== null &&
                input.scheduledAt == null &&
                input.publishNow !== true
            ) {
                throw new DomainInvariantError(
                    'invalid_time',
                    'Approving a publication requires an explicit scheduled time'
                )
            }
            if (
                ['ready', 'publishing', 'published', 'ambiguous', 'cancelled'].includes(
                    publicationRow.state
                )
            ) {
                throw new DomainInvariantError(
                    'invalid_transition',
                    `Cannot promote a ${publicationRow.state} publication`
                )
            }

            const settingsOnly = input.expectedPublicationUpdatedAt !== undefined
            if (settingsOnly && input.expectedPublicationUpdatedAt !== publicationRow.updatedAt)
                throw new DomainInvariantError('write_conflict', 'Publication settings changed')
            if (input.deliveryMode !== undefined && !settingsOnly)
                throw new DomainInvariantError(
                    'invalid_input',
                    'Changing delivery mode requires the current publication timestamp'
                )
            const deliveryMode = input.deliveryMode ?? publicationRow.deliveryMode
            const selected =
                settingsOnly &&
                publicationRow.targetRevisionId &&
                (publicationRow.state !== 'draft' || input.scheduledAt == null)
                    ? await loadSelectedContentStatement.get(
                          input.projectId,
                          input.publicationId,
                          publicationRow.targetRevisionId
                      )
                    : null
            const contentRow = selected ?? draftRow
            const postRow = await options.loadPostSource(input.projectId, publicationRow.postId)
            if (postRow === null) {
                throw new DomainInvariantError(
                    'invalid_input',
                    `Publication ${input.publicationId} has no source post`
                )
            }
            if (
                selected === null &&
                postRow.sourceRevision !== draftRow.sourceRevision &&
                (!settingsOnly || input.scheduledAt != null)
            ) {
                throw new DomainInvariantError(
                    'write_conflict',
                    `Source post ${publicationRow.postId} changed after this publication draft was loaded`
                )
            }

            const profileRow = await options.loadProfile(
                input.projectId,
                contentRow.profileVersionId
            )
            const channelRow = await options.loadChannel(input.projectId, publicationRow.channelId)
            if (
                channelRow === null ||
                profileRow === null ||
                profileRow.channelId !== channelRow.id
            ) {
                throw new DomainInvariantError('invalid_input', 'Profile unavailable')
            }
            const activeProfileRow =
                contentRow.profileVersionId === channelRow.profileVersionId
                    ? profileRow
                    : await options.loadProfile(input.projectId, channelRow.profileVersionId)
            if (activeProfileRow === null || activeProfileRow.channelId !== channelRow.id) {
                throw new DomainInvariantError('invalid_input', 'Profile unavailable')
            }
            if (channelRow.state !== 'active') {
                throw new DomainInvariantError(
                    'invalid_transition',
                    `Cannot promote a publication for an ${channelRow.state} channel`
                )
            }
            const profileResult = options.profileCompiler.compile(
                parseProfile(profileRow.profileJson)
            )
            if (!profileResult.ok) throw invalidProfileError(profileResult.issues)
            if (
                input.deliveryMode === 'automatic' &&
                (channelRow.publisherId === null ||
                    channelRow.executionMode === 'manual' ||
                    profileResult.value.profile.execution.kind === 'manual')
            ) {
                throw new DomainInvariantError(
                    'invalid_transition',
                    'Automatic delivery requires a connected publisher'
                )
            }
            if (
                settingsOnly &&
                input.deliveryMode &&
                input.scheduledAt === undefined &&
                publicationRow.state === 'draft' &&
                publicationRow.targetRevisionId === null
            ) {
                const timestamp = requireTimestamp(options.now(), 'now')
                const result = await changeDraftDeliveryModeStatement.run(
                    deliveryMode,
                    actorRow.id,
                    timestamp,
                    input.projectId,
                    input.publicationId
                )
                if (result.changes !== 1)
                    throw new DomainInvariantError('write_conflict', 'Publication settings changed')
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: input.projectId,
                    actorId: actorRow.id,
                    action: 'publication.delivery_mode_changed',
                    entityType: 'publication',
                    entityId: input.publicationId,
                    metadataJson: JSON.stringify({
                        deliveryMode,
                        ...(deliveryMode !== publicationRow.deliveryMode
                            ? { changedFields: ['options'] }
                            : {}),
                    }),
                    createdAt: timestamp,
                })
                const updated = await options.loadPublication(input.projectId, input.publicationId)
                return updated === null ? null : toPublication(updated)
            }
            const content = parseJsonObject(contentRow.contentJson, 'publication content')
            const approvalTargetRevision =
                pendingApprovalRequest === null
                    ? null
                    : await loadApprovalTargetRevisionStatement.get(
                          input.projectId,
                          input.publicationId,
                          pendingApprovalRequest.targetRevisionId
                      )
            const validation = profileResult.value.validate(content)
            if (!validation.ok) throw invalidTargetContentError(validation.issues)
            if (activeProfileRow.id !== profileRow.id) {
                const activeProfileResult = options.profileCompiler.compile(
                    parseProfile(activeProfileRow.profileJson)
                )
                if (!activeProfileResult.ok) throw invalidProfileError(activeProfileResult.issues)
                const activeProfile = activeProfileResult.value.profile
                const activeValidation = activeProfileResult.value.validate(content)
                const activeIssues: ValidationIssue[] = [
                    ...(activeValidation.ok ? [] : activeValidation.issues),
                    ...(await options.assessActiveProfileMedia(
                        activeProfile,
                        content,
                        input.projectId,
                        input.subjectId
                    )),
                ]
                if (
                    deliveryMode === 'automatic' &&
                    canonicalJson(profileResult.value.profile.execution) !==
                        canonicalJson(activeProfile.execution)
                ) {
                    activeIssues.push({
                        path: '/execution',
                        code: 'profile.execution_contract_changed',
                        message:
                            'The draft uses an execution contract changed by the active channel profile',
                        severity: 'error',
                        source: 'module',
                    })
                }
                if (hasValidationErrors(activeIssues)) {
                    throw invalidActiveProfileContentError(
                        activeProfile,
                        profileResult.value.profile,
                        activeIssues
                    )
                }
            }
            // Link tracking is frozen with the pinned revision: a revision
            // being reused (approval, settings-only) carries its snapshot,
            // a new pin freezes the inputs in effect now. The tracked form
            // must satisfy the same channel limits as the clean content
            // before this pin can be approved or scheduled, so tracking
            // can never push an approved payload over a platform limit.
            let frozenUtmParams: UtmParams | null = null
            if (deliveryMode === 'automatic') {
                const carriedJson = approvalTargetRevision?.utmParamsJson ?? selected?.utmParamsJson
                frozenUtmParams =
                    carriedJson === undefined
                        ? await marketingReader.readFrozenUtmParams(
                              input.projectId,
                              publicationRow.postId,
                              publicationRow.channelId,
                              profileRow.id
                          )
                        : parseFrozenUtmParams(carriedJson)
            }
            if (frozenUtmParams !== null) {
                const trackedContent = trackTargetContent(
                    content,
                    frozenUtmParams,
                    profileResult.value.profile
                )
                const trackedValidation = profileResult.value.validate(trackedContent)
                if (!trackedValidation.ok) {
                    throw new DomainInvariantError(
                        'invalid_content',
                        `Publication target content exceeds channel limits after link tracking: ${trackedValidation.issues
                            .filter(issue => issue.severity === 'error')
                            .map(issue => issue.message)
                            .join('; ')}`
                    )
                }
                if (activeProfileRow.id !== profileRow.id) {
                    const activeTrackedResult = options.profileCompiler.compile(
                        parseProfile(activeProfileRow.profileJson)
                    )
                    if (!activeTrackedResult.ok)
                        throw invalidProfileError(activeTrackedResult.issues)
                    const activeTrackedValidation =
                        activeTrackedResult.value.validate(trackedContent)
                    if (!activeTrackedValidation.ok) {
                        throw invalidActiveProfileContentError(
                            activeTrackedResult.value.profile,
                            profileResult.value.profile,
                            activeTrackedValidation.issues
                        )
                    }
                }
            }
            const targetMedia = await options.resolveTargetMedia(
                profileResult.value.profile,
                content,
                input.projectId,
                input.subjectId
            )

            const timestamp = requireTimestamp(options.now(), 'now')
            const contentJson = canonicalJson(content)
            const activeJob = await options.loadActiveJob(input.projectId, input.publicationId)
            if (activeJob?.state === 'running') {
                throw new DomainInvariantError(
                    'invalid_transition',
                    `Cannot promote publication ${input.publicationId} while its job is running`
                )
            }
            const scheduledAt =
                input.publishNow === true
                    ? timestamp
                    : input.scheduledAt === undefined
                      ? publicationRow.scheduledAt
                      : input.scheduledAt === null
                        ? null
                        : requireTimestamp(input.scheduledAt, 'scheduledAt')
            const approvalProposal = input.approvalRequest
            if (
                approvalProposal !== undefined &&
                (publicationRow.state !== 'draft' ||
                    publicationRow.scheduledAt !== null ||
                    scheduledAt !== null ||
                    input.approvalRequestId !== undefined)
            ) {
                throw new DomainInvariantError(
                    'invalid_transition',
                    'Only an unscheduled draft can be submitted for approval'
                )
            }
            if (scheduledAt !== null && scheduledAt < timestamp) {
                throw new DomainInvariantError('invalid_time', 'scheduledAt must not be before now')
            }
            if (input.planned === true && input.publishNow === true) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'A planned publication cannot publish now'
                )
            }
            if (input.planned === true && publicationRow.state === 'scheduled') {
                throw new DomainInvariantError(
                    'invalid_transition',
                    'A scheduled publication cannot become planned; cancel it and plan a draft instead'
                )
            }
            // A member whose publications need approval gives a draft its time
            // through someone else's decision, never by saving a schedule here.
            // A project owner keeps their own powers. Planning a time needs no
            // approval (nothing publishes), so the gate follows the target
            // state: entering Scheduled for the first time, or confirming a
            // Planned publication. An approval by somebody else is itself
            // the approval the author's policy asks for, so it needs their
            // approving switch; the author cannot confirm their own planned
            // work past their own gate.
            const entersScheduled =
                scheduledAt !== null &&
                input.planned !== true &&
                publicationRow.state !== 'scheduled'
            if (entersScheduled && input.approvalRequestId === undefined) {
                const approverPolicy = await options.loadApprovalPolicy(
                    input.projectId,
                    input.subjectId
                )
                let approvalRequired = false
                if (publicationRow.state === 'planned') {
                    const authorSubjectId = (
                        await loadActorSubjectStatement.get(publicationRow.createdByActorId)
                    )?.subjectId
                    if (
                        authorSubjectId === null ||
                        authorSubjectId === undefined ||
                        authorSubjectId === input.subjectId
                    ) {
                        approvalRequired = approverPolicy.requiresApproval
                    } else {
                        const authorPolicy = await options.loadApprovalPolicy(
                            input.projectId,
                            authorSubjectId
                        )
                        approvalRequired =
                            authorPolicy.requiresApproval && !approverPolicy.canApprove
                    }
                } else if (publicationRow.scheduledAt === null) {
                    approvalRequired = approverPolicy.requiresApproval
                }
                if (approvalRequired) {
                    throw new DomainInvariantError(
                        'approval_required',
                        'This project needs someone else to approve your publications before they are scheduled'
                    )
                }
            }
            const proposedScheduledAt =
                approvalProposal === undefined
                    ? null
                    : requireTimestamp(approvalProposal.proposedScheduledAt, 'proposedScheduledAt')
            if (proposedScheduledAt !== null && proposedScheduledAt <= timestamp) {
                throw new DomainInvariantError(
                    'invalid_time',
                    'The proposed schedule must be in the future'
                )
            }
            const nextState: 'draft' | 'planned' | 'scheduled' =
                scheduledAt === null ? 'draft' : input.planned === true ? 'planned' : 'scheduled'
            if (
                pendingApprovalRequest !== null &&
                (approvalTargetRevision === null ||
                    approvalTargetRevision.profileVersionId !== draftRow.profileVersionId ||
                    approvalTargetRevision.sourceRevision !== draftRow.sourceRevision ||
                    approvalTargetRevision.deliveryMode !== publicationRow.deliveryMode ||
                    approvalTargetRevision.contentHash !== contentHash(content) ||
                    approvalTargetRevision.profileHash !==
                        profileResult.value.profile.profileHash ||
                    approvalTargetRevision.schemaHash !== profileResult.value.profile.schemaHash ||
                    approvalTargetRevision.mediaReferenceCount !== targetMedia.length)
            ) {
                throw new DomainInvariantError(
                    'write_conflict',
                    'The publication content no longer matches the revision requested for approval'
                )
            }
            // Planned publications never count against cadence; confirming
            // one re-checks the limits on the way to Scheduled.
            if (nextState !== 'planned') {
                await cadence.check({
                    projectId: input.projectId,
                    actorId: actorRow.id,
                    now: timestamp,
                    confirmation: input.cadenceConfirmation,
                    candidates: [
                        {
                            id: input.publicationId,
                            channelId: publicationRow.channelId,
                            at: scheduledAt,
                            immediate: input.publishNow === true,
                        },
                    ],
                })
            }
            const targetRevisionId = pendingApprovalRequest?.targetRevisionId ?? options.createId()
            const sequence =
                approvalTargetRevision?.sequence ??
                ((
                    await nextTargetRevisionSequenceStatement.get(
                        input.projectId,
                        input.publicationId
                    )
                )?.sequence ?? 0) + 1
            if (approvalTargetRevision === null) {
                await options.insertTargetRevision({
                    id: targetRevisionId,
                    projectId: input.projectId,
                    publicationId: input.publicationId,
                    sequence,
                    profileVersionId: contentRow.profileVersionId,
                    sourceRevision: contentRow.sourceRevision,
                    deliveryMode,
                    mediaReferenceCount: targetMedia.length,
                    contentJson,
                    contentHash: contentHash(content),
                    profileHash: profileResult.value.profile.profileHash,
                    schemaHash: profileResult.value.profile.schemaHash,
                    validationIssuesJson: JSON.stringify(validation.issues),
                    createdByActorId: actorRow.id,
                    createdAt: timestamp,
                    utmParamsJson:
                        frozenUtmParams === null ? null : JSON.stringify(frozenUtmParams),
                })
                for (const [position, mediaReference] of targetMedia.entries()) {
                    await options.insertTargetRevisionMedia({
                        id: options.createId(),
                        projectId: input.projectId,
                        targetRevisionId,
                        assetId: mediaReference.reference.assetId,
                        representationId: mediaReference.representation.id,
                        position,
                        contentPath: mediaReference.reference.contentPath,
                        role: mediaReference.reference.role,
                        accessibilityText: mediaReference.accessibilityText,
                        threadPosition: mediaReference.reference.threadPosition,
                        createdAt: timestamp,
                    })
                }
            }

            const promoted = await promotePublicationStatement.run(
                targetRevisionId,
                nextState,
                scheduledAt,
                scheduledAt === null ? null : actorRow.id,
                actorRow.id,
                timestamp,
                input.projectId,
                input.publicationId,
                deliveryMode,
                contentRow.profileVersionId
            )
            if (promoted.changes !== 1) {
                throw new DomainInvariantError(
                    'claim_mismatch',
                    `Could not promote publication ${input.publicationId}`
                )
            }

            if (nextState === 'scheduled' && deliveryMode === 'automatic') {
                if (activeJob !== null) {
                    if (
                        !(await options.updatePendingJob(
                            input.projectId,
                            activeJob.id,
                            scheduledAt as number,
                            timestamp
                        ))
                    ) {
                        throw new DomainInvariantError(
                            'claim_mismatch',
                            `Could not reschedule job ${activeJob.id}`
                        )
                    }
                } else if (channelRow.publisherId !== null) {
                    const job = createJob({
                        id: options.createId(),
                        publication: {
                            ...toPublication({
                                ...publicationRow,
                                targetRevisionId,
                                deliveryMode,
                                reviewState: 'compatible',
                                state: nextState,
                            }),
                        },
                        publisher: toPublisher(channelRow),
                        runAt: scheduledAt as number,
                        now: timestamp,
                    })
                    await options.insertJob({
                        id: job.id,
                        projectId: job.projectId,
                        publicationId: job.publicationId,
                        runAt: job.runAt,
                        createdAt: timestamp,
                    })
                }
            } else if (activeJob !== null) {
                if (!(await options.cancelPendingJob(input.projectId, activeJob.id, timestamp))) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not cancel job ${activeJob.id}`
                    )
                }
            }

            if (pendingApprovalRequest !== null) {
                const approved = await approveRequestStatement.run(
                    scheduledAt as number,
                    actorRow.id,
                    timestamp,
                    timestamp,
                    input.projectId,
                    pendingApprovalRequest.id,
                    input.publicationId,
                    pendingApprovalRequest.targetRevisionId,
                    draftRow.revision
                )
                if (approved.changes !== 1) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not approve publication request ${pendingApprovalRequest.id}`
                    )
                }
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: input.projectId,
                    actorId: actorRow.id,
                    action: 'publication.approval_approved',
                    entityType: 'publication',
                    entityId: input.publicationId,
                    metadataJson: JSON.stringify({
                        requestId: pendingApprovalRequest.id,
                        targetRevisionId: pendingApprovalRequest.targetRevisionId,
                        proposedScheduledAt: pendingApprovalRequest.proposedScheduledAt,
                        scheduledAt,
                    }),
                    createdAt: timestamp,
                })
            }

            if (approvalProposal !== undefined && proposedScheduledAt !== null) {
                const requestedVia = actingThrough(input.subjectId)
                await insertApprovalRequestStatement.run(
                    requireNonBlank(approvalProposal.id, 'approval request id'),
                    input.projectId,
                    input.publicationId,
                    targetRevisionId,
                    draftRow.revision,
                    proposedScheduledAt,
                    actorRow.id,
                    timestamp,
                    requestedVia?.kind ?? null,
                    requestedVia?.name ?? null
                )
                recordDatabaseCommitProject(database, input.projectId)
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: input.projectId,
                    actorId: actorRow.id,
                    action: 'publication.approval_requested',
                    entityType: 'publication',
                    entityId: input.publicationId,
                    metadataJson: JSON.stringify({
                        requestId: approvalProposal.id,
                        targetRevisionId,
                        proposedScheduledAt,
                    }),
                    createdAt: timestamp,
                })
            }

            // The history entry names what this save changed (schedule, delivery options);
            // a field that kept its value is not named, and an unchanged save names none.
            const changedFields: string[] = []
            if (settingsOnly) {
                if (scheduledAt !== publicationRow.scheduledAt) changedFields.push('schedule')
                if (deliveryMode !== publicationRow.deliveryMode) changedFields.push('options')
            }
            await options.insertAuditEvent({
                id: options.createId(),
                projectId: input.projectId,
                actorId: actorRow.id,
                action: settingsOnly
                    ? 'publication.settings_changed'
                    : 'publication.target_promoted',
                entityType: 'publication',
                entityId: input.publicationId,
                metadataJson: JSON.stringify({
                    targetRevisionId,
                    sequence,
                    scheduledAt,
                    deliveryMode,
                    ...(nextState === 'planned' ? { planned: true } : {}),
                    ...(changedFields.length > 0 ? { changedFields } : {}),
                    provider: deliveryMode === 'manual' ? 'manual' : channelRow.publisherKind,
                }),
                createdAt: timestamp,
            })
            const updated = await options.loadPublication(input.projectId, input.publicationId)
            return updated === null ? null : toPublication(updated)
        }
    )

    return {
        async promotePublicationDraft(
            input: PromotePublicationDraftInput
        ): Promise<Publication | null> {
            return promotePublicationDraftTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                publicationId: requireNonBlank(input.publicationId, 'publicationId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
                expectedRevision: requirePositiveRevision(input.expectedRevision),
            })
        },
    }
}
