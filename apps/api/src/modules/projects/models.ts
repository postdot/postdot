import {
    campaignNameLimit,
    createPublicationTagFilter,
    gifReferenceSchema,
    publicationTagFilterMaximumIds,
    sourceContentSchema,
    taxonomyLabelMaximumLength,
} from '@postdot/core'
import type {
    Channel,
    ChannelProfilePreset,
    Post,
    ChannelProfileDefinition,
    Publication,
    PublicationApprovalRequest,
} from '@postdot/core'
import type { ChannelProfileImpactAssessment } from '@postdot/core'
import type {
    ChannelProfileActivationResult,
    ChannelProfileState,
    ChannelProfileVersion,
    AuditEvent,
    PublicationEditorState,
    PublicationComposerDraft,
    PublicationSummary,
    PublicationTargetRevision,
    PublicationWorkingDraft,
} from '@postdot/db'
import { Type, type Static } from 'typebox'

import { oauthReadinessSchema } from '../../providers/application-presentation'
import { connectionFormSchema } from '../../providers/connection-form-schema'
import { serverProviders } from '../../providers/registry'
import {
    resolveBuiltInChannelProfile,
    type ChannelProfileShippedPresetSummary,
} from './channel-profile-presets'
import {
    actedThroughSchema,
    auditEventRowSchema,
    channelRowSchema,
    postRowSchema,
    projectRowSchema,
    publicationApprovalRequestRowSchema,
    publicationRowSchema,
} from './persistence-schemas'
import { structureWarningsSchema } from './structure-warnings'

export const projectSchema = projectRowSchema
export const projectListItemSchema = Type.Intersect([
    projectSchema,
    Type.Object({
        upcomingScheduledCount: Type.Integer({ minimum: 0 }),
    }),
])
const taxonomyStateSchema = Type.Union([Type.Literal('active'), Type.Literal('archived')])
export const projectCategorySchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1, maxLength: taxonomyLabelMaximumLength }),
    normalizedName: Type.String({ minLength: 1, maxLength: taxonomyLabelMaximumLength }),
    state: taxonomyStateSchema,
    archivedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})
export const projectTagSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1, maxLength: taxonomyLabelMaximumLength }),
    normalizedName: Type.String({ minLength: 1, maxLength: taxonomyLabelMaximumLength }),
    state: taxonomyStateSchema,
    archivedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
    postCount: Type.Integer({
        minimum: 0,
        description:
            'Posts of the project carrying this tag, counted once per post and excluding posts in the trash.',
    }),
})
export const projectCategoriesSchema = Type.Object({
    categories: Type.Array(projectCategorySchema),
})
export const projectTagsSchema = Type.Object({
    tags: Type.Array(projectTagSchema),
})
export type ProjectCategoryResponse = Static<typeof projectCategorySchema>
export type ProjectTagResponse = Static<typeof projectTagSchema>
const channelExecutionModeSchema = Type.Union([Type.Literal('automatic'), Type.Literal('manual')], {
    description:
        'How publications leave Postdot. manual: published by hand, with the platform rules, preview and thread messages of the profile; no publisher can be connected. Channels with the generic manual-message profile are always manual.',
})

export const channelSchema = Type.Unsafe<Channel>(
    Type.Intersect([
        Type.Omit(channelRowSchema, [
            'workspaceId',
            'destinationRevision',
            'destinationIdentityJson',
        ]),
        // The project is the attachment context, not the owner (the workspace is).
        Type.Object({
            projectId: Type.String({ minLength: 1 }),
            profileId: Type.String({ minLength: 1 }),
        }),
    ])
)
export const deliveryModeDescription =
    'automatic: Postdot sends it at its time. manual: a person publishes it and confirms. Omit it to use the channel’s defaultDeliveryMode: automatic once an account is connected, manual otherwise.'

export const channelListItemSchema = Type.Intersect([
    channelSchema,
    Type.Object({
        /** More than one project actively uses the channel; the count is never exposed. */
        shared: Type.Boolean(),
        canManage: Type.Optional(Type.Boolean()),
        /** A newer version of this channel's shipped rules exists (GH #48). */
        profileUpgradeAvailable: Type.Optional(Type.Boolean()),
        executionMode: channelExecutionModeSchema,
        defaultDeliveryMode: Type.Union([Type.Literal('manual'), Type.Literal('automatic')], {
            description:
                'How a publication on this channel leaves when deliveryMode is omitted: automatic once an account is connected, manual otherwise.',
        }),
        execution: Type.Union([
            Type.Object({ kind: Type.Literal('manual') }),
            Type.Object({ kind: Type.Literal('declarative_http') }),
            Type.Object({
                kind: Type.Literal('built_in'),
                contractId: Type.String({ minLength: 1 }),
            }),
        ]),
    }),
])
export const postSchema = Type.Unsafe<Post>(postRowSchema)
const publicationPersistenceSchema = publicationRowSchema
export const publicationRemoteRemovalSchema = Type.Object({
    state: Type.Enum(['running', 'removed', 'failed', 'ambiguous']),
    removedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    removedBy: Type.Union([
        Type.Object({
            id: Type.String({ minLength: 1 }),
            displayName: Type.String(),
        }),
        Type.Null(),
    ]),
    errorMessage: Type.Union([Type.String(), Type.Null()]),
    errorCode: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    requiresReconnect: Type.Boolean(),
    requestedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
})

export const publicationRecurrenceSchema = Type.Object({
    cadence: Type.Union([
        Type.Object({
            kind: Type.Literal('interval'),
            intervalDays: Type.Integer({ minimum: 7, maximum: 365 }),
        }),
        Type.Object({
            kind: Type.Literal('weekday'),
            weekday: Type.Integer({ minimum: 0, maximum: 6 }),
            time: Type.String({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' }),
        }),
    ]),
    maxRuns: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    endsAt: Type.Union([Type.Integer(), Type.Null()]),
    paused: Type.Boolean(),
    variants: Type.Array(Type.String()),
    rotation: Type.Union([Type.Literal('ordered'), Type.Literal('shuffle')]),
    runCount: Type.Integer({ minimum: 0 }),
    active: Type.Boolean(),
})

export const publicationSchema = Type.Unsafe<Publication>(
    Type.Intersect([
        Type.Omit(publicationPersistenceSchema, [
            'profileAssessmentIssuesJson',
            'confirmedDestinationRevision',
        ]),
        Type.Object({
            profileAssessmentIssues: Type.Unsafe<readonly Record<string, unknown>[]>(
                Type.Array(Type.Record(Type.String(), Type.Unknown()))
            ),
            remoteRemoval: Type.Optional(Type.Union([publicationRemoteRemovalSchema, Type.Null()])),
            recurrence: Type.Optional(Type.Union([publicationRecurrenceSchema, Type.Null()])),
            importedAt: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
        }),
    ])
)
export const publicationApprovalRequestSchema = Type.Unsafe<PublicationApprovalRequest>(
    publicationApprovalRequestRowSchema
)
/**
 * A pending request plus what the caller may do with it: approval requests form
 * one project-wide pool, and the server decides who can act on each one.
 */
export const pendingPublicationApprovalRequestSchema = Type.Object({
    ...publicationApprovalRequestRowSchema.properties,
    requestedByName: Type.String(),
    requestedByCaller: Type.Boolean(),
    canDecide: Type.Boolean(),
})
/**
 * A shared review link as an editor sees it: who it is for, how long it lives and
 * what came back. The token itself never leaves the creation response.
 */
export const publicationReviewLinkSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    publicationId: Type.String({ minLength: 1 }),
    requestId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    reviewerName: Type.String({ minLength: 1 }),
    reviewerEmail: Type.Union([Type.String(), Type.Null()]),
    expiresAt: Type.Integer({ minimum: 0 }),
    draftRevision: Type.Integer({ minimum: 1 }),
    state: Type.Enum(['active', 'decided', 'revoked', 'expired']),
    decision: Type.Union([Type.Enum(['approved', 'changes_requested']), Type.Null()]),
    comment: Type.Union([Type.String(), Type.Null()]),
    decidedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    revokedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
})

/**
 * A reviewer outside the project decided about one publication. The client
 * review is feedback on the post: it is shown beside the destination, and it
 * never answers an approval request.
 */
export const publicationClientReviewSchema = Type.Object({
    decision: Type.Enum(['approved', 'changes_requested']),
    reviewerName: Type.String({ minLength: 1 }),
    comment: Type.Union([Type.String(), Type.Null()]),
    decidedAt: Type.Integer({ minimum: 0 }),
})

