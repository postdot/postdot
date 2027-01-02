// Mobile-side type contract for the shared client.
//
// apps/mobile/tsconfig.json maps `@postdot/client` here so the React Native
// typecheck does not pull server sources (apps/api, packages/db, packages/core)
// into the mobile program: those files need Bun and Node globals that conflict
// with React Native globals, and checking them again would slow the mobile
// typecheck on every run. Metro does not read tsconfig `paths`, so bundling
// still resolves the real packages/client entry at runtime. The web app keeps
// using the full server-derived types from packages/client.
//
// Only the surface this app calls is declared. Field shapes mirror the server
// response models in apps/api/src/modules/projects/models.ts and
// packages/core/src/model.ts. Replace this file with generated client
// declarations when the shared client can emit them for React Native.

/**
 * Per-call transport options. Eden merges them with the client options, so a
 * read can carry the signal that cancels it when its screen unmounts or the
 * person switches project.
 */
export interface ReadOptions {
    readonly fetch?: { readonly signal?: AbortSignal }
}

export interface Project {
    readonly id: string
    readonly name: string
    readonly timeZone: string
    readonly workspaceId: string | null
}

export interface Channel {
    readonly id: string
    readonly name: string
    readonly state: 'active' | 'archived'
    readonly profileId: string
    readonly profileVersionId?: string
    readonly executionMode?: 'automatic' | 'manual'
    /** How a publication on this channel leaves unless it says otherwise. */
    readonly defaultDeliveryMode: 'automatic' | 'manual'
    readonly imageUrl?: string | null
}

/** One connected publisher beside a channel, as the assistant channel block reads it. */
export interface PublisherConnection {
    readonly channelId: string
    readonly createdAt?: number
    readonly state: 'active' | 'reconnect_required' | 'revoked'
    readonly scopes?: readonly string[]
    readonly externalAccountId?: string
    readonly externalAccountName?: string | null
    readonly destination?: {
        readonly type: 'account' | 'member' | 'organization' | 'channel'
        readonly id: string
        readonly name: string | null
    } | null
}

/** The post a notification is about, when the notice carries one. */
export interface NotificationContext {
    readonly postId: string
    readonly postTitle: string
    readonly projectId: string
}

/** One inbox notification, read with the person's session. */
export interface Notification {
    readonly id: string
    readonly projectId: string | null
    readonly kind: string
    readonly title: string
    readonly body: string
    readonly createdAt: number
    readonly readAt: number | null
    readonly context?: NotificationContext | null
}

export interface NotificationInbox {
    readonly notifications: readonly Notification[]
    readonly unreadCount: number
    readonly totalUnreadCount: number
    readonly nextCursor: string | null
}

export type PublicationState =
    | 'draft'
    | 'planned'
    | 'scheduled'
    | 'ready'
    | 'publishing'
    | 'published'
    | 'failed'
    | 'ambiguous'
    | 'cancelled'

export interface PublicationSummary {
    readonly id: string
    readonly postId: string
    readonly channelId: string
    readonly channelName: string
    readonly channelProfileId: string
    readonly state: PublicationState
    readonly scheduledAt: number | null
    readonly publishedAt: number | null
    readonly deliveryMode: 'manual' | 'automatic'
    readonly reviewState: 'compatible' | 'review_required'
    readonly postTitle: string | null
    readonly sourceExcerpt: string | null
    readonly draftReviewState: 'compatible' | 'review_required'
    readonly draftRevision: number
    readonly errorMessage: string | null
    readonly mediaCount: number
    readonly mediaAssetIds: readonly string[]
    readonly externalUrl: string | null
    readonly tagIds: readonly string[]
    /** Unresolved comments on this post: whole-post ones plus this version's. */
    readonly unresolvedCommentCount: number
    /** Project member user id the post is assigned to, or null. */
    readonly assigneeUserId: string | null
    /** The latest decision of a reviewer outside the project, or null while none came back. */
    readonly clientReview: PublicationClientReview | null
}

export interface ActedThrough {
    readonly kind: 'agent' | 'api_token'
    readonly name: string
}

/** One comment in a post's team thread, mirroring the server response model. */
export interface PostComment {
    readonly id: string
    readonly projectId: string
    readonly postId: string
    readonly publicationId: string | null
    readonly authorName: string
    /** Who acted for the author. Servers before 0.14 do not say. */
    readonly authorVia?: ActedThrough | null
    readonly authorUserId: string | null
    readonly authorKind: 'member' | 'external'
    readonly body: string
    readonly mentionUserIds: readonly string[]
    readonly resolvedAt: number | null
    readonly createdAt: number
    readonly updatedAt: number
}

/** One project member, as the members list reports them. */
export interface ProjectMemberSummary {
    readonly userId: string
    readonly name: string
    readonly role: 'owner' | 'editor' | 'viewer'
}

/** A destination-less post (an idea) with its post-level tag ids. */
export interface IdeaSummary {
    readonly post: SourcePost
    readonly tagIds: readonly string[]
}

/** What a reviewer outside the project last decided about one publication. */
export interface PublicationClientReview {
    readonly decision: 'approved' | 'changes_requested'
    readonly reviewerName: string
    readonly comment: string | null
    readonly decidedAt: number
}

