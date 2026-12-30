import { treaty, type Treaty } from '@elysia/eden'
import type { PostdotApp } from '@postdot/api'
import type {
    AssistantBudgetsInput as AssistantBudgetsInputResponse,
    AssistantBudgetsResponse,
    AssistantUsageResponse,
    AuditEventResponse,
    PostCommentResponse,
    ProjectActivityEntryResponse,
    ChannelResponse,
    ChannelListItemResponse,
    ChannelProfileActivationResponse,
    ChannelProfileAssessmentResponse,
    ChannelProfilePresetResponse,
    ChannelProfilePresetsResponse,
    ChannelProfileShippedPresetResponse,
    ChannelProfileStateResponse,
    ChannelProfileUpgradeResponse,
    ChannelProfileVersionResponse,
    DuePublicationResponse,
    MediaAssetResponse,
    MediaAssetUsageResponse,
    MediaImportSourceResponse,
    MediaImportSourcesResponse,
    MediaDeletionResponse,
    MediaDeletionBatchResponse,
    MediaFinalizeResponse,
    MediaIntentResponse,
    MediaPendingResponse,
    MediaReferenceResponse,
    MediaRepresentationResponse,
    MediaReservationResponse,
    MediaUploadPolicyResponse,
    MediaUploadResponse,
    MediaUrlImportResponse,
    EmailAlertPreferenceResponse,
    NotificationContextResponse,
    NotificationInboxResponse,
    NotificationPreferenceResponse,
    NotificationResponse,
    PostResponse,
    PublicationEditorStateResponse,
    PublisherConnectionResponse,
    PublisherConnectionsResponse,
    ProjectResponse,
    ProjectListItemResponse,
    PublicationResponse,
    PublicationApprovalRequestResponse,
    PublicationSummaryResponse,
    PublicationSummaryPageResponse,
    PublicationListQuery as PublicationListQueryResponse,
    BlueskyAnalyticsCollectionResponse,
    DevtoAnalyticsCollectionResponse,
    MastodonAnalyticsCollectionResponse,
    PublicationCommentsResponse,
    ProviderAnalyticsObservationPage,
    ProviderAnalyticsObservation,
    ProjectCategoryResponse,
    ProjectTagResponse,
    WorkspaceClientResponse,
} from '@postdot/api'

type PostdotFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface PostdotClientOptions {
    readonly cookie?: string
    readonly headers?: ConstructorParameters<typeof Headers>[0]
    readonly token?: string
    readonly fetcher?: PostdotFetcher
    readonly parseDate?: boolean
    /** Native cookie transports can omit the platform's ambient cookie jar. */
    readonly credentials?: RequestInit['credentials']
    readonly redirect?: RequestInit['redirect']
}

export function createPostdotClient(
    baseURL: string,
    options: PostdotClientOptions = {}
): Treaty.Create<PostdotApp> {
    const headers = new Headers(options.headers)
    if (options.cookie !== undefined) headers.set('cookie', options.cookie)
    if (options.token !== undefined) headers.set('authorization', `Bearer ${options.token}`)

    return treaty<PostdotApp>(baseURL, {
        fetch: {
            credentials: options.credentials ?? 'same-origin',
            ...(options.redirect === undefined ? {} : { redirect: options.redirect }),
        },
        fetcher: options.fetcher as typeof fetch | undefined,
        parseDate: options.parseDate,
        headers,
    })
}

export type PostdotClient = ReturnType<typeof createPostdotClient>

type ProviderApplicationsRoute = PostdotClient['api']['settings']['provider-applications']
export type ProviderApplication = NonNullable<
    Awaited<ReturnType<ProviderApplicationsRoute['get']>>['data']
>['applications'][number]
export type ProviderApplicationProvider = ProviderApplication['providerId']
export type ProviderApplicationState = ProviderApplication['state']
export type ProviderApplicationOAuthMode = NonNullable<ProviderApplication['oauthMode']>
export type ProviderApplicationInput = Readonly<
    NonNullable<Parameters<ProviderApplicationsRoute['post']>[0]>
>
export type ProviderApplicationUpdateInput = Readonly<
    NonNullable<Parameters<ReturnType<ProviderApplicationsRoute>['patch']>[0]>