export const publicationApprovalRequestsResponseSchema = Type.Object({
    requests: Type.Array(pendingPublicationApprovalRequestSchema),
    /**
     * How many other members could decide a request the caller submitted. Zero
     * means the request waits for somebody who cannot approve yet.
     */
    otherApproverCount: Type.Integer({ minimum: 0 }),
})
const auditEventPersistenceSchema = auditEventRowSchema
export const auditEventSchema = Type.Unsafe<AuditEvent>(
    Type.Pick(auditEventPersistenceSchema, [
        'id',
        'projectId',
        'actorId',
        'action',
        'entityType',
        'entityId',
        'metadataJson',
        'createdAt',
        'via',
        'actorName',
    ])
)

export const postCommentSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
    publicationId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    authorName: Type.String(),
    authorVia: actedThroughSchema,
    authorUserId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    authorKind: Type.Enum(['member', 'external']),
    body: Type.String(),
    mentionUserIds: Type.Array(Type.String({ minLength: 1 })),
    resolvedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})
export type PostCommentResponse = Static<typeof postCommentSchema>

export const projectActivityEntrySchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    actorId: Type.String({ minLength: 1 }),
    actorName: Type.String(),
    via: actedThroughSchema,
    action: Type.String({ minLength: 1 }),
    entityType: Type.String({ minLength: 1 }),
    entityId: Type.String({ minLength: 1 }),
    postId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    postTitle: Type.Union([Type.String(), Type.Null()]),
    publicationId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    channelId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    channelName: Type.Union([Type.String(), Type.Null()]),
    metadata: Type.Record(Type.String(), Type.Unknown()),
    createdAt: Type.Integer({ minimum: 0 }),
})
export type ProjectActivityEntryResponse = Static<typeof projectActivityEntrySchema>

export const projectMemberSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    userId: Type.String({ minLength: 1 }),
    email: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1 }),
    image: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    role: Type.Union([Type.Literal('owner'), Type.Literal('editor'), Type.Literal('viewer')]),
    state: Type.Literal('active'),
    canApprove: Type.Boolean(),
    requiresApproval: Type.Boolean(),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})

export const projectInvitationSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    email: Type.String({ minLength: 1 }),
    role: Type.Union([Type.Literal('owner'), Type.Literal('editor'), Type.Literal('viewer')]),
    organizationId: Type.String({ minLength: 1 }),
    inviterId: Type.String({ minLength: 1 }),
    status: Type.Union([
        Type.Literal('pending'),
        Type.Literal('accepted'),
        Type.Literal('rejected'),
        Type.Literal('canceled'),
    ]),
    expiresAt: Type.Integer({ minimum: 0 }),
    createdAt: Type.Integer({ minimum: 0 }),
})

export const projectMembersSchema = Type.Object({
    members: Type.Array(projectMemberSchema),
    total: Type.Integer({ minimum: 0 }),
})

export const projectMembershipResponseSchema = Type.Object({
    membership: projectMemberSchema,
})

export const projectInvitationsSchema = Type.Object({
    invitations: Type.Array(projectInvitationSchema),
})

export const projectInvitationResponseSchema = Type.Object({
    invitation: projectInvitationSchema,
})

export const projectMemberResponseSchema = Type.Object({
    membership: projectMemberSchema,
})

export const projectMemberRemovedSchema = Type.Object({
    removed: Type.Literal(true),
})

export const projectTeamGrantSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    teamId: Type.String({ minLength: 1 }),
    teamName: Type.String({ minLength: 1 }),
    role: Type.Union([Type.Literal('owner'), Type.Literal('editor'), Type.Literal('viewer')]),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})

export const projectTeamGrantsSchema = Type.Object({
    grants: Type.Array(projectTeamGrantSchema),
})

export const projectTeamGrantResponseSchema = Type.Object({
    grant: projectTeamGrantSchema,
})

export const projectTeamGrantParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    teamId: Type.String({ minLength: 1 }),
})

export const projectTeamGrantBody = Type.Object({
    teamId: Type.String({ minLength: 1 }),
    role: Type.Union([Type.Literal('editor'), Type.Literal('viewer')]),
})

export const updateProjectTeamGrantBody = Type.Object({
    role: Type.Union([Type.Literal('editor'), Type.Literal('viewer')]),
})

export const projectUserGrantSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    userId: Type.String({ minLength: 1 }),
    role: Type.Union([Type.Literal('owner'), Type.Literal('editor'), Type.Literal('viewer')]),
    canApprove: Type.Boolean(),
    requiresApproval: Type.Boolean(),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})

export const projectUserGrantsSchema = Type.Object({
    grants: Type.Array(projectUserGrantSchema),
})

export const projectUserGrantResponseSchema = Type.Object({
    grant: projectUserGrantSchema,
})

export const projectUserGrantBody = Type.Object({
    userId: Type.String({ minLength: 1 }),
    role: Type.Union([Type.Literal('editor'), Type.Literal('viewer')]),
})

export const updateProjectUserGrantBody = Type.Object({
    role: Type.Union([Type.Literal('editor'), Type.Literal('viewer')]),
    canApprove: Type.Optional(Type.Boolean()),
    requiresApproval: Type.Optional(Type.Boolean()),
})

export const projectUserGrantParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    userId: Type.String({ minLength: 1 }),
})

const profileVersionStateSchema = Type.Union([
    Type.Literal('draft'),
    Type.Literal('active'),
    Type.Literal('superseded'),
    Type.Literal('disabled'),
])

const validationIssueSchema = Type.Object({
    path: Type.String(),
    code: Type.String(),
    message: Type.String(),
    severity: Type.Union([Type.Literal('error'), Type.Literal('warning')]),
    source: Type.Union([
        Type.Literal('schema'),
        Type.Literal('schema_policy'),
        Type.Literal('field_binding'),
        Type.Literal('capability'),
        Type.Literal('domain'),
        Type.Literal('module'),
    ]),
})

export const channelProfileVersionSchema = Type.Unsafe<ChannelProfileVersion>(
    Type.Object({
        id: Type.String({ minLength: 1 }),
        projectId: Type.String({ minLength: 1 }),
        channelId: Type.String({ minLength: 1 }),
        profileId: Type.String({ minLength: 1 }),
        version: Type.Integer({ minimum: 1 }),
        origin: Type.Union([Type.Literal('built_in'), Type.Literal('custom')]),
        state: profileVersionStateSchema,
        revision: Type.Integer({ minimum: 1 }),
        profile: Type.Record(Type.String(), Type.Unknown()),
        createdByActorId: Type.String({ minLength: 1 }),
        createdAt: Type.Integer({ minimum: 0 }),
        updatedAt: Type.Integer({ minimum: 0 }),
    })
)

export const channelProfilePresetSchema = Type.Unsafe<ChannelProfilePreset>(
    Type.Object({
        id: Type.String({ minLength: 1 }),
        version: Type.Integer({ minimum: 1 }),
        profile: Type.Record(Type.String(), Type.Unknown()),
    })
)

export const channelProfilePresetsSchema = Type.Object({
    presets: Type.Array(
        Type.Intersect([
            channelProfilePresetSchema,
            Type.Object({ connection: Type.Optional(connectionFormSchema) }),
        ])
    ),
})

const channelProfileImpactSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    kind: Type.Union([Type.Literal('working_draft'), Type.Literal('pending_target')]),
    state: Type.Union([Type.Literal('compatible'), Type.Literal('review_required')]),
    issues: Type.Array(validationIssueSchema),
})

export const channelProfileAssessmentSchema = Type.Unsafe<ChannelProfileImpactAssessment>(
    Type.Object({
        currentProfileVersion: Type.Integer({ minimum: 1 }),
        proposedProfileVersion: Type.Integer({ minimum: 1 }),
        changes: Type.Array(
            Type.Object({
                kind: Type.Union([
                    Type.Literal('schema'),
                    Type.Literal('binding'),
                    Type.Literal('capability'),
                    Type.Literal('execution'),
                ]),
                path: Type.String(),
                code: Type.String(),
                message: Type.String(),
            })
        ),
        workingDrafts: Type.Array(channelProfileImpactSchema),
        pendingTargets: Type.Array(channelProfileImpactSchema),
        hasReviewRequired: Type.Boolean(),
    })
)

export const channelProfileShippedPresetSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    version: Type.Integer({ minimum: 1 }),
})

export const channelProfileStateSchema = Type.Unsafe<
    ChannelProfileState & {
        readonly shippedPreset: ChannelProfileShippedPresetSummary | null
        readonly upgradeAvailable: boolean
    }
>(
    Type.Object({
        channel: channelSchema,
        active: channelProfileVersionSchema,
        draft: Type.Union([channelProfileVersionSchema, Type.Null()]),
        shippedPreset: Type.Union([channelProfileShippedPresetSchema, Type.Null()]),
        upgradeAvailable: Type.Boolean(),
    })
)