/**
 * The editor fields the publication sheet reads: the channel version text
 * (working draft content, or the selected target once the publication is
 * locked), the post source it came from, and the channel profile definition
 * (kept opaque here; the sheet reads its field bindings structurally, like
 * `getChannelProfile` in the app).
 */
export interface PublicationRemoteRemoval {
    readonly state: 'running' | 'removed' | 'failed' | 'ambiguous'
    readonly removedAt: number | null
    readonly removedBy: { readonly id: string; readonly displayName: string } | null
    readonly errorMessage: string | null
    readonly errorCode?: string | null
    readonly requiresReconnect: boolean
    readonly requestedAt: number | null
}

export interface PublicationEditorState {
    /** The text as it was last changed on the network, when it was. */
    readonly remoteEditContent?: { readonly text?: string }
    readonly publication: {
        readonly id: string
        readonly state: PublicationState
        readonly deliveryMode: 'manual' | 'automatic'
        readonly scheduledAt: number | null
        readonly publishedAt: number | null
        readonly externalId?: string | null
        readonly externalUrl: string | null
        readonly errorMessage: string | null
        readonly targetRevisionId?: string | null
        readonly updatedAt?: number
        readonly remoteRemoval?: PublicationRemoteRemoval | null
        readonly recurrence?: {
            readonly cadence:
                | { readonly kind: 'interval'; readonly intervalDays: number }
                | { readonly kind: 'weekday'; readonly weekday: number; readonly time: string }
            readonly maxRuns: number | null
            readonly endsAt: number | null
            readonly paused: boolean
            readonly variants: readonly string[]
            readonly rotation: 'ordered' | 'shuffle'
            readonly runCount: number
            readonly active: boolean
        } | null
    }
    readonly post: {
        readonly id?: string
        readonly sourceRevision?: number
        readonly title: string | null
        readonly sourceContent: {
            readonly body?: {
                readonly text: string
                readonly format: 'plain_text' | 'markdown'
            }
            readonly headline?: string
            readonly media: readonly {
                readonly assetId: string
                readonly accessibilityText?: string
            }[]
        }
    }
    readonly channel: {
        readonly id: string
        readonly name: string
        readonly profileId: string
    }
    readonly profile: unknown
    readonly selectedTargetProfile?: unknown
    readonly draft: {
        readonly content: Readonly<Record<string, unknown>>
        readonly revision?: number
        readonly sourceRevision?: number
    }
    readonly selectedTarget: { readonly content: Readonly<Record<string, unknown>> } | null
    readonly movement?: {
        readonly canMove: boolean
        readonly fromPublicationId: string | null
        readonly toPublicationId: string | null
        readonly requestedScheduledAt: number | null
    }
    readonly threadMessages?: readonly {
        readonly executionRevisionId: string
        readonly position: number
        readonly state: 'pending' | 'sending' | 'confirmed' | 'failed' | 'ambiguous'
        readonly externalId: string | null
        readonly externalUrl: string | null
        readonly externalCid: string | null
        readonly errorMessage: string | null
    }[]
}

/** The comment Postdot posts under a publication once it is out. */
export interface PublicationFirstComment {
    readonly textLimit: number
    readonly firstComment: {
        readonly text: string
        readonly delaySeconds: number
        readonly state:
            | 'waiting'
            | 'pending'
            | 'running'
            | 'suspended'
            | 'sent'
            | 'failed'
            | 'ambiguous'
            | 'cancelled'
        readonly revision: number
        readonly dueAt: number | null
    } | null
    readonly canConfigure: boolean
    readonly canManage: boolean
}

/** The shared source of one post, as the composition endpoints print it. */
export interface SourcePost {
    readonly id: string
    readonly projectId: string
    readonly title: string | null
    readonly assigneeUserId: string | null
    readonly sourceRevision: number
    readonly sourceContent: {
        readonly headline?: string
        readonly body?: { readonly text: string; readonly format: 'plain_text' | 'markdown' }
        readonly media: readonly {
            readonly assetId: string
            readonly accessibilityText?: string
        }[]
    }
}

export interface SavePostCompositionBody {
    readonly expectedSourceRevision: number
    readonly sourceContent?: SourcePost['sourceContent']
    readonly publications: readonly {
        readonly publicationId: string
        readonly expectedRevision: number
        readonly targetContent?: Readonly<Record<string, unknown>>
        readonly deliveryMode?: 'manual' | 'automatic'
        readonly scheduledAt?: number | null
    }[]
}

export interface PublicationApprovalRequest {
    readonly id: string
    /** Who asked for the requester. Servers before 0.14 do not say. */
    readonly requestedVia?: ActedThrough | null
    readonly publicationId: string
    readonly proposedScheduledAt: number
}

/** One inbox comment, newest first across the project's publications. */
export interface ProjectInboxComment {
    readonly id: string
    readonly publicationId: string
    readonly channelId: string
    readonly channelName: string
    readonly provider: string
    readonly authorName: string | null
    readonly authorHandle: string | null
    readonly body: string
    readonly publishedAt: number
    readonly replied: boolean
    readonly replyCount: number
    readonly parentPublicationSnippet: string
    readonly canReply: boolean
}

