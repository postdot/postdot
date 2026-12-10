import { describe, expect, it } from 'bun:test'

import type {
    ApproveRequestBody as MobileApproveBody,
    Channel as MobileChannel,
    CreatePostBody as MobileCreatePostBody,
    Project as MobileProject,
    PublicationApprovalRequest as MobilePublicationApprovalRequest,
    PublicationSort as MobilePublicationSort,
    PublicationSummary as MobilePublicationSummary,
    RejectRequestBody as MobileRejectBody,
} from '../../../apps/mobile/types/postdot-client'
import type {
    Channel,
    PostdotClient,
    Project,
    PublicationApprovalRequest,
    PublicationSummary,
} from './index'

/**
 * Guard for the mobile-side client contract (apps/mobile/types/postdot-client.d.ts).
 * The mobile typecheck maps `@postdot/client` to that contract so server sources
 * stay out of the React Native program. These assertions fail the client
 * typecheck when the server surface drifts from the contract, in both
 * directions: server responses must fit the mobile fields the app reads, and
 * mobile request bodies must fit the server bodies the app sends.
 */
type Equals<A, B> =
    (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type AssertTrue<_Condition extends true> = true
type AssertAllTrue<_Conditions extends readonly [true, ...true[]]> = true

type RealProjectRoute = ReturnType<PostdotClient['api']['projects']>
type RealPublicationRoute = ReturnType<RealProjectRoute['publications']>
type RealCreatePostBody = NonNullable<Parameters<RealProjectRoute['posts']['post']>[0]>
type RealApproveBody = NonNullable<
    Parameters<RealPublicationRoute['approval-request']['approve']['post']>[0]
>
type RealRejectBody = NonNullable<
    Parameters<RealPublicationRoute['approval-request']['reject']['post']>[0]
>
type RealPublicationSort = NonNullable<
    NonNullable<
        NonNullable<Parameters<RealProjectRoute['publications']['get']>[0]>['query']
    >['sort']
>

// Server responses fit the mobile contract (mobile fields are a typed subset).
type _projectFitsMobile = AssertTrue<Project extends MobileProject ? true : false>
type _channelFitsMobile = AssertTrue<Channel extends MobileChannel ? true : false>
type _summaryFitsMobile = AssertTrue<
    PublicationSummary extends MobilePublicationSummary ? true : false
>
type _requestFitsMobile = AssertTrue<
    PublicationApprovalRequest extends MobilePublicationApprovalRequest ? true : false
>

// Every mobile field keeps the exact server type (no widening or narrowing drift).
type _projectFields = AssertAllTrue<
    [
        Equals<MobileProject['id'], Project['id']>,
        Equals<MobileProject['name'], Project['name']>,
        Equals<MobileProject['timeZone'], Project['timeZone']>,
    ]
>
type _channelFields = AssertAllTrue<
    [
        Equals<MobileChannel['id'], Channel['id']>,
        Equals<MobileChannel['name'], Channel['name']>,
        Equals<MobileChannel['state'], Channel['state']>,
    ]
>
type _summaryFields = AssertAllTrue<
    [
        Equals<MobilePublicationSummary['id'], PublicationSummary['id']>,
        Equals<MobilePublicationSummary['postId'], PublicationSummary['postId']>,
        Equals<MobilePublicationSummary['channelId'], PublicationSummary['channelId']>,
        Equals<MobilePublicationSummary['channelName'], PublicationSummary['channelName']>,
        Equals<MobilePublicationSummary['state'], PublicationSummary['state']>,
        Equals<MobilePublicationSummary['scheduledAt'], PublicationSummary['scheduledAt']>,
        Equals<MobilePublicationSummary['publishedAt'], PublicationSummary['publishedAt']>,
        Equals<MobilePublicationSummary['deliveryMode'], PublicationSummary['deliveryMode']>,
        Equals<MobilePublicationSummary['postTitle'], PublicationSummary['postTitle']>,
        Equals<MobilePublicationSummary['sourceExcerpt'], PublicationSummary['sourceExcerpt']>,
        Equals<
            MobilePublicationSummary['draftReviewState'],
            PublicationSummary['draftReviewState']
        >,
        Equals<MobilePublicationSummary['errorMessage'], PublicationSummary['errorMessage']>,
        Equals<MobilePublicationSummary['mediaCount'], PublicationSummary['mediaCount']>,
    ]
>
type _requestFields = AssertAllTrue<
    [
        Equals<MobilePublicationApprovalRequest['id'], PublicationApprovalRequest['id']>,
        Equals<
            MobilePublicationApprovalRequest['publicationId'],
            PublicationApprovalRequest['publicationId']
        >,
        Equals<
            MobilePublicationApprovalRequest['proposedScheduledAt'],
            PublicationApprovalRequest['proposedScheduledAt']
        >,
    ]
>

// The mobile sort query is exactly the server publication list sort union.
type _sortUnion = AssertTrue<Equals<MobilePublicationSort, RealPublicationSort>>

// Request direction: every mobile request body fits the real server body.
type _createBodyFits = AssertTrue<MobileCreatePostBody extends RealCreatePostBody ? true : false>
type _approveBodyFits = AssertTrue<MobileApproveBody extends RealApproveBody ? true : false>
type _rejectBodyFits = AssertTrue<MobileRejectBody extends RealRejectBody ? true : false>

describe('mobile client contract', () => {
    it('accepts full server fixtures as mobile contract values', () => {
        const project: Project = {
            id: 'project-1',
            createdAt: 1,
            updatedAt: 2,
            name: 'Blog',
            timeZone: 'Europe/Paris',
            workspaceId: null,
            primaryCategoryId: null,
        }
        const mobileProject: MobileProject = project
        expect(mobileProject.timeZone).toBe('Europe/Paris')

        const channel: Channel = {
            id: 'channel-1',
            projectId: 'project-1',
            createdAt: 1,
            updatedAt: 2,
            name: 'Blog',
            profileId: 'profile-1',
            profileVersionId: 'version-1',
            state: 'active',
            archivedAt: null,
            revision: 1,
        }
        const mobileChannel: MobileChannel = channel
        expect(mobileChannel.state).toBe('active')

        const summary: PublicationSummary = {
            id: 'pub-1',
            projectId: 'project-1',
            createdAt: 1,
            updatedAt: 2,
            postId: 'post-1',
            channelId: 'channel-1',
            targetRevisionId: null,
            deliveryMode: 'manual',
            reviewState: 'compatible',
            state: 'scheduled',
            scheduledAt: 100,
            publishedAt: null,
            externalId: null,
            externalUrl: null,
            errorMessage: null,
            createdByActorId: 'actor-1',
            scheduledByActorId: null,
            stateChangedByActorId: 'actor-1',
            publishedByActorId: null,
            lastAssessedProfileVersionId: null,
            profileAssessmentIssues: [],
            postTitle: 'Launch',
            sourceExcerpt: 'Launch excerpt',
            mediaAssetIds: [],
            mediaCount: 0,
            lastEditedAt: 2,
            channelName: 'Blog',
            draftRevision: 1,
            draftSourceRevision: 1,
            draftReviewState: 'compatible',
            draftDiffersFromTarget: false,
            tagIds: [],
        }
        const mobileSummary: MobilePublicationSummary = summary
        expect(mobileSummary.channelName).toBe('Blog')

        const request: PublicationApprovalRequest = {
            id: 'request-1',
            projectId: 'project-1',
            createdAt: 1,
            updatedAt: 2,
            publicationId: 'pub-1',
            targetRevisionId: 'target-1',
            draftRevision: 1,
            proposedScheduledAt: 200,
            state: 'pending',
            requestedByActorId: 'actor-1',
            decidedByActorId: null,
            decidedAt: null,
            scheduledAt: null,
            rejectionReason: null,
        }
        const mobileRequest: MobilePublicationApprovalRequest = request
        expect(mobileRequest.proposedScheduledAt).toBe(200)
    })

    it('accepts mobile request bodies as real server bodies', () => {
        const createBody: MobileCreatePostBody = {
            cadenceConfirmation: 'x'.repeat(64),
            title: 'Hello',
            sourceContent: {
                body: { text: 'Hello world', format: 'plain_text' },
                media: [{ assetId: 'asset-1' }],
            },
            publications: [
                { channelId: 'channel-1', deliveryMode: 'automatic', scheduledAt: 100 },
                { channelId: 'channel-2', deliveryMode: 'manual', scheduledAt: null },
            ],
        }
        const realCreateBody: RealCreatePostBody = createBody
        expect(realCreateBody.publications).toHaveLength(2)

        const approveBody: MobileApproveBody = {
            scheduledAt: 300,
            cadenceConfirmation: 'y'.repeat(64),
        }
        const realApproveBody: RealApproveBody = approveBody
        expect(realApproveBody.scheduledAt).toBe(300)

        const rejectBody: MobileRejectBody = { rejectionReason: 'Not yet' }
        const realRejectBody: RealRejectBody = rejectBody
        expect(realRejectBody.rejectionReason).toBe('Not yet')
    })
})
