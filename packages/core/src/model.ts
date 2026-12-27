import type { ActedThrough } from './acted-through'
import type { ChannelProfileDefinition } from './channel-profile'
import {
    DomainInvariantError,
    requireNonBlank,
    requireSameProject,
    requireTimestamp,
} from './invariants'
import type { PublicationRecurrenceCadence } from './recurrence'
import type { PublicationRemoteRemoval } from './remote-removal'
import { validateSourceContent, type SourceContent } from './source-content'
import { requireProjectTimeZone, type ProjectTimeZone } from './time-zone'

export const actorKinds = ['human', 'agent', 'api_token', 'system'] as const
export const publicationStates = [
    'draft',
    'planned',
    'scheduled',
    'ready',
    'publishing',
    'published',
    'failed',
    'ambiguous',
    'cancelled',
] as const
export const jobStates = ['pending', 'running', 'succeeded', 'failed', 'cancelled'] as const
export const publisherCredentialStates = ['active', 'reconnect_required', 'revoked'] as const
export const channelStates = ['active', 'archived'] as const
export const identityImageSources = ['upload', 'url', 'favicon'] as const
export const deliveryModes = ['manual', 'automatic'] as const
/** How a channel's publications leave Postdot, independent of its platform profile (GH #146). */
export const channelExecutionModes = ['automatic', 'manual'] as const
export const publicationReviewStates = ['compatible', 'review_required'] as const
export const publicationApprovalRequestStates = [
    'pending',
    'approved',
    'rejected',
    'superseded',
] as const
export const publicationReviewLinkDecisions = ['approved', 'changes_requested'] as const
export const publicationReviewLinkStates = ['active', 'decided', 'revoked', 'expired'] as const

export type ActorKind = (typeof actorKinds)[number]
export type PublicationState = (typeof publicationStates)[number]
export type JobState = (typeof jobStates)[number]
export type PublisherCredentialState = (typeof publisherCredentialStates)[number]
export type ChannelState = (typeof channelStates)[number]
export type IdentityImageSource = (typeof identityImageSources)[number]
export type DeliveryMode = (typeof deliveryModes)[number]
export type ChannelExecutionMode = (typeof channelExecutionModes)[number]
export type PublicationReviewState = (typeof publicationReviewStates)[number]
export type PublicationApprovalRequestState = (typeof publicationApprovalRequestStates)[number]
export type PublicationReviewLinkDecision = (typeof publicationReviewLinkDecisions)[number]
export type PublicationReviewLinkState = (typeof publicationReviewLinkStates)[number]
export type Timestamp = number

interface Entity {
    readonly id: string
    readonly createdAt: Timestamp
    readonly updatedAt: Timestamp
}

interface ProjectEntity extends Entity {
    readonly projectId: string
}

export interface Project extends Entity {
    readonly name: string
    readonly timeZone: ProjectTimeZone
    readonly workspaceId: string | null
    readonly primaryCategoryId: string | null
    /** The workspace client this project is labelled with, when one is assigned. */
    readonly clientId: string | null
    /** Marketing tools are off until a project editor or workspace manager turns them on. */
    readonly marketingEnabled: boolean
    readonly websiteUrl?: string | null
    readonly imageUrl?: string | null
    readonly imageSource?: IdentityImageSource | null
}

export interface Actor extends ProjectEntity {
    readonly kind: ActorKind
    readonly subjectId: string | null
    readonly displayName: string
}

/** Workspace attribution survives deletion of an originating project. It grants no access. */
export interface WorkspaceActor extends Omit<Actor, 'projectId'> {
    readonly workspaceId: string
    readonly originActorId: string | null
}

export interface Channel extends ProjectEntity {
    readonly name: string
    readonly profileId: string
    readonly profileVersionId: string
    readonly state: ChannelState
    readonly archivedAt: Timestamp | null
    readonly revision: number
    readonly websiteUrl?: string | null
    readonly imageUrl?: string | null
    readonly imageSource?: IdentityImageSource | null
    /**
     * `manual` channels are published by hand whatever their profile: a channel with a platform
     * profile keeps that platform's rules and preview but never gets a publisher.
     */
    readonly executionMode?: ChannelExecutionMode
}