export const channelProfileActivationSchema = Type.Unsafe<ChannelProfileActivationResult>(
    Type.Object({
        channel: channelSchema,
        profile: channelProfileVersionSchema,
        assessment: channelProfileAssessmentSchema,
    })
)

export const channelProfileUpgradeSchema = Type.Unsafe<{
    readonly upgraded: boolean
    readonly channel: Channel
    readonly profile: ChannelProfileVersion
    readonly assessment: ChannelProfileImpactAssessment | null
    readonly shippedPreset: ChannelProfileShippedPresetSummary
}>(
    Type.Object({
        upgraded: Type.Boolean(),
        channel: channelSchema,
        profile: channelProfileVersionSchema,
        assessment: Type.Union([channelProfileAssessmentSchema, Type.Null()]),
        shippedPreset: channelProfileShippedPresetSchema,
    })
)

const channelLifecycleBlockerSchema = Type.Union([
    Type.Literal('active_work'),
    Type.Literal('pending_authorization'),
    Type.Literal('publications'),
    Type.Literal('publisher'),
    Type.Literal('must_be_archived'),
    Type.Literal('shared'),
])

export const channelLifecycleConflictResponse = Type.Object({
    error: Type.Object({
        code: Type.Literal('channel_lifecycle_conflict'),
        message: Type.String(),
        blockers: Type.Array(channelLifecycleBlockerSchema),
    }),
})

const channelRevision = Type.Integer({ minimum: 1 })

export const attachChannelBody = Type.Object({
    /** The project that gains publication use of the channel. */
    projectId: Type.String({ minLength: 1 }),
    expectedRevision: channelRevision,
})

export const withdrawChannelBody = Type.Object({
    expectedRevision: channelRevision,
    /** Required to withdraw the last active project: the channel is archived. */
    lastAttachment: Type.Optional(Type.Literal('archive')),
})

export const transferChannelManagementBody = Type.Object({
    /** The attached project that becomes the managing project. */
    projectId: Type.String({ minLength: 1 }),
    expectedRevision: channelRevision,
})

export const attachedChannelParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    channelId: Type.String({ minLength: 1 }),
    attachedProjectId: Type.String({ minLength: 1 }),
})

export const channelSharingResponse = Type.Object({
    channel: Type.Object({
        id: Type.String(),
        revision: Type.Integer(),
        shared: Type.Boolean(),
        attachmentState: Type.Union([Type.Literal('active'), Type.Literal('detached')]),
        attachmentRevision: Type.Integer(),
        canManage: Type.Boolean(),
        canShare: Type.Boolean(),
        canWithdraw: Type.Boolean(),
        management: Type.Union([
            Type.Object({ kind: Type.Literal('workspace') }),
            Type.Object({
                kind: Type.Literal('project'),
                /** Null when the manager is not readable by the caller. */
                project: Type.Union([
                    Type.Object({ id: Type.String(), name: Type.String() }),
                    Type.Null(),
                ]),
            }),
        ]),
    }),
    /** Only projects readable by the caller; hidden projects are neither named nor counted. */
    usages: Type.Array(
        Type.Object({
            projectId: Type.String(),
            name: Type.String(),
            state: Type.Union([Type.Literal('active'), Type.Literal('detached')]),
            revision: Type.Integer(),
            canAcceptManagement: Type.Optional(Type.Boolean()),
        })
    ),
})

export const channelOccupancyQuery = Type.Object({
    from: Type.Integer({ minimum: 0 }),
    to: Type.Integer({ minimum: 1 }),
})

export const channelOccupancyResponse = Type.Object({
    occupancy: Type.Array(
        Type.Object({
            channelId: Type.String(),
            at: Type.Integer(),
            state: Type.Union([
                Type.Literal('scheduled'),
                Type.Literal('ready'),
                Type.Literal('publishing'),
                Type.Literal('published'),
                Type.Literal('ambiguous'),
            ]),
            /** Null for a project the caller cannot read: nothing about it is revealed. */
            project: Type.Union([
                Type.Object({
                    id: Type.String(),
                    name: Type.String(),
                    publicationId: Type.String(),
                    title: Type.Union([Type.String(), Type.Null()]),
                }),
                Type.Null(),
            ]),
        })
    ),
})

export const channelSharingMutationResponse = Type.Object({
    result: Type.Union([Type.Literal('changed'), Type.Literal('unchanged')]),
    revision: Type.Integer(),
})

export const channelSharingConflictResponse = Type.Object({
    error: Type.Object({
        code: Type.Union([Type.Literal('stale_revision'), Type.Literal('retirement_required')]),
        message: Type.String(),
        revision: Type.Integer(),
    }),
})

export const channelLifecycleBody = Type.Object({
    expectedRevision: Type.Integer({ minimum: 1 }),
})

export const renameChannelBody = Type.Object({
    name: Type.String({ minLength: 1 }),
    expectedRevision: Type.Integer({ minimum: 1 }),
})

export const channelDeletedSchema = Type.Object({ deleted: Type.Literal(true) })

export const duePublicationSchema = Type.Intersect([
    publicationSchema,
    Type.Object({
        postTitle: Type.Union([Type.String(), Type.Null()]),
        channelName: Type.String(),
        targetContent: Type.Record(Type.String(), Type.Unknown()),
        dueReason: Type.Union([
            Type.Literal('submit_uncertain'),
            Type.Literal('run_interrupted'),
            Type.Literal('attempts_exhausted'),
            Type.Literal('start_failed'),
            Type.Literal('not_published'),
            Type.Literal('stopped'),
            Type.Literal('upgrade_uncertain'),
            Type.Literal('browser_signed_out'),
            Type.Null(),
        ]),
    }),
])

export const publicationWorkingDraftSchema = Type.Unsafe<PublicationWorkingDraft>(
    Type.Object({
        id: Type.String({ minLength: 1 }),
        projectId: Type.String({ minLength: 1 }),
        publicationId: Type.String({ minLength: 1 }),
        profileVersionId: Type.String({ minLength: 1 }),
        sourceRevision: Type.Integer({ minimum: 1 }),
        baseSourceContent: sourceContentSchema,
        content: Type.Record(Type.String(), Type.Unknown()),
        reviewState: Type.Union([Type.Literal('compatible'), Type.Literal('review_required')]),
        validationIssues: Type.Array(Type.Record(Type.String(), Type.Unknown())),
        lastAssessedProfileVersionId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
        revision: Type.Integer({ minimum: 1 }),
        updatedByActorId: Type.String({ minLength: 1 }),
        createdAt: Type.Integer({ minimum: 0 }),
        updatedAt: Type.Integer({ minimum: 0 }),
    })
)

export const publicationTargetRevisionSchema = Type.Unsafe<PublicationTargetRevision>(
    Type.Object({
        id: Type.String({ minLength: 1 }),
        projectId: Type.String({ minLength: 1 }),
        publicationId: Type.String({ minLength: 1 }),
        sequence: Type.Integer({ minimum: 1 }),
        profileVersionId: Type.String({ minLength: 1 }),
        sourceRevision: Type.Integer({ minimum: 1 }),
        deliveryMode: Type.Union([Type.Literal('manual'), Type.Literal('automatic')]),
        mediaReferenceCount: Type.Integer({ minimum: 0 }),
        content: Type.Record(Type.String(), Type.Unknown()),
        contentHash: Type.String({ minLength: 1 }),
        profileHash: Type.String({ minLength: 1 }),
        schemaHash: Type.String({ minLength: 1 }),
        validationIssues: Type.Array(Type.Record(Type.String(), Type.Unknown())),
        createdByActorId: Type.String({ minLength: 1 }),
        createdAt: Type.Integer({ minimum: 0 }),
    })
)