export interface ProjectInboxPage {
    readonly comments: readonly ProjectInboxComment[]
    readonly total: number
    readonly unrepliedCount: number
    readonly nextOffset: number | null
}

export interface SendPublicationReplyBody {
    readonly requestId: string
    readonly parentUri: string
    readonly text: string
}

export interface ProjectAnalyticsDimension {
    readonly channelId: string | null
    readonly channelName: string | null
    readonly provider: string
    readonly deliveryMode: 'manual' | 'automatic' | 'unknown'
    readonly count: number
}

export interface ProjectAnalyticsBucketMetrics {
    readonly publicationsCreated: number
    readonly publicationsPublished: number
    readonly publicationsFailed: number
    readonly publicationsAmbiguous: number
    readonly publicationLifecycleTransitions: number
    readonly executionClaimed: number
    readonly executionAttempts: number
    readonly executionSucceeded: number
    readonly executionFailed: number
    readonly executionRetryable: number
    readonly executionAmbiguous: number
    readonly executionClaimRecoveries: number
    readonly executionAmbiguityRecoveries: number
    readonly executionCancelled: number
}

/** Engagement of one project: per-channel totals beside one reading per measured publication. */
export interface ProjectEngagementChannel {
    readonly channelId: string
    readonly channelName: string
    readonly interactions: number | null
    readonly measuredPublications: number
    readonly reach: number | null
    readonly followers: number | null
    readonly lastCollectedAt: number | null
}

export interface ProjectEngagement {
    readonly timeZone: string
    readonly range: { readonly from: number; readonly to: number }
    readonly measuredPublications: number
    readonly interactionTotal: number
    readonly reachTotal: number | null
    readonly reachChannels: number
    readonly lastCollectedAt: number | null
    readonly channels: readonly ProjectEngagementChannel[]
    readonly readings: readonly {
        readonly day: string
        readonly channelId: string
        readonly interactions: number
    }[]
}

/** How one channel's posts did by weekday and band of the day, against its own median. */
export interface BestTimeMatrix {
    readonly timeZone: string
    readonly status: 'ok' | 'insufficient'
    readonly bucketHours: number
    readonly sampleSize: number
    readonly cells: readonly {
        readonly weekday: number
        readonly hour: number
        readonly score: number
        readonly sampleSize: number
    }[]
    readonly bestSlots: BestTimeMatrix['cells']
}

export interface TopPublications {
    readonly lastCollectedAt: number | null
    /** Published in the period without a reading. */
    readonly unmeasured: number
    readonly publications: readonly {
        readonly publicationId: string
        readonly postId: string
        readonly title: string | null
        readonly channelId: string
        readonly channelName: string
        readonly publishedAt: number
        readonly signal: {
            readonly label:
                | 'interactions'
                | 'likes'
                | 'comments'
                | 'shares'
                | 'saved'
                | 'clicks'
                | 'views'
            readonly value: number
        }
    }[]
}

/** The project analytics projection the Performance glance reads. */
export interface ProjectAnalytics {
    readonly range: { readonly from: number; readonly to: number }
    readonly projectTimeZone: string
    readonly historical: {
        readonly publications: {
            readonly published: number
            readonly failed: number
            readonly ambiguous: number
            readonly byDimension: {
                readonly published: readonly ProjectAnalyticsDimension[]
                readonly failed: readonly ProjectAnalyticsDimension[]
                readonly ambiguous: readonly ProjectAnalyticsDimension[]
            }
        }
        readonly retries: { readonly scheduled: number }
        readonly buckets: readonly {
            readonly bucketDate: string
            readonly metrics: ProjectAnalyticsBucketMetrics
        }[]
    }
    readonly coverage: {
        readonly skippedFactCount: number
        readonly dataQuality: {
            readonly unknownEventVersions: number
            readonly unsupportedFacts: number
            readonly invalidMetadata: number
            readonly missingLifecycleState: number
            readonly missingAttemptMetadata: number
        }
    }
}

export type MediaAssetState =
    | 'reserved'
    | 'stored'
    | 'inspecting'
    | 'ready'
    | 'failed'
    | 'deletion_requested'
    | 'deleted'

export interface MediaAsset {
    readonly deletionRequestedAt: number | null
    readonly id: string
    readonly projectId: string
    readonly originalFilename: string
    readonly defaultAccessibilityText: string | null
    readonly state: MediaAssetState
    readonly failureCode: string | null
    readonly failureMessage: string | null
    /** The editor's document, for a picture made or changed there. */
    readonly editorState: string | null
    /** `ai` when Postdot generated the file. */
    readonly generationKind?: 'ai' | null
}

export interface MediaRepresentation {
    readonly id: string
    readonly kind: 'original' | 'derived'
    readonly state: MediaAssetState
    readonly family: 'image' | 'video' | 'audio' | 'document' | null
    readonly byteSize: number | null
    readonly width: number | null
    readonly height: number | null
    readonly detectedContentType: string | null
    readonly processorId: string | null
    readonly processorVersion: string | null
    readonly recipeJson: string | null
}

export interface MediaReference {
    readonly asset: MediaAsset
    readonly representations: readonly MediaRepresentation[]
}