export interface Publisher extends ProjectEntity {
    readonly channelId: string
    readonly kind: string
}

export interface PublisherCredential extends ProjectEntity {
    readonly providerId: string
    /** The instance-owned OAuth application used to obtain this grant, when known. */
    readonly providerApplicationId?: string | null
    readonly externalAccountId: string
    readonly externalAccountName: string | null
    readonly scopes: readonly string[]
    readonly state: PublisherCredentialState
    readonly expiresAt: Timestamp | null
    readonly connectedByActorId: string
}

export interface Post extends ProjectEntity {
    readonly title: string | null
    readonly sourceContent: SourceContent
    readonly sourceRevision: number
    readonly createdByActorId: string
    /** Project member user id the post is assigned to, or null. */
    readonly assigneeUserId: string | null
}

/**
 * Evergreen recycling: this publication republishes itself on its cadence
 * after it publishes, until the chain reaches `maxRuns` total occurrences
 * (null means unlimited) or passes `endsAt`. While `paused`, the occurrence
 * is not due: automatic jobs and manual due lists skip it, and resuming
 * recomputes its time from the cadence. `variants` are alternative texts the
 * successors rotate through (the current text first); empty means every
 * occurrence repeats the same text. `runCount` counts the successors already
 * spawned by this occurrence's chain and `active` is cleared on an
 * occurrence once it has spawned its successor, so a completion retry can
 * never spawn a duplicate.
 */
export interface PublicationRecurrence {
    readonly cadence: PublicationRecurrenceCadence
    readonly maxRuns: number | null
    readonly endsAt: number | null
    readonly paused: boolean
    readonly variants: readonly string[]
    readonly rotation: 'ordered' | 'shuffle'
    readonly runCount: number
    readonly active: boolean
}

export interface Publication extends ProjectEntity {
    readonly postId: string
    readonly channelId: string
    readonly targetRevisionId: string | null
    readonly deliveryMode: DeliveryMode
    readonly reviewState: PublicationReviewState
    readonly state: PublicationState
    readonly scheduledAt: Timestamp | null
    readonly publishedAt: Timestamp | null
    readonly externalId: string | null
    readonly externalUrl: string | null
    readonly errorMessage: string | null
    readonly createdByActorId: string
    readonly scheduledByActorId: string | null
    readonly stateChangedByActorId: string
    readonly publishedByActorId: string | null
    readonly lastAssessedProfileVersionId: string | null
    readonly profileAssessmentIssues: readonly Record<string, unknown>[]
    readonly remoteRemoval?: PublicationRemoteRemoval | null
    readonly recurrence?: PublicationRecurrence | null
    /** When it was read from its network; null for what went out through Postdot (SPEC-030). */
    readonly importedAt?: Timestamp | null
}

export interface PublicationApprovalRequest extends ProjectEntity {
    readonly publicationId: string
    readonly targetRevisionId: string
    readonly draftRevision: number
    readonly proposedScheduledAt: Timestamp
    readonly state: PublicationApprovalRequestState
    readonly requestedByActorId: string
    /** The agent, key or client that asked for the requester; null when they asked themselves. */
    readonly requestedVia: ActedThrough | null
    readonly decidedByActorId: string | null
    readonly decidedAt: Timestamp | null
    readonly scheduledAt: Timestamp | null
    readonly rejectionReason: string | null
}

/**
 * One expiring link an editor shared with a reviewer outside the project.
 *
 * The token itself is never stored, only its hash, so this record is what an
 * editor sees: who the link is for, when it dies and what came back from it.
 *
 * `requestId` is set when the link was shared from a pending team approval
 * request and null when it stands on the post alone. Either way the reviewer's
 * decision only records feedback on the post; it never decides the request.
 */
