import { createHash } from 'node:crypto'

import {
    compareChannelProfiles,
    convertTargetContentToProfile,
    DomainInvariantError,
    fingerprintChannelProfile,
    hasValidationErrors,
    type ChannelProfileImpact,
    type TargetContent,
    requireNonBlank,
    requireTimestamp,
    type ChannelProfileDefinition,
    type ChannelProfileDraftDefinition,
    type ChannelProfileCompiler,
    type ChannelProfileVersionState,
    type PublicationReviewState,
    type ValidationIssue,
} from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from '../client'
import type {
    ActivateChannelProfileInput,
    ChannelProfileActivationResult,
    ChannelProfileConversionResult,
    ChannelProfileVersion,
    ConvertChannelProfileInput,
    CreateChannelProfileDraftInput,
} from '../manual-store'
import { createWorkspaceActorStore } from '../workspace-actor-store'
import {
    assertActiveAndDraftProfiles,
    createChannelProfileReadStore,
} from './channel-profile-read-store'
import { canonicalJson, contentHash, invalidProfileError, parseJsonObject } from './content-codec'
import { toChannel } from './project-channel-mappers'
import type { TargetRevisionInsert, TargetRevisionMediaInsert } from './publication-promotion-store'
import type {
    ActorRow,
    ProfileRow,
    PublicationChannelRow,
    ResolvedTargetMedia,
    TargetRevisionMediaRow,
} from './rows'

interface ActiveJob {
    readonly id: string
    readonly state: 'pending' | 'running'
}

interface WorkingDraftAssessmentUpdate {
    readonly reviewState: PublicationReviewState
    readonly issuesJson: string
    readonly profileVersionId: string
    readonly updatedByActorId: string
    readonly updatedAt: number
    readonly projectId: string
    readonly publicationId: string
}

interface PublicationAssessmentUpdate {
    readonly reviewState: PublicationReviewState
    readonly issuesJson: string
    readonly profileVersionId: string
    readonly updatedAt: number
    readonly actorId: string
    readonly projectId: string
    readonly publicationId: string
}

interface AutomaticJobReconciliation {
    readonly projectId: string
    readonly publicationId: string
    readonly channel: PublicationChannelRow
    readonly timestamp: number
}

interface AuditEventInput {
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: number
}

export interface ChannelProfileStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly profileCompiler: ChannelProfileCompiler
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadChannel: (
        projectId: string,
        channelId: string
    ) => Promise<PublicationChannelRow | null>
    readonly loadProfile: (projectId: string, profileId: string) => Promise<ProfileRow | null>
    readonly parseProfile: (value: string) => ChannelProfileDefinition
    readonly toProfileVersion: (row: ProfileRow) => ChannelProfileVersion
    readonly validateWorkingDraftMedia: (
        profile: ChannelProfileDefinition,
        content: unknown,
        projectId: string,
        subjectId: string
    ) => Promise<readonly ValidationIssue[]>
    readonly validatePinnedTargetMedia: (
        profile: ChannelProfileDefinition,
        content: unknown,
        projectId: string,
        subjectId: string,
        pinnedMedia: readonly TargetRevisionMediaRow[]
    ) => Promise<readonly ValidationIssue[]>
    readonly updateWorkingDraftAssessment: (input: WorkingDraftAssessmentUpdate) => Promise<boolean>
    readonly updatePublicationAssessment: (input: PublicationAssessmentUpdate) => Promise<boolean>
    readonly loadActiveJob: (projectId: string, publicationId: string) => Promise<ActiveJob | null>
    readonly cancelPendingJob: (
        projectId: string,
        jobId: string,
        completedAt: number
    ) => Promise<boolean>
    readonly ensureAutomaticJob: (input: AutomaticJobReconciliation) => Promise<unknown>
    readonly insertAuditEvent: (input: AuditEventInput) => Promise<unknown>
    readonly resolveTargetMedia: (
        profile: ChannelProfileDefinition,
        content: TargetContent,
        projectId: string,
        subjectId: string
    ) => Promise<readonly ResolvedTargetMedia[]>
    readonly insertTargetRevision: (input: TargetRevisionInsert) => Promise<unknown>
    readonly insertTargetRevisionMedia: (input: TargetRevisionMediaInsert) => Promise<unknown>
}