export interface MediaListPage {
    readonly media: readonly MediaReference[]
    /** In the trash: the files whose storage still has them. */
    readonly restorableAssetIds: readonly string[]
    readonly nextCursor: string | null
    readonly total: number
    readonly retentionMs: number
}

export interface MediaListOptions {
    readonly cursor?: string
    readonly limit?: number
    readonly view?: 'library' | 'trash'
    readonly search?: string
    readonly sort?: 'newest' | 'oldest' | 'name_asc' | 'name_desc' | 'largest' | 'smallest'
    readonly family?: 'all' | 'image' | 'video' | 'audio' | 'document'
    readonly date?: 'all' | 'last_24_hours' | 'last_7_days' | 'last_30_days'
}

/** One shared Assistant conversation as the list routes print it. */
export type SharedAssistantScope =
    | { readonly kind: 'project'; readonly projectId: string }
    | { readonly kind: 'channel'; readonly projectId: string; readonly channelId: string }
    | { readonly kind: 'cross_project'; readonly projectIds: readonly string[] }
    | { readonly kind: 'private' }

export interface SharedAssistantListedConversation {
    readonly id: string
    readonly title: string
    readonly createdByName: string
    readonly model: string
    readonly revision: number
    readonly state: 'active' | 'archived'
    readonly scope: SharedAssistantScope
    readonly createdAt: number
    readonly updatedAt: number
    readonly lastActivityAt: number
    readonly archivedAt: number | null
    readonly joined: boolean
}

export interface SharedAssistantConversation extends SharedAssistantListedConversation {
    readonly connectionId: string
    readonly reasoningLevel: string | null
    readonly permissions: {
        readonly write: boolean
        readonly approve: boolean
        readonly manage: boolean
        readonly restore: boolean
        readonly delete: boolean
    }
}

export interface SharedAssistantMessage {
    readonly position: number
    readonly id: string
    readonly role: 'user' | 'assistant'
    readonly content: string
    readonly createdAt: number
    readonly author: {
        readonly userId: string | null
        readonly name: string
    } | null
    readonly replyToMessageId: string | null
    readonly incomplete: boolean
    readonly needsReview: boolean
}

export interface SharedAssistantTurnAuthor {
    readonly position: number
    readonly authorId: string | null
    readonly authorName: string
}

export interface SharedAssistantApprovalCard {
    readonly position: number
    readonly callId: string
    readonly tool: string
    readonly expiresAt: number
    readonly keyAuthored: boolean
    readonly snapshot: string | null
}

export interface SharedAssistantTurnStatus {
    readonly running: SharedAssistantTurnAuthor | null
    readonly queued: readonly SharedAssistantTurnAuthor[]
    readonly approvals: readonly SharedAssistantApprovalCard[]
    readonly cursor: number
}

export interface CreateSharedAssistantConversationBody {
    readonly title: string
    readonly connectionId?: string
    readonly model?: string
    readonly reasoningLevel?: string | null
    readonly projectId?: string
    readonly channelId?: string
    readonly projectIds?: readonly string[]
}

export interface SendSharedAssistantMessageBody {
    readonly sendId: string
    readonly content: string
}

/** One content row of GET /api/search, as the phone requests it (references included). */
export interface ContentSearchResult {
    readonly kind: 'post' | 'channel' | 'project' | 'media' | 'publication'
    readonly id: string
    readonly projectId: string
    readonly projectName: string
    readonly title: string
    readonly description: string
    readonly contentType?: string | null
}

interface TreatyResult<Data> {
    readonly data: Data | null
    readonly error: unknown
    readonly status: number
}

export interface PostdotClientOptions {
    readonly cookie?: string
    readonly token?: string
    readonly credentials?: RequestCredentials
    readonly redirect?: RequestRedirect
    readonly fetcher?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
    readonly parseDate?: boolean
}

export interface ApproveRequestBody {
    readonly scheduledAt?: number
    readonly publishNow?: boolean
    readonly cadenceConfirmation?: string
}

export interface RejectRequestBody {
    readonly rejectionReason?: string
}

export interface PublishManualBody {
    readonly externalId?: string
    readonly externalUrl?: string
}

export interface RetryPublicationBody {
    readonly cadenceConfirmation?: string
}

export interface ReschedulePublicationsBody {
    readonly publicationIds: string[]
    readonly scheduledAt: number
    readonly cadenceConfirmation?: string
    readonly scheduledTimes?: Record<string, number>
    readonly expectedPublicationUpdatedAt?: number
    readonly expectedUserId?: string
}

export interface CancelPublicationsBody {
    readonly publicationIds: string[]
}

export type PublicationSort =
    | 'queue'
    | 'updated_desc'
    | 'updated_asc'
    | 'created_desc'
    | 'created_asc'
    | 'scheduled_desc'
    | 'scheduled_asc'

export interface CreatePostBody {
    readonly submissionId?: string
    readonly cadenceConfirmation?: string
    readonly title?: string
    readonly sourceContent: {
        readonly headline?: string
        readonly body?: { readonly text: string; readonly format: 'plain_text' }
        readonly media: { readonly assetId: string; readonly accessibilityText?: string }[]
    }
    readonly publications: {
        readonly channelId: string
        readonly targetContent?: Readonly<Record<string, unknown>>
        readonly deliveryMode: 'manual' | 'automatic'
        readonly scheduledAt: number | null
        readonly publishNow?: boolean
    }[]
}

