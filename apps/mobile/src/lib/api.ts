import {
    createPostdotClient,
    type Channel,
    type PostdotClient,
    type Project,
    type PublicationApprovalRequest,
    type PublicationSummary,
} from '@postdot/client'

export type MobileCredentials =
    | { readonly kind: 'cookie'; readonly cookie: string }
    | { readonly kind: 'apiKey'; readonly token: string }

export class MobileApiError extends Error {
    readonly status: number
    readonly code: string

    constructor(status: number, code: string, message: string) {
        super(message)
        this.name = 'MobileApiError'
        this.status = status
        this.code = code
    }
}

type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

interface TreatyLikeResult<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

export function unwrap<T>(result: TreatyLikeResult<T>): T {
    if (result.error !== null) throw parseApiError(result.status, result.error)
    if (result.data === null) throw new MobileApiError(result.status, 'empty_response', '')
    return result.data
}

export function parseApiError(status: number, value: unknown): MobileApiError {
    const envelope =
        typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
    const payload =
        envelope?.value !== null && typeof envelope?.value === 'object'
            ? (envelope.value as Record<string, unknown>)
            : envelope
    const details =
        payload?.error !== null && typeof payload?.error === 'object'
            ? (payload.error as Record<string, unknown>)
            : payload
    return new MobileApiError(
        status,
        typeof details?.code === 'string' ? details.code : 'request_failed',
        typeof details?.message === 'string' ? details.message : ''
    )
}

function authHeaders(credentials: MobileCredentials): Record<string, string> {
    return credentials.kind === 'cookie'
        ? { cookie: credentials.cookie }
        : { authorization: `Bearer ${credentials.token}` }
}

/**
 * The shared typed client with explicit native transports: no ambient cookie
 * jar, redirects are errors, and the session cookie or API key travels in a
 * header. This is the same pattern packages/client proves in its native
 * session tests.
 */
export function createMobileClient(
    serverUrl: string,
    credentials: MobileCredentials
): PostdotClient {
    return createPostdotClient(serverUrl, {
        credentials: 'omit',
        redirect: 'error',
        cookie: credentials.kind === 'cookie' ? credentials.cookie : undefined,
        token: credentials.kind === 'apiKey' ? credentials.token : undefined,
    })
}

export interface ServerCheckOk {
    readonly ok: true
    readonly version: string | null
    readonly revision: string | null
}

export interface ServerCheckFailed {
    readonly ok: false
    readonly reason: 'unreachable' | 'not_postdot'
}

export async function checkServer(
    serverUrl: string,
    fetcher: Fetcher = fetch
): Promise<ServerCheckOk | ServerCheckFailed> {
    let response: Response
    try {
        response = await fetcher(`${serverUrl}/api/version`, {
            method: 'GET',
            credentials: 'omit',
            redirect: 'error',
        })
    } catch {
        return { ok: false, reason: 'unreachable' }
    }
    if (!response.ok) return { ok: false, reason: 'not_postdot' }
    try {
        const body = (await response.json()) as { version?: unknown; revision?: unknown }
        if (typeof body.version !== 'string' && body.version !== null) {
            return { ok: false, reason: 'not_postdot' }
        }
        return {
            ok: true,
            version: typeof body.version === 'string' ? body.version : null,
            revision: typeof body.revision === 'string' ? body.revision : null,
        }
    } catch {
        return { ok: false, reason: 'not_postdot' }
    }
}

interface HeaderLike {
    get(name: string): string | null
    getSetCookie?: () => string[]
}

/** Read the Better Auth session cookie pair from a sign-in response, when exposed. */
export function extractSessionCookie(headers: HeaderLike): string | null {
    const candidates: string[] = []
    if (typeof headers.getSetCookie === 'function') candidates.push(...headers.getSetCookie())
    const combined = headers.get('set-cookie')
    if (combined !== null) candidates.push(combined)
    for (const candidate of candidates) {
        for (const part of candidate.split(/,(?=\s*[^;,=]+=)/)) {
            const pair = part.split(';', 1)[0]?.trim() ?? ''
            const name = pair.split('=', 1)[0] ?? ''
            if (name.endsWith('.session_token') && pair.length > name.length + 1) return pair
        }
    }
    return null
}

export interface EmailSignInResult {
    readonly cookie: string
    readonly email: string
}

export async function signInWithEmail(
    serverUrl: string,
    email: string,
    password: string,
    fetcher: Fetcher = fetch
): Promise<EmailSignInResult> {
    let response: Response
    try {
        response = await fetcher(`${serverUrl}/api/auth/sign-in/email`, {
            method: 'POST',
            credentials: 'omit',
            redirect: 'error',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: email.trim(), password }),
        })
    } catch {
        throw new MobileApiError(0, 'network_error', '')
    }
    if (!response.ok) {
        throw parseApiError(response.status, await response.json().catch(() => null))
    }
    const body = (await response.json().catch(() => null)) as {
        user?: { email?: unknown }
    } | null
    const cookie = extractSessionCookie(response.headers)
    if (cookie === null) throw new MobileApiError(200, 'cookie_unavailable', '')
    return {
        cookie,
        email: typeof body?.user?.email === 'string' ? body.user.email : email.trim(),
    }
}