export function createChannelProfileStore(
    database: DatabaseHandle,
    options: ChannelProfileStoreOptions
) {
    const sql = database.sql
    const profileReadStore = createChannelProfileReadStore(database, {
        loadActor: options.loadActor,
        loadChannel: options.loadChannel,
        loadProfile: options.loadProfile,
        parseProfile: options.parseProfile,
        toProfileVersion: options.toProfileVersion,
        validateWorkingDraftMedia: options.validateWorkingDraftMedia,
        validatePinnedTargetMedia: options.validatePinnedTargetMedia,
    })
    const loadDraftProfile = profileReadStore.loadDraftProfile
    const assessChannelProfileImpact = profileReadStore.assessChannelProfileImpact
    const activeAttachmentStatement = sql.statement<{ found: number }, [string, string]>(
        `select 1 as found from project_channel_attachments where project_id = ?1 and channel_id = ?2 and state = 'active'`
    )
    const projectWorkspaceStatement = sql.statement<{ workspaceId: string | null }, [string]>(
        'select workspace_id as workspaceId from projects where id = ?1'
    )
    const workspaceActors = createWorkspaceActorStore(database, {
        now: options.now,
        createId: options.createId,
    })
    const workspaceActorId = async (projectId: string, projectActorId: string) => {
        const workspaceId = (await projectWorkspaceStatement.get(projectId))?.workspaceId
        const actor = workspaceId
            ? await workspaceActors.ensureFromProjectActor({ workspaceId, projectActorId })
            : null
        if (actor === null) throw new Error('Project actor has no workspace attribution')
        return actor.id
    }
    const insertProfileStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            channelId: string,
            profileId: string,
            version: number,
            origin: ChannelProfileDefinition['origin'],
            state: ChannelProfileVersionState,
            revision: number,
            profileJson: string,
            profileHash: string,
            schemaHash: string,
            actorId: string,
            now: number,
        ]
    >(`
        insert into channel_profile_versions (
            id,
            workspace_id,
            channel_id,
            profile_id,
            version,
            origin,
            state,
            revision,
            profile_json,
            profile_hash,
            schema_hash,
            created_by_actor_id,
            created_at,
            updated_at
        ) values (?1, (select workspace_id from projects where id = ?2), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)
    `)
    const updateProfileDraftStatement = sql.statement<
        { changes: number },
        [
            profileJson: string,
            profileHash: string,
            schemaHash: string,
            updatedAt: number,
            projectId: string,
            channelId: string,
            profileVersionId: string,
            expectedRevision: number,
        ]
    >(`
        update channel_profile_versions
        set profile_json = ?1,
            profile_hash = ?2,
            schema_hash = ?3,
            revision = revision + 1,
            updated_at = ?4
        where channel_id = ?6
          and id = ?7
          and state = 'draft'
          and revision = ?8
          and exists (
              select 1
              from project_channel_profile_contexts as visible
              where visible.project_id = ?5
                and visible.id = channel_profile_versions.id
          )
    `)
    const updateProfileStateStatement = sql.statement<
        { changes: number },
        [
            state: ChannelProfileVersionState,
            updatedAt: number,
            projectId: string,
            profileVersionId: string,
        ]
    >(`
        update channel_profile_versions
        set state = ?1,
            updated_at = ?2
        where id = ?4
          and exists (
              select 1
              from project_channel_profile_contexts as visible
              where visible.project_id = ?3
                and visible.id = channel_profile_versions.id
          )
    `)
    const updateChannelProfileStatement = sql.statement<
        { changes: number },
        [
            profileVersionId: string,
            updatedAt: number,
            projectId: string,
            channelId: string,
            expectedProfileVersionId: string,
        ]
    >(`
        update channels
        set profile_version_id = ?1,
            updated_at = ?2
        where id = ?4
          and profile_version_id = ?5
          and exists (
              select 1
              from project_channel_contexts as visible
              where visible.project_id = ?3
                and visible.id = channels.id
          )
    `)

    const convertChannelStatement = sql.statement<
        { changes: number },
        [
            profileVersionId: string,
            updatedAt: number,
            projectId: string,
            channelId: string,
            expectedProfileVersionId: string,
        ]
    >(`
        update channels
        set profile_version_id = ?1,
            execution_mode = 'manual',
            updated_at = ?2
        where id = ?4
          and profile_version_id = ?5
          and exists (
              select 1
              from project_channel_contexts as visible
              where visible.project_id = ?3
                and visible.id = channels.id
          )
    `)
    const maxProfileVersionStatement = sql.statement<
        { version: number | null },
        [projectId: string, channelId: string]
    >(`
        select max(version) as version
        from project_channel_profile_contexts
        where project_id = ?1
          and channel_id = ?2
    `)
    const moveWorkingDraftStatement = sql.statement<
        { changes: number },
        [
            profileVersionId: string,
            contentJson: string,
            projectId: string,
            publicationId: string,
            expectedRevision: number,
        ]
    >(`
        update publication_working_drafts
        set profile_version_id = ?1,
            content_json = ?2
        where project_id = ?3
          and publication_id = ?4
          and revision = ?5
    `)
    const targetSourceStatement = sql.statement<
        { sourceRevision: number; sequence: number },
        [projectId: string, publicationId: string, targetRevisionId: string]
    >(`
        select target_revisions.source_revision as sourceRevision,
               (
                   select max(previous.sequence)
                   from publication_target_revisions as previous
                   where previous.project_id = ?1
                     and previous.publication_id = ?2
               ) as sequence
        from publication_target_revisions as target_revisions
        where target_revisions.project_id = ?1
          and target_revisions.publication_id = ?2
          and target_revisions.id = ?3
    `)
    const repinTargetStatement = sql.statement<
        { changes: number },
        [
            targetRevisionId: string,
            updatedAt: number,
            projectId: string,
            publicationId: string,
            expectedTargetRevisionId: string,
        ]
    >(`
        update publications
        set target_revision_id = ?1,
            updated_at = ?2
        where project_id = ?3
          and id = ?4
          and target_revision_id = ?5
          and state in ('planned', 'scheduled', 'ready')
    `)

    const createChannelProfileDraftTransaction = defineTransaction(
        database,
        async (input: CreateChannelProfileDraftInput): Promise<ChannelProfileVersion | null> => {
            const actor = await options.loadActor(input.projectId, input.subjectId)
            const channelRow = await options.loadChannel(input.projectId, input.channelId)
            if (actor === null || channelRow === null) return null
            if ((await activeAttachmentStatement.get(input.projectId, input.channelId)) === null)
                return null
            if (channelRow.state !== 'active') {
                throw new DomainInvariantError(
                    'invalid_transition',
                    `Cannot edit the profile of an ${channelRow.state} channel`
                )
            }

            const activeRow = await options.loadProfile(
                input.projectId,
                channelRow.profileVersionId
            )
            if (activeRow === null || activeRow.state !== 'active') {
                throw new DomainInvariantError(
                    'invalid_input',
                    `Channel ${input.channelId} has no active profile`
                )
            }

            const expectedRevision = normalizeOptionalProfileRevision(input.expectedRevision)
            const draftProfile = profileForDraft(input.profile, activeRow)
            const profileResult = options.profileCompiler.compile(draftProfile)
            if (!profileResult.ok) throw invalidProfileError(profileResult.issues)

            const profile = profileResult.value.profile
            const timestamp = requireTimestamp(options.now(), 'now')
            const existingDraft = await loadDraftProfile(input.projectId, input.channelId)

            if (existingDraft !== null) {
                if (expectedRevision === undefined || expectedRevision !== existingDraft.revision) {
                    throw new DomainInvariantError(
                        'write_conflict',
                        `Channel profile draft ${input.channelId} changed after revision ${expectedRevision ?? 'unknown'}`
                    )
                }

                const updated = await updateProfileDraftStatement.run(
                    JSON.stringify(profile),
                    profile.profileHash,
                    profile.schemaHash,
                    timestamp,
                    input.projectId,
                    input.channelId,
                    existingDraft.id,
                    expectedRevision
                )
                if (updated.changes !== 1) {
                    throw new DomainInvariantError(
                        'write_conflict',
                        `Channel profile draft ${input.channelId} changed before it could be saved`
                    )
                }

                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: input.projectId,
                    actorId: actor.id,
                    action: 'channel.profile_draft.updated',
                    entityType: 'channel_profile_version',
                    entityId: existingDraft.id,
                    metadataJson: JSON.stringify({
                        channelId: input.channelId,
                        profileId: profile.id,
                        version: profile.version,
                        revision: existingDraft.revision + 1,
                    }),
                    createdAt: timestamp,
                })

                const saved = await options.loadProfile(input.projectId, existingDraft.id)
                if (saved === null)
                    throw new DomainInvariantError('invalid_input', 'Draft disappeared')
                return options.toProfileVersion(saved)
            }

            if (expectedRevision !== undefined && expectedRevision !== 0) {
                throw new DomainInvariantError(
                    'write_conflict',
                    `Channel profile ${input.channelId} has no draft at revision ${expectedRevision}`
                )
            }

            const profileVersionId = options.createId()
            await insertProfileStatement.run(
                profileVersionId,
                input.projectId,
                input.channelId,
                profile.id,
                profile.version,
                profile.origin,
                'draft',
                1,
                JSON.stringify(profile),
                profile.profileHash,
                profile.schemaHash,
                await workspaceActorId(input.projectId, actor.id),
                timestamp
            )
            await options.insertAuditEvent({
                id: options.createId(),
                projectId: input.projectId,
                actorId: actor.id,
                action: 'channel.profile_draft.created',
                entityType: 'channel_profile_version',
                entityId: profileVersionId,
                metadataJson: JSON.stringify({
                    channelId: input.channelId,
                    profileId: profile.id,
                    version: profile.version,
                    revision: 1,
                }),
                createdAt: timestamp,
            })

            const created = await options.loadProfile(input.projectId, profileVersionId)
            if (created === null)
                throw new DomainInvariantError('invalid_input', 'Draft disappeared')
            return options.toProfileVersion(created)
        }
    )

    const activateChannelProfileTransaction = defineTransaction(
        database,
        async (
            input: ActivateChannelProfileInput
        ): Promise<ChannelProfileActivationResult | null> => {
            const actor = await options.loadActor(input.projectId, input.subjectId)
            const channelRow = await options.loadChannel(input.projectId, input.channelId)
            if (actor === null || channelRow === null) return null
            if ((await activeAttachmentStatement.get(input.projectId, input.channelId)) === null)
                return null
            if (channelRow.state !== 'active') {
                throw new DomainInvariantError(
                    'invalid_transition',
                    `Cannot activate a profile on an ${channelRow.state} channel`
                )
            }

            const { activeRow, draftRow } = assertActiveAndDraftProfiles(
                input,
                await options.loadProfile(input.projectId, channelRow.profileVersionId),
                await options.loadProfile(input.projectId, input.profileVersionId)
            )

            const expectedRevision = normalizeOptionalProfileRevision(input.expectedRevision)
            if (expectedRevision !== undefined && expectedRevision !== draftRow.revision) {
                throw new DomainInvariantError(
                    'write_conflict',
                    `Channel profile draft ${input.profileVersionId} changed after revision ${expectedRevision}`
                )
            }

            const impact = await assessChannelProfileImpact(
                input.projectId,
                input.channelId,
                activeRow,
                draftRow,
                input.subjectId
            )
            const timestamp = requireTimestamp(options.now(), 'now')

            if (
                (
                    await updateProfileStateStatement.run(
                        'superseded',
                        timestamp,
                        input.projectId,
                        activeRow.id
                    )
                ).changes !== 1
            ) {
                throw new DomainInvariantError(
                    'claim_mismatch',
                    `Could not supersede profile ${activeRow.id}`
                )
            }
            if (
                (
                    await updateProfileStateStatement.run(
                        'active',
                        timestamp,
                        input.projectId,
                        draftRow.id
                    )
                ).changes !== 1
            ) {
                throw new DomainInvariantError(
                    'claim_mismatch',
                    `Could not activate profile ${draftRow.id}`
                )
            }
            if (
                (
                    await updateChannelProfileStatement.run(
                        draftRow.id,
                        timestamp,
                        input.projectId,
                        input.channelId,
                        activeRow.id
                    )
                ).changes !== 1
            ) {
                throw new DomainInvariantError(
                    'claim_mismatch',
                    `Could not attach profile ${draftRow.id} to channel ${input.channelId}`
                )
            }

            for (const workingDraft of impact.workingDraftRows) {
                const assessed = impact.assessment.workingDrafts.find(
                    candidate => candidate.id === workingDraft.publicationId
                )
                if (assessed === undefined) continue
                if (
                    !(await options.updateWorkingDraftAssessment({
                        reviewState: assessed.state,
                        issuesJson: JSON.stringify(assessed.issues),
                        profileVersionId: draftRow.id,
                        updatedByActorId: actor.id,
                        updatedAt: timestamp,
                        projectId: input.projectId,
                        publicationId: workingDraft.publicationId,
                    }))
                ) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not assess working draft ${workingDraft.publicationId}`
                    )
                }
            }

            for (const target of impact.targetRows) {
                const assessed = impact.assessment.pendingTargets.find(
                    candidate => candidate.id === target.publicationId
                )
                if (assessed === undefined) continue
                if (
                    !(await options.updatePublicationAssessment({
                        reviewState: assessed.state,
                        issuesJson: JSON.stringify(assessed.issues),
                        profileVersionId: draftRow.id,
                        updatedAt: timestamp,
                        actorId: actor.id,
                        projectId: input.projectId,
                        publicationId: target.publicationId,
                    }))
                ) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not assess publication ${target.publicationId}`
                    )
                }

                const activeJob = await options.loadActiveJob(input.projectId, target.publicationId)
                if (assessed.state === 'review_required') {
                    if (
                        activeJob?.state === 'pending' &&
                        !(await options.cancelPendingJob(input.projectId, activeJob.id, timestamp))
                    ) {
                        throw new DomainInvariantError(
                            'claim_mismatch',
                            `Could not cancel job ${activeJob.id}`
                        )
                    }
                    continue
                }

                if (
                    activeJob === null &&
                    target.deliveryMode === 'automatic' &&
                    channelRow.publisherId !== null
                ) {
                    await options.ensureAutomaticJob({
                        projectId: input.projectId,
                        publicationId: target.publicationId,
                        channel: channelRow,
                        timestamp,
                    })
                }
            }

            await options.insertAuditEvent({
                id: options.createId(),
                projectId: input.projectId,
                actorId: actor.id,
                action: 'channel.profile_activated',
                entityType: 'channel',
                entityId: input.channelId,
                metadataJson: JSON.stringify({
                    previousProfileVersionId: activeRow.id,
                    profileVersionId: draftRow.id,
                    compatibleWorkingDraftIds: impact.assessment.workingDrafts
                        .filter(candidate => candidate.state === 'compatible')
                        .map(candidate => candidate.id),
                    reviewRequiredWorkingDraftIds: impact.assessment.workingDrafts
                        .filter(candidate => candidate.state === 'review_required')
                        .map(candidate => candidate.id),
                    compatibleTargetIds: impact.assessment.pendingTargets
                        .filter(candidate => candidate.state === 'compatible')
                        .map(candidate => candidate.id),
                    reviewRequiredTargetIds: impact.assessment.pendingTargets
                        .filter(candidate => candidate.state === 'review_required')
                        .map(candidate => candidate.id),
                }),
                createdAt: timestamp,
            })

            const updatedChannel = await options.loadChannel(input.projectId, input.channelId)
            const updatedProfile = await options.loadProfile(input.projectId, draftRow.id)
            if (updatedChannel === null || updatedProfile === null) {
                throw new DomainInvariantError('invalid_input', 'Activated profile disappeared')
            }

            return {
                channel: toChannel(updatedChannel),
                profile: options.toProfileVersion(updatedProfile),
                assessment: impact.assessment,
            }
        }
    )

    const hasOtherProjectWork = sql.statement<{ found: number }, [string, string]>(`
        select 1 as found from publications
        where channel_id = ?1 and project_id <> ?2
          and state in ('draft', 'planned', 'scheduled', 'ready', 'publishing', 'failed', 'ambiguous')
        limit 1
    `)

    const convertChannelProfileTransaction = defineTransaction(
        database,
        async (
            input: ConvertChannelProfileInput
        ): Promise<ChannelProfileConversionResult | null> => {
            const actor = await options.loadActor(input.projectId, input.subjectId)
            const channelRow = await options.loadChannel(input.projectId, input.channelId)
            if (actor === null || channelRow === null) return null
            if ((await activeAttachmentStatement.get(input.projectId, input.channelId)) === null)
                return null
            if (channelRow.state !== 'active') {
                throw new DomainInvariantError(
                    'invalid_transition',
                    `Cannot change the profile of an ${channelRow.state} channel`
                )
            }
            const activeRow = await options.loadProfile(
                input.projectId,
                channelRow.profileVersionId
            )
            if (activeRow === null || activeRow.state !== 'active') {
                throw new DomainInvariantError(
                    'invalid_input',
                    `Channel ${input.channelId} has no active profile`
                )
            }
            const currentProfile = options.parseProfile(activeRow.profileJson)
            if (
                channelRow.executionMode === 'manual' &&
                currentProfile.id === input.profile.id &&
                currentProfile.execution.kind !== 'manual'
            ) {
                return {
                    upgraded: false,
                    channel: toChannel(channelRow),
                    profile: options.toProfileVersion(activeRow),
                    assessment: null,
                }
            }
            if (currentProfile.execution.kind !== 'manual') {
                throw new DomainInvariantError(
                    'invalid_transition',
                    'Only a channel with content rules for publishing by hand can take a platform profile'
                )
            }
            if (input.profile.origin !== 'built_in' || input.profile.execution.kind === 'manual') {
                throw new DomainInvariantError(
                    'invalid_input',
                    'A channel can only take a built-in platform profile'
                )
            }
            if ((await loadDraftProfile(input.projectId, input.channelId)) !== null) {
                throw new DomainInvariantError(
                    'write_conflict',
                    'This channel has an unsaved profile draft; activate or discard it first'
                )
            }

            // Channel management does not grant permission to rewrite another project's content.
            if (await hasOtherProjectWork.get(input.channelId, input.projectId)) {
                throw new DomainInvariantError(
                    'write_conflict',
                    'This channel has unfinished posts in another project'
                )
            }

            const version =
                ((await maxProfileVersionStatement.get(input.projectId, input.channelId))
                    ?.version ?? 0) + 1
            const compiled = options.profileCompiler.compile(
                fingerprintChannelProfile(
                    { ...input.profile, version, profileHash: '', schemaHash: '' },
                    value => `sha256:${createHash('sha256').update(value).digest('hex')}`
                )
            )
            if (!compiled.ok) throw invalidProfileError(compiled.issues)
            const profile = compiled.value.profile
            const timestamp = requireTimestamp(options.now(), 'now')
            const profileVersionId = options.createId()
            await insertProfileStatement.run(
                profileVersionId,
                input.projectId,
                input.channelId,
                profile.id,
                profile.version,
                profile.origin,
                'draft',
                1,
                JSON.stringify(profile),
                profile.profileHash,
                profile.schemaHash,
                await workspaceActorId(input.projectId, actor.id),
                timestamp
            )
            const draftRow = await options.loadProfile(input.projectId, profileVersionId)
            if (draftRow === null)
                throw new DomainInvariantError('invalid_input', 'Profile disappeared')
            // Only the rows are reused here: every draft and pending version is carried across
            // by field meaning instead of being judged as it stands.
            const impact = await assessChannelProfileImpact(
                input.projectId,
                input.channelId,
                activeRow,
                draftRow,
                input.subjectId
            )

            const sourceProfiles = new Map([[activeRow.id, currentProfile]])
            async function sourceProfile(versionId: string): Promise<ChannelProfileDefinition> {
                const previous = sourceProfiles.get(versionId)
                if (previous !== undefined) return previous
                const row = await options.loadProfile(input.projectId, versionId)
                if (row === null)
                    throw new DomainInvariantError('invalid_input', 'Content rules disappeared')
                const definition = options.parseProfile(row.profileJson)
                sourceProfiles.set(versionId, definition)
                return definition
            }

            const workingDrafts: ChannelProfileImpact[] = []
            for (const row of impact.workingDraftRows) {
                const content = convertTargetContentToProfile(
                    parseJsonObject(row.contentJson, 'publication working draft content'),
                    await sourceProfile(row.profileVersionId),
                    profile
                )
                const validation = compiled.value.validate(content)
                const issues = [
                    ...validation.issues,
                    ...(validation.ok
                        ? await options.validateWorkingDraftMedia(
                              profile,
                              content,
                              input.projectId,
                              input.subjectId
                          )
                        : []),
                ]
                const state = hasValidationErrors(issues) ? 'review_required' : 'compatible'
                if (
                    (
                        await moveWorkingDraftStatement.run(
                            profileVersionId,
                            canonicalJson(content),
                            input.projectId,
                            row.publicationId,
                            row.revision
                        )
                    ).changes !== 1 ||
                    !(await options.updateWorkingDraftAssessment({
                        reviewState: state,
                        issuesJson: JSON.stringify(issues),
                        profileVersionId,
                        updatedByActorId: actor.id,
                        updatedAt: timestamp,
                        projectId: input.projectId,
                        publicationId: row.publicationId,
                    }))
                ) {
                    throw new DomainInvariantError(
                        'write_conflict',
                        `Working draft ${row.publicationId} changed during the profile change`
                    )
                }
                workingDrafts.push({
                    id: row.publicationId,
                    kind: 'working_draft',
                    state,
                    issues,
                })
            }

            const pendingTargets: ChannelProfileImpact[] = []
            for (const row of impact.targetRows) {
                const content = convertTargetContentToProfile(
                    parseJsonObject(row.contentJson, 'publication target content'),
                    await sourceProfile(row.profileVersionId),
                    profile
                )
                const validation = compiled.value.validate(content)
                const issues = [...validation.issues]
                let media: readonly ResolvedTargetMedia[] = []
                if (validation.ok) {
                    try {
                        media = await options.resolveTargetMedia(
                            profile,
                            content,
                            input.projectId,
                            input.subjectId
                        )
                    } catch (error) {
                        if (!(error instanceof DomainInvariantError)) throw error
                        issues.push({
                            path: '/media',
                            code: 'profile.media_incompatible',
                            message: error.message,
                            severity: 'error',
                            source: 'capability',
                        })
                    }
                }
                const state = hasValidationErrors(issues) ? 'review_required' : 'compatible'
                if (state === 'compatible') {
                    const previous = await targetSourceStatement.get(
                        input.projectId,
                        row.publicationId,
                        row.targetRevisionId
                    )
                    if (previous === null)
                        throw new DomainInvariantError('invalid_input', 'Target disappeared')
                    const targetRevisionId = options.createId()
                    await options.insertTargetRevision({
                        id: targetRevisionId,
                        projectId: input.projectId,
                        publicationId: row.publicationId,
                        sequence: (previous.sequence ?? 0) + 1,
                        profileVersionId,
                        sourceRevision: previous.sourceRevision,
                        deliveryMode: row.deliveryMode,
                        mediaReferenceCount: media.length,
                        contentJson: canonicalJson(content),
                        contentHash: contentHash(content),
                        profileHash: profile.profileHash,
                        schemaHash: profile.schemaHash,
                        validationIssuesJson: '[]',
                        createdByActorId: actor.id,
                        createdAt: timestamp,
                    })
                    for (const [position, entry] of media.entries())
                        await options.insertTargetRevisionMedia({
                            id: options.createId(),
                            projectId: input.projectId,
                            targetRevisionId,
                            assetId: entry.reference.assetId,
                            representationId: entry.representation.id,
                            position,
                            contentPath: entry.reference.contentPath,
                            role: entry.reference.role,
                            accessibilityText: entry.accessibilityText,
                            threadPosition: entry.reference.threadPosition,
                            createdAt: timestamp,
                        })
                    if (
                        (
                            await repinTargetStatement.run(
                                targetRevisionId,
                                timestamp,
                                input.projectId,
                                row.publicationId,
                                row.targetRevisionId
                            )
                        ).changes !== 1
                    ) {
                        throw new DomainInvariantError(
                            'write_conflict',
                            `Publication ${row.publicationId} changed during the profile change`
                        )
                    }
                }
                if (
                    !(await options.updatePublicationAssessment({
                        reviewState: state,
                        issuesJson: JSON.stringify(issues),
                        profileVersionId,
                        updatedAt: timestamp,
                        actorId: actor.id,
                        projectId: input.projectId,
                        publicationId: row.publicationId,
                    }))
                ) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not assess publication ${row.publicationId}`
                    )
                }
                pendingTargets.push({
                    id: row.publicationId,
                    kind: 'pending_target',
                    state,
                    issues,
                })
            }

            if (
                (
                    await updateProfileStateStatement.run(
                        'superseded',
                        timestamp,
                        input.projectId,
                        activeRow.id
                    )
                ).changes !== 1 ||
                (
                    await updateProfileStateStatement.run(
                        'active',
                        timestamp,
                        input.projectId,
                        profileVersionId
                    )
                ).changes !== 1 ||
                (
                    await convertChannelStatement.run(
                        profileVersionId,
                        timestamp,
                        input.projectId,
                        input.channelId,
                        activeRow.id
                    )
                ).changes !== 1
            ) {
                throw new DomainInvariantError(
                    'claim_mismatch',
                    `Could not change the profile of channel ${input.channelId}`
                )
            }

            const assessment = {
                currentProfileVersion: activeRow.version,
                proposedProfileVersion: profile.version,
                changes: compareChannelProfiles(currentProfile, profile),
                workingDrafts,
                pendingTargets,
                hasReviewRequired: [...workingDrafts, ...pendingTargets].some(
                    impact => impact.state === 'review_required'
                ),
            }
            await options.insertAuditEvent({
                id: options.createId(),
                projectId: input.projectId,
                actorId: actor.id,
                action: 'channel.profile_activated',
                entityType: 'channel',
                entityId: input.channelId,
                metadataJson: JSON.stringify({
                    previousProfileVersionId: activeRow.id,
                    profileVersionId,
                    previousProfileId: activeRow.profileId,
                    profileId: profile.id,
                    executionMode: 'manual',
                    compatibleWorkingDraftIds: workingDrafts
                        .filter(candidate => candidate.state === 'compatible')
                        .map(candidate => candidate.id),
                    reviewRequiredWorkingDraftIds: workingDrafts
                        .filter(candidate => candidate.state === 'review_required')
                        .map(candidate => candidate.id),
                    compatibleTargetIds: pendingTargets
                        .filter(candidate => candidate.state === 'compatible')
                        .map(candidate => candidate.id),
                    reviewRequiredTargetIds: pendingTargets
                        .filter(candidate => candidate.state === 'review_required')
                        .map(candidate => candidate.id),
                }),
                createdAt: timestamp,
            })

            const updatedChannel = await options.loadChannel(input.projectId, input.channelId)
            const updatedProfile = await options.loadProfile(input.projectId, profileVersionId)
            if (updatedChannel === null || updatedProfile === null) {
                throw new DomainInvariantError('invalid_input', 'Converted profile disappeared')
            }
            return {
                upgraded: true,
                channel: toChannel(updatedChannel),
                profile: options.toProfileVersion(updatedProfile),
                assessment,
            }
        }
    )

    return {
        ...profileReadStore.api,

        async createChannelProfileDraft(
            input: CreateChannelProfileDraftInput
        ): Promise<ChannelProfileVersion | null> {
            return createChannelProfileDraftTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                channelId: requireNonBlank(input.channelId, 'channelId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },

        async convertChannelProfile(
            input: ConvertChannelProfileInput
        ): Promise<ChannelProfileConversionResult | null> {
            return convertChannelProfileTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                channelId: requireNonBlank(input.channelId, 'channelId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },

        async activateChannelProfile(
            input: ActivateChannelProfileInput
        ): Promise<ChannelProfileActivationResult | null> {
            return activateChannelProfileTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                channelId: requireNonBlank(input.channelId, 'channelId'),
                profileVersionId: requireNonBlank(input.profileVersionId, 'profileVersionId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },
    }
}

function profileForDraft(
    profile: ChannelProfileDraftDefinition,
    activeRow: ProfileRow
): ChannelProfileDefinition {
    if (profile.id !== undefined && profile.id !== activeRow.profileId) {
        throw new DomainInvariantError(
            'invalid_input',
            `A channel profile draft cannot change profile identity from ${activeRow.profileId}`
        )
    }
    if (profile.origin !== undefined && profile.origin !== activeRow.origin) {
        throw new DomainInvariantError(
            'invalid_input',
            `A channel profile draft cannot change profile origin from ${activeRow.origin}`
        )
    }

    try {
        return fingerprintChannelProfile(
            {
                ...profile,
                id: activeRow.profileId,
                version: activeRow.version + 1,
                origin: activeRow.origin,
                profileHash: '',
                schemaHash: '',
            },
            value => `sha256:${createHash('sha256').update(value).digest('hex')}`
        )
    } catch {
        throw new DomainInvariantError(
            'invalid_content',
            'Channel profile must contain only JSON values'
        )
    }
}

function normalizeOptionalProfileRevision(value: number | undefined): number | undefined {
    if (value === undefined) return undefined
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new DomainInvariantError(
            'invalid_input',
            'Profile expectedRevision must be a non-negative safe integer'
        )
    }
    return value
}