interface ProjectPublicationsRoute {
    get(
        args?: {
            readonly query?: {
                readonly limit?: number
                readonly sort?: PublicationSort
                readonly state?: PublicationState
                readonly cursor?: string
                readonly from?: number
                readonly to?: number
                readonly postId?: string
            }
        } & ReadOptions
    ): Promise<
        TreatyResult<{
            readonly publications: readonly PublicationSummary[]
            readonly nextCursor: string | null
        }>
    >
    (args: { readonly publicationId: string }): {
        readonly 'approval-request': {
            readonly approve: {
                post(body: ApproveRequestBody): Promise<TreatyResult<unknown>>
            }
            readonly reject: {
                post(body: RejectRequestBody): Promise<TreatyResult<unknown>>
            }
        }
        readonly editor: {
            get(
                args?: ReadOptions
            ): Promise<TreatyResult<{ readonly editor: PublicationEditorState }>>
        }
        readonly 'first-comment': {
            get(args?: ReadOptions): Promise<TreatyResult<PublicationFirstComment>>
            put(body: {
                readonly text: string
                readonly delaySeconds: number
                readonly expectedRevision: number
            }): Promise<TreatyResult<PublicationFirstComment>>
            readonly cancel: {
                post(body: {
                    readonly expectedRevision: number
                }): Promise<TreatyResult<PublicationFirstComment>>
            }
        }
        readonly recurrence: {
            put(body: {
                readonly enabled: boolean
                readonly intervalDays?: number
                readonly cadenceKind?: 'interval' | 'weekday'
                readonly weekday?: number
                readonly time?: string
                readonly maxRuns?: number | null
                readonly endsAt?: number | null
                readonly paused?: boolean
                readonly variants?: readonly string[]
                readonly rotation?: 'ordered' | 'shuffle'
            }): Promise<TreatyResult<unknown>>
        }
        readonly publish: {
            post(body: PublishManualBody): Promise<TreatyResult<unknown>>
            readonly undo: {
                post(): Promise<TreatyResult<unknown>>
            }
        }
        readonly retry: {
            post(body: RetryPublicationBody): Promise<TreatyResult<unknown>>
        }
        readonly tags: {
            put(body: {
                readonly tagIds: readonly string[]
            }): Promise<TreatyResult<{ readonly tags: readonly ProjectTag[] }>>
        }
        readonly comments: {
            readonly replies: {
                post(body: SendPublicationReplyBody): Promise<TreatyResult<unknown>>
            }
        }
    }
    readonly schedule: {
        patch(body: ReschedulePublicationsBody): Promise<TreatyResult<unknown>>
    }
    readonly cancel: {
        patch(body: CancelPublicationsBody): Promise<TreatyResult<unknown>>
    }
    readonly restore: {
        patch(body: CancelPublicationsBody): Promise<TreatyResult<unknown>>
    }
    readonly 'approval-requests': {
        get(
            args?: ReadOptions
        ): Promise<TreatyResult<{ readonly requests: readonly PublicationApprovalRequest[] }>>
    }
}

interface SharedConversationsRoute {
    get(
        args?: {
            readonly query?: {
                readonly project?: string
                readonly channel?: string
                readonly archived?: boolean
            }
        } & ReadOptions
    ): Promise<
        TreatyResult<{ readonly conversations: readonly SharedAssistantListedConversation[] }>
    >
    post(
        body: CreateSharedAssistantConversationBody
    ): Promise<TreatyResult<{ readonly conversation: SharedAssistantConversation }>>
    (args: { readonly conversationId: string }): {
        get(args?: ReadOptions): Promise<
            TreatyResult<{
                readonly conversation: SharedAssistantConversation
                readonly status: SharedAssistantTurnStatus
                readonly canStopOthers: boolean
                readonly participants: readonly {
                    readonly id: string
                    readonly name: string
                    readonly image: string | null
                }[]
            }>
        >
        readonly messages: {
            get(args?: { readonly query?: { readonly after?: number } } & ReadOptions): Promise<
                TreatyResult<{
                    readonly messages: readonly SharedAssistantMessage[]
                    readonly cursor: number
                }>
            >
            post(
                body: SendSharedAssistantMessageBody
            ): Promise<TreatyResult<{ readonly messageId: string; readonly position: number }>>
        }
        readonly status: {
            get(args?: ReadOptions): Promise<TreatyResult<SharedAssistantTurnStatus>>
        }
        readonly stop: {
            post(body: {
                readonly position: number
            }): Promise<TreatyResult<{ readonly stopped: true }>>
        }
    }
}

export interface ProjectTag {
    readonly id: string
    readonly name: string
    readonly archivedAt: number | null
}

export interface ProjectChannelSet {
    readonly id: string
    readonly name: string
    readonly channelIds: readonly string[]
    /** The stored channels that can still be published to; archived ones are skipped. */
    readonly activeChannelIds: readonly string[]
}