>
export type ProviderApplicationUsage = NonNullable<
    Awaited<ReturnType<ReturnType<ProviderApplicationsRoute>['usage']['get']>>['data']
>['usage']

type ProviderSetupRoute = PostdotClient['api']['settings']['provider-setup']
export type ProviderSetupChecklist = NonNullable<
    Awaited<ReturnType<ProviderSetupRoute['get']>>['data']
>
export type ProviderSetupRow = ProviderSetupChecklist['providers'][number]
export type ProviderSetupProvider = ProviderSetupRow['providerId']
export type ProviderSetupState = ProviderSetupRow['state']
export type ProviderSetupTest = NonNullable<
    Awaited<ReturnType<ReturnType<ProviderSetupRoute>['test']['post']>>['data']
>
export type ProviderSetupTestStep = ProviderSetupTest['step']
export type ProviderSetupTestCheck = ProviderSetupTest['checked']

export type UserApiKey = NonNullable<
    Awaited<ReturnType<PostdotClient['api']['api-keys']['get']>>['data']
>['keys'][number]
export type UserApiKeyCapability = Extract<UserApiKey['actionAccess'], string[]>[number]
/** A level of autonomy, with administration or not, or an exact list; neither gives `asks`. */
export type UserApiKeyRights = Pick<
    NonNullable<Parameters<PostdotClient['api']['api-keys']['post']>[0]>,
    'autonomy' | 'administration' | 'actionAccess'
>

export type ProjectOverview = NonNullable<
    Awaited<ReturnType<PostdotClient['api']['project-overviews']['get']>>['data']
>['projects'][number]
export type OnboardingChecklist = NonNullable<
    Awaited<ReturnType<PostdotClient['api']['onboarding-checklist']['get']>>['data']
>
export type OnboardingChecklistSteps = OnboardingChecklist['steps']

type AccessRoute = PostdotClient['api']['access']

export type InstanceSetupStatus = NonNullable<
    Awaited<ReturnType<PostdotClient['api']['instance']['status']['get']>>['data']
>
export type InstanceBootstrapResult = NonNullable<
    Awaited<ReturnType<PostdotClient['api']['instance']['bootstrap']['post']>>['data']
>
export type AccessSummary = NonNullable<Awaited<ReturnType<AccessRoute['get']>>['data']>
export type AccessInstanceStateRecord = AccessSummary['instance']
export type AccessInstanceState = AccessInstanceStateRecord['state']
export type AccessInstanceMembership = NonNullable<AccessSummary['membership']>
export type AccessInstanceRole = AccessInstanceMembership['role']
export type AccessInstanceMembershipState = AccessInstanceMembership['state']
export type AccessInstanceMembershipUpdate = NonNullable<
    Parameters<ReturnType<AccessRoute['members']>['patch']>[0]
>
export type CreatedAccessInvitation = NonNullable<
    Awaited<ReturnType<AccessRoute['invitations']['post']>>['data']
>
export type AccessInvitation = CreatedAccessInvitation['invitation']
export type AccessInvitationState = AccessInvitation['state']
type InvitationRoutes = PostdotApp['~Routes']['api']['access']['invitations']
type InvitationResult<ResponseSchema extends Record<number, unknown>> = Pick<
    Treaty.TreatyResponse<ResponseSchema>,
    'data' | 'error' | 'status'
>

/** Explicit paths keep the public token GET distinct from the invitation-id DELETE. */
export function createAccessInvitationClient(baseURL: string): {
    preview(token: string): Promise<InvitationResult<InvitationRoutes[':token']['get']['response']>>
    revoke(
        invitationId: string
    ): Promise<InvitationResult<InvitationRoutes[':invitationId']['delete']['response']>>
} {
    // A plain fetch: instantiating edenFetch over the whole app type exceeds the
    // compiler's depth limit (TS2589) as the route table grows.
    async function request<Result>(path: string, init: RequestInit): Promise<Result> {
        const response = await fetch(new URL(path, baseURL), {
            ...init,
            credentials: 'same-origin',
        })
        const text = await response.text()
        let value: unknown = text
        if (response.headers.get('content-type')?.includes('application/json')) {
            value = text === '' ? null : (JSON.parse(text) as unknown)
        }
        return (
            response.ok
                ? { data: value, error: null, status: response.status }
                : { data: null, error: { status: response.status, value }, status: response.status }
        ) as Result
    }
    return {
        preview(token: string) {
            return request(`/api/access/invitations/${encodeURIComponent(token)}`, {
                method: 'GET',
            })
        },
        revoke(invitationId: string) {
            return request(`/api/access/invitations/${encodeURIComponent(invitationId)}`, {
                method: 'DELETE',
                headers: { 'content-type': 'application/json' },
                body: '{}',
            })
        },
    }
}

