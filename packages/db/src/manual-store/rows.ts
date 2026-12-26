import type {
    PublisherCredentialState,
    Actor,
    ChannelExecutionMode,
    ChannelProfileDefinition,
    ChannelProfileVersionState,
    DeliveryMode,
    IdentityImageSource,
    Publication,
    PublicationRemoteRemovalState,
    PublicationReviewState,
    PublicationState,
    MediaRepresentation,
    TargetMediaReference,
} from '@postdot/core'

export interface ProjectRow {
    readonly id: string
    readonly name: string
    readonly timeZone: string
    readonly workspaceId: string | null
    readonly primaryCategoryId: string | null
    readonly clientId?: string | null
    readonly websiteUrl?: string | null
    readonly imageUrl?: string | null
    readonly imageSource?: IdentityImageSource | null
    readonly marketingEnabled?: number
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ActorRow {
    readonly id: string
    readonly projectId: string
    readonly kind: Actor['kind']
    readonly subjectId: string | null
    readonly displayName: string
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ChannelRow {
    readonly id: string
    readonly projectId: string
    readonly name: string
    readonly profileId: string
    readonly profileVersionId: string
    readonly state: 'active' | 'archived'
    readonly archivedAt: number | null
    readonly revision: number
    readonly websiteUrl?: string | null
    readonly imageUrl?: string | null
    readonly imageSource?: IdentityImageSource | null
    readonly executionMode?: ChannelExecutionMode
    readonly createdAt: number
    readonly updatedAt: number
}

export interface PublicationChannelRow extends ChannelRow {
    readonly connectionState: PublisherCredentialState | null
    readonly publisherId: string | null
    readonly publisherKind: string | null
    readonly publisherCreatedAt: number | null
    readonly publisherUpdatedAt: number | null
}

export interface PostCommentRow {
    readonly id: string
    readonly projectId: string
    readonly postId: string
    readonly publicationId: string | null
    readonly authorActorId: string
    readonly authorUserId: string | null
    readonly reviewLinkId: string | null
    readonly authorName: string
    readonly authorViaKind: string | null
    readonly authorViaName: string | null
    readonly body: string
    readonly mentionUserIds: string
    readonly resolvedAt: number | null
    readonly resolvedByActorId: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

export interface PublicationRow {
    readonly id: string
    readonly projectId: string
    readonly postId: string
    readonly channelId: string
    readonly targetRevisionId: string | null
    readonly deliveryMode: DeliveryMode
    readonly reviewState: PublicationReviewState
    readonly state: Publication['state']
    readonly scheduledAt: number | null
    readonly publishedAt: number | null
    readonly externalId: string | null
    readonly externalUrl: string | null
    readonly errorMessage: string | null
    readonly createdByActorId: string
    readonly scheduledByActorId: string | null
    readonly stateChangedByActorId: string
    readonly publishedByActorId: string | null
    readonly lastAssessedProfileVersionId: string | null
    readonly profileAssessmentIssuesJson: string
    readonly remoteRemovalState?: PublicationRemoteRemovalState | null
    readonly remoteRemovedAt?: number | null
    readonly remoteRemovedByActorId?: string | null
    readonly remoteRemovedByDisplayName?: string | null
    readonly remoteRemovalError?: string | null
    readonly remoteRemovalErrorCode?: string | null
    readonly remoteRemovalRequiresReconnect?: number | boolean | null
    readonly remoteRemovalRequestedAt?: number | null
    readonly remoteRemovalLeaseExpiresAt?: number | null
    readonly importedAt?: number | null
    readonly recurrenceIntervalDays?: number | null
    readonly recurrenceMaxRuns?: number | null
    readonly recurrenceRunCount?: number | null
    readonly recurrenceActive?: number | boolean | null
    readonly recurrenceCadenceKind?: string | null
    readonly recurrenceWeekday?: number | null
    readonly recurrenceTime?: string | null
    readonly recurrenceEndsAt?: number | null
    readonly recurrencePausedAt?: number | null
    readonly recurrenceVariantsJson?: string | null
    readonly recurrenceRotation?: string | null
    readonly recurrenceAnchorAt?: number | null
    readonly recurrenceLastVariantIndex?: number | null
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ProfileRow {
    readonly id: string
    readonly projectId: string
    readonly channelId: string
    readonly profileId: string
    readonly version: number
    readonly origin: ChannelProfileDefinition['origin']
    readonly state: ChannelProfileVersionState
    readonly revision: number
    readonly profileJson: string
    readonly profileHash: string
    readonly schemaHash: string
    readonly createdByActorId: string
    readonly createdAt: number
    readonly updatedAt: number
}

export interface PostSourceRow {
    readonly id: string
    readonly projectId: string
    readonly title: string | null
    readonly sourceContentJson: string
    readonly sourceRevision: number
}

export interface PostRow extends PostSourceRow {
    readonly createdByActorId: string
    readonly assigneeUserId: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

export interface WorkingDraftRow {
    readonly id: string
    readonly projectId: string
    readonly publicationId: string
    readonly profileVersionId: string
    readonly sourceRevision: number
    readonly baseSourceContentJson: string
    readonly contentJson: string
    readonly reviewState: PublicationReviewState
    readonly validationIssuesJson: string
    readonly lastAssessedProfileVersionId: string | null
    readonly revision: number
    readonly updatedByActorId: string
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ProfileImpactWorkingDraftRow {
    readonly id: string
    readonly publicationId: string
    readonly profileVersionId: string
    readonly contentJson: string
    readonly deliveryMode: DeliveryMode
    readonly revision: number
}

export interface ProfileImpactTargetRow {
    readonly id: string
    readonly publicationId: string
    readonly targetRevisionId: string
    readonly profileVersionId: string
    readonly contentJson: string
    readonly deliveryMode: DeliveryMode
    readonly scheduledAt: number | null
    readonly state: Publication['state']
}

export interface TargetRevisionMediaRow {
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
}

export interface TargetRevisionRow {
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
}

export interface DuePublicationRow extends PublicationRow {
    readonly postTitle: string | null
    readonly channelName: string
    readonly targetContentJson: string
    readonly dueReason: string | null
}

export interface PublicationSummaryRow extends PublicationRow {
    readonly unresolvedCommentCount: number
    readonly assigneeUserId: string | null
    readonly postTitle: string | null
    readonly sourceContentJson: string
    readonly postUpdatedAt: number
    readonly channelName: string
    readonly channelProfileId: string
    readonly draftRevision: number
    readonly draftReviewState: PublicationReviewState
    readonly draftSourceRevision: number
    readonly draftContentJson: string
    readonly draftUpdatedAt: number
    readonly targetSourceRevision: number | null
    readonly targetContentJson: string | null
    readonly tagIdsJson: string
}

export interface PublicationCsvRow {
    readonly id: string
    readonly state: PublicationState
    readonly scheduledAt: number | null
    readonly publishedAt: number | null
    readonly externalUrl: string | null
    readonly channelName: string
    readonly postTitle: string | null
    readonly sourceContentJson: string
    readonly draftContentJson: string | null
    readonly draftProfileJson: string | null
    readonly targetContentJson: string | null
    readonly targetProfileJson: string | null
    readonly tagNamesJson: string
}

export interface ResolvedTargetMedia {
    readonly reference: TargetMediaReference
    readonly representation: MediaRepresentation
    readonly accessibilityText: string | null
}

export interface AuditEventRow {
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: number
    readonly actorName: string | null
    readonly viaKind: string | null
    readonly viaName: string | null
}