export interface BestTimeSlot {
    readonly weekday: number
    readonly hour: number
    readonly score: number
    readonly sampleSize: number
}

export interface BestTimeResponse {
    readonly timeZone: string
    readonly status: 'ok' | 'insufficient'
    readonly sampleSize: number
    readonly slots: readonly BestTimeSlot[]
}

/** Each project of a workspace the person may see, over one period. */
export interface WorkspaceAnalytics {
    readonly projects: readonly {
        readonly projectId: string
        readonly projectName: string
        readonly published: number
        readonly failed: number
        readonly ambiguous: number
        readonly interactions: number
        readonly measuredPublications: number
    }[]
    readonly totals: {
        readonly published: number
        readonly failed: number
        readonly ambiguous: number
        readonly interactions: number
        readonly measuredPublications: number
    }
}

export interface ProviderAnalyticsObservation {
    readonly id: string
    readonly metricName: string
    /** The post or the channel it was read of. */
    readonly postdotEntityId: string | null
    /** `measured`, or why there is no value. */
    readonly availability: string
    readonly value: number | null
    readonly unit: string
    readonly observedAt: number | null
    readonly fetchedAt: number
}

export interface ProviderAnalyticsPage {
    readonly observations: readonly ProviderAnalyticsObservation[]
    readonly nextCursor?: string | null
}

export interface ProjectSignature {
    readonly id: string
    readonly text: string
    readonly isDefault: boolean
}

export interface TrashedPostPublication {
    readonly id: string
    readonly channelId: string
    readonly channelName: string
    readonly state: string
    readonly deliveryMode: string
    readonly scheduledAt: number | null
    readonly publishedAt: number | null
    readonly externalUrl: string | null
}

export interface TrashedPost {
    readonly id: string
    readonly projectId: string
    readonly title: string | null
    readonly sourceExcerpt: string | null
    readonly createdAt: number
    readonly deletedAt: number
    readonly purgeAt: number
    readonly deletedBy: { readonly id: string; readonly displayName: string } | null
    readonly publications: readonly TrashedPostPublication[]
}

export interface ProjectPostPolicy {
    readonly policy: {
        readonly editorsCanRemovePublishedPosts: boolean
        readonly latePostLimitMinutes?: number | null
    }
    readonly permissions: {
        readonly canDeletePosts: boolean
        readonly canRemovePublishedPosts: boolean
        readonly canPurgePosts: boolean
        readonly canChangePolicy: boolean
    }
}

