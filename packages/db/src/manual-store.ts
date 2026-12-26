import {
    ChannelProfileCompiler,
    DomainInvariantError,
    createJob,
    requireNonBlank,
    type ActedThrough,
    type Channel,
    type ChannelProfileImpactAssessment,
    type ChannelProfileDefinition,
    type ChannelProfileDraftDefinition,
    type ChannelProfileVersionState,
    type DeliveryMode,
    type Post,
    type Publication,
    type PublicationReviewLinkDecision,
    type PublicationReviewState,
    type RemoteEditContent,
    type SourceContent,
    type TargetContent,
    type Timestamp,
} from '@postdot/core'

import { createAuditEventWriter } from './acting-through'
import type { AssistantDueRunReason } from './assistant-due-store'
import { createChannelCadenceStore } from './channel-cadence'
import { recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { createChannelLifecycleStore } from './manual-store/channel-lifecycle-store'
import { createChannelProfileStore } from './manual-store/channel-profile-store'
import { parseProfile } from './manual-store/content-codec'
import { createCsvImportReceiptStore } from './manual-store/csv-import-receipt-store'
import { toAuditEvent, toProfileVersion, toPublication, toPublisher } from './manual-store/mappers'
import { createMarketingReader, createMarketingStore } from './manual-store/marketing-store'
import { createPostCommentStore } from './manual-store/post-comment-store'
import { createPostIdeaStore } from './manual-store/post-idea-store'
import { createPostTrashStore } from './manual-store/post-trash-store'
import { createProjectActivityStore } from './manual-store/project-activity-store'
import { createProjectMemberApprovalPolicyReader } from './manual-store/project-approval-policy'
import { createProjectChannelStore } from './manual-store/project-channel-store'
import { createPublicationAuthoringStore } from './manual-store/publication-authoring-store'
import { createPublicationBulkEditStore } from './manual-store/publication-bulk-edit-store'
import { createPublicationCancellationStore } from './manual-store/publication-cancellation-store'
import { createPublicationComposerDraftStore } from './manual-store/publication-composer-draft-store'
import { createPublicationCreationStore } from './manual-store/publication-creation-store'
import { createPublicationDraftLifecycleStore } from './manual-store/publication-draft-lifecycle-store'
import {
    assessPinnedTargetMedia,
    assessWorkingDraftMedia,
    resolveTargetMedia,
} from './manual-store/publication-media'
import { createPublicationMoveStore } from './manual-store/publication-move-store'
import { createPublicationOutcomeStore } from './manual-store/publication-outcome-store'
import { createPublicationRetryStore } from './manual-store/publication-retry-store'
import { createPublicationSchedulingStore } from './manual-store/publication-scheduling-store'
import type {
    ActorRow,
    AuditEventRow,
    PostSourceRow,
    ProfileRow,
    PublicationChannelRow,
    PublicationRow,
} from './manual-store/rows'
import { createSearchStore } from './manual-store/search-store'
import { publicationColumns } from './manual-store/sql-fragments'
import type { MediaAssetStore } from './media-asset-store'
import { createPublicationDestinationStore } from './publication-destination-store'
import { createPublicationRecurrenceStore } from './publication-recurrence-store'
import { createTaxonomyStore } from './taxonomy-store'

export type { SetPublicationRecurrenceInput } from './publication-recurrence-store'
import type { PublicationMovement } from './publication-move-state'
import type {
    PublicationThreadMessage,
    ThreadReceiptValidationInput,
} from './publication-thread-store'
import { createWorkspaceChannelStore } from './workspace-channel-store'

export type {
    ArchiveChannelInput,
    ChannelLifecycleBlockerCode,
    ChannelLifecycleUpdateResult,
    DeleteChannelInput,
    DeleteChannelResult,
    RenameChannelInput,
    RestoreChannelInput,
} from './manual-store/channel-lifecycle-store'
export type {
    PublicationCsvExportOptions,
    PublicationCsvExportRow,
    PublicationListState,
    PublicationListSort,
    PublicationSummaryCounts,
    PublicationSummaryPage,
    PublicationSummaryPageOptions,
} from './manual-store/publication-read-store'
export type {
    ChannelListItem,
    CreateChannelInput,
    CreateProjectInput,
    CreatedProject,
    UpdateProjectTimeZoneInput,
} from './manual-store/project-channel-store'
export type {
    CreatePostCommentInput,
    DeletePostCommentInput,
    PostCommentAuthorInput,
    PostCommentWriteResult,
    SetPostCommentResolvedInput,
    UnresolvedCommentCount,
    UpdatePostCommentInput,
} from './manual-store/post-comment-store'
export type {
    CampaignDeleteResult,
    CampaignWriteResult,
    CreateCampaignInput,
    DeleteCampaignInput,
    DispatchMarketing,
    MarketingStoreOptions,
    PostMarketing,
    PostMarketingWriteResult,
    ProjectMarketing,
    SetPostMarketingInput,
    SetProjectMarketingInput,
    UpdateCampaignInput,
} from './manual-store/marketing-store'
export type {
    CreateIdeaInput,
    IdeaRecord,
    SetPostAssigneeInput,
    SetPostAssigneeResult,
} from './manual-store/post-idea-store'
export type {
    ListProjectActivityInput,
    ProjectActivityEntry,
    ProjectActivityKind,
} from './manual-store/project-activity-store'
export {
    projectActivityDefaultLimit,
    projectActivityMaximumLimit,
} from './manual-store/project-activity-store'
export type { ProjectMemberApprovalPolicy } from './manual-store/project-approval-policy'
export type { PendingPublicationApprovalRequest } from './manual-store/publication-approval-store'
export type {
    CreatePublicationReviewLinkInput,
    DecidePublicationReviewLinkInput,
    PublicationReviewLinkView,
    ReviewLinkCommentContext,
    ReviewLinkDestination,
    ReviewLinkExpiryDays,
    ReviewLinkMedia,
    ReviewLinkPageIdentity,
} from './manual-store/publication-review-link-store'
export {
    hashReviewLinkToken,
    isReviewLinkToken,
    reviewLinkActorSubject,
    reviewLinkCommentLimit,
    reviewLinkDefaultExpiryDays,
    reviewLinkExpiryChoices,
    reviewLinkReviewerEmailLimit,
    reviewLinkReviewerNameLimit,
} from './manual-store/publication-review-link-store'
export type {
    CreateClientShareLinkInput,
    CreateProjectShareLinkInput,
    ProjectShareLinkView,
    ShareCalendarDay,
    ShareCalendarEntry,
    ShareLinkPageIdentity,
    ShareLinkPublicationMedia,
    ShareLinkPublicationView,
    ShareReportChannelCount,
    ShareReportDayCount,
    ShareReportTopPost,
} from './manual-store/project-share-link-store'
export {
    hashShareLinkToken,
    isShareLinkToken,
    shareCalendarEntryLimit,
    shareCalendarWindowDays,
    shareLinkLabelLimit,
    shareReportDayRowLimit,
    shareReportUpcomingDays,
} from './manual-store/project-share-link-store'
export type {
    DeletePublicationComposerDraftInput,
    PublicationComposerDraft,
    PublicationComposerDraftContent,
    SavePublicationComposerDraftInput,
} from './manual-store/publication-composer-draft-store'
export type {
    DeletePostInput,
    DeletePostResult,
    PostTrashActorRole,
    ProjectPostPolicy,
    PurgePostInput,
    PurgePostResult,
    RestorePostInput,
    RestorePostResult,
    TrashedPost,
    TrashedPostPublication,
    UpdateProjectPostPolicyInput,
} from './manual-store/post-trash-store'
export type {
    DeleteDraftPublicationInput,
    DeleteDraftPublicationResult,
    DuplicateDraftPublicationInput,
    DuplicateDraftPublicationResult,
    DuplicatePostInput,
    DuplicatePostResult,
} from './manual-store/publication-draft-lifecycle-store'

export interface ManualStoreOptions {
    readonly validateThreadReceipt?: (input: ThreadReceiptValidationInput) => boolean
    readonly now?: () => number
    readonly createId?: () => string
    readonly media?: Pick<MediaAssetStore, 'getAsset'>
    readonly publicMediaUrlAvailable?: boolean
    readonly profileCompiler?: ChannelProfileCompiler
}

export interface CreateChannelProfileDraftInput {
    readonly projectId: string
    readonly channelId: string
    readonly subjectId: string
    readonly profile: ChannelProfileDraftDefinition
    readonly expectedRevision?: number
}

export interface ChannelProfileVersion {
    readonly id: string
    readonly projectId: string
    readonly channelId: string
    readonly profileId: string
    readonly version: number
    readonly origin: ChannelProfileDefinition['origin']
    readonly state: ChannelProfileVersionState
    readonly revision: number
    readonly profile: ChannelProfileDefinition
    readonly createdByActorId: string
    readonly createdAt: Timestamp
    readonly updatedAt: Timestamp
}

export interface ChannelProfileState {
    readonly channel: Channel
    readonly active: ChannelProfileVersion
    readonly draft: ChannelProfileVersion | null
}

export interface PreviewChannelProfileActivationInput {
    readonly projectId: string
    readonly channelId: string
    readonly profileVersionId: string
    readonly subjectId: string
}

export interface ActivateChannelProfileInput extends PreviewChannelProfileActivationInput {
    readonly expectedRevision?: number
}

/**
 * Gives a channel published by hand a built-in platform profile (GH #146). The channel stays
 * published by hand; drafts and scheduled versions carry their content across by field meaning.
 */
export interface ConvertChannelProfileInput {
    readonly projectId: string
    readonly channelId: string
    readonly subjectId: string
    readonly profile: ChannelProfileDefinition
}

export interface ChannelProfileActivationResult {
    readonly channel: Channel
    readonly profile: ChannelProfileVersion
    readonly assessment: ChannelProfileImpactAssessment
}

export type ChannelProfileConversionResult =
    | (ChannelProfileActivationResult & { readonly upgraded: true })
    | {
          readonly upgraded: false
          readonly channel: Channel
          readonly profile: ChannelProfileVersion
          readonly assessment: null
      }

export interface CreatePostPublicationInput {
    readonly channelId: string
    readonly targetContent?: TargetContent
    readonly deliveryMode?: DeliveryMode
    readonly scheduledAt?: Timestamp | null
    /** Dated but unconfirmed: visible everywhere, publishes and counts nowhere until confirmed. */
    readonly planned?: boolean
    readonly tagIds?: readonly string[]
    /** Schedules for this moment by the server clock; replaces `scheduledAt`. */
    readonly publishNow?: boolean
}

export interface CreatePostInput {
    /**
     * The client's name for this act of creating. A second call by the same person with the same
     * name returns the post the first one made: a retry after a lost answer publishes nothing twice.
     */
    readonly submissionId?: string
    readonly cadenceConfirmation?: string
    readonly projectId: string
    readonly subjectId: string
    readonly title?: string | null
    readonly sourceContent: SourceContent
    readonly publications: readonly CreatePostPublicationInput[]
    /**
     * The composer's autosave draft this creation promotes. Only an exact match is
     * consumed in the same transaction, instead of leaving a stale second copy
     * behind (journeys-01). An absent draft was already consumed and a different
     * current draft is newer work from another tab: creation proceeds either way
     * and leaves that draft untouched.
     */
    readonly composerDraft?: {
        readonly expectedRevision: number
        readonly expectedDraftId: string
    }
    /**
     * The CSV import receipt this creation must complete in its own
     * transaction. The caller claims the row first and passes the claim's
     * ownership token; completion is fenced by that token, so an attempt
     * superseded mid-creation rolls back instead of duplicating the post.
     * `rowIndex` is the zero-based data row position in the submitted CSV.
     */
    readonly importReceipt?: {
        readonly importId: string
        readonly rowIndex: number
        readonly ownershipToken: string
    }
}

export type {
    CsvImportReceiptClaim,
    CsvImportReceiptKey,
} from './manual-store/csv-import-receipt-store'

export interface AddPostDestinationsInput {
    readonly projectId: string
    readonly postId: string
    readonly subjectId: string
    readonly expectedSourceRevision: number
    readonly confirmExistingChannels?: boolean
    readonly publications: readonly Pick<CreatePostPublicationInput, 'channelId' | 'deliveryMode'>[]
}

export interface SavePostSourceInput {
    readonly projectId: string
    readonly postId: string
    readonly subjectId: string
    readonly expectedSourceRevision: number
    readonly sourceContent: SourceContent
}

export interface SavePostCompositionInput {
    readonly includeSiblingEditors?: boolean
    readonly projectId: string
    readonly postId: string
    readonly subjectId: string
    readonly expectedSourceRevision: number
    readonly sourceContent?: SourceContent
    readonly publications: readonly {
        readonly publicationId: string
        readonly expectedRevision: number
        readonly targetContent?: TargetContent
        readonly deliveryMode?: DeliveryMode
        readonly scheduledAt?: Timestamp | null
    }[]
}

export interface SavePublicationDraftInput {
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
    readonly expectedRevision: number
    readonly sourceContent?: SourceContent
    readonly targetContent?: TargetContent
}

export interface AdoptPublicationDraftProfileInput {
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
    readonly expectedRevision: number
    readonly expectedSourceRevision: number
    readonly expectedProfileVersionId: string
    readonly activeProfileVersionId: string
    readonly targetContent: TargetContent
    readonly previousLocalContent?: TargetContent
}

export interface RebasePublicationDraftInput {
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
    readonly expectedRevision: number
    readonly expectedSourceRevision?: number
    readonly replaceContent?: boolean
}

export interface PromotePublicationDraftInput {
    readonly deliveryMode?: DeliveryMode
    readonly expectedPublicationUpdatedAt?: number
    readonly cadenceConfirmation?: string
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
    readonly expectedRevision: number
    readonly scheduledAt?: Timestamp | null
    /**
     * Give the publication a planned time (from Draft or Planned), or keep a
     * Planned publication planned while its settings change. Omitting it on a
     * Planned publication confirms it to Scheduled.
     */
    readonly planned?: boolean
    readonly publishNow?: boolean
    readonly approvalRequestId?: string
    readonly approvalRequest?: {
        readonly id: string
        readonly proposedScheduledAt: Timestamp
    }
}

export interface ReschedulePublicationsInput {
    readonly expectedPublicationUpdatedAt?: number
    readonly scheduledTimes?: Readonly<Record<string, Timestamp>>
    readonly cadenceConfirmation?: string
    /**
     * For a recurring (evergreen) publication: 'occurrence' keeps the following
     * occurrences on the cadence anchored at the time before this move;
     * 'following' clears that anchor, so the chain follows the new time.
     * Absent leaves the anchor untouched.
     */
    readonly recurrenceScope?: 'occurrence' | 'following'
    readonly projectId: string
    readonly publicationIds: readonly string[]
    readonly subjectId: string
    readonly scheduledAt: Timestamp
}

export interface CancelPublicationsInput {
    readonly projectId: string
    readonly publicationIds: readonly string[]
    readonly subjectId: string
}

export type RestorePublicationsInput = CancelPublicationsInput

export interface CancelPostPublicationsInput {
    readonly projectId: string
    readonly postId: string
    readonly subjectId: string
    /** When given, the scheduled destinations must be exactly these publications. */
    readonly expectedPublicationIds?: readonly string[]
}

export interface PublishManualPublicationInput {
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
    readonly externalId?: string
    readonly externalUrl?: string
}

/**
 * Undoes a person's "mark published" on a manual publication. Nothing was sent by Postdot,
 * so the record alone is withdrawn and the publication is again one to publish by hand.
 */
export interface UndoManualPublicationInput {
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
}

export interface ReconcileAmbiguousPublicationInput {
    readonly reviewedQuoteAttemptId?: string
    readonly threadMessagePosition?: number
    readonly externalCid?: string
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
    readonly resolution: 'published' | 'failed'
    readonly externalId?: string
    readonly externalUrl?: string
    readonly errorMessage?: string
}

export interface RetryFailedPublicationInput {
    readonly cadenceConfirmation?: string
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
}

export interface CreatedPost {
    readonly post: Post
    readonly publications: readonly Publication[]
}

export type ReconcileAmbiguousPublicationResult =
    | { readonly kind: 'reconciled'; readonly publication: Publication }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'not_ambiguous' }