const nullableString = Type.Union([Type.String({ maxLength: 2048 }), Type.Null()])
export const remoteEditContentSchema = Type.Object(
    {
        text: Type.Optional(Type.String({ maxLength: 1_000_000 })),
        title: Type.Optional(Type.String({ maxLength: 10_000 })),
        tags: Type.Optional(Type.Array(Type.String({ maxLength: 30 }), { maxItems: 4 })),
        coverUrl: Type.Optional(nullableString),
        canonicalUrl: Type.Optional(nullableString),
        series: Type.Optional(nullableString),
    },
    { additionalProperties: false }
)
export const publicationEditorStateSchema = Type.Unsafe<PublicationEditorState>(
    Type.Object({
        publication: publicationSchema,
        post: postSchema,
        channel: channelSchema,
        profile: channelProfileVersionSchema,
        draft: publicationWorkingDraftSchema,
        remoteEditContent: Type.Optional(remoteEditContentSchema),
        quoteUnavailable: Type.Optional(
            Type.Union([Type.Literal('server_unsupported'), Type.Literal('plan_unavailable')], {
                description:
                    'Why native quotes are not offered: server_unsupported when the connected server cannot publish them, plan_unavailable when the provider application has quote posts off because the platform grants them only on some API plans.',
            })
        ),
        threadMessages: Type.Optional(
            Type.Array(
                Type.Object({
                    executionRevisionId: Type.String(),
                    position: Type.Integer({ minimum: 0 }),
                    state: Type.Union(
                        ['pending', 'sending', 'confirmed', 'failed', 'ambiguous'].map(state =>
                            Type.Literal(state)
                        )
                    ),
                    externalId: Type.Union([Type.String(), Type.Null()]),
                    externalUrl: Type.Union([Type.String(), Type.Null()]),
                    externalCid: Type.Union([Type.String(), Type.Null()]),
                    errorMessage: Type.Union([Type.String(), Type.Null()]),
                })
            )
        ),
        movement: Type.Optional(
            Type.Object({
                canMove: Type.Boolean(),
                fromPublicationId: Type.Union([Type.String(), Type.Null()]),
                toPublicationId: Type.Union([Type.String(), Type.Null()]),
                requestedScheduledAt: Type.Union([Type.Integer(), Type.Null()]),
            })
        ),
        adoptionCount: Type.Optional(Type.Integer({ minimum: 0 })),
        selectedTargetProfile: Type.Optional(
            Type.Union([channelProfileVersionSchema, Type.Null()])
        ),
        selectedTarget: Type.Union([publicationTargetRevisionSchema, Type.Null()]),
    })
)

export const publicationSummarySchema = Type.Unsafe<PublicationSummary>(
    Type.Intersect([
        publicationSchema,
        Type.Object({
            postTitle: Type.Union([Type.String(), Type.Null()]),
            sourceExcerpt: Type.Union([Type.String(), Type.Null()]),
            mediaAssetIds: Type.Array(Type.String({ minLength: 1 }), { maxItems: 3 }),
            mediaCount: Type.Integer({ minimum: 0 }),
            lastEditedAt: Type.Integer({ minimum: 0 }),
            channelName: Type.String(),
            channelProfileId: Type.String({
                description:
                    'Profile id of the channel this publication belongs to. Clients show the platform mark for this profile before the channel name.',
            }),
            draftRevision: Type.Integer({ minimum: 1 }),
            draftSourceRevision: Type.Integer({ minimum: 1 }),
            draftReviewState: Type.Union([
                Type.Literal('compatible'),
                Type.Literal('review_required'),
            ]),
            draftDiffersFromTarget: Type.Boolean(),
            tagIds: Type.Array(Type.String({ minLength: 1 })),
            unresolvedCommentCount: Type.Integer({ minimum: 0 }),
            assigneeUserId: Type.Union([Type.String(), Type.Null()]),
            /**
             * How this publication's channel received the post's GIF, or why it got none.
             * Null when the post carries no GIF.
             */
            gif: Type.Union([
                Type.Object({
                    delivery: Type.Union([
                        Type.Literal('link'),
                        Type.Literal('reupload'),
                        Type.Literal('omitted'),
                    ]),
                    omittedReason: Type.Union([Type.String(), Type.Null()]),
                }),
                Type.Null(),
            ]),
            /**
             * The latest decision of a reviewer outside the project, or null
             * while none came back. Feedback only: it never answers an approval
             * request, so this read cannot be mistaken for a team decision.
             */
            clientReview: Type.Union([publicationClientReviewSchema, Type.Null()], {
                description:
                    'What the last reviewer outside the project decided about this publication, with their comment when they asked for changes. Feedback only: it never answers an approval request.',
            }),
        }),
    ])
)

const publicationSummaryCountsSchema = Type.Object({
    total: Type.Integer({
        minimum: 0,
        description: 'Publications in the filtered set.',
    }),
    manual: Type.Integer({
        minimum: 0,
        description: 'Publications delivered by hand in the filtered set.',
    }),
    automatic: Type.Integer({
        minimum: 0,
        description: 'Publications delivered automatically in the filtered set.',
    }),
    scheduled: Type.Integer({
        minimum: 0,
        description: 'Scheduled publications in the filtered set.',
    }),
    confirmationPending: Type.Integer({
        minimum: 0,
        description:
            'Manual publications past their scheduled time with no confirmation yet, inside the scheduled count.',
    }),
    planned: Type.Integer({
        minimum: 0,
        description: 'Planned publications in the filtered set.',
    }),
    draft: Type.Integer({
        minimum: 0,
        description: 'Draft publications in the filtered set.',
    }),
    published: Type.Integer({
        minimum: 0,
        description: 'Published publications in the filtered set.',
    }),
    cancelled: Type.Integer({
        minimum: 0,
        description: 'Cancelled publications in the filtered set.',
    }),
    posts: Type.Object(
        {
            total: Type.Integer({
                minimum: 0,
                description: 'Posts touched by the filtered set.',
            }),
            active: Type.Integer({
                minimum: 0,
                description: 'Posts with at least one publication that is not cancelled.',
            }),
            manual: Type.Integer({
                minimum: 0,
                description: 'Posts with a by-hand publication.',
            }),
            automatic: Type.Integer({
                minimum: 0,
                description: 'Posts with an automatic publication.',
            }),
            scheduled: Type.Integer({
                minimum: 0,
                description: 'Posts with a scheduled publication.',
            }),
            confirmationPending: Type.Integer({
                minimum: 0,
                description: 'Posts with a manual publication past its scheduled time.',
            }),
            planned: Type.Integer({
                minimum: 0,
                description: 'Posts with a planned publication.',
            }),
            draft: Type.Integer({
                minimum: 0,
                description: 'Posts with a draft publication.',
            }),
            published: Type.Integer({
                minimum: 0,
                description: 'Posts with a published publication.',
            }),
            cancelled: Type.Integer({
                minimum: 0,
                description: 'Posts with a cancelled publication.',
            }),
        },
        {
            description:
                'The same buckets counted in posts: a post fanned out to several channels counts once per bucket it touches.',
        }
    ),
})

export const publicationSummaryPageSchema = Type.Object({
    publications: Type.Array(publicationSummarySchema),
    nextCursor: Type.Union([Type.String({ minLength: 1, maxLength: 1_024 }), Type.Null()]),
    summary: Type.Union([
        publicationSummaryCountsSchema,
        Type.Null({
            description: 'Null when the read skipped the counts (includeSummary=false).',
        }),
    ]),
})

export const deleteDraftPublicationResponseSchema = Type.Object({
    deleted: Type.Literal(true),
    postDeleted: Type.Boolean(),
})

export const duplicateDraftPublicationResponseSchema = Type.Object({
    post: postSchema,
    publication: publicationSchema,
})

const publicationComposerMediaSelectionSchema = Type.Object({
    assetId: Type.String({ minLength: 1 }),
    accessibilityText: Type.Optional(Type.String()),
})

const publicationComposerTargetSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    channelId: Type.String(),
    content: Type.String(),
    deliveryMode: Type.Union([Type.Literal('manual'), Type.Literal('automatic')]),
    scheduledAt: Type.String(),
    /**
     * Replies the composer wrote for this channel as a thread. They are the person's own text,
     * so the autosave keeps them with the rest of the draft (QA N2).
     */
    thread: Type.Optional(
        Type.Array(
            Type.Object({
                text: Type.String({ maxLength: 1_000_000 }),
            })
        )
    ),
    /** What the person set for this network alone, by JSON pointer: a poll, a YouTube title. */
    fields: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
})

export const publicationComposerDraftContentSchema = Type.Object({
    postTitle: Type.String(),
    postContent: Type.String(),
    sourceMedia: Type.Array(publicationComposerMediaSelectionSchema),
    sourceGif: Type.Optional(gifReferenceSchema),
    publicationTargets: Type.Array(publicationComposerTargetSchema),
    publicationTagIds: Type.Array(Type.String()),
    defaultDeliveryMode: Type.Union([Type.Literal('manual'), Type.Literal('automatic')]),
    defaultScheduledAt: Type.String(),
    customizedTargetIds: Type.Array(Type.String()),
    customizedContentTargetIds: Type.Array(Type.String()),
    activePublicationTabId: Type.String(),
    activeContentScopeId: Type.Optional(Type.String()),
    /** The person means to publish at once; the date is then only what a schedule would open on. */
    publishNow: Type.Optional(Type.Boolean()),
})