interface ProjectRoute {
    readonly signatures: {
        get(args?: ReadOptions): Promise<
            TreatyResult<{
                readonly signatures: readonly ProjectSignature[]
                readonly canManage: boolean
            }>
        >
    }
    readonly 'channel-sets': {
        get(args?: ReadOptions): Promise<
            TreatyResult<{
                readonly channelSets: readonly ProjectChannelSet[]
                readonly canManage: boolean
            }>
        >
    }
    readonly tags: {
        get(
            args?: {
                readonly query?: { readonly includeArchived?: boolean }
            } & ReadOptions
        ): Promise<TreatyResult<{ readonly tags: readonly ProjectTag[] }>>
        post(body: { readonly name: string }): Promise<TreatyResult<{ readonly tag: ProjectTag }>>
    }
    readonly channels: {
        get(args?: ReadOptions): Promise<TreatyResult<{ readonly channels: readonly Channel[] }>>
        (args: { readonly channelId: string }): {
            readonly profile: {
                get(
                    args?: ReadOptions
                ): Promise<TreatyResult<{ readonly active: { readonly profile: unknown } }>>
            }
            readonly 'best-time': {
                get(args?: ReadOptions): Promise<TreatyResult<BestTimeResponse>>
                readonly matrix: {
                    get(args?: ReadOptions): Promise<TreatyResult<BestTimeMatrix>>
                }
            }
        }
    }
    readonly publishers: {
        get(
            args?: ReadOptions
        ): Promise<TreatyResult<{ readonly connections: readonly PublisherConnection[] }>>
    }
    readonly publications: ProjectPublicationsRoute
    readonly inbox: {
        get(
            args?: {
                readonly query?: {
                    readonly channelId?: string
                    readonly status?: 'all' | 'unreplied' | 'replied'
                    readonly q?: string
                    readonly limit?: number
                    readonly offset?: number
                }
            } & ReadOptions
        ): Promise<TreatyResult<ProjectInboxPage>>
    }
    readonly analytics: {
        get(
            args?: {
                readonly query?: {
                    readonly days?: number
                    readonly channelId?: string
                    readonly from?: number
                    readonly to?: number
                }
            } & ReadOptions
        ): Promise<TreatyResult<ProjectAnalytics>>
        engagement: {
            get(
                args?: {
                    readonly query?: {
                        readonly days?: number
                        readonly channelId?: string
                        readonly from?: number
                        readonly to?: number
                    }
                } & ReadOptions
            ): Promise<TreatyResult<ProjectEngagement>>
        }
        readonly 'top-publications': {
            get(
                args?: {
                    readonly query?: {
                        readonly days?: number
                        readonly channelId?: string
                        readonly from?: number
                        readonly to?: number
                        readonly limit?: number
                    }
                } & ReadOptions
            ): Promise<TreatyResult<TopPublications>>
        }
        readonly provider: {
            readonly [provider: string]: {
                readonly collect: {
                    post(body: {
                        readonly channelId: string
                        readonly publicationId?: string
                        /** What Bluesky takes instead. */
                        readonly publicationIds?: readonly string[]
                    }): Promise<TreatyResult<unknown>>
                }
                readonly latest: {
                    get(
                        args: {
                            readonly query: { readonly publicationIds: string[] }
                        } & ReadOptions
                    ): Promise<TreatyResult<ProviderAnalyticsPage>>
                }
                get(
                    args?: {
                        readonly query?: {
                            readonly subjectType?: string
                            readonly postdotEntityType?: string
                            readonly postdotEntityId?: string
                            readonly metricName?: string
                            readonly from?: number
                            readonly to?: number
                            readonly limit?: number
                            readonly cursor?: string
                        }
                    } & ReadOptions
                ): Promise<TreatyResult<ProviderAnalyticsPage>>
            }
        }
        get(
            args?: {
                readonly query?: {
                    readonly days?: number
                    readonly from?: number
                    readonly to?: number
                    readonly channelId?: string
                    readonly campaignId?: string
                }
            } & ReadOptions
        ): Promise<TreatyResult<ProjectAnalytics>>
    }
    readonly assistant: {
        readonly shared: {
            readonly conversations: {
                get(args?: ReadOptions): Promise<
                    TreatyResult<{
                        readonly conversations: readonly SharedAssistantListedConversation[]
                    }>
                >
            }
        }
    }
    readonly trash: {
        readonly posts: {
            get(args?: ReadOptions): Promise<
                TreatyResult<{
                    readonly posts: readonly TrashedPost[]
                    readonly retentionDays: number
                }>
            >
        }
    }
    readonly policy: {
        get(args?: ReadOptions): Promise<TreatyResult<ProjectPostPolicy>>
    }
    readonly membership: {
        get(args?: ReadOptions): Promise<
            TreatyResult<{
                readonly membership: {
                    readonly userId: string
                    readonly role: 'owner' | 'editor' | 'viewer'
                    readonly canApprove?: boolean
                    readonly requiresApproval?: boolean
                } | null
            }>
        >
    }
    readonly members: {
        get(
            args?: ReadOptions
        ): Promise<TreatyResult<{ readonly members: readonly ProjectMemberSummary[] }>>
    }
    readonly ideas: {
        get(args?: ReadOptions): Promise<TreatyResult<{ readonly ideas: readonly IdeaSummary[] }>>
        post(body: {
            readonly title?: string | null
            readonly sourceContent: {
                readonly headline?: string
                readonly body?: {
                    readonly text: string
                    readonly format: 'plain_text' | 'markdown'
                }
                readonly media: readonly {
                    readonly assetId: string
                    readonly accessibilityText?: string
                }[]
            }
            readonly tagIds?: readonly string[]
        }): Promise<TreatyResult<IdeaSummary>>
    }
    readonly posts: {
        post(body: CreatePostBody): Promise<
            TreatyResult<{
                readonly post: SourcePost
                readonly publications: readonly { readonly id: string }[]
            }>
        >
        (args: { readonly postId: string }): {
            get(
                args?: { readonly query?: { readonly includePublications?: boolean } } & ReadOptions
            ): Promise<
                TreatyResult<{
                    readonly post: SourcePost
                    readonly publications?: readonly PublicationSummary[]
                }>
            >
            readonly composition: {
                put(body: SavePostCompositionBody): Promise<TreatyResult<unknown>>
            }
            readonly restore: {
                post(body: Record<string, never>): Promise<TreatyResult<unknown>>
            }
            readonly purge: {
                post(body: Record<string, never>): Promise<TreatyResult<unknown>>
            }
            readonly assignee: {
                put(body: {
                    readonly assigneeUserId: string | null
                }): Promise<TreatyResult<{ readonly post: SourcePost }>>
            }
            readonly comments: {
                get(
                    args?: {
                        readonly query?: { readonly publicationId?: string }
                    } & ReadOptions
                ): Promise<TreatyResult<{ readonly comments: readonly PostComment[] }>>
                post(body: {
                    readonly body: string
                    readonly publicationId?: string | null
                    readonly mentionUserIds?: readonly string[]
                }): Promise<TreatyResult<{ readonly comment: PostComment }>>
                (args: { readonly commentId: string }): {
                    patch(body: {
                        readonly body: string
                        readonly mentionUserIds?: readonly string[]
                    }): Promise<TreatyResult<{ readonly comment: PostComment }>>
                    delete(): Promise<TreatyResult<{ readonly comment: PostComment }>>
                    readonly resolution: {
                        post(body: {
                            readonly resolved: boolean
                        }): Promise<TreatyResult<{ readonly comment: PostComment }>>
                    }
                }
            }
        }
    }
    readonly media: {
        get(
            args?: { readonly query?: MediaListOptions } & ReadOptions
        ): Promise<TreatyResult<MediaListPage>>
        (args: { readonly assetId: string }): {
            get(args?: ReadOptions): Promise<TreatyResult<MediaReference>>
        }
        readonly 'upload-policy': {
            get(): Promise<
                TreatyResult<{
                    readonly allowedContentTypes: readonly string[]
                    readonly maxFileSize: number | null
                }>
            >
        }
        readonly uploads: {
            post(body: {
                readonly originalFilename: string
                readonly contentType?: string
                readonly expectedSize?: number
                readonly editorState?: string
            }): Promise<TreatyResult<{ readonly upload: { readonly intentId: string } }>>
            (args: { readonly intentId: string }): {
                readonly finalize: {
                    post(): Promise<
                        TreatyResult<{
                            readonly media: { readonly asset: { readonly id: string } }
                        }>
                    >
                }
            }
        }
    }
}

