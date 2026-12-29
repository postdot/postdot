import {
    assessPostDeletion,
    canEditProjectRole,
    canSharePublicationForReview,
    isRemoteRemovalRunning,
    postDeletionRefusal,
    type PostActionRole,
} from '@postdot/core'

import {
    providerAllowsRemoteRemoval,
    remoteEditRefusal,
    type ProfileExecutionTraits,
} from './provider-capabilities'
import { studioKey, type StudioMessageKey } from './studio-messages'

export type ActionPublicationState =
    | 'draft'
    | 'planned'
    | 'scheduled'
    | 'ready'
    | 'publishing'
    | 'published'
    | 'failed'
    | 'ambiguous'
    | 'cancelled'

export interface ActionRemoteRemoval {
    readonly state: 'running' | 'removed' | 'failed' | 'ambiguous'
    readonly requestedAt: number | null
    readonly errorCode?: string | null
}

export interface ActionPublication {
    readonly id: string
    readonly state: ActionPublicationState
    readonly deliveryMode: 'manual' | 'automatic'
    readonly scheduledAt: number | null
    readonly publishedAt: number | null
    readonly externalId: string | null
    readonly reviewState: 'compatible' | 'review_required'
    readonly remoteRemoval?: ActionRemoteRemoval | null
}

export interface ActionPostChannel {
    readonly id: string
    readonly state: ActionPublicationState
    readonly channelId: string
}

export interface PublicationActionsInput {
    readonly role: PostActionRole | null
    /** From `GET /api/projects/:projectId/policy` (owner or allowed editor). */
    readonly canRemovePublishedPosts: boolean
    /** False until all channels of the post and the project policy have loaded. */
    readonly postContextComplete: boolean
    readonly publication: ActionPublication
    /** Every channel of the post (including cancelled, publishing and published). */
    readonly postPublications: readonly ActionPostChannel[]
    readonly hasHeadline: boolean
    readonly canShareOut: boolean
    readonly handedOver: boolean
    /** From `editor.movement?.canMove`. */
    readonly canMove: boolean
    /** True when at least one active project channel is not already on this post. */
    readonly hasMoveTargets: boolean
    /** Platform capabilities for this publication's profile. */
    readonly traits: ProfileExecutionTraits
    /** Selected target (or draft) content for platform-specific edit checks. */
    readonly content: Readonly<Record<string, unknown>> | null
    /** Scopes of this channel's publisher connection, when connected. */
    readonly connectionScopes: readonly string[] | undefined
    readonly pinReadFailed?: boolean
    /** Loaded remote pin state for this publication, when available. */
    readonly pin: {
        readonly externalId: string | null
        readonly reason: string | null
        readonly pinned: boolean
    } | null
    /** True when an ambiguous publication is waiting on a quote review instead of outcome reconcile. */
    readonly quoteNeedsReview: boolean
    /** The channel's account has to be connected again: another try can only fail again. */
    readonly connectionNeedsRepair?: boolean
    /** A pending request, or null until the list can be read. */
    readonly awaitingApproval: boolean | null
    /** The published text has already been edited on the network. */
    readonly alreadyEdited?: boolean
    readonly now?: number
}

export interface PublicationActions {
    readonly canWrite: boolean
    /** Contextual primary action shown on the sheet, or null when none applies. */
    readonly primary:
        | 'edit_post'
        | 'retry'
        | 'reconnect'
        | 'share_manual'
        | 'mark_published'
        | 'confirm_planned'
        | 'reschedule'
        | 'restore'
        | 'undo_publish'
        | null
    /** Ambiguous delivery answers shown directly in the sheet. */
    readonly canReconcileAmbiguous: boolean
    /** Marking a future-scheduled manual post published now asks confirmation. */
    readonly needsMarkConfirm: boolean

    // Group 1 — work on the post
    readonly canEditInMenu: boolean
    readonly canDuplicatePost: boolean
    readonly canShareForReview: boolean