export type AccessInvitationPreview = NonNullable<
    Awaited<ReturnType<ReturnType<typeof createAccessInvitationClient>['preview']>>['data']
>

type WorkspaceRoute = ReturnType<PostdotClient['api']['workspaces']>
type WorkspaceTeamRoute = ReturnType<WorkspaceRoute['teams']>

export type WorkspaceListResponse = NonNullable<
    Awaited<ReturnType<PostdotClient['api']['workspaces']['get']>>['data']
>
export type WorkspaceSummary = NonNullable<Awaited<ReturnType<WorkspaceRoute['get']>>['data']>
export type WorkspaceListItem = WorkspaceListResponse['workspaces'][number]
export type WorkspaceRole = WorkspaceListItem['role']
export type WorkspaceMember = WorkspaceSummary['members'][number]
export type WorkspaceTeam = WorkspaceSummary['teams'][number]
export type WorkspaceTeamMember = NonNullable<
    Awaited<ReturnType<WorkspaceTeamRoute['members']['get']>>['data']
>['members'][number]
export type WorkspaceInvitation = NonNullable<
    Awaited<ReturnType<WorkspaceRoute['invitations']['get']>>['data']
>['invitations'][number]
export type WorkspaceChannelsResponse = NonNullable<
    Awaited<ReturnType<WorkspaceRoute['channels']['get']>>['data']
>
export type WorkspaceChannel = WorkspaceChannelsResponse['channels'][number]
export type WorkspaceChannelConnectionState = WorkspaceChannel['connectionState']

type ProjectRoute = ReturnType<PostdotClient['api']['projects']>

type ChannelRoute = ReturnType<ProjectRoute['channels']>
type PublicationRoute = ReturnType<ProjectRoute['publications']>
type MediaListQuery = NonNullable<NonNullable<Parameters<ProjectRoute['media']['get']>[0]>['query']>
export type MediaListOptions = Readonly<MediaListQuery>
export type MediaListSort = NonNullable<MediaListQuery['sort']>
export type MediaListFamilyFilter = NonNullable<MediaListQuery['family']>
export type MediaListDateFilter = NonNullable<MediaListQuery['date']>
export type MediaListPage = NonNullable<Awaited<ReturnType<ProjectRoute['media']['get']>>['data']>
export type PublicationListSort = NonNullable<
    NonNullable<NonNullable<Parameters<ProjectRoute['publications']['get']>[0]>['query']>['sort']
>
export type RecoveryState = NonNullable<
    Awaited<ReturnType<PostdotClient['api']['settings']['recovery']['get']>>['data']
>
export type LinkedInConnectionDestination = Readonly<
    NonNullable<
        NonNullable<
            Parameters<ChannelRoute['publisher']['linkedin']['connect']['post']>[0]
        >['destination']
    >
>
export type FacebookPageChoices = NonNullable<
    Awaited<ReturnType<ChannelRoute['publisher']['facebook']['pages']['get']>>['data']
>
export type ChannelCreationProfile = NonNullable<
    NonNullable<Parameters<ProjectRoute['channels']['post']>[0]>['profile']
>
/** A built-in platform a channel published by hand can take (GH #146). */
export type ChannelPlatformProfile = NonNullable<
    NonNullable<Parameters<ChannelRoute['profile']['upgrade']['post']>[0]>['profile']
>
export type CustomChannelProfileInput = Readonly<
    Extract<ChannelCreationProfile, { origin: 'custom' }>
>
/** Locally materialized templates always include the server-derived fingerprints. */
export type RuntimeChannelProfile = CustomChannelProfileInput &
    Required<Pick<CustomChannelProfileInput, 'profileHash' | 'schemaHash'>>