interface ProjectsRoute {
    get(): Promise<TreatyResult<{ readonly projects: readonly Project[] }>>
    (args: { readonly projectId: string }): ProjectRoute
}

export interface PushDeviceResponse {
    readonly id: string
    readonly platform: 'android' | 'ios'
    readonly publicKey: string
    readonly createdAt: number
    readonly updatedAt: number
    readonly lastSeenAt: number
}

interface PushDevicesRoute {
    post(body: {
        readonly platform: 'android' | 'ios'
        readonly deviceToken: string
        readonly publicKey: string
    }): Promise<TreatyResult<PushDeviceResponse>>
    (args: { readonly deviceId: string }): {
        delete(): Promise<TreatyResult<{ readonly ok: true }>>
    }
}

export type PersonalNotificationEventKind =
    | 'approval_waiting'
    | 'publication_failed'
    | 'manual_due'
    | 'client_review_decided'
    | 'post_comment_mention'
    | 'connection_needs_attention'
    | 'post_assigned'
    | 'weekly_digest'

export interface PersonalNotificationPreferenceRow {
    readonly eventKind: PersonalNotificationEventKind
    readonly channel: string
    readonly enabled: boolean
}

/** The signed-in user's personal notification settings (session reads only). */
export interface PersonalNotificationSettings {
    readonly preferences: readonly PersonalNotificationPreferenceRow[]
    readonly channels: readonly { readonly channel: string; readonly configured: boolean }[]
}

/** What Postdot knows about one channel's grant, as the health read reports it. */
export interface ChannelConnectionHealth {
    readonly channelId: string
    readonly name: string
    readonly archived: boolean
    readonly projectIds: readonly string[]
    readonly connectionState: 'active' | 'reconnect_required' | 'revoked'
    readonly health: {
        readonly state: 'healthy' | 'expires_soon' | 'reconnect_required' | 'failing'
        readonly providerId: string
        readonly tokenExpiresAt: number | null
        readonly refreshTokenExpiresAt: number | null
        readonly lastSuccessAt: number | null
        readonly reconnectAt: number | null
    }
}

export interface PostdotClient {
    readonly api: {
        readonly projects: ProjectsRoute
        readonly workspaces: (args: { readonly workspaceId: string }) => {
            readonly analytics: {
                get(
                    args?: {
                        readonly query?: { readonly days?: number }
                    } & ReadOptions
                ): Promise<TreatyResult<WorkspaceAnalytics>>
            }
            readonly 'connection-health': {
                get(
                    args?: ReadOptions
                ): Promise<TreatyResult<{ readonly channels: readonly ChannelConnectionHealth[] }>>
            }
        }
        readonly notifications: {
            get(
                args?: {
                    readonly query?: {
                        readonly projectId?: string
                        readonly limit?: number
                        readonly before?: string
                        readonly view?: 'active' | 'all'
                    }
                } & ReadOptions
            ): Promise<TreatyResult<NotificationInbox>>
        }
        readonly user: {
            readonly 'push-devices': PushDevicesRoute
            readonly 'notification-settings': {
                get(args?: ReadOptions): Promise<TreatyResult<PersonalNotificationSettings>>
                readonly preferences: {
                    patch(body: {
                        readonly eventKind: PersonalNotificationEventKind
                        readonly channel: string
                        readonly enabled: boolean
                    }): Promise<TreatyResult<unknown>>
                }
            }
        }
        readonly assistant: {
            readonly shared: {
                readonly conversations: SharedConversationsRoute
            }
        }
        readonly search: {
            get(
                args: {
                    readonly query: {
                        readonly q: string
                        readonly references?: boolean
                        readonly kind?: 'person' | 'content'
                        readonly projectId?: string
                    }
                } & ReadOptions
            ): Promise<TreatyResult<{ readonly results: readonly ContentSearchResult[] }>>
        }
    }
}

export declare function createPostdotClient(
    baseURL: string,
    options?: PostdotClientOptions
): PostdotClient

/** One downloaded document and the name the server gave it, or why it was refused. */
export function exportProjectPerformanceCsv(
    client: PostdotClient,
    projectId: string,
    query?: {
        readonly from?: number
        readonly to?: number
        readonly channelId?: string
        readonly tagIds?: string[]
    },
    signal?: AbortSignal
): Promise<{
    readonly data: { readonly csv: string; readonly filename: string } | null
    readonly error: unknown
    readonly status: number
}>