export async function fetchSessionUser(
    serverUrl: string,
    cookie: string,
    fetcher: Fetcher = fetch
): Promise<{ readonly email: string } | null> {
    try {
        const response = await fetcher(`${serverUrl}/api/auth/get-session`, {
            method: 'GET',
            credentials: 'omit',
            redirect: 'error',
            headers: { cookie },
        })
        if (!response.ok) return null
        const body = (await response.json().catch(() => null)) as {
            user?: { email?: unknown }
        } | null
        return typeof body?.user?.email === 'string' ? { email: body.user.email } : null
    } catch {
        return null
    }
}

export async function signOut(
    serverUrl: string,
    credentials: MobileCredentials,
    fetcher: Fetcher = fetch
): Promise<void> {
    try {
        await fetcher(`${serverUrl}/api/auth/sign-out`, {
            method: 'POST',
            credentials: 'omit',
            redirect: 'error',
            headers: { ...authHeaders(credentials), 'content-type': 'application/json' },
            body: JSON.stringify({}),
        })
    } catch {
        // The local credential is dropped either way by the caller.
    }
}

export async function listProjects(client: PostdotClient): Promise<readonly Project[]> {
    return unwrap(await client.api.projects.get()).projects
}

export async function listChannels(
    client: PostdotClient,
    projectId: string
): Promise<readonly Channel[]> {
    return unwrap(await client.api.projects({ projectId }).channels.get()).channels
}

export async function listPublications(
    client: PostdotClient,
    projectId: string,
    limit = 100
): Promise<readonly PublicationSummary[]> {
    return unwrap(
        await client.api
            .projects({ projectId })
            .publications.get({ query: { limit, sort: 'queue' } })
    ).publications
}

export async function listApprovalRequests(
    client: PostdotClient,
    projectId: string
): Promise<readonly PublicationApprovalRequest[]> {
    return unwrap(await client.api.projects({ projectId }).publications['approval-requests'].get())
        .requests
}

export async function approveRequest(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    input: {
        readonly scheduledAt?: number
        readonly publishNow?: boolean
        readonly cadenceConfirmation?: string
    }
): Promise<unknown> {
    return unwrap(
        await client.api
            .projects({ projectId })
            .publications({ publicationId })
            ['approval-request'].approve.post(input)
    )
}

export async function rejectRequest(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    rejectionReason?: string
): Promise<unknown> {
    const note = rejectionReason?.trim()
    return unwrap(
        await client.api
            .projects({ projectId })
            .publications({ publicationId })
            ['approval-request'].reject.post(
                note !== undefined && note.length > 0 ? { rejectionReason: note } : {}
            )
    )
}

export interface CreateMobilePostInput {
    readonly title?: string
    readonly text: string
    readonly channelIds: readonly string[]
    readonly deliveryMode: 'manual' | 'automatic'
    readonly scheduledAt?: number | null
    readonly mediaAssetIds?: readonly string[]
}

export async function createPost(
    client: PostdotClient,
    projectId: string,
    input: CreateMobilePostInput
) {
    const title = input.title?.trim()
    return unwrap(
        await client.api.projects({ projectId }).posts.post({
            ...(title !== undefined && title.length > 0 ? { title } : {}),
            sourceContent: {
                body: { text: input.text, format: 'plain_text' as const },
                media: (input.mediaAssetIds ?? []).map(assetId => ({ assetId })),
            },
            publications: input.channelIds.map(channelId => ({
                channelId,
                deliveryMode: input.deliveryMode,
                scheduledAt: input.scheduledAt ?? null,
            })),
        })
    )
}

export interface PickedMediaFile {
    readonly uri: string
    readonly fileName: string
    readonly mimeType?: string | null
}

/** Reserve, upload and finalize one picked photo. Returns the stored asset id. */
export async function uploadPickedMedia(
    serverUrl: string,
    client: PostdotClient,
    credentials: MobileCredentials,
    projectId: string,
    file: PickedMediaFile,
    fetcher: Fetcher = fetch
): Promise<string> {
    const reservation = unwrap(
        await client.api.projects({ projectId }).media.uploads.post({
            originalFilename: file.fileName,
            ...(file.mimeType ? { contentType: file.mimeType } : {}),
        })
    )
    const intentId = reservation.upload.intentId
    const blob = await (await fetcher(file.uri)).blob()
    const uploaded = await fetcher(
        `${serverUrl}/api/projects/${encodeURIComponent(projectId)}/media/uploads/${encodeURIComponent(intentId)}`,
        {
            method: 'PUT',
            credentials: 'omit',
            redirect: 'error',
            headers: {
                ...authHeaders(credentials),
                'content-type': file.mimeType ?? blob.type ?? 'application/octet-stream',
            },
            body: blob,
        }
    )
    if (!uploaded.ok) {
        throw parseApiError(uploaded.status, await uploaded.json().catch(() => null))
    }
    const finalized = unwrap(
        await client.api.projects({ projectId }).media.uploads({ intentId }).finalize.post()
    )
    return finalized.media.asset.id
}