export type CustomHttpAuthentication = Readonly<
    NonNullable<
        Parameters<ChannelRoute['publisher']['custom-http']['connect']['post']>[0]
    >['authentication']
>
export type DraftProfileAdoptionInput = NonNullable<
    Parameters<PublicationRoute['draft']['adopt-profile']['post']>[0]
>
export type PublicationComposerDraftResponse = NonNullable<
    NonNullable<
        Awaited<ReturnType<ProjectRoute['publication-composer-draft']['get']>>['data']
    >['draft']
>

type RequestBody<Method extends (...args: never[]) => unknown> = NonNullable<Parameters<Method>[0]>
type RequestQuery<Method extends (...args: never[]) => unknown> = NonNullable<
    RequestBody<Method> extends { query?: infer Query } ? Query : never
>
type ReadonlyInput<Value> = Value extends unknown[] ? Readonly<Value> : Value
type ReadonlyRequest<Body> = { readonly [Key in keyof Body]: ReadonlyInput<Body[Key]> }

/** Schema-owned bodies and query subsets accepted by the web's convenience methods. */
export type WebApiRequests = {
    movePublication: RequestBody<PublicationRoute['move']['post']>
    confirmPublicationDestination: Readonly<
        RequestBody<PublicationRoute['confirm-destination']['post']>
    >
    sendPublicationReply: RequestBody<PublicationRoute['comments']['replies']['post']>
    savePublicationFirstComment: Readonly<RequestBody<PublicationRoute['first-comment']['put']>>
    cancelPublicationFirstComment: Readonly<
        RequestBody<PublicationRoute['first-comment']['cancel']['post']>
    >
    updateUserApiKey: ReadonlyRequest<
        RequestBody<ReturnType<PostdotClient['api']['api-keys']>['patch']>
    >
    reserveMediaUpload: RequestBody<ProjectRoute['media']['uploads']['post']>
    createIdea: RequestBody<ProjectRoute['ideas']['post']>
    selectFacebookPage: RequestBody<ChannelRoute['publisher']['facebook']['select']['post']>
    connectDiscordPublisher: RequestBody<ChannelRoute['publisher']['discord']['connect']['post']>
    connectSlackPublisher: RequestBody<ChannelRoute['publisher']['slack']['connect']['post']>
    connectRedditPublisher: RequestBody<ChannelRoute['publisher']['reddit']['connect']['post']>
    connectMediumPublisher: RequestBody<ChannelRoute['publisher']['medium']['connect']['post']>
    connectMatrixPublisher: RequestBody<ChannelRoute['publisher']['matrix']['connect']['post']>
    connectDiscoursePublisher: RequestBody<
        ChannelRoute['publisher']['discourse']['connect']['post']
    >
    connectPinterestPublisher: RequestBody<
        ChannelRoute['publisher']['pinterest']['connect']['post']
    >
    connectMicropubPublisher: RequestBody<ChannelRoute['publisher']['micropub']['connect']['post']>
    connectTelegramPublisher: RequestBody<ChannelRoute['publisher']['telegram']['connect']['post']>
    connectPixelfedPublisher: RequestBody<ChannelRoute['publisher']['pixelfed']['connect']['post']>
    connectThreadsPublisher: RequestBody<ChannelRoute['publisher']['threads']['connect']['post']>
    connectLemmyPublisher: RequestBody<ChannelRoute['publisher']['lemmy']['connect']['post']>
    connectNostrPublisher: RequestBody<ChannelRoute['publisher']['nostr']['connect']['post']>
    connectCustomHttpPublisher: RequestBody<
        ChannelRoute['publisher']['custom-http']['connect']['post']
    >
    savePostSource: RequestBody<ReturnType<ProjectRoute['posts']>['patch']>
    savePostComposition: RequestBody<ReturnType<ProjectRoute['posts']>['composition']['put']>
    addPostPendingQuote: RequestBody<ReturnType<ProjectRoute['posts']>['pending-quotes']['post']>
    addPostDestinations: RequestBody<ReturnType<ProjectRoute['posts']>['destinations']['post']>
    createPost: Omit<RequestBody<ProjectRoute['posts']['post']>, 'title'> & {
        title?: NonNullable<RequestBody<ProjectRoute['posts']['post']>['title']>
    }
    approvePublicationApprovalRequest: Readonly<
        RequestBody<PublicationRoute['approval-request']['approve']['post']>
    >
    createPublicationReviewLink: Readonly<RequestBody<PublicationRoute['review-links']['post']>>
    createProjectShareLink: Readonly<RequestBody<ProjectRoute['share-links']['post']>>
    createClientShareLink: Readonly<
        RequestBody<ReturnType<WorkspaceRoute['clients']>['share-links']['post']>
    >
    savePublicationDraft: RequestBody<PublicationRoute['draft']['patch']>
    resolvePlatformAction: RequestBody<PublicationRoute['platform-review']['post']>
    reconcileAmbiguousPublication: RequestBody<PublicationRoute['reconcile']['post']>
    setPublicationRecurrence: RequestBody<PublicationRoute['recurrence']['put']>
    listCategories: Pick<RequestQuery<PostdotClient['api']['categories']['get']>, 'includeArchived'>
    listProjectTags: Pick<RequestQuery<ProjectRoute['tags']['get']>, 'includeArchived'>
    listPublicationTags: Pick<RequestQuery<PublicationRoute['tags']['get']>, 'includeArchived'>
    listProjectInboxComments: Readonly<RequestQuery<ProjectRoute['inbox']['get']>>
    getProjectAnalytics: Readonly<RequestQuery<ProjectRoute['analytics']['get']>>
    getProjectEngagement: Readonly<RequestQuery<ProjectRoute['analytics']['engagement']['get']>>
    getWorkspaceAnalytics: Readonly<RequestQuery<WorkspaceRoute['analytics']['get']>>
    listProjectTopPublications: Readonly<
        RequestQuery<ProjectRoute['analytics']['top-publications']['get']>
    >
    getChannelBestTimeMatrix: Readonly<RequestQuery<ChannelRoute['best-time']['matrix']['get']>>
    listBlueskyProviderAnalytics: Pick<
        RequestQuery<ProjectRoute['analytics']['provider']['bluesky']['get']>,
        | 'from'
        | 'to'
        | 'limit'
        | 'providerSubjectId'
        | 'postdotEntityId'
        | 'subjectType'
        | 'postdotEntityType'
        | 'metricName'
        | 'cursor'
    >
    listMastodonProviderAnalytics: Readonly<
        RequestQuery<ProjectRoute['analytics']['provider']['mastodon']['get']>
    >
    listDailydevProviderAnalytics: Pick<
        RequestQuery<ProjectRoute['analytics']['provider']['dailydev']['get']>,
        | 'from'
        | 'to'
        | 'limit'
        | 'providerSubjectId'
        | 'postdotEntityId'
        | 'subjectType'
        | 'postdotEntityType'
        | 'metricName'
        | 'cursor'
    >
    listDevtoProviderAnalytics: Pick<
        RequestQuery<ProjectRoute['analytics']['provider']['devto']['get']>,
        | 'from'
        | 'to'
        | 'limit'
        | 'providerSubjectId'
        | 'postdotEntityId'
        | 'subjectType'
        | 'postdotEntityType'
        | 'metricName'
        | 'cursor'
    >
    listFacebookProviderAnalytics: Readonly<
        RequestQuery<ProjectRoute['analytics']['provider']['facebook']['get']>
    >
    listInstagramProviderAnalytics: Readonly<
        RequestQuery<ProjectRoute['analytics']['provider']['instagram']['get']>
    >
    listXProviderAnalytics: Readonly<
        RequestQuery<ProjectRoute['analytics']['provider']['x']['get']>
    >
    listLinkedInProviderAnalytics: Readonly<
        RequestQuery<ProjectRoute['analytics']['provider']['linkedin']['get']>
    >
    listNotifications: Pick<
        RequestQuery<ProjectRoute['notifications']['get']>,
        'before' | 'limit' | 'view'
    >
    listUserNotifications: Pick<
        RequestQuery<PostdotClient['api']['notifications']['get']>,
        'before' | 'limit' | 'view'
    >
    listPublications: Omit<
        Pick<
            RequestQuery<ProjectRoute['publications']['get']>,
            | 'tagIds'
            | 'channelId'
            | 'postId'
            | 'campaignId'
            | 'assignee'
            | 'cursor'
            | 'limit'
            | 'sort'
            | 'state'
            | 'from'
            | 'to'
            | 'includeSummary'
        >,
        'tagIds'
    > & {
        tagIds?: readonly string[]
    }
}