export interface PublicationApprovalReviewLink extends ProjectEntity {
    readonly publicationId: string
    readonly requestId: string | null
    readonly reviewerName: string
    readonly reviewerEmail: string | null
    readonly expiresAt: Timestamp
    /** The request revision the reviewer was shown; a newer draft kills the link. */
    readonly draftRevision: number
    readonly revokedAt: Timestamp | null
    readonly revokedByActorId: string | null
    readonly decidedAt: Timestamp | null
    readonly decidedByActorId: string | null
    readonly decision: PublicationReviewLinkDecision | null
    readonly comment: string | null
    readonly createdByActorId: string
}

export const postCommentBodyLimit = 2000

export const campaignNameLimit = 120

/** A campaign name is non-blank and at most campaignNameLimit characters. */
export function requireCampaignName(value: string): string {
    const name = requireNonBlank(value, 'name')
    if (name.length > campaignNameLimit) {
        throw new DomainInvariantError(
            'invalid_campaign_name',
            `name must be at most ${campaignNameLimit} characters`,
            { field: 'name' }
        )
    }
    return name
}

/** A campaign date range, when both ends are set, ends after it starts. */
export function requireCampaignRange(
    startsAt: number | null,
    endsAt: number | null
): { readonly startsAt: number | null; readonly endsAt: number | null } {
    if (startsAt !== null) requireTimestamp(startsAt, 'startsAt')
    if (endsAt !== null) requireTimestamp(endsAt, 'endsAt')
    if (startsAt !== null && endsAt !== null && endsAt <= startsAt) {
        throw new DomainInvariantError('invalid_campaign_range', 'endsAt must be after startsAt', {
            field: 'endsAt',
        })
    }
    return { startsAt, endsAt }
}

/**
 * A lightweight label that groups posts for tracking and reporting. The name
 * is unique per project and feeds utm_campaign at publish time; the color and
 * the date range are optional presentation. There are no budgets, goals or
 * CRM fields.
 */
export interface Campaign extends ProjectEntity {
    readonly name: string
    readonly color: string | null
    readonly startsAt: Timestamp | null
    readonly endsAt: Timestamp | null
}

/**
 * One comment in a post's thread. A comment scoped to a publication speaks
 * about that channel version; a null `publicationId` speaks about the whole
 * post. Exactly one author kind holds: a project member (`authorUserId`) or
 * an external reviewer writing through a review link (`reviewLinkId`), whose
 * name is snapshotted in `authorName` because the link may be revoked later.
 */
export interface PostComment extends ProjectEntity {
    readonly postId: string
    readonly publicationId: string | null
    readonly authorActorId: string
    readonly authorUserId: string | null
    readonly reviewLinkId: string | null
    readonly authorName: string
    /** The agent, key or client that wrote it for the author. Never shown to outside reviewers. */
    readonly authorVia: ActedThrough | null
    readonly body: string
    readonly mentionUserIds: readonly string[]
    readonly resolvedAt: Timestamp | null
    readonly resolvedByActorId: string | null
}

/** The link's own state, without asking whether its approval request still waits. */
export function publicationReviewLinkState(
    link: PublicationApprovalReviewLink,
    now: Timestamp
): PublicationReviewLinkState {
    if (link.revokedAt !== null) return 'revoked'
    if (link.decision !== null) return 'decided'
    if (link.expiresAt <= now) return 'expired'
    return 'active'
}

export const projectShareLinkKinds = ['calendar', 'report'] as const
export type ProjectShareLinkKind = (typeof projectShareLinkKinds)[number]

export const projectShareLinkStates = ['active', 'revoked', 'expired'] as const
export type ProjectShareLinkState = (typeof projectShareLinkStates)[number]

/** The expiry choices a sharer picks from; null means the link never expires on its own. */
export const projectShareLinkExpiryChoices = [7, 30, 90] as const
export type ProjectShareLinkExpiryDays = (typeof projectShareLinkExpiryChoices)[number]