export const publicationComposerDraftSchema = Type.Unsafe<PublicationComposerDraft>(
    Type.Object({
        id: Type.String({ minLength: 1 }),
        projectId: Type.String({ minLength: 1 }),
        content: publicationComposerDraftContentSchema,
        revision: Type.Integer({ minimum: 1 }),
        createdAt: Type.Integer({ minimum: 0 }),
        updatedAt: Type.Integer({ minimum: 0 }),
    })
)

export const publicationComposerDraftResponseSchema = Type.Object({
    draft: Type.Union([publicationComposerDraftSchema, Type.Null()]),
})

export type ProjectResponse = Static<typeof projectSchema>
export type ProjectListItemResponse = Static<typeof projectListItemSchema>
export type ChannelListItemResponse = Static<typeof channelListItemSchema>
export type ChannelResponse = Static<typeof channelSchema>
export type ChannelProfileVersionResponse = Static<typeof channelProfileVersionSchema>
export type ChannelProfilePresetResponse = Static<typeof channelProfilePresetSchema>
export type ChannelProfilePresetsResponse = Static<typeof channelProfilePresetsSchema>
export type ChannelProfileShippedPresetResponse = Static<typeof channelProfileShippedPresetSchema>
export type ChannelProfileStateResponse = Static<typeof channelProfileStateSchema>
export type ChannelProfileAssessmentResponse = Static<typeof channelProfileAssessmentSchema>
export type ChannelProfileActivationResponse = Static<typeof channelProfileActivationSchema>
export type ChannelProfileUpgradeResponse = Static<typeof channelProfileUpgradeSchema>
export type PostResponse = Static<typeof postSchema>
export type PublicationResponse = Static<typeof publicationSchema>
export type PublicationApprovalRequestResponse = Static<typeof publicationApprovalRequestSchema>
export type DuePublicationResponse = Static<typeof duePublicationSchema>
export type PublicationEditorStateResponse = Static<typeof publicationEditorStateSchema>
export type PublicationSummaryResponse = Static<typeof publicationSummarySchema>
export type PublicationSummaryPageResponse = Static<typeof publicationSummaryPageSchema>
export type AuditEventResponse = Static<typeof auditEventSchema>
export type ProjectMemberResponse = Static<typeof projectMemberSchema>
export type ProjectInvitationResponse = Static<typeof projectInvitationSchema>

export const projectParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
})

export const categoryParams = Type.Object({
    categoryId: Type.String({ minLength: 1 }),
})

export const tagParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    tagId: Type.String({ minLength: 1 }),
})

export const projectMemberParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    memberId: Type.String({ minLength: 1 }),
})

export const projectInvitationParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    invitationId: Type.String({ minLength: 1 }),
})

export const publicationParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    publicationId: Type.String({ minLength: 1 }),
})

export const publicationTagParams = publicationParams

export const taxonomyListQuery = Type.Object({
    includeArchived: Type.Optional(Type.Boolean()),
})

export const publicationListQuery = Type.Object({
    channelId: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
    postId: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
    /** A member user id, or `me` for the caller, to list only their assigned posts. */
    assignee: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
    /** Marketing tools only: restrict to the posts of one campaign. */
    campaignId: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
    /** Accepts both ?tagIds=a&tagIds=b and ?tagIds=a,b. */
    tagIds: Type.Optional(
        Type.Union([
            Type.String({ minLength: 1 }),
            Type.Array(Type.String({ minLength: 1 }), {
                maxItems: publicationTagFilterMaximumIds,
            }),
        ])
    ),
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 1_024 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
    state: Type.Optional(
        Type.Union([
            Type.Literal('draft'),
            Type.Literal('planned'),
            Type.Literal('scheduled'),
            Type.Literal('published'),
            Type.Literal('failed'),
            Type.Literal('ambiguous'),
            Type.Literal('cancelled'),
        ])
    ),
    sort: Type.Optional(
        Type.Union([
            Type.Literal('queue'),
            Type.Literal('updated_desc'),
            Type.Literal('updated_asc'),
            Type.Literal('created_desc'),
            Type.Literal('created_asc'),
            Type.Literal('scheduled_desc'),
            Type.Literal('scheduled_asc'),
        ])
    ),
    from: Type.Optional(Type.Integer({ minimum: 0 })),
    to: Type.Optional(Type.Integer({ minimum: 0 })),
    /**
     * Default true. False skips the summary counts of the whole filtered set
     * and answers `summary: null`; cursor pages of a traversal read the same
     * filtered set as the first page, so a client that already holds the first
     * page's summary (queue Load more, calendar month traversal) skips the
     * counts read, which scans the whole filtered set on every page.
     */
    includeSummary: Type.Optional(Type.Boolean()),
})

export type PublicationListQuery = Static<typeof publicationListQuery>

export function parsePublicationTagFilter(value: PublicationListQuery['tagIds']) {
    const values = value === undefined ? [] : Array.isArray(value) ? value : [value]
    return createPublicationTagFilter(values.flatMap(item => item.split(',')))
}

/** The most rows one CSV export returns. */
export const publicationCsvExportMaximumRows = 5000

export const publicationCsvExportQuery = Type.Object({
    status: Type.Optional(
        Type.Union(
            [
                'draft',
                'planned',
                'scheduled',
                'ready',
                'publishing',
                'published',
                'failed',
                'ambiguous',
                'cancelled',
            ].map(state => Type.Literal(state)),
            {
                description:
                    'Only publications in this state. Every stored state is accepted, so an export can include failed and ambiguous work.',
            }
        )
    ),
    channelId: Type.Optional(
        Type.String({ minLength: 1, maxLength: 100, description: 'Only this channel.' })
    ),
    from: Type.Optional(
        Type.String({
            minLength: 1,
            maxLength: 64,
            description:
                'ISO 8601 date or date-time, inclusive. It bounds the time the publication is due: its scheduled time, or its publish time when it has no schedule.',
        })
    ),
    to: Type.Optional(
        Type.String({
            minLength: 1,
            maxLength: 64,
            description: 'ISO 8601 date or date-time, exclusive. Same unit as from.',
        })
    ),
    limit: Type.Optional(
        Type.Integer({
            minimum: 1,
            maximum: publicationCsvExportMaximumRows,
            description: `Rows to return, earliest due first and undated rows last. Defaults to 1000, at most ${publicationCsvExportMaximumRows}.`,
        })
    ),
})

export type PublicationCsvExportQuery = Static<typeof publicationCsvExportQuery>

export const channelParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    channelId: Type.String({ minLength: 1 }),
})

export const channelProfileVersionParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    channelId: Type.String({ minLength: 1 }),
    profileVersionId: Type.String({ minLength: 1 }),
})

export const createProjectBody = Type.Object({
    name: Type.String({ minLength: 1 }),
    timeZone: Type.Optional(Type.String({ minLength: 1 })),
    workspaceId: Type.Optional(Type.String({ minLength: 1 })),
    clientId: Type.Optional(Type.String({ minLength: 1 })),
})

export const workspaceClientSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    workspaceId: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1, maxLength: taxonomyLabelMaximumLength }),
    normalizedName: Type.String({ minLength: 1, maxLength: taxonomyLabelMaximumLength }),
    color: Type.Union([Type.Integer({ minimum: 0, maximum: 359 }), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})
export type WorkspaceClientResponse = Static<typeof workspaceClientSchema>
export const workspaceClientsSchema = Type.Object({
    clients: Type.Array(workspaceClientSchema),
})
export const workspaceClientParams = Type.Object({
    workspaceId: Type.String({ minLength: 1 }),
    clientId: Type.String({ minLength: 1 }),
})
export const createWorkspaceClientBody = Type.Object({
    name: Type.String({ minLength: 1, maxLength: taxonomyLabelMaximumLength }),
    color: Type.Optional(Type.Union([Type.Integer({ minimum: 0, maximum: 359 }), Type.Null()])),
})
export const updateWorkspaceClientBody = Type.Object({
    name: Type.Optional(Type.String({ minLength: 1, maxLength: taxonomyLabelMaximumLength })),
    color: Type.Optional(Type.Union([Type.Integer({ minimum: 0, maximum: 359 }), Type.Null()])),
})
export const deletedWorkspaceClientSchema = Type.Object({
    client: workspaceClientSchema,
    unassignedProjects: Type.Integer({ minimum: 0 }),
})
export const setProjectClientBody = Type.Object({
    clientId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
})

/**
 * A read-only public page shared with a person outside the project: a planning
 * calendar for one project or one client group, or a branded report for a
 * client group over a chosen period. The token is returned once at creation;
 * only its hash is stored.
 */