export type ProjectMember = NonNullable<
    Awaited<ReturnType<ProjectRoute['members']['get']>>['data']
>['members'][number]
export type ProjectInvitation = NonNullable<
    Awaited<ReturnType<ProjectRoute['invitations']['get']>>['data']
>['invitations'][number]
export type ProjectMemberRole = ProjectMember['role']
export type ProjectInvitationStatus = ProjectInvitation['status']

export type ProjectUserGrant = NonNullable<
    Awaited<ReturnType<ProjectRoute['user-grants']['get']>>['data']
>['grants'][number]
export type ProjectTeamGrant = NonNullable<
    Awaited<ReturnType<ProjectRoute['team-grants']['get']>>['data']
>['grants'][number]

export type Project = ProjectResponse
export type ProjectListItem = ProjectListItemResponse
export type ProjectCategory = ProjectCategoryResponse
export type ProjectTag = ProjectTagResponse
export type WorkspaceClient = WorkspaceClientResponse
export type ChannelListItem = ChannelListItemResponse
export type Channel = ChannelResponse
export type ChannelProfileVersion = ChannelProfileVersionResponse
export type ChannelProfilePreset = ChannelProfilePresetResponse
export type ChannelProfilePresets = ChannelProfilePresetsResponse
export type ChannelProfileShippedPreset = ChannelProfileShippedPresetResponse
export type ChannelProfileState = ChannelProfileStateResponse
export type ChannelProfileAssessment = ChannelProfileAssessmentResponse
export type ChannelProfileActivation = ChannelProfileActivationResponse
export type ChannelProfileUpgrade = ChannelProfileUpgradeResponse
export type Post = PostResponse
export type Publication = PublicationResponse
export type PublicationApprovalRequest = PublicationApprovalRequestResponse
export type DuePublication = DuePublicationResponse
export type MediaAsset = MediaAssetResponse
export type MediaAssetUsage = MediaAssetUsageResponse
export type MediaImportSource = MediaImportSourceResponse
export type MediaImportSources = MediaImportSourcesResponse
export type MediaRepresentation = MediaRepresentationResponse
export type MediaIntent = MediaIntentResponse
export type MediaReference = MediaReferenceResponse
export type MediaReservation = MediaReservationResponse
export type MediaUploadPolicy = MediaUploadPolicyResponse
export type MediaUpload = MediaUploadResponse
export type MediaUrlImport = MediaUrlImportResponse
export type MediaPending = MediaPendingResponse
export type MediaFinalize = MediaFinalizeResponse
export type MediaDeletion = MediaDeletionResponse
export type MediaDeletionBatch = MediaDeletionBatchResponse
export type AssistantUsage = AssistantUsageResponse
export type AssistantBudgets = AssistantBudgetsResponse
export type AssistantBudgetsInput = AssistantBudgetsInputResponse
export type PublicationEditorState = PublicationEditorStateResponse
export type PublicationSummary = PublicationSummaryResponse
export type PublicationSummaryPage = PublicationSummaryPageResponse
export type PublicationListQuery = PublicationListQueryResponse
export type AuditEvent = AuditEventResponse
export type PostComment = PostCommentResponse
export type ProjectActivityEntry = ProjectActivityEntryResponse
export type PublisherConnection = PublisherConnectionResponse
export type PublisherConnections = PublisherConnectionsResponse
export type NotificationContext = NotificationContextResponse
export type Notification = NotificationResponse
export type NotificationInbox = NotificationInboxResponse
export type NotificationPreference = NotificationPreferenceResponse
export type ProviderAnalyticsPage = ProviderAnalyticsObservationPage
export type ProviderAnalyticsItem = ProviderAnalyticsObservation
export type BlueskyAnalyticsCollection = BlueskyAnalyticsCollectionResponse
export type DevtoAnalyticsCollection = DevtoAnalyticsCollectionResponse
export type MastodonAnalyticsCollection = MastodonAnalyticsCollectionResponse