/** The period lengths a client report covers, ending at the day it is opened. */
export const projectShareReportPeriodChoices = [7, 30, 90] as const
export type ProjectShareReportPeriodDays = (typeof projectShareReportPeriodChoices)[number]

/**
 * One read-only public page shared with a person outside the project.
 *
 * The scope is exactly one of two shapes: a single project (`projectId` set,
 * the workspace and client columns null), or a workspace client group
 * (`workspaceId` and `clientId` set, `projectId` null) — the set of projects in
 * the workspace that carry the client label. A report exists only on the
 * client-group scope. The token itself is never stored, only its hash.
 *
 * `expiresAt` null means the link never expires on its own; it still dies when
 * revoked, when the creating member's account is deleted (the foreign key
 * cascades), or when that member no longer holds the right that created it,
 * which the public page rechecks on every open.
 */
export interface ProjectShareLink extends Entity {
    readonly kind: ProjectShareLinkKind
    readonly projectId: string | null
    readonly workspaceId: string | null
    readonly clientId: string | null
    /** The name the sharer typed for the recipient, shown next to the link in Studio. */
    readonly label: string
    readonly expiresAt: Timestamp | null
    /** The sharer's opt-in to show undated drafts on a calendar; always false on a report. */
    readonly includeDrafts: boolean
    /** The report's period length in days; null on a calendar. */
    readonly periodDays: number | null
    readonly revokedAt: Timestamp | null
    readonly revokedByUserId: string | null
    readonly createdByUserId: string
}

/** The link's own state, without asking whether its creator still holds the right. */
export function projectShareLinkState(
    link: ProjectShareLink,
    now: Timestamp
): ProjectShareLinkState {
    if (link.revokedAt !== null) return 'revoked'
    if (link.expiresAt !== null && link.expiresAt <= now) return 'expired'
    return 'active'
}

export interface Job extends ProjectEntity {
    readonly publicationId: string
    readonly state: JobState
    readonly runAt: Timestamp
    readonly attempts: number
    readonly claimToken: string | null
    readonly claimedByActorId: string | null
    readonly claimedAt: Timestamp | null
    readonly leaseExpiresAt: Timestamp | null
    readonly effectStartedAt: Timestamp | null
    readonly startedAt: Timestamp | null
    readonly completedAt: Timestamp | null
    readonly errorMessage: string | null
}

interface CreateEntityInput {
    readonly id: string
    readonly now: Timestamp
}

function entityFields(input: CreateEntityInput): Entity {
    const now = requireTimestamp(input.now, 'now')

    return {
        id: requireNonBlank(input.id, 'id'),
        createdAt: now,
        updatedAt: now,
    }
}

function projectEntityFields(input: CreateEntityInput, project: Project): ProjectEntity {
    return {
        ...entityFields(input),
        projectId: project.id,
    }
}

export function createProject(
    input: CreateEntityInput & {
        readonly name: string
        readonly timeZone?: string
        /** Required: a workspace owns every channel resource a project can attach. */
        readonly workspaceId: string
    }
): Project {
    return {
        ...entityFields(input),
        name: requireNonBlank(input.name, 'name'),
        timeZone: requireProjectTimeZone(input.timeZone),
        workspaceId: requireNonBlank(input.workspaceId, 'workspaceId'),
        primaryCategoryId: null,
        clientId: null,
        marketingEnabled: false,
        websiteUrl: null,
        imageUrl: null,
        imageSource: null,
    }
}

export function createActor(
    input: CreateEntityInput & {
        readonly project: Project
        readonly kind: ActorKind
        readonly subjectId?: string | null
        readonly displayName: string
    }
): Actor {
    if (!(actorKinds as readonly string[]).includes(input.kind)) {
        throw new DomainInvariantError('invalid_actor_kind', `Unknown actor kind: ${input.kind}`)
    }

    return {
        ...projectEntityFields(input, input.project),
        kind: input.kind,
        subjectId:
            input.subjectId === null || input.subjectId === undefined
                ? null
                : requireNonBlank(input.subjectId, 'subjectId'),
        displayName: requireNonBlank(input.displayName, 'displayName'),
    }
}