export type RetryFailedPublicationResult =
    | { readonly kind: 'retried'; readonly publication: Publication }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'not_retryable' }

export interface DueManualPublication extends Publication {
    readonly postTitle: string | null
    readonly channelName: string
    readonly targetContent: TargetContent
    /** Latest scheduled-run stop reason, when a browser run already stopped on this publication. */
    readonly dueReason: AssistantDueRunReason | null
}

export interface PublicationWorkingDraft {
    readonly id: string
    readonly projectId: string
    readonly publicationId: string
    readonly profileVersionId: string
    readonly sourceRevision: number
    readonly baseSourceContent: SourceContent
    readonly content: TargetContent
    readonly reviewState: PublicationReviewState
    readonly validationIssues: readonly Record<string, unknown>[]
    readonly lastAssessedProfileVersionId: string | null
    readonly revision: number
    readonly updatedByActorId: string
    readonly createdAt: Timestamp
    readonly updatedAt: Timestamp
}

export interface PublicationTargetRevision {
    readonly id: string
    readonly projectId: string
    readonly publicationId: string
    readonly sequence: number
    readonly profileVersionId: string
    readonly sourceRevision: number
    readonly deliveryMode: DeliveryMode
    readonly mediaReferenceCount: number
    readonly content: TargetContent
    readonly contentHash: string
    readonly profileHash: string
    readonly schemaHash: string
    readonly validationIssues: readonly Record<string, unknown>[]
    readonly createdByActorId: string
    readonly createdAt: Timestamp
}