export const projectShareLinkSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    kind: Type.Enum(['calendar', 'report']),
    projectId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    workspaceId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    clientId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    label: Type.String({ minLength: 1 }),
    expiresAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    includeDrafts: Type.Boolean(),
    periodDays: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    state: Type.Enum(['active', 'revoked', 'expired']),
    revokedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
})

export const projectShareLinkParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    shareLinkId: Type.String({ minLength: 1 }),
})

export const clientShareLinkParams = Type.Object({
    workspaceId: Type.String({ minLength: 1 }),
    clientId: Type.String({ minLength: 1 }),
    shareLinkId: Type.String({ minLength: 1 }),
})

const shareLinkExpiryBody = Type.Union([
    Type.Literal(7),
    Type.Literal(30),
    Type.Literal(90),
    Type.Null(),
])

export const createProjectShareLinkBody = Type.Object({
    label: Type.String({ minLength: 1, maxLength: 120 }),
    expiresInDays: shareLinkExpiryBody,
    includeDrafts: Type.Optional(Type.Boolean()),
})

export const createClientShareLinkBody = Type.Object({
    kind: Type.Enum(['calendar', 'report']),
    label: Type.String({ minLength: 1, maxLength: 120 }),
    expiresInDays: shareLinkExpiryBody,
    includeDrafts: Type.Optional(Type.Boolean()),
    periodDays: Type.Optional(
        Type.Union([Type.Literal(7), Type.Literal(30), Type.Literal(90), Type.Null()])
    ),
})

export const createdProjectShareLinkSchema = Type.Object({
    link: projectShareLinkSchema,
    /** Shown once: the recipient's copy of the link, and nothing about it, comes back. */
    token: Type.String({ minLength: 43, maxLength: 43 }),
    path: Type.String({ minLength: 1 }),
    /** The address the recipient opens: this installation's public origin. */
    url: Type.String({ minLength: 1 }),
})

export const projectShareLinkListSchema = Type.Object({
    links: Type.Array(projectShareLinkSchema),
})

export const updateProjectBody = Type.Object({
    timeZone: Type.String({ minLength: 1 }),
})

/** Marketing tools: an opt-in mode per project, off and invisible by default. */
export const projectMarketingSchema = Type.Object({
    enabled: Type.Boolean(),
})

export const updateProjectMarketingBody = Type.Object({
    enabled: Type.Boolean(),
})

export const campaignParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    campaignId: Type.String({ minLength: 1 }),
})

export const postMarketingParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
})

const campaignColorBody = Type.Union([Type.String({ pattern: '^#[0-9a-fA-F]{6}$' }), Type.Null()])

const campaignTimestampBody = Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])

export const campaignSchema = Type.Object({
    id: Type.String(),
    projectId: Type.String(),
    name: Type.String(),
    color: Type.Union([Type.String(), Type.Null()]),
    startsAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    endsAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})

export const campaignListSchema = Type.Object({
    campaigns: Type.Array(campaignSchema),
})

export const createCampaignBody = Type.Object({
    name: Type.String({ minLength: 1, maxLength: campaignNameLimit }),
    color: Type.Optional(campaignColorBody),
    startsAt: Type.Optional(campaignTimestampBody),
    endsAt: Type.Optional(campaignTimestampBody),
})

export const updateCampaignBody = Type.Object({
    name: Type.Optional(Type.String({ minLength: 1, maxLength: campaignNameLimit })),
    color: Type.Optional(campaignColorBody),
    startsAt: Type.Optional(campaignTimestampBody),
    endsAt: Type.Optional(campaignTimestampBody),
})

export const postMarketingSchema = Type.Object({
    campaignId: Type.Union([Type.String(), Type.Null()]),
    campaignName: Type.Union([Type.String(), Type.Null()]),
    utmOptOut: Type.Boolean(),
})

export const setPostMarketingBody = Type.Object({
    campaignId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    utmOptOut: Type.Boolean(),
})

export const utmPreviewBody = Type.Object({
    channelId: Type.String({ minLength: 1 }),
    url: Type.String({ minLength: 1 }),
    postId: Type.Optional(Type.String({ minLength: 1 })),
})

export const utmPreviewSchema = Type.Object({
    /** The URL as it would leave at publish time; unchanged when not tracked. */
    url: Type.String(),
    tracked: Type.Boolean(),
})

export const createProjectCategoryBody = Type.Object({
    name: Type.String({ minLength: 1, maxLength: taxonomyLabelMaximumLength }),
})

export const renameProjectCategoryBody = createProjectCategoryBody

export const setProjectPrimaryCategoryBody = Type.Object({
    categoryId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
})

export const createProjectTagBody = Type.Object({
    name: Type.String({ minLength: 1, maxLength: taxonomyLabelMaximumLength }),
})

export const renameProjectTagBody = createProjectTagBody

export const replacePublicationTagsBody = Type.Object({
    tagIds: Type.Array(Type.String({ minLength: 1 })),
})

export const createProjectInvitationBody = Type.Object({
    email: Type.String({ minLength: 1, maxLength: 320 }),
    role: Type.Union([Type.Literal('editor'), Type.Literal('viewer')]),
})

export const updateProjectMemberBody = Type.Object(
    {
        role: Type.Optional(Type.Union([Type.Literal('editor'), Type.Literal('viewer')])),
        canApprove: Type.Optional(Type.Boolean()),
        requiresApproval: Type.Optional(Type.Boolean()),
    },
    { minProperties: 1 }
)

export const createChannelBody = Type.Object({
    name: Type.String({ minLength: 1 }),
    executionMode: Type.Optional(channelExecutionModeSchema),
    profile: Type.Optional(
        Type.Union([
            Type.Enum(['manual-message' as const, ...serverProviders.map(provider => provider.id)]),
            Type.Object({
                id: Type.String({ minLength: 1 }),
                version: Type.Integer({ minimum: 1 }),
                profileHash: Type.Optional(Type.String({ minLength: 1 })),
                schemaHash: Type.Optional(Type.String({ minLength: 1 })),
                origin: Type.Literal('custom'),
                contentSchema: Type.Unknown(),
                fieldBindings: Type.Unknown(),
                capabilities: Type.Unknown(),
                execution: Type.Unknown(),
            }),
        ])
    ),
})

export const saveChannelProfileDraftBody = Type.Object({
    profile: Type.Record(Type.String(), Type.Unknown()),
    expectedRevision: Type.Optional(Type.Integer({ minimum: 0 })),
})

export const upgradeChannelProfileBody = Type.Optional(
    Type.Object({
        profile: Type.Optional(
            Type.Enum(
                serverProviders.map(provider => provider.id),
                {
                    description:
                        'Give a channel published by hand with generic content rules the built-in profile of this platform. The channel stays published by hand; drafts and scheduled publications keep their text as the first message. Omit to upgrade a built-in channel to its current shipped preset.',
                }
            )
        ),
    })
)

export const activateChannelProfileBody = Type.Object({
    expectedRevision: Type.Optional(Type.Integer({ minimum: 1 })),
})

export const createPostBody = Type.Object(
    {
        expectedUserId: Type.Optional(Type.String({ minLength: 1 })),
        submissionId: Type.Optional(
            Type.String({
                minLength: 8,
                maxLength: 100,
                description:
                    'A name you choose for this creation, such as a UUID. Repeating the request with the same name returns the post it already created instead of a second one, so a retry after a lost answer is safe.',
            })
        ),
        cadenceConfirmation: Type.Optional(Type.String({ minLength: 64, maxLength: 64 })),
        composerDraft: Type.Optional(
            Type.Object(
                {
                    expectedRevision: Type.Integer({ minimum: 1 }),
                    expectedDraftId: Type.String({ minLength: 1 }),
                },
                {
                    description:
                        'Optional Studio composer draft reference. When it names the current autosave draft, creating this post consumes that draft atomically. If the draft is already gone or a different draft is current, creation proceeds and leaves the draft untouched.',
                }
            )
        ),
        title: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
        sourceContent: sourceContentSchema,
        publications: Type.Array(
            Type.Object({
                channelId: Type.String({ minLength: 1 }),
                targetContent: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
                deliveryMode: Type.Optional(
                    Type.Union([Type.Literal('manual'), Type.Literal('automatic')], {
                        description: deliveryModeDescription,
                    })
                ),
                scheduledAt: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])),
                planned: Type.Optional(
                    Type.Boolean({
                        description:
                            'Create the publication as Planned instead of Scheduled: dated and visible, but it never publishes and never counts against cadence until somebody confirms it. Needs scheduledAt.',
                    })
                ),
                publishNow: Type.Optional(
                    Type.Boolean({
                        description:
                            'Schedule the publication for this moment by the server clock. Replaces scheduledAt, and needs the same rights as scheduling.',
                    })
                ),
            }),
            { minItems: 1 }
        ),
    },
    {
        example: {
            title: 'Friday collection announcement',
            sourceContent: {
                body: { text: 'Our new collection arrives on Friday.', format: 'plain_text' },
                media: [],
            },
            publications: [{ channelId: 'REPLACE_WITH_CHANNEL_ID' }],
        },
    }
)