export function createPostComment(
    input: CreateEntityInput & {
        readonly projectId: string
        readonly postId: string
        readonly publicationId?: string | null
        readonly authorActorId: string
        readonly authorUserId?: string | null
        readonly reviewLinkId?: string | null
        readonly authorName: string
        readonly authorVia?: ActedThrough | null
        readonly body: string
        readonly mentionUserIds?: readonly string[]
    }
): PostComment {
    const authorUserId =
        input.authorUserId === null || input.authorUserId === undefined
            ? null
            : requireNonBlank(input.authorUserId, 'authorUserId')
    const reviewLinkId =
        input.reviewLinkId === null || input.reviewLinkId === undefined
            ? null
            : requireNonBlank(input.reviewLinkId, 'reviewLinkId')
    if ((authorUserId === null) === (reviewLinkId === null)) {
        throw new DomainInvariantError(
            'invalid_comment_author',
            'A comment is written by a member or by a review link, never both or neither'
        )
    }
    const body = requireNonBlank(input.body, 'body')
    if (body.length > postCommentBodyLimit) {
        throw new DomainInvariantError(
            'invalid_comment_body',
            `A comment body is at most ${postCommentBodyLimit} characters`
        )
    }
    const mentionUserIds = [...new Set(input.mentionUserIds ?? [])]
    for (const userId of mentionUserIds) requireNonBlank(userId, 'mentionUserId')
    if (reviewLinkId !== null && mentionUserIds.length > 0) {
        throw new DomainInvariantError(
            'invalid_comment_mentions',
            'An external reviewer cannot mention project members'
        )
    }

    return {
        ...entityFields(input),
        projectId: requireNonBlank(input.projectId, 'projectId'),
        postId: requireNonBlank(input.postId, 'postId'),
        publicationId:
            input.publicationId === null || input.publicationId === undefined
                ? null
                : requireNonBlank(input.publicationId, 'publicationId'),
        authorActorId: requireNonBlank(input.authorActorId, 'authorActorId'),
        authorUserId,
        reviewLinkId,
        authorName: requireNonBlank(input.authorName, 'authorName'),
        authorVia: input.authorVia ?? null,
        body,
        mentionUserIds,
        resolvedAt: null,
        resolvedByActorId: null,
    }
}

/**
 * How a publication leaves when nobody says: Postdot sends it on a channel with an account, and a
 * person does on the others. An account waiting to be reconnected still counts, since the post
 * goes out once it is; a channel that was never connected could not send anything.
 */
export function defaultDeliveryMode(channel: {
    readonly executionMode?: ChannelExecutionMode
    readonly executionKind: ChannelProfileDefinition['execution']['kind']
    readonly connectionState: PublisherCredentialState | null
}): DeliveryMode {
    if (channel.executionMode === 'manual' || channel.executionKind === 'manual') return 'manual'
    return channel.connectionState === null || channel.connectionState === 'revoked'
        ? 'manual'
        : 'automatic'
}

export function createChannel(
    input: CreateEntityInput & {
        readonly project: Project
        readonly name: string
        readonly profileId: string
        readonly profileVersionId: string
        readonly executionMode?: ChannelExecutionMode
    }
): Channel {
    const executionMode = input.executionMode ?? 'automatic'
    if (!(channelExecutionModes as readonly string[]).includes(executionMode)) {
        throw new DomainInvariantError('invalid_input', `Unknown execution mode: ${executionMode}`)
    }
    return {
        ...projectEntityFields(input, input.project),
        name: requireNonBlank(input.name, 'name'),
        profileId: requireNonBlank(input.profileId, 'profileId'),
        profileVersionId: requireNonBlank(input.profileVersionId, 'profileVersionId'),
        state: 'active',
        archivedAt: null,
        revision: 1,
        websiteUrl: null,
        imageUrl: null,
        imageSource: null,
        executionMode,
    }
}