export type EmailAlertPreference = EmailAlertPreferenceResponse

export type { EmailSettingsResponse as EmailSettings, EmailSettingsInput } from '@postdot/api'

export type { SearchResponse } from '@postdot/api'

export type { PublicationCommentsResponse }

export type { PublicationRepliesResponse } from '@postdot/api'

export type { PublicationFirstCommentResponse, PublicationFirstCommentItem } from '@postdot/api'

export type {
    CreatedWebhookSubscriptionResponse,
    RotatedWebhookSecretResponse,
    WebhookDeliveryResponse,
    WebhookSubscriptionResponse,
} from '@postdot/api'

/** The publication CSV export contract, as the route declares it. */
type PublicationCsvExportRoute = ProjectRoute['publications']['export.csv']

/** The filters the publication CSV export accepts. */
export type PublicationCsvExportQuery = Readonly<
    NonNullable<NonNullable<Parameters<PublicationCsvExportRoute['get']>[0]>['query']>
>
export type PublicationCsvExportStatus = NonNullable<PublicationCsvExportQuery['status']>

/** One downloaded spreadsheet document and the filename the server named it. */
export interface CsvDownload {
    /** The document exactly as the server sent it. */
    readonly csv: string
    /** The filename from `Content-Disposition`. */
    readonly filename: string
}

