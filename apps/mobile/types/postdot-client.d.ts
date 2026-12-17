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
}

export interface Channel {
    readonly id: string
    readonly name: string
    readonly state: 'active' | 'archived'
    readonly profileId: string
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
    readonly errorMessage: string | null
    readonly mediaCount: number
    readonly mediaAssetIds: readonly string[]
    readonly externalUrl: string | null
}

/**
 * The editor fields the publication sheet reads: the channel version text
 * (working draft content, or the selected target once the publication is
 * locked), the post source it came from, and the channel profile definition
 * (kept opaque here; the sheet reads its field bindings structurally, like
 * `getChannelProfile` in the app).
 */
export interface PublicationEditorState {
    readonly publication: {
        readonly id: string
        readonly state: PublicationState
        readonly deliveryMode: 'manual' | 'automatic'
        readonly scheduledAt: number | null
        readonly publishedAt: number | null
        readonly externalUrl: string | null
        readonly errorMessage: string | null
    }
    readonly post: {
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
    readonly draft: { readonly content: Readonly<Record<string, unknown>> }
    readonly selectedTarget: { readonly content: Readonly<Record<string, unknown>> } | null
}

export interface PublicationApprovalRequest {
    readonly id: string
    readonly publicationId: string
    readonly proposedScheduledAt: number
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
    readonly cadenceConfirmation?: string
    readonly title?: string
    readonly sourceContent: {
        readonly body: { readonly text: string; readonly format: 'plain_text' }
        readonly media: { readonly assetId: string }[]
    }
    readonly publications: {
        readonly channelId: string
        readonly deliveryMode: 'manual' | 'automatic'
        readonly scheduledAt: number | null
    }[]
}

interface ProjectPublicationsRoute {
    get(
        args?: {
            readonly query?: {
                readonly limit?: number
                readonly sort?: PublicationSort
                readonly cursor?: string
                readonly from?: number
                readonly to?: number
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
        readonly publish: {
            post(body: PublishManualBody): Promise<TreatyResult<unknown>>
            readonly undo: {
                post(): Promise<TreatyResult<unknown>>
            }
        }
        readonly retry: {
            post(body: RetryPublicationBody): Promise<TreatyResult<unknown>>
        }
    }
    readonly schedule: {
        patch(body: ReschedulePublicationsBody): Promise<TreatyResult<unknown>>
    }
    readonly cancel: {
        patch(body: CancelPublicationsBody): Promise<TreatyResult<unknown>>
    }
    readonly 'approval-requests': {
        get(
            args?: ReadOptions
        ): Promise<TreatyResult<{ readonly requests: readonly PublicationApprovalRequest[] }>>
    }
}

interface ProjectRoute {
    readonly channels: {
        get(args?: ReadOptions): Promise<TreatyResult<{ readonly channels: readonly Channel[] }>>
        (args: { readonly channelId: string }): {
            readonly profile: {
                get(
                    args?: ReadOptions
                ): Promise<TreatyResult<{ readonly active: { readonly profile: unknown } }>>
            }
        }
    }
    readonly publications: ProjectPublicationsRoute
    readonly posts: {
        post(body: CreatePostBody): Promise<TreatyResult<unknown>>
    }
    readonly media: {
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

export interface PostdotClient {
    readonly api: {
        readonly projects: ProjectsRoute
        readonly user: {
            readonly 'push-devices': PushDevicesRoute
        }
    }
}

export declare function createPostdotClient(
    baseURL: string,
    options?: PostdotClientOptions
): PostdotClient