    // Group 2 — on this channel
    readonly canCopyTitle: boolean
    readonly canMarkPublishedInMenu: boolean
    readonly canDuplicateDraft: boolean
    readonly canSubmitForApproval: boolean
    readonly canMoveChannel: boolean
    readonly canRemoteEdit: boolean
    readonly editRefusal: StudioMessageKey | null
    readonly canRemotePin: boolean
    readonly retryPinRead: boolean
    readonly pinRefusal: string | null
    readonly remotePinned: boolean

    // Group 3 — destructive
    readonly canCancelPublication: boolean
    readonly canCancelAllScheduled: boolean
    readonly scheduledPostPublicationIds: readonly string[]
    readonly canDeleteDraft: boolean
    readonly canRemoteRemove: boolean
    readonly canDeletePost: boolean
    readonly publishedPostPublicationIds: readonly string[]
}

/**
 * Decides which primary and menu actions apply for one publication given the
 * caller's role, project policy, publication state and platform capabilities.
 *
 * Viewers only ever see read-only actions (copying text/title); editors and
 * owners only see writes the server will accept right now.
 */
export function publicationSheetActions(input: PublicationActionsInput): PublicationActions {
    const now = input.now ?? Date.now()
    const canWrite = canEditProjectRole(input.role)
    const { publication, postPublications, traits } = input
    const state = publication.state
    const needsReview = publication.reviewState !== 'compatible'

    const canMarkPublished =
        canWrite && !needsReview && publication.deliveryMode === 'manual' && state === 'scheduled'
    const needsMarkConfirm =
        canMarkPublished && publication.scheduledAt !== null && publication.scheduledAt > now
    const canRetry = canWrite && publication.deliveryMode === 'automatic' && state === 'failed'
    const canConfirmPlanned = canWrite && state === 'planned'
    const canReschedule = canWrite && state === 'scheduled'
    const canRestore = canWrite && state === 'cancelled'
    const canUndoPublish =
        canWrite && publication.deliveryMode === 'manual' && state === 'published'
    const canReconcileAmbiguous = canWrite && state === 'ambiguous' && !input.quoteNeedsReview

    const awaitingApproval = input.awaitingApproval === true && state === 'draft'
    let primary: PublicationActions['primary'] = null
    if (canWrite && !canReconcileAmbiguous) {
        if (state === 'draft') primary = awaitingApproval ? null : 'edit_post'
        else if (canRetry) primary = input.connectionNeedsRepair === true ? 'reconnect' : 'retry'
        else if (canMarkPublished)
            primary = input.canShareOut && !input.handedOver ? 'share_manual' : 'mark_published'
        else if (canConfirmPlanned) primary = 'confirm_planned'
        else if (canReschedule) primary = 'reschedule'
        else if (canRestore) primary = 'restore'
        else if (canUndoPublish) primary = 'undo_publish'
    }

    const canEditInMenu =
        canWrite && (state === 'scheduled' || state === 'planned' || awaitingApproval)
    const canDuplicatePost = canWrite
    const canShareForReview =
        canWrite &&
        (canSharePublicationForReview(state) ||
            postPublications.some(item => canSharePublicationForReview(item.state)))

    const canMarkPublishedInMenu = canMarkPublished && input.canShareOut && !input.handedOver
    const canDuplicateDraft = canWrite && state === 'draft'
    const canSubmitForApproval =
        canWrite &&
        state === 'draft' &&
        input.awaitingApproval === false &&
        publication.scheduledAt === null &&
        !needsReview
    const canMoveChannel = canWrite && input.canMove && input.hasMoveTargets

    const liveOnPlatform =
        state === 'published' &&
        publication.deliveryMode === 'automatic' &&
        publication.remoteRemoval?.state !== 'removed'

    const removalSettled =
        publication.remoteRemoval == null || publication.remoteRemoval.state === 'failed'
    const canChangeRemote = canWrite && liveOnPlatform && removalSettled
    const editRefusal =
        publication.deliveryMode === 'manual'
            ? studioKey('publication_edit_manual')
            : remoteEditRefusal(traits, input.content, {
                  publishedAt: publication.publishedAt,
                  alreadyEdited: input.alreadyEdited === true,
                  now,
              })
    const canRemoteEdit =
        canChangeRemote &&
        publication.externalId !== null &&
        publication.externalId.length > 0 &&
        editRefusal === null

    const retryPinRead =
        canChangeRemote &&
        traits.provider?.supportsRemotePin === true &&
        input.pinReadFailed === true
    const pinRefusal =
        !canChangeRemote || retryPinRead
            ? null
            : traits.provider?.supportsRemotePin !== true
              ? 'unsupported'
              : (input.pin?.reason ?? null)
    const canRemotePin =
        canChangeRemote &&
        !retryPinRead &&
        pinRefusal === null &&
        input.pin !== null &&
        input.pin.externalId !== null

    const canRemoteRemove =
        canWrite &&
        input.canRemovePublishedPosts &&
        liveOnPlatform &&
        !isRemoteRemovalRunning(publication.remoteRemoval, now) &&
        providerAllowsRemoteRemoval(traits, {
            publishedAt: publication.publishedAt,
            remoteRemovalState: publication.remoteRemoval?.state,
            remoteRemovalErrorCode: publication.remoteRemoval?.errorCode,
            connectionScopes: input.connectionScopes,
            now,
        })

    const canCancelPublication =
        canWrite && (state === 'scheduled' || state === 'planned' || state === 'failed')
    const scheduledPostPublicationIds = postPublications
        .filter(item => item.state === 'scheduled')
        .map(item => item.id)
    const canCancelAllScheduled =
        canWrite &&
        scheduledPostPublicationIds.length > 0 &&
        (scheduledPostPublicationIds.length > 1 ||
            scheduledPostPublicationIds[0] !== publication.id)

    const canDeleteDraft = canWrite && state === 'draft'

    const deletionAssessment = assessPostDeletion(postPublications)
    const deletionRefusal = postDeletionRefusal(deletionAssessment, input.canRemovePublishedPosts)
    const canDeletePost = canWrite && input.postContextComplete && deletionRefusal === null

    return {
        canWrite,
        primary,
        canReconcileAmbiguous,
        needsMarkConfirm,
        canEditInMenu,
        canDuplicatePost,
        canShareForReview,
        canCopyTitle: input.hasHeadline,
        canMarkPublishedInMenu,
        canDuplicateDraft,
        canSubmitForApproval,
        canMoveChannel,
        canRemoteEdit,
        editRefusal:
            canWrite && state === 'published' && removalSettled && traits.provider !== null
                ? editRefusal
                : null,
        canRemotePin,
        retryPinRead,
        pinRefusal,
        remotePinned: canRemotePin && input.pin?.pinned === true,
        canCancelPublication,
        canCancelAllScheduled,
        scheduledPostPublicationIds,
        canDeleteDraft,
        canRemoteRemove,
        canDeletePost,
        publishedPostPublicationIds: deletionAssessment.published.map(item => item.id),
    }
}