export const csvColumnMappingSchema = Type.Object({
    text: Type.Union([Type.String(), Type.Null()]),
    scheduledAt: Type.Union([Type.String(), Type.Null()]),
    title: Type.Union([Type.String(), Type.Null()]),
    channels: Type.Union([Type.String(), Type.Null()]),
    mediaUrl: Type.Union([Type.String(), Type.Null()]),
    link: Type.Union([Type.String(), Type.Null()]),
    tags: Type.Union([Type.String(), Type.Null()]),
})

export const importPostsCsvBody = Type.Object(
    {
        csv: Type.String({
            minLength: 1,
            maxLength: 524288,
            description:
                'The CSV file content. Needs a text header. Optional headers: channels (channel names or IDs separated by commas or semicolons), scheduled_at (ISO 8601 date and time) and title. Mapped imports may also map a media URL, a link and tags: media URLs are imported as attachments, tags must name existing project tags, and a link value fails its row because posts have no link field. At most 100 data rows and 512 KiB.',
        }),
        dryRun: Type.Optional(
            Type.Boolean({
                description:
                    'When true, validates every row and creates nothing. When false or omitted, creates the valid rows as drafts or scheduled posts.',
            })
        ),
        defaultChannelIds: Type.Optional(
            Type.Array(Type.String({ minLength: 1 }), {
                maxItems: 100,
                description:
                    'Channels used for rows whose channels cell is empty. Each ID must belong to the project.',
            })
        ),
        preset: Type.Optional(
            Type.String({
                description:
                    'A known export preset id (for example hootsuite or metricool) that pre-fills the column mapping. When set, mapping and dateFormat are read from the preset unless overridden.',
            })
        ),
        mapping: Type.Optional(
            Type.Intersect([csvColumnMappingSchema, Type.Object({})], {
                description:
                    'Column mapping from source CSV headers to Postdot import fields. When set, the CSV is rewritten through this mapping before validation.',
            })
        ),
        dateFormat: Type.Optional(
            Type.Union([Type.Literal('iso'), Type.Literal('us'), Type.Literal('eu')], {
                description:
                    'Date format used by the scheduledAt source column: iso (YYYY-MM-DD), us (MM/DD/YYYY) or eu (DD/MM/YYYY). Defaults to iso.',
            })
        ),
        timeColumn: Type.Optional(
            Type.Union([Type.String(), Type.Null()], {
                description:
                    'Header of a separate time column combined with the date column, for exports that split date and time. An explicit null disables the preset time column.',
            })
        ),
        timeZone: Type.Optional(
            Type.String({
                minLength: 1,
                maxLength: 100,
                description:
                    'IANA time zone used to read mapped date and time values that carry no offset, for example Europe/Paris. Defaults to the project time zone. Values with an explicit offset keep that offset.',
            })
        ),
        channelNameToId: Type.Optional(
            Type.Record(Type.String(), Type.String(), {
                description:
                    'Maps source account or channel names in the CSV to Postdot channel IDs. Every ID must be an active channel in this project. Names with no entry pass through and are matched by name or ID as usual.',
            })
        ),
        expectedUserId: Type.Optional(Type.String({ minLength: 1 })),
        importId: Type.Optional(
            Type.String({
                minLength: 1,
                maxLength: 128,
                description:
                    'Stable id for one attempt at importing one file, unique per project (a client-generated UUID works). Resend the same CSV in the same row order with the same importId to retry after a lost response: each row then reports the post its first attempt created (status created, replayed true) instead of creating a second one. Receipts stay replayable for 30 days. A failed row may be corrected and resent under the same importId. A row another request is importing right now reports status in_progress. Use a fresh importId to import the same file again on purpose. Ignored with dryRun. Without an importId, nothing is remembered between requests and a retry may duplicate posts.',
            })
        ),
    },
    {
        example: {
            csv: 'text,channels,scheduled_at,title\nOur collection arrives on Friday.,Main channel,2026-02-06T09:00:00Z,Friday collection\nA draft without a time.,Main channel,,\n',
            dryRun: true,
        },
    }
)

export const importPostsCsvRowSchema = Type.Object({
    rowNumber: Type.Integer({ minimum: 2 }),
    status: Type.Union([
        Type.Literal('valid'),
        Type.Literal('created'),
        Type.Literal('error'),
        Type.Literal('in_progress'),
    ]),
    error: Type.Optional(Type.String()),
    errorCode: Type.Optional(
        Type.String({
            description:
                'Machine-readable reason a media import failed this row, for example media_importer_missing, media_url_pending, media_url_failed, or the media importer error code. Absent for other row errors.',
        })
    ),
    resolvedChannels: Type.Array(Type.Object({ id: Type.String(), name: Type.String() })),
    scheduledAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    textPreview: Type.String(),
    postId: Type.Optional(Type.String()),
    replayed: Type.Optional(
        Type.Boolean({
            description:
                'True when this row was already created by an earlier request carrying the same importId, so postId names that first post and nothing new was created for this row.',
        })
    ),
})

export const importPostsCsvResponseSchema = Type.Object({
    dryRun: Type.Boolean(),
    createdCount: Type.Integer({ minimum: 0 }),
    failedCount: Type.Integer({ minimum: 0 }),
    rows: Type.Array(importPostsCsvRowSchema),
})

export const importPostsCsvDetectBody = Type.Object({
    csv: Type.String({
        minLength: 1,
        maxLength: 524288,
        description: 'The CSV file content to inspect for column detection.',
    }),
})

export const importPostsCsvDetectResponseSchema = Type.Object({
    headers: Type.Array(Type.String()),
    detected: csvColumnMappingSchema,
    preset: Type.Union([
        Type.Object({
            id: Type.String(),
            label: Type.String(),
            verified: Type.Boolean(),
        }),
        Type.Null(),
    ]),
    dateFormat: Type.Union([Type.Literal('iso'), Type.Literal('us'), Type.Literal('eu')]),
    dateFormatAmbiguous: Type.Boolean(),
    channelValues: Type.Array(Type.String()),
    rowCount: Type.Integer({ minimum: 0 }),
})

export const savePublicationComposerDraftBody = Type.Object({
    expectedUserId: Type.Optional(Type.String({ minLength: 1 })),
    expectedDraftId: Type.Optional(Type.String({ minLength: 1 })),
    expectedRevision: Type.Integer({ minimum: 0 }),
    content: publicationComposerDraftContentSchema,
})

/** Native profiles may carry a quote target alongside their usual draft fields. */
const quoteTargetContentDescription =
    'Fields of the channel profile. Where the profile declares quoteUrl, set it to the HTTPS link of the post to quote; promotion checks it with the platform. Where it declares quoteApprovalPolicy, choose public, followers or nobody.'

export const savePublicationDraftBody = Type.Object({
    expectedRevision: Type.Integer({ minimum: 1 }),
    sourceContent: Type.Optional(sourceContentSchema),
    targetContent: Type.Optional(
        Type.Record(Type.String(), Type.Unknown(), { description: quoteTargetContentDescription })
    ),
})

export const adoptPublicationDraftProfileBody = Type.Object({
    expectedRevision: Type.Integer({ minimum: 1 }),
    expectedSourceRevision: Type.Integer({ minimum: 1 }),
    expectedProfileVersionId: Type.String({ minLength: 1 }),
    activeProfileVersionId: Type.String({ minLength: 1 }),
    targetContent: Type.Record(Type.String(), Type.Unknown(), {
        description: quoteTargetContentDescription,
    }),
    previousLocalContent: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
})

export const rebasePublicationDraftBody = Type.Object({
    expectedSourceRevision: Type.Optional(Type.Integer({ minimum: 1 })),
    replaceContent: Type.Optional(Type.Boolean()),
    expectedRevision: Type.Integer({ minimum: 1 }),
})

export const promotePublicationDraftBody = Type.Object({
    expectedPublicationUpdatedAt: Type.Optional(Type.Integer({ minimum: 0 })),
    deliveryMode: Type.Optional(Type.Union([Type.Literal('manual'), Type.Literal('automatic')])),
    expectedUserId: Type.Optional(Type.String({ minLength: 1 })),
    cadenceConfirmation: Type.Optional(Type.String({ minLength: 64, maxLength: 64 })),
    expectedRevision: Type.Integer({ minimum: 1 }),
    scheduledAt: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])),
    planned: Type.Optional(
        Type.Boolean({
            description:
                'Give the publication a planned time, or keep a planned publication planned. Omitting it on a planned publication confirms it to Scheduled.',
        })
    ),
})

