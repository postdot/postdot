import {
    defaultDeliveryMode,
    adaptSourceContentToProfile,
    createJob,
    createPost,
    createPublication,
    DomainInvariantError,
    requireNonBlank,
    requireTimestamp,
    trackTargetContent,
    validateSourceContent,
    type ChannelProfileDefinition,
    type ChannelProfileCompiler,
    type DeliveryMode,
    type Publication,
    type Post,
    type PublicationReviewState,
    type ProjectTag,
    type GifTargetDecision,
    type ValidationIssue,
} from '@postdot/core'

import { createChannelCadenceStore } from '../channel-cadence'
import { defineTransaction, type DatabaseHandle } from '../client'
import type {
    AddPostDestinationsInput,
    CreatePostInput,
    CreatedPost,
    SavePostSourceInput,
} from '../manual-store'
import { mapSequential } from '../sql/sequential'
import { readChannelGifReupload, type PinnedGif } from './channel-gif'
import {
    canonicalJson,
    contentHash,
    invalidProfileError,
    invalidSourceContentError,
    invalidTargetContentError,
    isRecord,
    parseProfile,
} from './content-codec'
import { CsvImportReceiptConflictError, type CsvImportReceiptKey } from './csv-import-receipt-store'
import { toActor, toPost, toPublication, toPublisher } from './mappers'
import { createMarketingReader } from './marketing-store'
import { postTitleAfter } from './post-title'
import type { ProjectMemberApprovalPolicy } from './project-approval-policy'
import { toChannel, toProject } from './project-channel-mappers'
import type {
    ActorRow,
    ProfileRow,
    PostRow,
    PublicationChannelRow,
    PublicationRow,
    ProjectRow,
    ResolvedTargetMedia,
} from './rows'
import { publicationColumns } from './sql-fragments'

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

export interface PublicationCreationStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly profileCompiler: ChannelProfileCompiler
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadChannel: (
        projectId: string,
        channelId: string
    ) => Promise<PublicationChannelRow | null>
    readonly loadProfile: (projectId: string, profileId: string) => Promise<ProfileRow | null>
    readonly assessWorkingDraftMedia: (
        profile: ChannelProfileDefinition,
        content: unknown,
        projectId: string,
        subjectId: string
    ) => Promise<readonly ValidationIssue[]>
    readonly resolveTargetMedia: (
        profile: ChannelProfileDefinition,
        content: Record<string, unknown>,
        projectId: string,
        subjectId: string
    ) => Promise<readonly ResolvedTargetMedia[]>
    readonly insertJob: (input: JobInsert) => Promise<unknown>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
    readonly loadApprovalPolicy: (
        projectId: string,
        userId: string
    ) => Promise<ProjectMemberApprovalPolicy>
    /**
     * Writes the CSV import receipt inside this transaction. Fenced by the
     * attempt's ownership token; a lost token raises and rolls the creation
     * back, so a post can never exist without its receipt saying so.
     */
    readonly completeCsvImportReceipt?: (
        input: CsvImportReceiptKey & {
            readonly ownershipToken: string
            readonly postId: string
            readonly at: number
        }
    ) => Promise<void>
}