/**
 * What a reviewer outside the project last decided about one publication.
 *
 * A client review is feedback on the post, not a team approval decision: it is
 * shown beside the destination so an editor knows what came back, and it never
 * answers an approval request. Only the latest decision is carried, so a list
 * stays bounded however many links were shared.
 */
export interface PublicationClientReview {
    readonly decision: PublicationReviewLinkDecision
    readonly reviewerName: string
    readonly comment: string | null
    readonly decidedAt: number
}

/** How one publication's channel received its post's GIF, and why it got none. */
export interface PublicationGifSummary {
    readonly delivery: 'link' | 'reupload' | 'omitted'
    readonly omittedReason: string | null
}

export interface PublicationSummary extends Publication {
    readonly postTitle: string | null
    readonly sourceExcerpt: string | null
    readonly mediaAssetIds: readonly string[]
    readonly mediaCount: number
    readonly lastEditedAt: number
    readonly channelName: string
    readonly channelProfileId: string
    readonly draftRevision: number
    readonly draftSourceRevision: number
    readonly draftReviewState: PublicationReviewState
    readonly draftDiffersFromTarget: boolean
    readonly tagIds: readonly string[]
    /** Unresolved comments on this post: whole-post ones plus this version's. */
    readonly unresolvedCommentCount: number
    /** Project member user id the post is assigned to, or null. */
    readonly assigneeUserId: string | null
    /** Null until a reviewer outside the project decided; the latest decision otherwise. */
    readonly clientReview: PublicationClientReview | null
    /** Null when the post carries no GIF; the channel's decision otherwise. */
    readonly gif: PublicationGifSummary | null
}