export interface ComposePostActions {
    readonly canDuplicatePost: boolean
    readonly canShareForReview: boolean
    readonly reviewPublicationId: string | null
    readonly canCancelAllScheduled: boolean
    readonly scheduledPublicationIds: readonly string[]
    readonly canDeletePost: boolean
    readonly publishedPublicationIds: readonly string[]
}

/** Post-level overflow actions shown when editing an existing post in Compose. */
export function composePostActions(input: {
    readonly role: PostActionRole | null
    readonly canRemovePublishedPosts: boolean
    readonly policyLoaded: boolean
    readonly publications: readonly ActionPostChannel[]
}): ComposePostActions {
    const canWrite = canEditProjectRole(input.role)
    const reviewTarget = input.publications.find(item => canSharePublicationForReview(item.state))
    const scheduledPublicationIds = input.publications
        .filter(item => item.state === 'scheduled')
        .map(item => item.id)
    const deletion = assessPostDeletion(input.publications)
    const refusal = postDeletionRefusal(deletion, input.canRemovePublishedPosts)
    return {
        canDuplicatePost: canWrite,
        canShareForReview: canWrite && reviewTarget !== undefined,
        reviewPublicationId: reviewTarget?.id ?? null,
        canCancelAllScheduled: canWrite && scheduledPublicationIds.length > 0,
        scheduledPublicationIds,
        canDeletePost: canWrite && input.policyLoaded && refusal === null,
        publishedPublicationIds: deletion.published.map(item => item.id),
    }
}