/**
 * A CSV download, shaped like a Treaty response so `result()`-style callers can
 * read the refusal body with the same code they use for other routes.
 */
export interface CsvDownloadResponse {
    readonly data: CsvDownload | null
    readonly error: unknown
    readonly status: number
    readonly response: Response | undefined
}

/** The filename the server proposed, with a stable fallback. */
function csvFilename(response: Response | undefined): string {
    const disposition = response?.headers.get('content-disposition') ?? ''
    return /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'postdot.csv'
}

/**
 * Turn a route response into a document, keeping a refusal readable.
 *
 * A `text/csv` body arrives as text, so no re-read of the consumed stream is
 * needed and the caller still gets the response to inspect.
 */
async function readCsvDownload(
    request: Promise<{
        readonly data: string | null
        readonly error: unknown
        readonly response?: Response
        readonly status: number
    }>
): Promise<CsvDownloadResponse> {
    const result = await request
    const response = result.response
    if (result.error !== null && result.error !== undefined) {
        return { data: null, error: result.error, status: result.status, response }
    }
    if (result.data === null || response === undefined) {
        return { data: null, error: null, status: result.status, response }
    }
    return {
        data: { csv: result.data, filename: csvFilename(response) },
        error: null,
        status: result.status,
        response,
    }
}

/**
 * Download the publications of one project as a spreadsheet-ready CSV file.
 *
 * The export includes every stored publication state, so failed and ambiguous
 * work stays visible. Timestamps are ISO 8601 in UTC, and a cell a spreadsheet
 * could read as a formula is delivered as plain text.
 */
export async function exportProjectPublicationsCsv(
    client: PostdotClient,
    projectId: string,
    query: PublicationCsvExportQuery = {}
): Promise<CsvDownloadResponse> {
    return await readCsvDownload(
        client.api.projects({ projectId }).publications['export.csv'].get({ query })
    )
}

type PerformanceCsvExportRoute = ProjectRoute['analytics']['export.csv']

/** The filters the performance CSV export accepts. */
export type PerformanceCsvExportQuery = Readonly<
    NonNullable<NonNullable<Parameters<PerformanceCsvExportRoute['get']>[0]>['query']>
>

/** Download the collected engagement numbers of one project, one row per metric. */
export async function exportProjectPerformanceCsv(
    client: PostdotClient,
    projectId: string,
    query: PerformanceCsvExportQuery = {},
    signal?: AbortSignal
): Promise<CsvDownloadResponse> {
    return await readCsvDownload(
        client.api
            .projects({ projectId })
            .analytics['export.csv'].get({ query, ...(signal ? { fetch: { signal } } : {}) })
    )
}

/**
 * Download the canonical Bulk CSV import template for one project.
 *
 * The file carries the headers the import reads and one example row naming an
 * active channel, so it can be edited and imported without changes.
 */
export async function downloadPostImportTemplateCsv(
    client: PostdotClient,
    projectId: string
): Promise<CsvDownloadResponse> {
    return await readCsvDownload(
        client.api.projects({ projectId }).posts.import['template.csv'].get()
    )
}