export function createPublisher(
    input: CreateEntityInput & {
        readonly project: Project
        readonly channel: Channel
        readonly kind: string
    }
): Publisher {
    requireSameProject(input.project.id, input.channel.projectId, 'channel')
    if (input.channel.state !== 'active') {
        throw new DomainInvariantError(
            'invalid_transition',
            `Cannot create a publisher for an ${input.channel.state} channel`
        )
    }

    return {
        ...projectEntityFields(input, input.project),
        channelId: input.channel.id,
        kind: requireNonBlank(input.kind, 'kind'),
    }
}

export function createPublisherCredential(
    input: CreateEntityInput & {
        readonly project: Project
        readonly connectedBy: Actor
        readonly providerId: string
        readonly providerApplicationId?: string | null
        readonly externalAccountId: string
        readonly externalAccountName?: string | null
        readonly scopes?: readonly string[]
        readonly expiresAt?: Timestamp | null
    }
): PublisherCredential {
    requireSameProject(input.project.id, input.connectedBy.projectId, 'connectedBy actor')

    const scopes = [
        ...new Set((input.scopes ?? []).map(scope => requireNonBlank(scope, 'scope'))),
    ].sort()

    return {
        ...projectEntityFields(input, input.project),
        providerId: requireNonBlank(input.providerId, 'providerId'),
        ...(input.providerApplicationId === undefined
            ? {}
            : {
                  providerApplicationId:
                      input.providerApplicationId === null
                          ? null
                          : requireNonBlank(input.providerApplicationId, 'providerApplicationId'),
              }),
        externalAccountId: requireNonBlank(input.externalAccountId, 'externalAccountId'),
        externalAccountName:
            input.externalAccountName === null || input.externalAccountName === undefined
                ? null
                : requireNonBlank(input.externalAccountName, 'externalAccountName'),
        scopes,
        state: 'active',
        expiresAt:
            input.expiresAt === null || input.expiresAt === undefined
                ? null
                : requireTimestamp(input.expiresAt, 'expiresAt'),
        connectedByActorId: input.connectedBy.id,
    }
}

export function createPost(
    input: CreateEntityInput & {
        readonly project: Project
        readonly createdBy: Actor
        readonly title?: string | null
        readonly sourceContent: SourceContent
    }
): Post {
    requireSameProject(input.project.id, input.createdBy.projectId, 'createdBy actor')
    const sourceContent = validateSourceContent(input.sourceContent)
    if (!sourceContent.ok) {
        throw new DomainInvariantError(
            'invalid_content',
            `Source content is invalid: ${sourceContent.issues.map(issue => issue.message).join('; ')}`
        )
    }

    return {
        ...projectEntityFields(input, input.project),
        title:
            input.title === null || input.title === undefined
                ? null
                : requireNonBlank(input.title, 'title'),
        sourceContent: sourceContent.value,
        sourceRevision: 1,
        createdByActorId: input.createdBy.id,
        assigneeUserId: null,
    }
}