export const submitPublicationForApprovalBody = Type.Object({
    expectedDraftRevision: Type.Integer({ minimum: 1 }),
    proposedScheduledAt: Type.Integer({ minimum: 0 }),
})

export const approvePublicationRequestBody = Type.Object({
    cadenceConfirmation: Type.Optional(Type.String({ minLength: 64, maxLength: 64 })),
    scheduledAt: Type.Optional(Type.Integer({ minimum: 0 })),
    publishNow: Type.Optional(Type.Boolean()),
})

export const rejectPublicationRequestBody = Type.Object({
    rejectionReason: Type.Optional(Type.String({ maxLength: 500 })),
})

export const reschedulePublicationsBody = Type.Object({
    expectedPublicationUpdatedAt: Type.Optional(Type.Integer({ minimum: 0 })),
    expectedUserId: Type.Optional(Type.String({ minLength: 1 })),
    scheduledTimes: Type.Optional(Type.Record(Type.String(), Type.Integer({ minimum: 0 }))),
    cadenceConfirmation: Type.Optional(Type.String({ minLength: 64, maxLength: 64 })),
    recurrenceScope: Type.Optional(
        Type.Union([Type.Literal('occurrence'), Type.Literal('following')])
    ),
    publicationIds: Type.Array(Type.String({ minLength: 1 }), {
        minItems: 1,
        maxItems: 100,
        uniqueItems: true,
    }),
    scheduledAt: Type.Integer({ minimum: 0 }),
})

export const bulkEditPublicationsBody = Type.Object({
    expectedUserId: Type.Optional(Type.String({ minLength: 1 })),
    postIds: Type.Array(Type.String({ minLength: 1 }), {
        minItems: 1,
        maxItems: 100,
        uniqueItems: true,
    }),
    addTagIds: Type.Optional(
        Type.Array(Type.String({ minLength: 1 }), { maxItems: 100, uniqueItems: true })
    ),
    removeTagIds: Type.Optional(
        Type.Array(Type.String({ minLength: 1 }), { maxItems: 100, uniqueItems: true })
    ),
    addChannelIds: Type.Optional(
        Type.Array(Type.String({ minLength: 1 }), { maxItems: 100, uniqueItems: true })
    ),
    removeChannelIds: Type.Optional(
        Type.Array(Type.String({ minLength: 1 }), { maxItems: 100, uniqueItems: true })
    ),
    shift: Type.Optional(
        Type.Object({
            amount: Type.Integer({ minimum: -3660, maximum: 3660 }),
            unit: Type.Union([Type.Literal('hours'), Type.Literal('days')]),
        })
    ),
})

export const bulkEditRefusalSchema = Type.Object({
    postId: Type.String(),
    code: Type.Union([
        Type.Literal('published'),
        Type.Literal('approval_required'),
        Type.Literal('cadence_limit'),
        Type.Literal('invalid_state'),
        Type.Literal('not_found'),
    ]),
})

export const cancelPublicationsBody = Type.Object({
    publicationIds: Type.Array(Type.String({ minLength: 1 }), {
        minItems: 1,
        maxItems: 100,
        uniqueItems: true,
    }),
})

export function resolveChannelProfile(profile: unknown): ChannelProfileDefinition {
    if (typeof profile === 'string') {
        const resolved = resolveBuiltInChannelProfile(profile)
        if (resolved !== undefined) return resolved
    }
    if (profile === undefined || profile === 'manual-message') {
        const manualProfile = resolveBuiltInChannelProfile('manual-message')
        if (manualProfile === undefined) {
            throw new Error('The manual channel profile preset is not registered')
        }
        return manualProfile
    }
    return profile as ChannelProfileDefinition
}

export const publishPublicationBody = Type.Object({
    externalId: Type.Optional(Type.String({ minLength: 1 })),
    externalUrl: Type.Optional(Type.String({ minLength: 1 })),
})

export const reconcilePublicationBody = Type.Object({
    threadMessagePosition: Type.Optional(Type.Integer({ minimum: 0, maximum: 24 })),
    externalCid: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    resolution: Type.Union([Type.Literal('published'), Type.Literal('failed')]),
    externalId: Type.Optional(Type.String({ minLength: 1 })),
    externalUrl: Type.Optional(Type.String({ minLength: 1 })),
    errorMessage: Type.Optional(Type.String({ minLength: 1 })),
})

/**
 * The 400 every endpoint that records a published link answers with (GH #471).
 *
 * A published link is stored and later drawn as a link, so the endpoints apply the same
 * `publishedLinkDecision` rule as the Studio field that sends it, instead of accepting
 * whatever a client types.
 */
export const invalidPublishedLink = {
    error: {
        code: 'invalid_input',
        field: 'externalUrl',
        message: 'Enter a web address, starting with http:// or https://, for the published link',
    },
}

export const publisherConnectionSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    publisherId: Type.String({ minLength: 1 }),
    channelId: Type.String({ minLength: 1 }),
    kind: Type.String({ minLength: 1 }),
    credentialId: Type.String({ minLength: 1 }),
    endpointUrl: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    destination: Type.Union([
        Type.Object({
            type: Type.Union([
                Type.Literal('account'),
                Type.Literal('member'),
                Type.Literal('organization'),
                Type.Literal('channel'),
            ]),
            id: Type.String({ minLength: 1 }),
            name: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
        }),
        Type.Null(),
    ]),
    authentication: Type.Union([
        Type.Object({ kind: Type.Literal('none') }),
        Type.Object({ kind: Type.Literal('bearer') }),
        Type.Object({
            kind: Type.Literal('header'),
            headerName: Type.String({ minLength: 1 }),
        }),
        Type.Object({ kind: Type.Literal('path') }),
        Type.Null(),
    ]),
    providerId: Type.String({ minLength: 1 }),
    externalAccountId: Type.String({ minLength: 1 }),
    externalAccountName: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    scopes: Type.Array(Type.String({ minLength: 1 })),
    state: Type.Union([
        Type.Literal('active'),
        Type.Literal('reconnect_required'),
        Type.Literal('revoked'),
    ]),
    connectedByActorId: Type.String({ minLength: 1 }),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})

export type PublisherConnectionResponse = Static<typeof publisherConnectionSchema>

export const customHttpConnectionBody = Type.Object({
    endpointUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
    authentication: Type.Union([
        Type.Object({ kind: Type.Literal('none') }),
        Type.Object({ kind: Type.Literal('bearer') }),
        Type.Object({
            kind: Type.Literal('header'),
            headerName: Type.String({ minLength: 1, maxLength: 128 }),
        }),
        Type.Object({ kind: Type.Literal('path') }),
    ]),
    externalAccountName: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 255 }), Type.Null()])
    ),
    secret: Type.String({ minLength: 32, maxLength: 4_096, writeOnly: true }),
})

export const customHttpConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})

export const publisherConnectionsSchema = Type.Object({
    connections: Type.Array(publisherConnectionSchema),
    oauthReadiness: oauthReadinessSchema,
})

export const publisherDisconnectedSchema = Type.Object({
    disconnected: Type.Literal(true),
})

export type PublisherConnectionsResponse = Static<typeof publisherConnectionsSchema>

export const errorResponse = Type.Object({
    error: Type.Object({
        confirmation: Type.Optional(Type.String()),
        warnings: Type.Optional(
            Type.Array(
                Type.Object({
                    channelId: Type.String(),
                    rule: Type.Union([Type.Literal('daily_max'), Type.Literal('weekly_max')]),
                    period: Type.String(),
                    maximum: Type.Integer(),
                    count: Type.Integer(),
                })
            )
        ),
        code: Type.String(),
        message: Type.String(),
        /** The form input this refusal belongs to, when one carries it. */
        field: Type.Optional(Type.String()),
        /** The channels that blocked the request, when it names some. */
        publicationIds: Type.Optional(Type.Array(Type.String())),
    }),
})

/** A content write's 422: with code structured_text_required, the structured form to send. */
export const contentErrorResponse = Type.Object({
    error: Type.Object({
        ...errorResponse.properties.error.properties,
        structureWarnings: structureWarningsSchema,
        structureAcknowledgement: Type.Optional(
            Type.String({
                description:
                    'Copy into postdot-structured-text-acknowledgement when retrying the same strict request to keep the text as written.',
            })
        ),
    }),
})