export function createPublicationCreationStore(
    database: DatabaseHandle,
    options: PublicationCreationStoreOptions
) {
    const cadence = createChannelCadenceStore(database)
    const sql = database.sql

    const loadProjectStatement = sql.statement<ProjectRow, [projectId: string]>(`
        select id,
               name,
               time_zone as timeZone,
               primary_category_id as primaryCategoryId,
               client_id as clientId,
               marketing_enabled as marketingEnabled,
               created_at as createdAt,
               updated_at as updatedAt
        from projects
        where id = ?1
    `)
    const loadPostStatement = sql.statement<PostRow, [string, string]>(`
        select id, project_id as projectId, title, source_content as sourceContentJson,
               source_revision as sourceRevision, created_by_actor_id as createdByActorId,
               assignee_user_id as assigneeUserId,
               created_at as createdAt, updated_at as updatedAt
        from posts where project_id = ?1 and id = ?2
    `)
    const loadComposerDraftStatement = sql.statement<
        { readonly id: string; readonly revision: number },
        [projectId: string, ownerActorId: string]
    >(`
        select id, revision
        from publication_composer_drafts
        where project_id = ?1 and owner_actor_id = ?2
    `)
    const deleteComposerDraftStatement = sql.statement<
        { changes: number },
        [projectId: string, ownerActorId: string]
    >(`
        delete from publication_composer_drafts
        where project_id = ?1 and owner_actor_id = ?2
    `)

    const insertPostStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            title: string | null,
            sourceContentJson: string,
            sourceRevision: number,
            actorId: string,
            now: number,
            submissionId: string | null,
        ]
    >(`
        insert into posts (
            id,
            project_id,
            title,
            source_content,
            source_revision,
            created_by_actor_id,
            created_at,
            updated_at,
            submission_id
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8)
    `)
    const loadSubmittedPostStatement = sql.statement<
        { readonly id: string },
        [projectId: string, actorId: string, submissionId: string]
    >(`
        select id from posts
        where project_id = ?1 and created_by_actor_id = ?2 and submission_id = ?3
    `)
    const loadPostPublicationsStatement = sql.statement<PublicationRow, [string, string]>(`
        select ${publicationColumns}
        from publications
        where publications.project_id = ?1 and publications.post_id = ?2
        order by publications.created_at, publications.id
    `)
    const insertPublicationStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            postId: string,
            channelId: string,
            targetRevisionId: string | null,
            deliveryMode: DeliveryMode,
            reviewState: PublicationReviewState,
            state: Publication['state'],
            scheduledAt: number | null,
            createdByActorId: string,
            scheduledByActorId: string | null,
            stateChangedByActorId: string,
            lastAssessedProfileVersionId: string | null,
            profileAssessmentIssuesJson: string,
            now: number,
        ]
    >(`
        insert into publications (
            id,
            project_id,
            post_id,
            channel_id,
            confirmed_destination_revision,
            target_revision_id,
            delivery_mode,
            review_state,
            state,
            scheduled_at,
            created_by_actor_id,
            scheduled_by_actor_id,
            state_changed_by_actor_id,
            last_assessed_profile_version_id,
            profile_assessment_issues_json,
            created_at,
            updated_at
        )
        values (?1, ?2, ?3, ?4, (select destination_revision from project_channel_contexts as channels where project_id = ?2 and id = ?4), ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)
    `)
    const insertWorkingDraftStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            publicationId: string,
            profileVersionId: string,
            sourceRevision: number,
            baseSourceContentJson: string,
            contentJson: string,
            reviewState: PublicationReviewState,
            validationIssuesJson: string,
            lastAssessedProfileVersionId: string | null,
            updatedByActorId: string,
            now: number,
        ]
    >(`
        insert into publication_working_drafts (
            id,
            project_id,
            publication_id,
            profile_version_id,
            source_revision,
            base_source_content,
            content_json,
            review_state,
            validation_issues_json,
            last_assessed_profile_version_id,
            revision,
            updated_by_actor_id,
            created_at,
            updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?12, ?12)
    `)
    const insertTargetRevisionStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            publicationId: string,
            sequence: number,
            profileVersionId: string,
            sourceRevision: number,
            deliveryMode: DeliveryMode,
            mediaReferenceCount: number,
            contentJson: string,
            contentHash: string,
            profileHash: string,
            schemaHash: string,
            validationIssuesJson: string,
            createdByActorId: string,
            now: number,
            utmParamsJson: string | null,
        ]
    >(`
        insert into publication_target_revisions (
            id,
            project_id,
            publication_id,
            sequence,
            profile_version_id,
            source_revision,
            delivery_mode,
            media_reference_count,
            content_json,
            content_hash,
            profile_hash,
            schema_hash,
            validation_issues_json,
            created_by_actor_id,
            created_at,
            utm_params_json
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
    `)
    const marketingReader = createMarketingReader(database)
    /**
     * The GIF this publication carries and how its channel receives it. Pinned with the
     * revision, so a retry reproduces the same decision and the result can say why a channel got
     * no GIF.
     */
    const insertPublicationGifStatement = sql.statement<
        void,
        [
            publicationId: string,
            provider: string,
            gifId: string,
            url: string,
            title: string,
            previewUrl: string,
            width: number | null,
            height: number | null,
            delivery: string,
            omittedReason: string | null,
            createdAt: number,
        ]
    >(`
        insert into publication_gifs (
            publication_id,
            provider,
            gif_id,
            url,
            title,
            preview_url,
            width,
            height,
            delivery,
            omitted_reason,
            created_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
        on conflict (publication_id) do update set
            provider = excluded.provider,
            gif_id = excluded.gif_id,
            url = excluded.url,
            title = excluded.title,
            preview_url = excluded.preview_url,
            width = excluded.width,
            height = excluded.height,
            delivery = excluded.delivery,
            omitted_reason = excluded.omitted_reason,
            created_at = excluded.created_at
    `)
    const insertTargetRevisionMediaStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            targetRevisionId: string,
            assetId: string,
            representationId: string,
            position: number,
            contentPath: string,
            role: string | null,
            accessibilityText: string | null,
            threadPosition: number | null,
            createdAt: number,
        ]
    >(`
        insert into publication_revision_media (
            id,
            project_id,
            target_revision_id,
            asset_id,
            representation_id,
            position,
            content_path,
            role,
            accessibility_text,
            thread_position,
            created_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
    `)
    const loadProjectTagStatement = sql.statement<
        { readonly id: string; readonly state: ProjectTag['state'] },
        [projectId: string, tagId: string]
    >(`
        select id, state
        from project_tags
        where project_id = ?1
          and id = ?2
    `)
    const insertPublicationTagStatement = sql.statement<
        void,
        [projectId: string, publicationId: string, tagId: string, createdAt: number]
    >(`
        insert into publication_tags (
            project_id,
            publication_id,
            tag_id,
            created_at
        ) values (?1, ?2, ?3, ?4)
    `)

    const createPostTransaction = defineTransaction(
        database,
        async (request: CreatePostInput, existingPost?: Post): Promise<CreatedPost | null> => {
            const timestamp = requireTimestamp(options.now(), 'now')
            // From here on "now" is a schedule like any other: every rule below that asks whether
            // a publication has a time, the approval policy first, applies to it.
            const input: CreatePostInput = {
                ...request,
                publications: request.publications.map(publication => {
                    if (publication.publishNow !== true) return publication
                    if (publication.scheduledAt != null || publication.planned === true) {
                        throw new DomainInvariantError(
                            'invalid_input',
                            'publishNow replaces scheduledAt and planned'
                        )
                    }
                    return { ...publication, scheduledAt: timestamp }
                }),
            }
            if (input.publications.length === 0) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'At least one publication is required'
                )
            }

            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            const projectRow = await loadProjectStatement.get(input.projectId)
            if (actorRow === null || projectRow === null) return null

            // A member whose publications need approval writes a draft and asks
            // somebody else to give it a time; a project owner keeps their own
            // powers and schedules directly. Planning a time is not scheduling
            // one: a planned publication publishes nothing, so the gate awaits
            // its confirmation instead.
            if (
                input.publications.some(
                    publication => publication.scheduledAt != null && publication.planned !== true
                ) &&
                (await options.loadApprovalPolicy(input.projectId, input.subjectId))
                    .requiresApproval
            ) {
                throw new DomainInvariantError(
                    'approval_required',
                    'This project needs someone else to approve your publications before they are scheduled'
                )
            }

            // Promoting a composer composition consumes its autosave draft in this
            // transaction (journeys-01), but only when the creation names the exact
            // draft that is still current. An absent named draft was already consumed
            // (for example by another tab scheduling the same composition), and a
            // different current draft is newer work in progress from another tab:
            // creation proceeds either way and leaves that draft untouched, so an
            // older tab can neither deadlock nor delete the newer recovery draft.
            let consumeComposerDraft = false
            if (existingPost === undefined && input.composerDraft !== undefined) {
                const composerDraft = await loadComposerDraftStatement.get(
                    projectRow.id,
                    actorRow.id
                )
                consumeComposerDraft =
                    composerDraft !== null &&
                    composerDraft.id === input.composerDraft.expectedDraftId &&
                    composerDraft.revision === input.composerDraft.expectedRevision
            }

            const project = toProject(projectRow)
            const actor = toActor(actorRow)
            const post =
                existingPost ??
                createPost({
                    id: options.createId(),
                    project,
                    createdBy: actor,
                    title: input.title,
                    sourceContent: input.sourceContent,
                    now: timestamp,
                })

            const publicationEntries = await mapSequential(
                input.publications,
                async publicationInput => {
                    const channelRow = await options.loadChannel(
                        project.id,
                        publicationInput.channelId
                    )
                    if (channelRow === null) {
                        throw new DomainInvariantError(
                            'project_mismatch',
                            `Channel ${publicationInput.channelId} does not belong to project`
                        )
                    }
                    if (channelRow.state !== 'active') {
                        throw new DomainInvariantError(
                            'invalid_transition',
                            `Cannot create a publication for an ${channelRow.state} channel`
                        )
                    }

                    const tagIds =
                        publicationInput.tagIds === undefined
                            ? []
                            : [
                                  ...new Set(
                                      publicationInput.tagIds.map(tagId =>
                                          requireNonBlank(tagId, 'tagId')
                                      )
                                  ),
                              ]
                    for (const tagId of tagIds) {
                        const tag = await loadProjectTagStatement.get(input.projectId, tagId)
                        if (tag === null) {
                            throw new DomainInvariantError(
                                'invalid_input',
                                'Every publication tag must belong to the project'
                            )
                        }
                        if (tag.state === 'archived') {
                            throw new DomainInvariantError(
                                'invalid_transition',
                                'Archived tags cannot be newly assigned to a publication'
                            )
                        }
                    }

                    const profileRow = await options.loadProfile(
                        project.id,
                        channelRow.profileVersionId
                    )
                    if (profileRow === null || profileRow.channelId !== channelRow.id) {
                        throw new DomainInvariantError(
                            'invalid_input',
                            `Channel ${channelRow.id} has no available profile`
                        )
                    }
                    const profileResult = options.profileCompiler.compile(
                        parseProfile(profileRow.profileJson)
                    )
                    if (!profileResult.ok) throw invalidProfileError(profileResult.issues)
                    const profile = profileResult.value.profile
                    const reuploadEnabled = await readChannelGifReupload(database, channelRow.id)
                    let gifDecision: GifTargetDecision | undefined
                    const targetContent =
                        publicationInput.targetContent ??
                        adaptSourceContentToProfile(post.sourceContent, profile, {
                            reuploadEnabled,
                            onDecide: decision => {
                                gifDecision = decision
                            },
                        })
                    const gif: PinnedGif | null =
                        post.sourceContent.gif === undefined || gifDecision === undefined
                            ? null
                            : {
                                  reference: post.sourceContent.gif,
                                  delivery: gifDecision.delivery,
                                  omittedReason: gifDecision.omittedReason,
                              }
                    if (!isRecord(targetContent)) {
                        throw new DomainInvariantError(
                            'invalid_content',
                            'Publication target content must be a JSON object'
                        )
                    }
                    const validation = profileResult.value.validate(targetContent)
                    const mediaIssues =
                        publicationInput.scheduledAt == null
                            ? await options.assessWorkingDraftMedia(
                                  profile,
                                  targetContent,
                                  project.id,
                                  input.subjectId
                              )
                            : []
                    const validationIssues = [...validation.issues, ...mediaIssues]
                    const reviewState: PublicationReviewState =
                        validation.ok && mediaIssues.length === 0 ? 'compatible' : 'review_required'
                    if (
                        publicationInput.scheduledAt != null &&
                        (!validation.ok || mediaIssues.length > 0)
                    ) {
                        throw invalidTargetContentError(validationIssues)
                    }
                    // Scheduling pins the target revision now: freeze the
                    // effective tracking params with it and refuse the
                    // schedule when the tracked form would break the
                    // channel's limits. Later renames, toggles and opt-out
                    // changes cannot rewrite this approved payload.
                    const deliveryMode =
                        publicationInput.deliveryMode ??
                        defaultDeliveryMode({
                            executionMode: channelRow.executionMode,
                            executionKind: profile.execution.kind,
                            connectionState: channelRow.connectionState,
                        })
                    let utmParamsJson: string | null = null
                    if (publicationInput.scheduledAt != null && deliveryMode === 'automatic') {
                        const frozen = await marketingReader.readFrozenUtmParams(
                            project.id,
                            post.id,
                            channelRow.id,
                            channelRow.profileVersionId
                        )
                        if (frozen !== null) {
                            const trackedValidation = profileResult.value.validate(
                                trackTargetContent(targetContent, frozen, profile)
                            )
                            if (!trackedValidation.ok) {
                                throw new DomainInvariantError(
                                    'invalid_content',
                                    `Publication target content exceeds channel limits after link tracking: ${trackedValidation.issues
                                        .filter(issue => issue.severity === 'error')
                                        .map(issue => issue.message)
                                        .join('; ')}`
                                )
                            }
                            utmParamsJson = JSON.stringify(frozen)
                        }
                    }
                    const targetMedia =
                        publicationInput.scheduledAt == null
                            ? []
                            : await options.resolveTargetMedia(
                                  profile,
                                  targetContent,
                                  project.id,
                                  input.subjectId
                              )
                    const targetContentJson = canonicalJson(targetContent)
                    if (
                        deliveryMode === 'automatic' &&
                        (profile.execution.kind === 'manual' ||
                            channelRow.executionMode === 'manual')
                    ) {
                        throw new DomainInvariantError(
                            'invalid_input',
                            `Channel ${channelRow.id} is published by hand`
                        )
                    }
                    const targetRevisionId =
                        publicationInput.scheduledAt == null ? null : options.createId()
                    const publication = createPublication({
                        id: options.createId(),
                        project,
                        post,
                        channel: toChannel(channelRow),
                        createdBy: actor,
                        targetRevisionId,
                        deliveryMode,
                        reviewState,
                        scheduledAt: publicationInput.scheduledAt,
                        planned: publicationInput.planned === true,
                        now: timestamp,
                    })
                    return {
                        publication,
                        profile,
                        profileVersionId: channelRow.profileVersionId,
                        targetContent,
                        targetContentJson,
                        targetMedia,
                        gif,
                        validationIssues,
                        utmParamsJson,
                        tagIds,
                        workingDraftId: options.createId(),
                        targetRevisionId,
                        publisher: channelRow.publisherId === null ? null : toPublisher(channelRow),
                    }
                }
            )
            const publications = publicationEntries.map(entry => entry.publication)
            // Planned publications never count against cadence, so they are not
            // planning candidates; confirmation re-checks limits then.
            await cadence.check({
                projectId: input.projectId,
                actorId: actor.id,
                now: timestamp,
                confirmation: input.cadenceConfirmation,
                candidates: publicationEntries
                    .filter(entry => entry.publication.state !== 'planned')
                    .map((entry, index) => ({
                        id: `new:${index}`,
                        actualId: entry.publication.id,
                        channelId: entry.publication.channelId,
                        at: entry.publication.scheduledAt,
                    })),
            })

            if (existingPost === undefined) {
                await insertPostStatement.run(
                    post.id,
                    project.id,
                    post.title,
                    canonicalJson(post.sourceContent),
                    post.sourceRevision,
                    actor.id,
                    timestamp,
                    input.submissionId ?? null
                )
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: project.id,
                    actorId: actor.id,
                    action: 'post.created',
                    entityType: 'post',
                    entityId: post.id,
                    metadataJson: JSON.stringify({ title: post.title }),
                    createdAt: timestamp,
                })
            }

            for (const entry of publicationEntries) {
                const { publication } = entry
                await insertPublicationStatement.run(
                    publication.id,
                    project.id,
                    post.id,
                    publication.channelId,
                    entry.targetRevisionId,
                    publication.deliveryMode,
                    publication.reviewState,
                    publication.state,
                    publication.scheduledAt,
                    publication.createdByActorId,
                    publication.scheduledByActorId,
                    publication.stateChangedByActorId,
                    entry.profileVersionId,
                    JSON.stringify(entry.validationIssues),
                    timestamp
                )
                await insertWorkingDraftStatement.run(
                    entry.workingDraftId,
                    project.id,
                    publication.id,
                    entry.profileVersionId,
                    post.sourceRevision,
                    canonicalJson(post.sourceContent),
                    entry.targetContentJson,
                    publication.reviewState,
                    JSON.stringify(entry.validationIssues),
                    entry.profileVersionId,
                    actor.id,
                    timestamp
                )
                if (entry.targetRevisionId !== null) {
                    await insertTargetRevisionStatement.run(
                        entry.targetRevisionId,
                        project.id,
                        publication.id,
                        1,
                        entry.profileVersionId,
                        post.sourceRevision,
                        publication.deliveryMode,
                        entry.targetMedia.length,
                        entry.targetContentJson,
                        contentHash(entry.targetContent),
                        entry.profile.profileHash,
                        entry.profile.schemaHash,
                        JSON.stringify(entry.validationIssues),
                        actor.id,
                        timestamp,
                        entry.utmParamsJson
                    )
                    if (entry.gif !== null) {
                        await insertPublicationGifStatement.run(
                            publication.id,
                            entry.gif.reference.provider,
                            entry.gif.reference.id,
                            entry.gif.reference.url,
                            entry.gif.reference.title,
                            entry.gif.reference.previewUrl,
                            entry.gif.reference.width ?? null,
                            entry.gif.reference.height ?? null,
                            entry.gif.delivery,
                            entry.gif.omittedReason,
                            timestamp
                        )
                    }
                    for (const [position, targetMedia] of entry.targetMedia.entries()) {
                        await insertTargetRevisionMediaStatement.run(
                            options.createId(),
                            project.id,
                            entry.targetRevisionId,
                            targetMedia.reference.assetId,
                            targetMedia.representation.id,
                            position,
                            targetMedia.reference.contentPath,
                            targetMedia.reference.role,
                            targetMedia.accessibilityText,
                            targetMedia.reference.threadPosition,
                            timestamp
                        )
                    }
                }
                for (const tagId of entry.tagIds) {
                    await insertPublicationTagStatement.run(
                        project.id,
                        publication.id,
                        tagId,
                        timestamp
                    )
                }
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: project.id,
                    actorId: actor.id,
                    action: 'publication.created',
                    entityType: 'publication',
                    entityId: publication.id,
                    metadataJson: JSON.stringify({
                        channelId: publication.channelId,
                        scheduledAt: publication.scheduledAt,
                        state: publication.state,
                        deliveryMode: publication.deliveryMode,
                        tagIds: entry.tagIds,
                        provider:
                            publication.deliveryMode === 'manual'
                                ? 'manual'
                                : (entry.publisher?.kind ?? null),
                    }),
                    createdAt: timestamp,
                })

                if (
                    entry.publisher !== null &&
                    publication.deliveryMode === 'automatic' &&
                    publication.state === 'scheduled' &&
                    publication.scheduledAt !== null
                ) {
                    const job = createJob({
                        id: options.createId(),
                        publication,
                        publisher: entry.publisher,
                        runAt: publication.scheduledAt,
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
            }

            if (consumeComposerDraft) {
                await deleteComposerDraftStatement.run(project.id, actor.id)
            }

            // The receipt commits with everything above or not at all. An
            // attempt that lost ownership mid-creation raises here and rolls
            // its post back; the attempt that took the row over creates the
            // one surviving post.
            if (input.importReceipt !== undefined && existingPost === undefined) {
                if (options.completeCsvImportReceipt === undefined)
                    throw new CsvImportReceiptConflictError()
                await options.completeCsvImportReceipt({
                    projectId: project.id,
                    importId: requireNonBlank(input.importReceipt.importId, 'importId'),
                    rowIndex: input.importReceipt.rowIndex,
                    ownershipToken: requireNonBlank(
                        input.importReceipt.ownershipToken,
                        'ownershipToken'
                    ),
                    postId: post.id,
                    at: timestamp,
                })
            }

            return { post, publications }
        }
    )

    async function loadSubmittedPost(input: CreatePostInput): Promise<CreatedPost | null> {
        const { submissionId } = input
        if (submissionId === undefined) return null
        return database.sql.transaction(async () => {
            const actor = await options.loadActor(input.projectId, input.subjectId)
            if (actor === null) return null
            const submitted = await loadSubmittedPostStatement.get(
                input.projectId,
                actor.id,
                requireNonBlank(submissionId, 'submissionId')
            )
            const row =
                submitted === null
                    ? null
                    : await loadPostStatement.get(input.projectId, submitted.id)
            if (row === null) return null
            const publications = await loadPostPublicationsStatement.all(input.projectId, row.id)
            return { post: toPost(row), publications: publications.map(toPublication) }
        }, 'deferred')
    }

    return {
        async getPost(projectId: string, postId: string, subjectId: string): Promise<Post | null> {
            return database.sql.transaction(async () => {
                if ((await options.loadActor(projectId, subjectId)) === null) return null
                const row = await loadPostStatement.get(projectId, postId)
                return row === null ? null : toPost(row)
            }, 'deferred')
        },
        async savePostSource(input: SavePostSourceInput): Promise<Post | null> {
            return database.sql.transaction(async () => {
                return defineTransaction(database, async () => {
                    const actor = await options.loadActor(input.projectId, input.subjectId)
                    const row = await loadPostStatement.get(input.projectId, input.postId)
                    if (actor === null || row === null) return null
                    if (row.sourceRevision !== input.expectedSourceRevision) {
                        throw new DomainInvariantError(
                            'write_conflict',
                            'The source post changed before it could be saved'
                        )
                    }
                    const validation = validateSourceContent(input.sourceContent)
                    if (!validation.ok) throw invalidSourceContentError(validation.issues)
                    for (const media of validation.value.media) {
                        const asset = await sql
                            .statement(
                                'select id from media_assets where project_id = ?1 and id = ?2 and state = ?3 and deleted_at is null and deletion_requested_at is null'
                            )
                            .get(input.projectId, media.assetId, 'ready')
                        if (asset === null)
                            throw new DomainInvariantError(
                                'invalid_content',
                                'Source media must be available in this project'
                            )
                    }
                    const content = canonicalJson(validation.value)
                    const previous = toPost(row)
                    if (content === canonicalJson(previous.sourceContent)) return previous
                    const timestamp = requireTimestamp(options.now(), 'now')
                    const result = await sql
                        .statement(
                            `update posts set source_content = ?1, source_revision = source_revision + 1, updated_at = ?2, title = ?6 where project_id = ?3 and id = ?4 and source_revision = ?5`
                        )
                        .run(
                            content,
                            timestamp,
                            input.projectId,
                            input.postId,
                            input.expectedSourceRevision,
                            postTitleAfter(previous.title, previous.sourceContent, validation.value)
                        )
                    if (result.changes !== 1)
                        throw new DomainInvariantError(
                            'write_conflict',
                            'The source post changed before it could be saved'
                        )
                    await options.insertAuditEvent({
                        id: options.createId(),
                        projectId: input.projectId,
                        actorId: actor.id,
                        action: 'post.source.updated',
                        entityType: 'post',
                        entityId: input.postId,
                        metadataJson: JSON.stringify({
                            fromSourceRevision: row.sourceRevision,
                            toSourceRevision: row.sourceRevision + 1,
                        }),
                        createdAt: timestamp,
                    })
                    return toPost((await loadPostStatement.get(input.projectId, input.postId))!)
                }).immediate()
            }, 'immediate')
        },
        async addPostDestinations(input: AddPostDestinationsInput): Promise<CreatedPost | null> {
            return defineTransaction(database, async () => {
                if ((await options.loadActor(input.projectId, input.subjectId)) === null)
                    return null
                const row = await loadPostStatement.get(input.projectId, input.postId)
                if (row === null) return null
                if (row.sourceRevision !== input.expectedSourceRevision) {
                    throw new DomainInvariantError(
                        'write_conflict',
                        'The source post changed before destinations were added'
                    )
                }
                const existingChannels = new Set(
                    (
                        await sql
                            .statement<{ channelId: string }, [string, string]>(
                                'select channel_id as channelId from publications where project_id = ?1 and post_id = ?2'
                            )
                            .all(input.projectId, input.postId)
                    ).map(item => item.channelId)
                )
                const newChannels = new Set<string>()
                for (const item of input.publications) {
                    if (
                        (existingChannels.has(item.channelId) || newChannels.has(item.channelId)) &&
                        !input.confirmExistingChannels
                    ) {
                        throw new DomainInvariantError(
                            'invalid_transition',
                            'Adding another publication for an existing channel requires confirmation'
                        )
                    }
                    newChannels.add(item.channelId)
                }
                const post = toPost(row)
                return createPostTransaction.immediate(
                    {
                        projectId: input.projectId,
                        subjectId: input.subjectId,
                        title: post.title,
                        sourceContent: post.sourceContent,
                        publications: input.publications.map(item => ({
                            channelId: item.channelId,
                            deliveryMode: item.deliveryMode,
                            scheduledAt: null,
                        })),
                    },
                    post
                )
            }).immediate()
        },
        /** Internal same-post creation; callers own source/profile concurrency and authorization. */
        async createPublicationsForPost(
            input: CreatePostInput,
            post: Post
        ): Promise<CreatedPost | null> {
            return createPostTransaction.immediate(input, post)
        },
        async createPost(input: CreatePostInput): Promise<CreatedPost | null> {
            const request = {
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            }
            const already = await loadSubmittedPost(request)
            if (already !== null) return already
            try {
                return await createPostTransaction.immediate(request)
            } catch (error) {
                // Both calls may have been on their way at once: the second meets the first one's
                // row, and its answer is that post.
                const other = await loadSubmittedPost(request)
                if (other !== null) return other
                throw error
            }
        },
    }
}