export function createPublication(
    input: CreateEntityInput & {
        readonly project: Project
        readonly post: Post
        readonly channel: Channel
        readonly createdBy: Actor
        readonly targetRevisionId?: string | null
        readonly deliveryMode?: DeliveryMode
        readonly reviewState?: PublicationReviewState
        readonly scheduledAt?: Timestamp | null
        /** A dated publication that never publishes until confirmed to Scheduled. Needs scheduledAt. */
        readonly planned?: boolean
    }
): Publication {
    requireSameProject(input.project.id, input.post.projectId, 'post')
    requireSameProject(input.project.id, input.channel.projectId, 'channel')
    requireSameProject(input.project.id, input.createdBy.projectId, 'createdBy actor')
    if (input.channel.state !== 'active') {
        throw new DomainInvariantError(
            'invalid_transition',
            `Cannot create a publication for an ${input.channel.state} channel`
        )
    }

    const scheduledAt =
        input.scheduledAt === null || input.scheduledAt === undefined
            ? null
            : requireTimestamp(input.scheduledAt, 'scheduledAt')

    const deliveryMode = input.deliveryMode ?? 'manual'
    if (!(deliveryModes as readonly string[]).includes(deliveryMode)) {
        throw new DomainInvariantError('invalid_input', `Unknown delivery mode: ${deliveryMode}`)
    }

    const reviewState = input.reviewState ?? 'compatible'
    if (!(publicationReviewStates as readonly string[]).includes(reviewState)) {
        throw new DomainInvariantError(
            'invalid_input',
            `Unknown publication review state: ${reviewState}`
        )
    }

    const targetRevisionId =
        input.targetRevisionId === null || input.targetRevisionId === undefined
            ? null
            : requireNonBlank(input.targetRevisionId, 'targetRevisionId')

    if (scheduledAt !== null && targetRevisionId === null) {
        throw new DomainInvariantError(
            'invalid_input',
            'A scheduled publication must reference a target revision'
        )
    }
    if (scheduledAt !== null && reviewState !== 'compatible') {
        throw new DomainInvariantError(
            'invalid_content',
            'A publication with review-required content cannot be scheduled'
        )
    }

    if (scheduledAt !== null && scheduledAt < input.now) {
        throw new DomainInvariantError('invalid_time', 'scheduledAt must not be before now')
    }
    if (input.planned === true && scheduledAt === null) {
        throw new DomainInvariantError(
            'invalid_input',
            'A planned publication needs a scheduled time'
        )
    }

    return {
        ...projectEntityFields(input, input.project),
        postId: input.post.id,
        channelId: input.channel.id,
        targetRevisionId,
        deliveryMode,
        reviewState,
        state: scheduledAt === null ? 'draft' : input.planned === true ? 'planned' : 'scheduled',
        scheduledAt,
        publishedAt: null,
        externalId: null,
        externalUrl: null,
        errorMessage: null,
        createdByActorId: input.createdBy.id,
        scheduledByActorId: scheduledAt === null ? null : input.createdBy.id,
        stateChangedByActorId: input.createdBy.id,
        publishedByActorId: null,
        lastAssessedProfileVersionId: null,
        profileAssessmentIssues: [],
    }
}

export function createJob(
    input: CreateEntityInput & {
        readonly publication: Publication
        readonly publisher: Publisher
        readonly runAt: Timestamp
    }
): Job {
    if (input.publication.state !== 'scheduled' && input.publication.state !== 'ready') {
        throw new DomainInvariantError(
            'invalid_job_source',
            `Cannot create a job for a ${input.publication.state} publication`
        )
    }
    if (input.publication.deliveryMode !== 'automatic') {
        throw new DomainInvariantError(
            'invalid_job_source',
            'Execution jobs require an automatic publication'
        )
    }
    if (input.publication.targetRevisionId === null) {
        throw new DomainInvariantError(
            'invalid_job_source',
            'Execution jobs require a target revision'
        )
    }
    if (input.publication.reviewState !== 'compatible') {
        throw new DomainInvariantError(
            'invalid_job_source',
            'Execution jobs require a compatible publication revision'
        )
    }
    requireSameProject(input.publication.projectId, input.publisher.projectId, 'publisher')
    if (input.publication.channelId !== input.publisher.channelId) {
        throw new DomainInvariantError(
            'invalid_job_source',
            'A job publisher must belong to the publication channel'
        )
    }

    const runAt = requireTimestamp(input.runAt, 'runAt')
    if (runAt < input.now) {
        throw new DomainInvariantError('invalid_time', 'runAt must not be before now')
    }

    return {
        ...entityFields(input),
        projectId: input.publication.projectId,
        publicationId: input.publication.id,
        state: 'pending',
        runAt,
        attempts: 0,
        claimToken: null,
        claimedByActorId: null,
        claimedAt: null,
        leaseExpiresAt: null,
        effectStartedAt: null,
        startedAt: null,
        completedAt: null,
        errorMessage: null,
    }
}