export interface PublicationEditorState {
    /**
     * Set when native quotes are not offered: the connected server cannot publish them, or the
     * provider application has quote posts off because the platform's API plan may exclude them.
     */
    readonly quoteUnavailable?: 'server_unsupported' | 'plan_unavailable'
    readonly threadMessages?: readonly PublicationThreadMessage[]
    readonly remoteEditContent?: RemoteEditContent
    readonly movement?: PublicationMovement
    readonly publication: Publication
    readonly post: Post
    readonly channel: Channel
    readonly profile: ChannelProfileVersion
    readonly draft: PublicationWorkingDraft
    readonly selectedTarget: PublicationTargetRevision | null
    readonly selectedTargetProfile?: ChannelProfileVersion | null
    readonly adoptionCount?: number
}

export interface AuditEvent {
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: Timestamp
    /** The person behind the entry; null for what Postdot did by itself. */
    readonly actorName: string | null
    /** The agent, key or client that acted for the actor; null for their own hand and old entries. */
    readonly via: ActedThrough | null
}

export function createManualStore(database: DatabaseHandle, options: ManualStoreOptions = {}) {
    const sql = database.sql
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())
    const profileCompiler = options.profileCompiler ?? new ChannelProfileCompiler()
    const media = options.media
    const publicMediaUrlAvailable = options.publicMediaUrlAvailable ?? false
    const projectChannelStore = createProjectChannelStore(database, { now, createId })
    const channelLifecycleStore = createChannelLifecycleStore(database, { now, createId })
    const sharedChannels = createWorkspaceChannelStore(database, { now, createId })

    const loadActorStatement = sql.statement<ActorRow, [projectId: string, subjectId: string]>(`
        select id,
               project_id as projectId,
               kind,
               subject_id as subjectId,
               display_name as displayName,
               created_at as createdAt,
               updated_at as updatedAt
        from actors
        where project_id = ?1
          and subject_id = ?2
          and kind in ('human', 'agent', 'api_token')
        order by created_at, id
        limit 1
    `)
    const loadChannelStatement = sql.statement<
        PublicationChannelRow,
        [projectId: string, channelId: string]
    >(`
        select channels.id,
               channels.project_id as projectId,
               channels.name,
               channel_profiles.profile_id as profileId,
               channels.profile_version_id as profileVersionId,
               channels.state,
               channels.archived_at as archivedAt,
               channels.revision,
               channels.website_url as websiteUrl,
               channels.image_url as imageUrl,
               channels.image_source as imageSource,
               channels.execution_mode as executionMode,
               (
                   select credentials.state
                   from project_publisher_contexts as own_publishers
                   inner join project_publisher_connection_contexts as connections
                       on connections.project_id = own_publishers.project_id
                      and connections.publisher_id = own_publishers.id
                   inner join project_publisher_credential_contexts as credentials
                       on credentials.project_id = connections.project_id
                      and credentials.id = connections.credential_id
                   where own_publishers.project_id = channels.project_id
                     and own_publishers.channel_id = channels.id
                   limit 1
               ) as connectionState,
               channels.created_at as createdAt,
               channels.updated_at as updatedAt,
               publishers.id as publisherId,
               publishers.kind as publisherKind,
               publishers.created_at as publisherCreatedAt,
               publishers.updated_at as publisherUpdatedAt
        from project_channel_contexts as channels
        inner join project_channel_profile_contexts as channel_profiles
            on channel_profiles.project_id = channels.project_id
           and channel_profiles.channel_id = channels.id
           and channel_profiles.id = channels.profile_version_id
        left join project_publisher_contexts as publishers
            on publishers.project_id = channels.project_id
           and publishers.channel_id = channels.id
        where channels.project_id = ?1
          and channels.id = ?2
    `)
    const loadProfileStatement = sql.statement<ProfileRow, [projectId: string, profileId: string]>(`
        select id,
               project_id as projectId,
               channel_id as channelId,
               profile_id as profileId,
               version,
               origin,
               state,
               revision,
               profile_json as profileJson,
               profile_hash as profileHash,
               schema_hash as schemaHash,
               created_by_actor_id as createdByActorId,
               created_at as createdAt,
               updated_at as updatedAt
        from project_channel_profile_contexts as channel_profile_versions
        where project_id = ?1
          and id = ?2
          and state <> 'disabled'
    `)
    const loadPostSourceStatement = sql.statement<
        PostSourceRow,
        [projectId: string, postId: string]
    >(`
        select id,
               project_id as projectId,
               title,
               source_content as sourceContentJson,
               source_revision as sourceRevision
        from posts
        where project_id = ?1
          and id = ?2
    `)
    const loadActiveJobStatement = sql.statement<
        { id: string; state: 'pending' | 'running'; runAt: number; attempts: number },
        [projectId: string, publicationId: string]
    >(`
        select id,
               state,
               run_at as runAt,
               attempts
        from jobs
        where project_id = ?1
          and publication_id = ?2
          and state in ('pending', 'running')
        limit 1
    `)
    const loadPublicationByIdStatement = sql.statement<
        PublicationRow,
        [projectId: string, publicationId: string]
    >(`
        select ${publicationColumns}
        from publications
        where project_id = ?1
          and id = ?2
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
    const loadPublicationTrackingIdsStatement = sql.statement<
        { readonly postId: string; readonly channelId: string },
        [projectId: string, publicationId: string]
    >(
        `select post_id as postId, channel_id as channelId
         from publications where project_id = ?1 and id = ?2`
    )
    /**
     * Persists one pinned target revision with its frozen tracking params.
     * Callers that pin for review/scheduling pass `utmParamsJson` (the
     * snapshot they validated the tracked form against); system re-pins
     * that omit it freeze the then-current inputs here. Manual delivery
     * never tracks.
     */
    const insertTargetRevisionRow = async (input: {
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
        readonly utmParamsJson?: string | null
    }): Promise<unknown> => {
        let utmParamsJson = input.utmParamsJson
        if (utmParamsJson === undefined) {
            utmParamsJson = null
            if (input.deliveryMode === 'automatic') {
                const ids = await loadPublicationTrackingIdsStatement.get(
                    input.projectId,
                    input.publicationId
                )
                if (ids !== null) {
                    const frozen = await marketingReader.readFrozenUtmParams(
                        input.projectId,
                        ids.postId,
                        ids.channelId,
                        input.profileVersionId
                    )
                    utmParamsJson = frozen === null ? null : JSON.stringify(frozen)
                }
            }
        }
        return await insertTargetRevisionStatement.run(
            input.id,
            input.projectId,
            input.publicationId,
            input.sequence,
            input.profileVersionId,
            input.sourceRevision,
            input.deliveryMode,
            input.mediaReferenceCount,
            input.contentJson,
            input.contentHash,
            input.profileHash,
            input.schemaHash,
            input.validationIssuesJson,
            input.createdByActorId,
            input.createdAt,
            utmParamsJson
        )
    }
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

    const updatePublicationAssessmentStatement = sql.statement<
        { changes: number },
        [
            reviewState: PublicationReviewState,
            issuesJson: string,
            profileVersionId: string,
            updatedAt: number,
            actorId: string,
            projectId: string,
            publicationId: string,
        ]
    >(`
        update publications
        set review_state = ?1,
            profile_assessment_issues_json = ?2,
            last_assessed_profile_version_id = ?3,
            state_changed_by_actor_id = ?5,
            updated_at = ?4
        where project_id = ?6
          and id = ?7
          and state in ('draft', 'planned', 'scheduled', 'ready', 'failed')
    `)
    const updateWorkingDraftAssessmentStatement = sql.statement<
        { changes: number },
        [
            reviewState: PublicationReviewState,
            issuesJson: string,
            profileVersionId: string,
            updatedByActorId: string,
            updatedAt: number,
            projectId: string,
            publicationId: string,
        ]
    >(`
        update publication_working_drafts
        set review_state = ?1,
            validation_issues_json = ?2,
            last_assessed_profile_version_id = ?3,
            revision = revision + 1,
            updated_by_actor_id = ?4,
            updated_at = ?5
        where project_id = ?6
          and publication_id = ?7
    `)
    const updatePendingJobStatement = sql.statement<
        { changes: number },
        [runAt: number, updatedAt: number, projectId: string, jobId: string]
    >(`
        update jobs
        set run_at = ?1,
            updated_at = ?2
        where project_id = ?3
          and id = ?4
          and state = 'pending'
    `)
    const cancelPendingJobStatement = sql.statement<
        { changes: number },
        [completedAt: number, projectId: string, jobId: string]
    >(`
        update jobs
        set state = 'cancelled',
            completed_at = ?1,
            updated_at = ?1
        where project_id = ?2
          and id = ?3
          and state = 'pending'
    `)
    const insertJobStatement = sql.statement<
        void,
        [id: string, projectId: string, publicationId: string, runAt: number, now: number]
    >(`
        insert into jobs (
            id,
            project_id,
            publication_id,
            state,
            run_at,
            created_at,
            updated_at
        ) values (?1, ?2, ?3, 'pending', ?4, ?5, ?5)
    `)
    const insertAuditEventStatement = createAuditEventWriter(sql)
    const listAuditEventsStatement = sql.statement<
        AuditEventRow,
        [projectId: string, limit: number]
    >(`
        select id,
               project_id as projectId,
               actor_id as actorId,
               action,
               entity_type as entityType,
               entity_id as entityId,
               metadata_json as metadataJson,
               created_at as createdAt,
               via_kind as viaKind,
               via_name as viaName,
               (select display_name from actors
                 where actors.id = audit_events.actor_id and actors.kind <> 'system'
               ) as actorName
        from audit_events
        where project_id = ?1
        order by created_at desc, sequence desc
        limit ?2
    `)
    const supersedePendingApprovalRequestStatement = sql.statement<
        { changes: number },
        [
            decidedByActorId: string,
            decidedAt: number,
            updatedAt: number,
            projectId: string,
            publicationId: string,
        ]
    >(`
        update publication_approval_requests
        set state = 'superseded',
            decided_by_actor_id = ?1,
            decided_at = ?2,
            updated_at = ?3
        where project_id = ?4
          and publication_id = ?5
          and state = 'pending'
    `)

    const channelProfileStore = createChannelProfileStore(database, {
        now,
        createId,
        profileCompiler,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadChannel: async (projectId, channelId) =>
            await loadChannelStatement.get(projectId, channelId),
        loadProfile: async (projectId, profileId) =>
            await loadProfileStatement.get(projectId, profileId),
        parseProfile,
        toProfileVersion,
        validateWorkingDraftMedia: async (profile, content, projectId, subjectId) =>
            await assessWorkingDraftMedia(
                profile,
                content,
                projectId,
                subjectId,
                media,
                publicMediaUrlAvailable
            ),
        validatePinnedTargetMedia: async (profile, content, projectId, subjectId, pinnedMedia) =>
            await assessPinnedTargetMedia(
                profile,
                content,
                projectId,
                subjectId,
                media,
                pinnedMedia,
                publicMediaUrlAvailable
            ),
        updateWorkingDraftAssessment: async input => {
            const updated = await updateWorkingDraftAssessmentStatement.run(
                input.reviewState,
                input.issuesJson,
                input.profileVersionId,
                input.updatedByActorId,
                input.updatedAt,
                input.projectId,
                input.publicationId
            )
            if (updated.changes !== 1) return false
            const superseded = await supersedePendingApprovalRequestStatement.run(
                input.updatedByActorId,
                input.updatedAt,
                input.updatedAt,
                input.projectId,
                input.publicationId
            )
            if (superseded.changes === 1) {
                recordDatabaseCommitProject(database, input.projectId)
                await insertAuditEventStatement.run(
                    createId(),
                    input.projectId,
                    input.updatedByActorId,
                    'publication.approval_superseded',
                    'publication',
                    input.publicationId,
                    JSON.stringify({ reason: 'profile_assessment_changed' }),
                    input.updatedAt
                )
            }
            return true
        },
        updatePublicationAssessment: async input =>
            (
                await updatePublicationAssessmentStatement.run(
                    input.reviewState,
                    input.issuesJson,
                    input.profileVersionId,
                    input.updatedAt,
                    input.actorId,
                    input.projectId,
                    input.publicationId
                )
            ).changes === 1,
        loadActiveJob: async (projectId, publicationId) =>
            await loadActiveJobStatement.get(projectId, publicationId),
        cancelPendingJob: async (projectId, jobId, completedAt) =>
            (await cancelPendingJobStatement.run(completedAt, projectId, jobId)).changes === 1,
        ensureAutomaticJob: async ({ projectId, publicationId, channel, timestamp }) => {
            const publicationRow = await loadPublicationByIdStatement.get(projectId, publicationId)
            if (publicationRow === null) {
                throw new DomainInvariantError(
                    'claim_mismatch',
                    `Publication ${publicationId} disappeared during activation`
                )
            }
            const publication = toPublication(publicationRow)
            const job = createJob({
                id: createId(),
                publication,
                publisher: toPublisher(channel),
                runAt: Math.max(publication.scheduledAt ?? timestamp, timestamp),
                now: timestamp,
            })
            await insertJobStatement.run(
                job.id,
                job.projectId,
                job.publicationId,
                job.runAt,
                timestamp
            )
        },
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
        resolveTargetMedia: async (profile, content, projectId, subjectId) =>
            await resolveTargetMedia(
                profile,
                content,
                projectId,
                subjectId,
                media,
                publicMediaUrlAvailable
            ),
        insertTargetRevision: async input => await insertTargetRevisionRow(input),
        insertTargetRevisionMedia: async input =>
            await insertTargetRevisionMediaStatement.run(
                input.id,
                input.projectId,
                input.targetRevisionId,
                input.assetId,
                input.representationId,
                input.position,
                input.contentPath,
                input.role,
                input.accessibilityText,
                input.threadPosition,
                input.createdAt
            ),
    })

    const loadApprovalPolicy = createProjectMemberApprovalPolicyReader(database)
    const publicationAuthoringStore = createPublicationAuthoringStore(database, {
        savePostSource: input => publicationCreationStore.savePostSource(input),
        getPost: (projectId, postId, subjectId) =>
            publicationCreationStore.getPost(projectId, postId, subjectId),
        reschedulePublications: input => publicationSchedulingStore.reschedulePublications(input),
        now,
        createId,
        profileCompiler,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadPublication: async (projectId, publicationId) =>
            await loadPublicationByIdStatement.get(projectId, publicationId),
        loadPostSource: async (projectId, postId) =>
            await loadPostSourceStatement.get(projectId, postId),
        loadChannel: async (projectId, channelId) =>
            await loadChannelStatement.get(projectId, channelId),
        loadProfile: async (projectId, profileId) =>
            await loadProfileStatement.get(projectId, profileId),
        loadActiveJob: async (projectId, publicationId) =>
            await loadActiveJobStatement.get(projectId, publicationId),
        loadApprovalPolicy,
        assessWorkingDraftMedia: async (profile, content, projectId, subjectId) =>
            await assessWorkingDraftMedia(
                profile,
                content,
                projectId,
                subjectId,
                media,
                publicMediaUrlAvailable
            ),
        assessActiveProfileMedia: async (profile, content, projectId, subjectId) =>
            await assessWorkingDraftMedia(
                profile,
                content,
                projectId,
                subjectId,
                media,
                publicMediaUrlAvailable
            ),
        resolveTargetMedia: async (profile, content, projectId, subjectId) =>
            await resolveTargetMedia(
                profile,
                content,
                projectId,
                subjectId,
                media,
                publicMediaUrlAvailable
            ),
        updatePendingJob: async (projectId, jobId, runAt, updatedAt) =>
            (await updatePendingJobStatement.run(runAt, updatedAt, projectId, jobId)).changes === 1,
        cancelPendingJob: async (projectId, jobId, completedAt) =>
            (await cancelPendingJobStatement.run(completedAt, projectId, jobId)).changes === 1,
        insertTargetRevision: async input => await insertTargetRevisionRow(input),
        insertTargetRevisionMedia: async input =>
            await insertTargetRevisionMediaStatement.run(
                input.id,
                input.projectId,
                input.targetRevisionId,
                input.assetId,
                input.representationId,
                input.position,
                input.contentPath,
                input.role,
                input.accessibilityText,
                input.threadPosition,
                input.createdAt
            ),
        insertJob: async input =>
            await insertJobStatement.run(
                input.id,
                input.projectId,
                input.publicationId,
                input.runAt,
                input.createdAt
            ),
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const publicationSchedulingStore = createPublicationSchedulingStore(database, {
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadPublication: async (projectId, publicationId) =>
            await loadPublicationByIdStatement.get(projectId, publicationId),
        loadActiveJob: async (projectId, publicationId) =>
            await loadActiveJobStatement.get(projectId, publicationId),
        updatePendingJob: async (projectId, jobId, runAt, updatedAt) =>
            (await updatePendingJobStatement.run(runAt, updatedAt, projectId, jobId)).changes === 1,
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const publicationCancellationStore = createPublicationCancellationStore(database, {
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadPublication: async (projectId, publicationId) =>
            await loadPublicationByIdStatement.get(projectId, publicationId),
        loadActiveJob: async (projectId, publicationId) =>
            await loadActiveJobStatement.get(projectId, publicationId),
        loadProvider: async (projectId, channelId) =>
            (await loadChannelStatement.get(projectId, channelId))?.publisherKind ?? null,
        cancelPendingJob: async (projectId, jobId, completedAt) =>
            (await cancelPendingJobStatement.run(completedAt, projectId, jobId)).changes === 1,
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const publicationRecurrenceStore = createPublicationRecurrenceStore(database, {
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadPublication: async (projectId, publicationId) =>
            await loadPublicationByIdStatement.get(projectId, publicationId),
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const publicationOutcomeStore = createPublicationOutcomeStore(database, {
        validateThreadReceipt: options.validateThreadReceipt,
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadPublication: async (projectId, publicationId) =>
            await loadPublicationByIdStatement.get(projectId, publicationId),
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const publicationRetryStore = createPublicationRetryStore(database, {
        publicMediaUrlAvailable,
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadPublication: async (projectId, publicationId) =>
            await loadPublicationByIdStatement.get(projectId, publicationId),
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const csvImportReceiptStore = createCsvImportReceiptStore(database, { now, createId })
    const publicationCreationStore = createPublicationCreationStore(database, {
        now,
        createId,
        profileCompiler,
        completeCsvImportReceipt: csvImportReceiptStore.completeCsvImportReceipt,
        loadApprovalPolicy,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadChannel: async (projectId, channelId) =>
            await loadChannelStatement.get(projectId, channelId),
        loadProfile: async (projectId, profileId) =>
            await loadProfileStatement.get(projectId, profileId),
        assessWorkingDraftMedia: async (profile, content, projectId, subjectId) =>
            await assessWorkingDraftMedia(
                profile,
                content,
                projectId,
                subjectId,
                media,
                publicMediaUrlAvailable
            ),
        resolveTargetMedia: async (profile, content, projectId, subjectId) =>
            await resolveTargetMedia(
                profile,
                content,
                projectId,
                subjectId,
                media,
                publicMediaUrlAvailable
            ),
        insertJob: async input =>
            await insertJobStatement.run(
                input.id,
                input.projectId,
                input.publicationId,
                input.runAt,
                input.createdAt
            ),
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const publicationComposerDraftStore = createPublicationComposerDraftStore(database, {
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
    })

    const publicationDraftLifecycleStore = createPublicationDraftLifecycleStore(database, {
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadPublication: async (projectId, publicationId) =>
            await loadPublicationByIdStatement.get(projectId, publicationId),
        getPublicationEditorState: (projectId, publicationId, subjectId) =>
            publicationAuthoringStore.getPublicationEditorState(
                projectId,
                publicationId,
                subjectId
            ),
        createPost: async input => await publicationCreationStore.createPost(input),
        prepareDuplicateContent: (profile, content) =>
            profileCompiler.prepareDuplicateContent(profile, content),
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const postTrashStore = createPostTrashStore(database, {
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadActiveJob: async (projectId, publicationId) =>
            await loadActiveJobStatement.get(projectId, publicationId),
        loadProvider: async (projectId, channelId) =>
            (await loadChannelStatement.get(projectId, channelId))?.publisherKind ?? null,
        cancelPendingJob: async (projectId, jobId, completedAt) =>
            (await cancelPendingJobStatement.run(completedAt, projectId, jobId)).changes === 1,
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const postCommentStore = createPostCommentStore(database, {
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        loadReviewLinkCommentContext: token =>
            publicationAuthoringStore.loadReviewLinkCommentContext(token),
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const marketingStore = createMarketingStore(database, {
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const postIdeaStore = createPostIdeaStore(database, {
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const projectActivityStore = createProjectActivityStore(database, {
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
    })

    const taxonomyStore = createTaxonomyStore(database, { now, createId })
    const publicationBulkEditStore = createPublicationBulkEditStore(database, {
        now,
        createId,
        loadActor: async (projectId, subjectId) =>
            await loadActorStatement.get(projectId, subjectId),
        getPost: (projectId, postId, subjectId) =>
            publicationCreationStore.getPost(projectId, postId, subjectId),
        createPublicationsForPost: (input, post) =>
            publicationCreationStore.createPublicationsForPost(input, post),
        reschedulePublications: input => publicationSchedulingStore.reschedulePublications(input),
        cancelPublications: input => publicationCancellationStore.cancelPublications(input),
        listProjectTags: input => taxonomyStore.listProjectTags(input),
        listPublicationTags: input => taxonomyStore.listPublicationTags(input),
        replacePublicationTags: input => taxonomyStore.replacePublicationTags(input),
        loadApprovalPolicy,
        loadChannel: async (projectId, channelId) =>
            await loadChannelStatement.get(projectId, channelId),
        insertAuditEvent: async input => {
            recordDatabaseCommitProject(database, input.projectId)
            return await insertAuditEventStatement.run(
                input.id,
                input.projectId,
                input.actorId,
                input.action,
                input.entityType,
                input.entityId,
                input.metadataJson,
                input.createdAt
            )
        },
    })

    const cadence = createChannelCadenceStore(database)
    return {
        async getPublicationCadence(input: {
            projectId: string
            publicationId: string
            subjectId: string
        }) {
            if (!(await loadActorStatement.get(input.projectId, input.subjectId))) return null
            return cadence.timing(input.projectId, input.publicationId)
        },
        async overridePublicationCadence(input: {
            projectId: string
            publicationId: string
            subjectId: string
            confirmation: string
        }) {
            const actor = await loadActorStatement.get(input.projectId, input.subjectId)
            if (!actor) return null
            return cadence.override.immediate({ ...input, actorId: actor.id, now: now() })
        },
        ...createPublicationDestinationStore(database, {
            now,
            createId,
            loadActor: async (projectId, subjectId) =>
                await loadActorStatement.get(projectId, subjectId),
        }),
        ...projectChannelStore,
        /** Workspace-owned channel sharing; every call needs a request-bound access policy. */
        sharedChannels,
        ...createSearchStore(database),
        ...channelLifecycleStore,
        ...channelProfileStore,
        createPost: publicationCreationStore.createPost,
        claimCsvImportReceipt: csvImportReceiptStore.claimCsvImportReceipt,
        touchCsvImportReceipt: csvImportReceiptStore.touchCsvImportReceipt,
        failCsvImportReceipt: csvImportReceiptStore.failCsvImportReceipt,
        purgeExpiredCsvImportReceipts: csvImportReceiptStore.purgeExpiredCsvImportReceipts,
        getPost: publicationCreationStore.getPost,
        addPostDestinations: publicationCreationStore.addPostDestinations,
        savePostSource: publicationCreationStore.savePostSource,
        ...publicationAuthoringStore,
        ...publicationSchedulingStore,
        ...publicationBulkEditStore,
        ...publicationCancellationStore,
        ...publicationOutcomeStore,
        ...publicationRecurrenceStore,
        ...publicationRetryStore,
        ...publicationComposerDraftStore,
        ...publicationDraftLifecycleStore,
        ...postTrashStore,
        ...postCommentStore,
        ...marketingStore,
        ...postIdeaStore,
        ...projectActivityStore,
        ...createPublicationMoveStore(database, {
            now,
            createId,
            profileCompiler,
            getEditor: publicationAuthoringStore.getPublicationEditorState,
            loadChannel: async (projectId, channelId) =>
                await loadChannelStatement.get(projectId, channelId),
            loadProfile: async (projectId, profileId) =>
                await loadProfileStatement.get(projectId, profileId),
            assessMedia: async (profile, content, projectId, subjectId) =>
                await assessWorkingDraftMedia(
                    profile,
                    content,
                    projectId,
                    subjectId,
                    media,
                    publicMediaUrlAvailable
                ),
            createForPost: publicationCreationStore.createPublicationsForPost,
        }),

        async listAuditEvents(
            projectId: string,
            subjectId: string,
            limit = 100
        ): Promise<AuditEvent[] | null> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                const actor = await loadActorStatement.get(
                    normalizedProjectId,
                    requireNonBlank(subjectId, 'subjectId')
                )
                if (actor === null) return null

                if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        'limit must be between 1 and 100'
                    )
                }

                return (await listAuditEventsStatement.all(normalizedProjectId, limit)).map(
                    toAuditEvent
                )
            }, 'deferred')
        },
    }
}
