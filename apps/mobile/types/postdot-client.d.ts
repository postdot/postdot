// Mobile-side type contract for the shared client, phase 1 prototype.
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
// packages/core/src/model.ts. When the mobile app graduates from prototype,
// replace this file with generated client declarations.

export interface Project {
    readonly id: string
    readonly name: string
    readonly timeZone: string
}

export interface Channel {
    readonly id: string
    readonly name: string
    readonly state: 'active' | 'archived'
}

export type PublicationState =
    | 'draft'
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
    readonly state: PublicationState
    readonly scheduledAt: number | null
    readonly publishedAt: number | null
    readonly deliveryMode: 'manual' | 'automatic'
    readonly postTitle: string | null
    readonly sourceExcerpt: string | null
    readonly draftReviewState: 'compatible' | 'review_required'
    readonly errorMessage: string | null
    readonly mediaCount: number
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
    get(args?: {
        readonly query?: {
            readonly limit?: number
            readonly sort?: PublicationSort
            readonly cursor?: string
            readonly from?: number
            readonly to?: number
        }
    }): Promise<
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
    }
    readonly 'approval-requests': {
        get(): Promise<TreatyResult<{ readonly requests: readonly PublicationApprovalRequest[] }>>
    }
}

interface ProjectRoute {
    readonly channels: {
        get(): Promise<TreatyResult<{ readonly channels: readonly Channel[] }>>
        (args: { readonly channelId: string }): {
            readonly profile: {
                get(): Promise<TreatyResult<{ readonly active: { readonly profile: unknown } }>>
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

export interface PostdotClient {
    readonly api: {
        readonly projects: ProjectsRoute
    }
}

export declare function createPostdotClient(
    baseURL: string,
    options?: PostdotClientOptions
): PostdotClient
