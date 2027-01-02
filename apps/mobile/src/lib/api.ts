import {
    createPostdotClient,
    type Channel,
    type NotificationInbox,
    type PublisherConnection,
    type MediaListOptions,
    type MediaListPage,
    type MediaReference,
    type PostdotClient,
    type PublicationFirstComment,
    type Project,
    type ProjectChannelSet,
    type ProjectSignature,
    type ProjectTag,
    type PublicationApprovalRequest,
    type PublicationEditorState,
    type PublicationSummary,
    type SavePostCompositionBody,
    type SourcePost,
    type ProjectAnalytics,
    type ProjectEngagement,
    type BestTimeResponse,
    type ProviderAnalyticsPage,
    type WorkspaceAnalytics,
    type ProjectInboxComment,
    type ProjectInboxPage,
    type SendPublicationReplyBody,
    type PostComment,
    type ProjectMemberSummary,
} from '@postdot/client'
import { publishedLinkDecision, type PublishedLinkDecision } from '@postdot/core'
import type { GifProviderAttribution, GifReference } from '@postdot/core'
import type { AssistantPickerConnection } from '@postdot/core/assistant-models'

import type {
    SharedConversation,
    SharedConversationListItem,
    SharedMessage,
    SharedTurnStatus,
} from './assistant'
import type { SharedScopeBody } from './conversation-scope'
import type { ProjectIdea } from './ideas'
import {
    base64ToBytes,
    bytesToBase64,
    imageFormatFor,
    stripImageMetadataBytes,
    type StrippableImageFormat,
} from './media-metadata'
import { noteWrite } from './query-cache'
import { reachability } from './reachability'
import type { SearchPerson, SearchResultItem } from './search'
import type { ProjectPostPolicy, TrashedPost } from './trash'
import type { ServerEmojiSet, SuggestedAccount } from './word-suggestions'

/**
 * One pending approval request as the list endpoint sends it: the request
 * row plus who it belongs to. `requestedByCaller` marks the caller's own
 * request or their agent's; `canDecide` is the server's answer to whether this
 * caller may decide it at all.
 */
export type PendingApprovalRequest = PublicationApprovalRequest & {
    readonly requestedByName?: string
    readonly requestedByCaller?: boolean
    readonly canDecide?: boolean
}

export type MobileCredentials =
    | { readonly kind: 'cookie'; readonly cookie: string }
    | { readonly kind: 'apiKey'; readonly token: string }

export class MobileApiError extends Error {
    readonly status: number
    readonly code: string
    /** What has to be settled first, when the server names it. */
    readonly blockers: readonly string[]
    /** What the server's disk needed and has, when that is why it refused. */
    readonly disk: { readonly neededBytes: number; readonly freeBytes: number } | null

    constructor(
        status: number,
        code: string,
        message: string,
        blockers: readonly string[] = [],
        disk: MobileApiError['disk'] = null
    ) {
        super(message)
        this.name = 'MobileApiError'
        this.status = status
        this.code = code
        this.blockers = blockers
        this.disk = disk
    }
}

export interface CadenceWarning {
    readonly channelId: string
    readonly rule: 'daily_max' | 'weekly_max'
    readonly period: string
    readonly maximum: number
    readonly count: number
}

/**
 * A cadence conflict (409 `cadence_conflict`). Like the web
 * `withCadenceConfirmation` flow, the caller shows the warnings, asks the
 * person to confirm, then retries the same write with `confirmation`.
 */
export class CadenceConflictError extends MobileApiError {
    readonly confirmation: string
    readonly warnings: readonly CadenceWarning[]

    constructor(
        status: number,
        message: string,
        confirmation: string,
        warnings: readonly CadenceWarning[]
    ) {
        super(status, 'cadence_conflict', message)
        this.name = 'CadenceConflictError'
        this.confirmation = confirmation
        this.warnings = warnings
    }
}

export function isCadenceConflict(error: unknown): error is CadenceConflictError {
    return error instanceof CadenceConflictError
}

/**
 * A 401 from the server: the stored secret no longer authenticates.
 * Callers clear the stored secret and return to sign-in instead of
 * showing a generic load failure.
 */
export class AuthenticationError extends MobileApiError {
    constructor(status: number, message: string) {
        super(status, 'authentication_required', message)
        this.name = 'AuthenticationError'
    }
}

export function isAuthenticationError(error: unknown): boolean {
    return (
        error instanceof AuthenticationError ||
        (error instanceof MobileApiError && error.status === 401)
    )
}

export function isTimeoutError(error: unknown): boolean {
    return error instanceof MobileApiError && error.code === 'timeout'
}

/**
 * Nobody answered: no network, a deadline passed, or a proxy in front of a
 * server that is down. The client reports a broken connection as a 503 of its
 * own, so that status is not the server refusing.
 */
export function isUnanswered(error: unknown): boolean {
    return !(error instanceof MobileApiError) || [0, 502, 503, 504].includes(error.status)
}

/**
 * The server refused to let the request's author decide it
 * (`self_approval_forbidden`, 403). The person needs a different approver,
 * not a retry, so callers say so instead of a generic failure.
 */
export function isSelfApprovalForbidden(error: unknown): boolean {
    return (
        error instanceof MobileApiError &&
        error.status === 403 &&
        error.code === 'self_approval_forbidden'
    )
}

/**
 * A 403 saying this API key lacks the capability the route needs
 * (`insufficient_api_key_permissions`). Distinct from a project-role 403:
 * the fix is a key with the missing access, not a role change.
 */
export function isInsufficientApiKeyError(error: unknown): boolean {
    return (
        error instanceof MobileApiError &&
        error.status === 403 &&
        error.code === 'insufficient_api_key_permissions'
    )
}

/**
 * What the published URL field records, by the shared rule (#490): only a
 * complete http or https address records, empty records nothing, and
 * anything else is refused. The typed value is never repaired into a passing
 * shape first, so `not-a-url` refuses here exactly as it does in Studio and
 * at the endpoints behind both.
 */
export function publishedUrlDecision(typed: string | null | undefined): PublishedLinkDecision {
    return publishedLinkDecision(typed)
}

export type LifecycleErrorKind = 'timeout' | 'forbidden' | 'changed' | 'invalidUrl' | 'failed'

/**
 * How a failed lifecycle call reads: 403 is a permission problem, and a
 * 404 or 409 on a publication that moved underneath means the publication
 * changed and the sheet should reload. A cadence conflict is its own
 * error type and never reaches this mapping from retry or reschedule.
 */
export function lifecycleErrorKind(error: unknown): LifecycleErrorKind {
    if (isTimeoutError(error)) return 'timeout'
    if (error instanceof MobileApiError) {
        if (error.code === 'invalid_published_url') return 'invalidUrl'
        if (error.status === 403) return 'forbidden'
        if (error.status === 404 || error.status === 409) return 'changed'
    }
    return 'failed'
}

/** Every request times out so a hung server cannot hang the app. */
export const REQUEST_TIMEOUT_MS = 20_000

/** Uploads stream whole files, so they get a longer budget. */
export const UPLOAD_TIMEOUT_MS = 120_000

/**
 * TLS failures get their own message so the person checks the trust step, not the network.
 * Timeouts get their own kind so a slow server is not reported as a dead one.
 */
export type ConnectionErrorKind = 'tls' | 'network' | 'timeout'

export function classifyConnectionError(error: unknown): ConnectionErrorKind {
    if (isTimeoutError(error)) return 'timeout'
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        return 'timeout'
    }
    const message = error instanceof Error ? error.message : String(error)
    return /ssl|tls|certificate|cert\b|handshake|trust/i.test(message) ? 'tls' : 'network'
}

type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

const BODY_READERS = ['arrayBuffer', 'blob', 'bytes', 'json', 'text'] as const

/**
 * How each response releases its own deadline. A WeakMap keeps the hook off the
 * response object itself, so a frozen response still gets one.
 */
const bodyDeadlineReleases = new WeakMap<Response, () => void>()

/**
 * Drop the deadline on a response whose body this call does not read.
 *
 * `fetchWithTimeout` keeps its timer armed until a body reader settles it,
 * because a response that sends headers and then stalls would otherwise hang
 * the caller forever. A call that answers from the status line or the headers
 * never reads, so it has to release the deadline itself; otherwise the timer
 * handle and its abort controller stay alive for the rest of the budget.
 */
export function releaseBodyDeadline(response: Response | null | undefined): void {
    if (response === null || response === undefined) return
    bodyDeadlineReleases.get(response)?.()
}

/**
 * Read a body as JSON, keeping a body-read timeout separate from a body that is
 * simply not JSON. Swallowing both into `null` reports a slow server as a wrong
 * address or a broken response.
 */
async function readJsonBody(response: Response): Promise<unknown> {
    try {
        return await response.json()
    } catch (error) {
        if (isTimeoutError(error)) throw error
        return null
    }
}

/**
 * Keep the deadline armed while the caller reads the body.
 *
 * `fetch` resolves when the response headers arrive, not when the body lands.
 * A server that answers with headers and then stalls would leave `.json()`
 * pending with no timer left to stop it, and the screen that awaited it would
 * spin forever. Wrapping the read methods keeps the same deadline over the
 * body, and a deadline abort during a read becomes the same `timeout` error
 * the header path produces.
 */
function withBodyDeadline(
    response: Response,
    timedOut: () => boolean,
    settle: () => void
): Response {
    let wrapped = 0
    bodyDeadlineReleases.set(response, settle)
    for (const reader of BODY_READERS) {
        const original = (response as unknown as Record<string, unknown>)[reader]
        if (typeof original !== 'function') continue
        const read = original as () => Promise<unknown>
        try {
            Object.defineProperty(response, reader, {
                configurable: true,
                writable: true,
                value: async () => {
                    try {
                        return await read.call(response)
                    } catch (error) {
                        if (timedOut()) throw new MobileApiError(0, 'timeout', '')
                        throw error
                    } finally {
                        settle()
                    }
                },
            })
            wrapped += 1
        } catch {
            // A frozen response cannot carry the deadline; fall through and
            // release it now rather than leaving a timer behind.
            wrapped = 0
            break
        }
    }
    if (wrapped === 0) settle()
    return response
}

/**
 * Run one fetch with an abort deadline. A caller-supplied signal (for
 * example from the typed client) still aborts the request; when our own
 * deadline fires, the failure is a distinct `timeout` API error.
 */
export async function fetchWithTimeout(
    fetcher: Fetcher,
    input: string | URL | Request,
    init: RequestInit | undefined,
    timeoutMs: number
): Promise<Response> {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
    }, timeoutMs)
    const callerSignal = init?.signal ?? undefined
    const forwardAbort = () => controller.abort()
    if (callerSignal !== undefined) {
        if (callerSignal.aborted) {
            controller.abort()
        } else {
            callerSignal.addEventListener?.('abort', forwardAbort, { once: true })
        }
    }
    const settle = () => {
        clearTimeout(timer)
        callerSignal?.removeEventListener?.('abort', forwardAbort)
    }
    let response: Response
    try {
        response = await fetcher(input, { ...init, signal: controller.signal })
    } catch (error) {
        settle()
        if (timedOut) throw new MobileApiError(0, 'timeout', '')
        throw error
    }
    if (response.ok) {
        const request = typeof input === 'object' && 'url' in input ? input : null
        noteWrite(
            (init?.method ?? request?.method ?? 'GET').toUpperCase(),
            request?.url ?? String(input)
        )
    }
    return withBodyDeadline(response, () => timedOut, settle)
}

/**
 * The transport every request goes through: the deadline is part of it, so no
 * call site can forget one. Exported with its deadline so the wiring can be
 * proven without waiting for the production budget.
 */
export function createTimedFetcher(
    fetcher: Fetcher = fetch,
    timeoutMs: number = REQUEST_TIMEOUT_MS
): Fetcher {
    return (input, init) => fetchWithTimeout(fetcher, input, init, timeoutMs)
}

export interface TreatyLikeResult<T> {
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
    if (value instanceof MobileApiError) return value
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
    const code = typeof details?.code === 'string' ? details.code : 'request_failed'
    const message = typeof details?.message === 'string' ? details.message : ''
    if (code === 'cadence_conflict' && typeof details?.confirmation === 'string') {
        return new CadenceConflictError(
            status,
            message,
            details.confirmation,
            parseCadenceWarnings(details.warnings)
        )
    }
    if (status === 401) return new AuthenticationError(status, message)
    const blockers = Array.isArray(details?.blockers)
        ? details.blockers.filter((blocker): blocker is string => typeof blocker === 'string')
        : []
    const disk =
        typeof details?.neededBytes === 'number' && typeof details.freeBytes === 'number'
            ? { neededBytes: details.neededBytes, freeBytes: details.freeBytes }
            : null
    return new MobileApiError(status, code, message, blockers, disk)
}

function parseCadenceWarnings(value: unknown): readonly CadenceWarning[] {
    if (!Array.isArray(value)) return []
    const warnings: CadenceWarning[] = []
    for (const entry of value) {
        if (typeof entry !== 'object' || entry === null) continue
        const record = entry as Record<string, unknown>
        if (
            typeof record.channelId === 'string' &&
            (record.rule === 'daily_max' || record.rule === 'weekly_max') &&
            typeof record.period === 'string' &&
            typeof record.maximum === 'number' &&
            typeof record.count === 'number'
        ) {
            warnings.push({
                channelId: record.channelId,
                rule: record.rule,
                period: record.period,
                maximum: record.maximum,
                count: record.count,
            })
        }
    }
    return warnings
}

/**
 * Bound how long the person waits on an upload. Exported with its budget so the
 * late-rejection path can be proven without waiting for the production one.
 */
export async function withUploadTimeout<T>(pending: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new MobileApiError(0, 'timeout', '')), timeoutMs)
    })
    // The native uploader cannot be aborted, so it can settle after the race is
    // already lost. Nothing awaits it then, and an unhandled rejection would
    // come out of a failure the caller already reported.
    void pending.catch(() => undefined)
    try {
        return await Promise.race([pending, timeout])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}

export function authHeaders(credentials: MobileCredentials): Record<string, string> {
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
    credentials: MobileCredentials,
    fetcher: Fetcher = fetch
): PostdotClient {
    return createPostdotClient(serverUrl, {
        // Eden revives date-like strings into Date objects unless told not
        // to, which silently breaks date-keyed fields such as the analytics
        // bucketDate. Studio's transport sets the same opt-out.
        parseDate: false,
        credentials: 'omit',
        redirect: 'error',
        cookie: credentials.kind === 'cookie' ? credentials.cookie : undefined,
        token: credentials.kind === 'apiKey' ? credentials.token : undefined,
        fetcher: reachability.watch(createTimedFetcher(fetcher, REQUEST_TIMEOUT_MS)),
    })
}

export interface ServerCheckOk {
    readonly ok: true
    readonly version: string | null
    readonly revision: string | null
}

export interface ServerCheckFailed {
    readonly ok: false
    readonly reason: 'unreachable' | 'not_postdot' | 'tls' | 'timeout'
}

export async function checkServer(
    serverUrl: string,
    fetcher: Fetcher = fetch
): Promise<ServerCheckOk | ServerCheckFailed> {
    let response: Response
    try {
        response = await fetchWithTimeout(
            fetcher,
            `${serverUrl}/api/version`,
            {
                method: 'GET',
                credentials: 'omit',
                redirect: 'error',
            },
            REQUEST_TIMEOUT_MS
        )
    } catch (caught) {
        const kind = classifyConnectionError(caught)
        return {
            ok: false,
            reason: kind === 'tls' ? 'tls' : kind === 'timeout' ? 'timeout' : 'unreachable',
        }
    }
    if (!response.ok) {
        releaseBodyDeadline(response)
        return { ok: false, reason: 'not_postdot' }
    }
    try {
        const body = ((await readJsonBody(response)) ?? {}) as {
            version?: unknown
            revision?: unknown
        }
        if (typeof body.version !== 'string' && body.version !== null) {
            return { ok: false, reason: 'not_postdot' }
        }
        return {
            ok: true,
            version: typeof body.version === 'string' ? body.version : null,
            revision: typeof body.revision === 'string' ? body.revision : null,
        }
    } catch (caught) {
        // A body that stalled under the deadline is a slow server, not a
        // different service answering on that address.
        return { ok: false, reason: isTimeoutError(caught) ? 'timeout' : 'not_postdot' }
    }
}

interface HeaderLike {
    get(name: string): string | null
    getSetCookie?: () => string[]
}

/** The cookie pairs a sign-in response sets, when the platform shows them. */
function cookiePairs(headers: HeaderLike): string[] {
    const candidates: string[] = []
    if (typeof headers.getSetCookie === 'function') candidates.push(...headers.getSetCookie())
    const combined = headers.get('set-cookie')
    if (combined !== null) candidates.push(combined)
    return candidates.flatMap(candidate =>
        candidate
            .split(/,(?=\s*[^;,=]+=)/)
            .map(part => part.split(';', 1)[0]?.trim() ?? '')
            .filter(pair => /^[^=]+=./.test(pair))
    )
}

const cookieNamed = (headers: HeaderLike, end: string): string | null =>
    cookiePairs(headers).find(pair => pair.split('=', 1)[0]!.endsWith(end)) ?? null

/** Read the Better Auth session cookie pair from a sign-in response, when exposed. */
export function extractSessionCookie(headers: HeaderLike): string | null {
    return cookieNamed(headers, '.session_token')
}

export interface EmailSignInResult {
    readonly cookie: string
    readonly email: string
}

/** The password was right, and the account also asks for a code. */
export interface CodeNeeded {
    readonly codeNeeded: true
    /** Ties the code to this sign-in. It opens nothing by itself. */
    readonly cookie: string
}

/**
 * The server refuses a cookie sent to its sign-in routes without an origin, as a page of another
 * site would. A phone has none of its own, so it names the server it talks to, as Studio does.
 */
export const originOf = (serverUrl: string) => ({ origin: new URL(serverUrl).origin })

export async function postToServer(
    serverUrl: string,
    path: string,
    body: Readonly<Record<string, unknown>>,
    headers: Readonly<Record<string, string>>,
    fetcher: Fetcher
): Promise<{ readonly headers: HeaderLike; readonly body: unknown }> {
    let response: Response
    try {
        response = await fetchWithTimeout(
            fetcher,
            `${serverUrl}${path}`,
            {
                method: 'POST',
                credentials: 'omit',
                redirect: 'error',
                headers: {
                    'content-type': 'application/json',
                    ...originOf(serverUrl),
                    ...headers,
                },
                body: JSON.stringify(body),
            },
            REQUEST_TIMEOUT_MS
        )
    } catch (caught) {
        const kind = classifyConnectionError(caught)
        throw new MobileApiError(
            0,
            kind === 'timeout' ? 'timeout' : kind === 'tls' ? 'tls_error' : 'network_error',
            ''
        )
    }
    if (!response.ok) {
        throw parseApiError(response.status, await response.json().catch(() => null))
    }
    return { headers: response.headers, body: await readJsonBody(response) }
}

export const postAuth = (
    serverUrl: string,
    path: string,
    body: Readonly<Record<string, unknown>>,
    cookie: string | null,
    fetcher: Fetcher
) => postToServer(serverUrl, `/api/auth/${path}`, body, cookie === null ? {} : { cookie }, fetcher)

/** The session an answer opens. */
export function signedIn(
    answer: { readonly headers: HeaderLike; readonly body: unknown },
    email: string
) {
    const body = answer.body as { user?: { email?: unknown } } | null
    const cookie = extractSessionCookie(answer.headers)
    if (cookie === null) throw new MobileApiError(200, 'cookie_unavailable', '')
    return {
        cookie,
        email: typeof body?.user?.email === 'string' ? body.user.email : email.trim(),
    }
}

export async function signInWithEmail(
    serverUrl: string,
    email: string,
    password: string,
    fetcher: Fetcher = fetch
): Promise<EmailSignInResult | CodeNeeded> {
    const answer = await postAuth(
        serverUrl,
        'sign-in/email',
        { email: email.trim(), password },
        null,
        fetcher
    )
    if ((answer.body as { twoFactorRedirect?: unknown } | null)?.twoFactorRedirect === true) {
        const cookie = cookieNamed(answer.headers, '.two_factor')
        if (cookie === null) throw new MobileApiError(200, 'cookie_unavailable', '')
        return { codeNeeded: true, cookie }
    }
    return signedIn(answer, email)
}

/** The second step: a code from an authenticator app, or one of the backup codes. */
export async function signInWithCode(
    serverUrl: string,
    started: CodeNeeded,
    code: string,
    kind: 'app' | 'backup',
    email: string,
    fetcher: Fetcher = fetch
): Promise<EmailSignInResult> {
    const answer = await postAuth(
        serverUrl,
        kind === 'app' ? 'two-factor/verify-totp' : 'two-factor/verify-backup-code',
        { code: code.trim() },
        started.cookie,
        fetcher
    ).catch(error => {
        // The first step lasts ten minutes. After that no code is right.
        if (isAuthenticationError(error) && /two.factor cookie/iu.test((error as Error).message))
            throw new MobileApiError(401, 'sign_in_expired', '')
        throw error
    })
    return signedIn(answer, email)
}

/** The code Studio gave in the browser, with the secret that asked for it, opens a session. */
export async function finishBrowserSignIn(
    serverUrl: string,
    code: string,
    codeVerifier: string,
    fetcher: Fetcher = fetch
): Promise<EmailSignInResult> {
    const body = { code, codeVerifier }
    return signedIn(await postAuth(serverUrl, 'app-sign-in/finish', body, null, fetcher), '')
}

export async function signOut(
    serverUrl: string,
    credentials: MobileCredentials,
    fetcher: Fetcher = fetch
): Promise<void> {
    try {
        const response = await fetchWithTimeout(
            fetcher,
            `${serverUrl}/api/auth/sign-out`,
            {
                method: 'POST',
                credentials: 'omit',
                redirect: 'error',
                headers: {
                    ...authHeaders(credentials),
                    ...originOf(serverUrl),
                    'content-type': 'application/json',
                },
                body: JSON.stringify({}),
            },
            REQUEST_TIMEOUT_MS
        )
        // Signing out has no use for the answer, so this is the one path that
        // would leave the deadline armed for its whole budget.
        releaseBodyDeadline(response)
    } catch {
        // The local credential is dropped either way by the caller.
    }
}

export async function listProjects(client: PostdotClient): Promise<readonly Project[]> {
    return unwrap(await client.api.projects.get()).projects
}

/**
 * The channels whose grant needs a person: expiring, failing, or already rejected. The phone
 * reads it before a post so a channel that would fail says so while it can still be fixed.
 */
export async function listChannelHealth(
    client: PostdotClient,
    workspaceId: string,
    signal?: AbortSignal
): Promise<
    readonly {
        readonly channelId: string
        readonly state: 'healthy' | 'expires_soon' | 'reconnect_required' | 'failing'
        readonly needsAttention: boolean
    }[]
> {
    return withReadSignal(signal, async () => {
        const body = unwrap(
            await client.api
                .workspaces({ workspaceId })
                ['connection-health'].get(readOptions(signal))
        )
        return body.channels.map(channel => ({
            channelId: channel.channelId,
            state: channel.health.state,
            needsAttention: channel.health.state !== 'healthy',
        }))
    })
}

export async function listChannels(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<readonly Channel[]> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(await client.api.projects({ projectId }).channels.get(readOptions(signal)))
                .channels
    )
}

/** The project's connected publishers, beside the channels an assistant block lists. */
export async function listPublisherConnections(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<readonly PublisherConnection[]> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(await client.api.projects({ projectId }).publishers.get(readOptions(signal)))
                .connections
    )
}

/** The project's signatures (short texts a post can start or close with). */
export async function listSignatures(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<readonly ProjectSignature[]> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(await client.api.projects({ projectId }).signatures.get(readOptions(signal)))
                .signatures
    )
}

/** The project's named channel sets, offered first in the composer picker. */
export async function listChannelSets(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<readonly ProjectChannelSet[]> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api.projects({ projectId })['channel-sets'].get(readOptions(signal))
            ).channelSets
    )
}

/** The project trash: deleted posts, who deleted them, and the retention window. */
export async function listTrashedPosts(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<{ readonly posts: readonly TrashedPost[]; readonly retentionDays: number }> {
    return withReadSignal(signal, async () =>
        unwrap(await client.api.projects({ projectId }).trash.posts.get(readOptions(signal)))
    )
}

/** Who may delete, remove published channels and purge here, for the trash actions. */
export async function getProjectPostPolicy(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<ProjectPostPolicy> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api.projects({ projectId }).policy.get(readOptions(signal))
            ) as ProjectPostPolicy
    )
}

/** Bring a trashed post back as it was. */
export async function restorePost(client: PostdotClient, projectId: string, postId: string) {
    unwrap(await client.api.projects({ projectId }).posts({ postId }).restore.post({}))
}

/** The signed-in member's role in a project, for gating writes. */
export async function getProjectMembership(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<{ readonly userId: string; readonly role: 'owner' | 'editor' | 'viewer' } | null> {
    const body = unwrap(
        await client.api.projects({ projectId }).membership.get(readOptions(signal))
    )
    return body.membership
}

/** The team comment thread on a post, oldest first. */
export async function listPostComments(
    client: PostdotClient,
    projectId: string,
    postId: string,
    signal?: AbortSignal
): Promise<readonly PostComment[]> {
    const body = unwrap(
        await client.api.projects({ projectId }).posts({ postId }).comments.get(readOptions(signal))
    )
    return body.comments
}

/** Add a comment on this channel version (the phone sheet is per-version). */
export async function createPostComment(
    client: PostdotClient,
    projectId: string,
    postId: string,
    publicationId: string,
    bodyText: string,
    clientRequestId?: string
): Promise<PostComment> {
    const body = unwrap(
        await client.api
            .projects({ projectId })
            .posts({ postId })
            .comments.post({
                body: bodyText,
                publicationId,
                ...(clientRequestId === undefined ? {} : { clientRequestId }),
            })
    )
    return body.comment
}

/** Edit your own comment. Mentions stay as the server holds them. */
export async function updatePostComment(
    client: PostdotClient,
    projectId: string,
    postId: string,
    commentId: string,
    bodyText: string,
    mentionUserIds: readonly string[]
): Promise<PostComment> {
    const body = unwrap(
        await client.api
            .projects({ projectId })
            .posts({ postId })
            .comments({ commentId })
            .patch({ body: bodyText, mentionUserIds: [...mentionUserIds] })
    )
    return body.comment
}

/** Delete your own comment. */
export async function deletePostComment(
    client: PostdotClient,
    projectId: string,
    postId: string,
    commentId: string
): Promise<void> {
    unwrap(
        await client.api.projects({ projectId }).posts({ postId }).comments({ commentId }).delete()
    )
}

/** Resolve or reopen a comment on the thread. */
export async function setPostCommentResolved(
    client: PostdotClient,
    projectId: string,
    postId: string,
    commentId: string,
    resolved: boolean
): Promise<PostComment> {
    const body = unwrap(
        await client.api
            .projects({ projectId })
            .posts({ postId })
            .comments({ commentId })
            .resolution.post({ resolved })
    )
    return body.comment
}

/** Project members who can be assigned a post (editors and owners). */
export async function listProjectMembers(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<readonly ProjectMemberSummary[]> {
    const body = unwrap(await client.api.projects({ projectId }).members.get(readOptions(signal)))
    return body.members
}

/** Assign a post to a member, or unassign it with null. Returns the new assignee. */
export async function setPostAssignee(
    client: PostdotClient,
    projectId: string,
    postId: string,
    assigneeUserId: string | null
): Promise<string | null> {
    const body = unwrap(
        await client.api.projects({ projectId }).posts({ postId }).assignee.put({ assigneeUserId })
    )
    return body.post.assigneeUserId
}

/** Capture an idea: a post with text, no channels and no date. */
/** Posts without a channel, the latest first. */
export async function listIdeas(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<readonly ProjectIdea[]> {
    return withReadSignal(
        signal,
        async () =>
            // The client's post summary leaves out when it changed; the server sends it.
            unwrap(await client.api.projects({ projectId }).ideas.get(readOptions(signal)))
                .ideas as unknown as readonly ProjectIdea[]
    )
}

/** Puts a post in the trash. What was published is named, so nothing newer is lost unseen. */
export async function deletePost(
    client: PostdotClient,
    projectId: string,
    postId: string,
    publishedPublicationIds: readonly string[] = []
): Promise<void> {
    // Typed here for the same reason as the promotion of a draft.
    const post = client.api.projects({ projectId }).posts({ postId }) as unknown as {
        delete(input: {
            readonly expectedPublishedPublicationIds: readonly string[]
        }): Promise<TreatyLikeResult<unknown>>
    }
    unwrap(await post.delete({ expectedPublishedPublicationIds: publishedPublicationIds }))
}

export async function createIdea(
    client: PostdotClient,
    projectId: string,
    text: string,
    clientRequestId?: string
): Promise<string> {
    const body = unwrap(
        await client.api.projects({ projectId }).ideas.post({
            sourceContent: { body: { text, format: 'plain_text' as const }, media: [] },
            ...(clientRequestId === undefined ? {} : { clientRequestId }),
        })
    )
    return body.post.id
}

/** Delete a trashed post permanently, media included. The server allows the owner only. */
export async function purgePost(client: PostdotClient, projectId: string, postId: string) {
    unwrap(await client.api.projects({ projectId }).posts({ postId }).purge.post({}))
}

/** Every project tag (archived included, so names the queue already carries resolve). */
export async function listProjectTags(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<readonly ProjectTag[]> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api.projects({ projectId }).tags.get({
                    query: { includeArchived: true },
                    ...readOptions(signal),
                })
            ).tags
    )
}

/** Create one project tag and return it as the server stored it. */
export async function createProjectTag(
    client: PostdotClient,
    projectId: string,
    name: string
): Promise<ProjectTag> {
    return unwrap(await client.api.projects({ projectId }).tags.post({ name })).tag
}

/** Replace one publication's tags with the given set. */
export async function replacePublicationTags(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    tagIds: readonly string[]
): Promise<readonly ProjectTag[]> {
    return unwrap(
        await client.api
            .projects({ projectId })
            .publications({ publicationId })
            .tags.put({ tagIds: [...tagIds] })
    ).tags
}

export interface PublicationsPage {
    readonly publications: readonly PublicationSummary[]
    readonly nextCursor: string | null
}

export interface ListPublicationsOptions {
    readonly channelId?: string
    readonly tagIds?: readonly string[]
    readonly campaignId?: string
    readonly assignee?: string
    readonly limit?: number
    readonly sort?: PublicationSortValue
    readonly state?: PublicationSummary['state']
    readonly from?: number
    readonly to?: number
    /**
     * Default true on the server. False answers `summary: null` and skips the
     * counts read over the whole filtered set; the phone never reads the
     * summary, so its traversals and Load more pages pass false.
     */
    readonly includeSummary?: boolean
    /** Stops the request when the screen that asked for it is gone. */
    readonly signal?: AbortSignal
}

export type PublicationSortValue =
    | 'queue'
    | 'updated_desc'
    | 'updated_asc'
    | 'created_desc'
    | 'created_asc'
    | 'scheduled_desc'
    | 'scheduled_asc'

export interface ListPublicationsPageOptions extends ListPublicationsOptions {
    readonly cursor?: string
    /** Only the channels of this post. */
    readonly postId?: string
}

/**
 * Eden merges per-call `fetch` options with the client ones, so a read can
 * carry the caller's signal down to the transport, where `fetchWithTimeout`
 * forwards it to the real request.
 */
export function readOptions(signal: AbortSignal | undefined) {
    return signal === undefined ? {} : { fetch: { signal } }
}

/** A read the caller canceled. It is not a failure to show. */
function canceledReadError(): Error {
    const error = new Error('request canceled')
    error.name = 'AbortError'
    return error
}

/**
 * Eden turns a transport abort into its own error envelope, which would read as
 * a server failure. A read that carries a signal reports the cancellation
 * instead, so screens can ignore it and keep the data they already show.
 */
async function withReadSignal<T>(signal: AbortSignal | undefined, read: () => Promise<T>) {
    try {
        return await read()
    } catch (error) {
        if (signal !== undefined && signal.aborted) throw canceledReadError()
        throw error
    }
}

/** Fetch one cursor page. The queue drives its Load more step from `nextCursor`. */
export async function listPublicationsPage(
    client: PostdotClient,
    projectId: string,
    options: ListPublicationsPageOptions = {}
): Promise<PublicationsPage> {
    return withReadSignal(options.signal, async () =>
        unwrap(
            await client.api.projects({ projectId }).publications.get({
                query: {
                    limit: options.limit ?? 100,
                    sort: options.sort ?? 'queue',
                    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
                    ...(options.state === undefined ? {} : { state: options.state }),
                    ...(options.channelId === undefined ? {} : { channelId: options.channelId }),
                    ...(options.tagIds !== undefined && options.tagIds.length > 0
                        ? { tagIds: [...options.tagIds] }
                        : {}),
                    ...(options.campaignId === undefined ? {} : { campaignId: options.campaignId }),
                    ...(options.assignee === undefined ? {} : { assignee: options.assignee }),
                    ...(options.postId === undefined ? {} : { postId: options.postId }),
                    ...(options.from === undefined ? {} : { from: options.from }),
                    ...(options.to === undefined ? {} : { to: options.to }),
                    ...(options.includeSummary === undefined
                        ? {}
                        : { includeSummary: options.includeSummary }),
                },
                ...readOptions(options.signal),
            })
        )
    )
}

/** The best-time hint for one channel: ranked weekday and hour slots, or the honest insufficient line. */
interface ComposerReads {
    readonly emoji: {
        get(options?: object): Promise<
            TreatyLikeResult<{
                readonly instance: string
                readonly emojis: ServerEmojiSet['emojis']
            }>
        >
    }
    readonly mentions: {
        get(
            options: object
        ): Promise<TreatyLikeResult<{ readonly suggestions: readonly SuggestedAccount[] }>>
    }
}

/** What a channel's own server offers to whoever writes for it. */
function composerReads(client: PostdotClient, projectId: string, channelId: string) {
    return (
        client.api.projects({ projectId }).channels({ channelId }) as unknown as {
            readonly composer: ComposerReads
        }
    ).composer
}

export async function listServerEmoji(
    client: PostdotClient,
    projectId: string,
    channelId: string
): Promise<ServerEmojiSet> {
    const { emojis, instance } = unwrap(
        await composerReads(client, projectId, channelId).emoji.get()
    )
    return { channelId, instance, emojis }
}

export async function suggestAccounts(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    query: string,
    signal: AbortSignal
): Promise<readonly SuggestedAccount[]> {
    return unwrap(
        await composerReads(client, projectId, channelId).mentions.get({
            query: { q: query },
            ...readOptions(signal),
        })
    ).suggestions
}

export interface GifPage {
    readonly gifs: readonly GifReference[]
    readonly hasNext: boolean
    readonly attribution: GifProviderAttribution
}

interface GifRoutes {
    readonly availability: { get(): Promise<TreatyLikeResult<{ readonly enabled: boolean }>> }
    readonly search: { get(options: object): Promise<TreatyLikeResult<GifPage>> }
    readonly trending: { get(options: object): Promise<TreatyLikeResult<GifPage>> }
}

const gifRoutes = (client: PostdotClient) =>
    (client.api as unknown as { readonly gif: GifRoutes }).gif

/** Whether whoever runs this installation offers GIFs. */
export async function gifsOffered(client: PostdotClient): Promise<boolean> {
    return unwrap(await gifRoutes(client).availability.get()).enabled
}

/** What the words find, or what is popular when there are none. */
export async function findGifs(
    client: PostdotClient,
    words: string,
    page: number,
    signal: AbortSignal
): Promise<GifPage> {
    const { search, trending } = gifRoutes(client)
    return unwrap(
        words === ''
            ? await trending.get({ query: { page }, ...readOptions(signal) })
            : await search.get({ query: { query: words, page }, ...readOptions(signal) })
    )
}

/** The next posting time these channels all have free. */
export async function findFreeSlot(
    client: PostdotClient,
    projectId: string,
    channelIds: readonly string[],
    signal?: AbortSignal
): Promise<{ readonly hasSlots: boolean; readonly at: number | null }> {
    return withReadSignal(signal, async () => {
        // Typed here for the same reason as the promotion of a draft.
        const channels = client.api.projects({ projectId }).channels as unknown as {
            readonly 'find-slots': {
                post(
                    input: { readonly channelIds: readonly string[]; readonly count: number },
                    options?: ReturnType<typeof readOptions>
                ): Promise<
                    TreatyLikeResult<{
                        readonly hasSlots: boolean
                        readonly slots: readonly { readonly at: number }[]
                    }>
                >
            }
        }
        const found = unwrap(
            await channels['find-slots'].post({ channelIds, count: 1 }, readOptions(signal))
        )
        return { hasSlots: found.hasSlots, at: found.slots[0]?.at ?? null }
    })
}

export async function getChannelBestTime(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    signal?: AbortSignal
): Promise<BestTimeResponse> {
    return withReadSignal(signal, async () =>
        unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                ['best-time'].get(readOptions(signal))
        )
    )
}

/** Turn evergreen repetition on or off for one publication, with its interval and run cap. */
function firstCommentRoute(client: PostdotClient, projectId: string, publicationId: string) {
    return client.api.projects({ projectId }).publications({ publicationId })['first-comment']
}

/** Null when the platform takes no comment from Postdot, which the server answers with a 404. */
export async function getFirstComment(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    signal?: AbortSignal
): Promise<PublicationFirstComment | null> {
    return withReadSignal(signal, async () => {
        try {
            return unwrap(
                await firstCommentRoute(client, projectId, publicationId).get(readOptions(signal))
            )
        } catch (caught) {
            if (caught instanceof MobileApiError && caught.status === 404) return null
            throw caught
        }
    })
}

export async function saveFirstComment(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    body: {
        readonly text: string
        readonly delaySeconds: number
        readonly expectedRevision: number
    }
): Promise<PublicationFirstComment> {
    return unwrap(await firstCommentRoute(client, projectId, publicationId).put(body))
}

export async function cancelFirstComment(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    expectedRevision: number
): Promise<PublicationFirstComment> {
    return unwrap(
        await firstCommentRoute(client, projectId, publicationId).cancel.post({ expectedRevision })
    )
}

export async function setPublicationRecurrence(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    body: {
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
    }
) {
    unwrap(
        await client.api
            .projects({ projectId })
            .publications({ publicationId })
            .recurrence.put(body)
    )
}

/** Asks the network for the numbers of one published post, or of the account, now. */
export async function collectPostResults(
    client: PostdotClient,
    projectId: string,
    provider: string,
    { channelId, publicationId }: { readonly channelId: string; readonly publicationId?: string }
): Promise<void> {
    unwrap(
        await client.api.projects({ projectId }).analytics.provider[provider].collect.post({
            channelId,
            ...(publicationId === undefined
                ? {}
                : // Bluesky reads several posts at once.
                  provider === 'bluesky'
                  ? { publicationIds: [publicationId] }
                  : { publicationId }),
        })
    )
}

/** The last reading of each measure of these posts, 25 at most. */
export async function listLatestPostReadings(
    client: PostdotClient,
    projectId: string,
    provider: string,
    publicationIds: readonly string[],
    signal?: AbortSignal
): Promise<ProviderAnalyticsPage['observations']> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api.projects({ projectId }).analytics.provider[provider].latest.get({
                    query: { publicationIds: [...publicationIds] },
                    ...readOptions(signal),
                })
            ).observations
    )
}

/** What was last read of the account behind a channel. */
export async function listAccountReadings(
    client: PostdotClient,
    projectId: string,
    provider: string,
    channelId: string,
    signal?: AbortSignal
): Promise<ProviderAnalyticsPage['observations']> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api.projects({ projectId }).analytics.provider[provider].get({
                    query: {
                        subjectType: 'account',
                        postdotEntityType: 'channel',
                        postdotEntityId: channelId,
                        limit: 30,
                    },
                    ...readOptions(signal),
                })
            ).observations
    )
}

/** What was read of a published post, one line for each reading of each measure. */
export async function listProviderAnalytics(
    client: PostdotClient,
    projectId: string,
    provider: string,
    options: {
        readonly postdotEntityId: string
        /** Every measure of the post without it. */
        readonly metricName?: string
        readonly from?: number
        readonly to?: number
        readonly limit?: number
        readonly signal?: AbortSignal
    }
): Promise<ProviderAnalyticsPage> {
    return withReadSignal(options.signal, async () =>
        unwrap(
            await client.api.projects({ projectId }).analytics.provider[provider].get({
                query: {
                    subjectType: 'content',
                    postdotEntityType: 'publication',
                    postdotEntityId: options.postdotEntityId,
                    ...(options.metricName === undefined ? {} : { metricName: options.metricName }),
                    ...(options.from === undefined ? {} : { from: options.from }),
                    ...(options.to === undefined ? {} : { to: options.to }),
                    limit: options.limit ?? 100,
                },
                ...readOptions(options.signal),
            })
        )
    )
}

/**
 * Load every page for a query by following `nextCursor`. The calendar passes
 * a `from`/`to` range for the visible month instead of loading the project.
 */
export async function listAllPublications(
    client: PostdotClient,
    projectId: string,
    options: ListPublicationsOptions = {}
): Promise<readonly PublicationSummary[]> {
    const publications: PublicationSummary[] = []
    let cursor: string | undefined
    for (;;) {
        const page = await listPublicationsPage(client, projectId, {
            ...options,
            // The traversal returns rows only; every page skips the counts
            // read over the whole filtered set.
            includeSummary: false,
            ...(cursor === undefined ? {} : { cursor }),
        })
        publications.push(...page.publications)
        if (page.nextCursor === null) return publications
        cursor = page.nextCursor
    }
}

/** Every channel of these posts, whatever a list was narrowed to. */
export async function listPublicationsOfPosts(
    client: PostdotClient,
    projectId: string,
    postIds: readonly string[],
    signal?: AbortSignal
): Promise<readonly PublicationSummary[]> {
    const found: PublicationSummary[] = []
    // A few at a time: a long choice must not hold every connection of the phone.
    for (let from = 0; from < postIds.length; from += 6) {
        const pages = await Promise.all(
            postIds.slice(from, from + 6).map(postId =>
                listPublicationsPage(client, projectId, {
                    postId,
                    includeSummary: false,
                    ...(signal === undefined ? {} : { signal }),
                })
            )
        )
        found.push(...pages.flatMap(({ publications }) => publications))
    }
    return found
}

export async function listPublications(
    client: PostdotClient,
    projectId: string,
    limit = 100,
    signal?: AbortSignal
): Promise<readonly PublicationSummary[]> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api.projects({ projectId }).publications.get({
                    query: { limit, sort: 'queue' },
                    ...readOptions(signal),
                })
            ).publications
    )
}

export async function getChannelProfile(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    signal?: AbortSignal
): Promise<unknown> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api
                    .projects({ projectId })
                    .channels({ channelId })
                    .profile.get(readOptions(signal))
            ).active.profile
    )
}

export async function listApprovalRequests(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<readonly PendingApprovalRequest[]> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api
                    .projects({ projectId })
                    .publications['approval-requests'].get(readOptions(signal))
            ).requests
    )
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

/** One inbox page and its comments, as the Studio inbox reads them. */
export type {
    BestTimeResponse,
    ProjectAnalytics,
    ProjectEngagement,
    ProjectInboxComment,
    ProjectInboxPage,
}

export interface ListProjectInboxOptions {
    readonly status?: 'all' | 'unreplied' | 'replied'
    readonly channelId?: string
    readonly q?: string
    readonly limit?: number
    readonly offset?: number
    readonly signal?: AbortSignal
}

/** One page of every comment on the project's own publications, newest first. */
export async function listProjectInboxPage(
    client: PostdotClient,
    projectId: string,
    options: ListProjectInboxOptions = {}
): Promise<ProjectInboxPage> {
    return withReadSignal(options.signal, async () =>
        unwrap(
            await client.api.projects({ projectId }).inbox.get({
                query: {
                    ...(options.status === undefined ? {} : { status: options.status }),
                    ...(options.channelId === undefined ? {} : { channelId: options.channelId }),
                    ...(options.q === undefined ? {} : { q: options.q }),
                    ...(options.limit === undefined ? {} : { limit: options.limit }),
                    ...(options.offset === undefined ? {} : { offset: options.offset }),
                },
                ...readOptions(options.signal),
            })
        )
    )
}

/**
 * Answer one inbox comment on its publication. The caller keeps the same
 * `requestId` across a retry after an uncertain outcome, so a reply the
 * provider already delivered is never sent twice (the Studio rule).
 */
export async function sendPublicationReply(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    input: SendPublicationReplyBody
): Promise<unknown> {
    return unwrap(
        await client.api
            .projects({ projectId })
            .publications({ publicationId })
            .comments.replies.post(input)
    )
}

/**
 * Shared Assistant conversations of one project, newest activity first as
 * the server lists them. The project-qualified route is the one a
 * project-restricted API key may read.
 */
export async function listProjectSharedConversations(
    client: PostdotClient,
    projectId: string,
    signal?: AbortSignal
): Promise<readonly SharedConversationListItem[]> {
    return withReadSignal(signal, async () => {
        const items: SharedConversationListItem[] = []
        const seen = new Set<string>()
        let cursor: string | null = null
        for (let page = 0; page < 20; page++) {
            const response: {
                readonly conversations: readonly SharedConversationListItem[]
                readonly nextCursor?: string | null
            } = unwrap(
                await client.api.projects({ projectId }).assistant.shared.conversations.get({
                    ...readOptions(signal),
                    ...(cursor === null ? {} : { query: { cursor } }),
                })
            )
            for (const item of response.conversations) {
                if (!seen.has(item.id)) {
                    seen.add(item.id)
                    items.push(item)
                }
            }
            const next = typeof response.nextCursor === 'string' ? response.nextCursor : null
            if (next === null) break
            cursor = next
        }
        return items
    })
}

/**
 * Start a shared conversation on the installation default model, for the
 * readers its scope names. A 503 here means no default is configured (assistantBlockKind).
 */
export async function createSharedConversation(
    client: PostdotClient,
    input: { readonly title: string; readonly scope: SharedScopeBody }
): Promise<SharedConversation> {
    const { scope } = input
    return unwrap(
        await client.api.assistant.shared.conversations.post({
            title: input.title,
            ...('projectIds' in scope ? { projectIds: [...scope.projectIds] } : scope),
        })
    ).conversation
}

/** One shared conversation with its live turn status and roster. */
export async function getSharedConversation(
    client: PostdotClient,
    conversationId: string,
    signal?: AbortSignal
): Promise<{
    readonly conversation: SharedConversation
    readonly status: SharedTurnStatus
    /** Who took part, by name. */
    readonly participants: readonly string[]
}> {
    return withReadSignal(signal, async () => {
        const data = unwrap(
            await client.api.assistant.shared
                .conversations({ conversationId })
                .get(readOptions(signal))
        )
        return {
            conversation: data.conversation,
            status: data.status,
            participants: data.participants.map(({ name }) => name),
        }
    })
}

/** Committed messages after one server position; the poll reads only new ones. */
export async function listSharedMessages(
    client: PostdotClient,
    conversationId: string,
    after: number,
    signal?: AbortSignal
): Promise<readonly SharedMessage[]> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api.assistant.shared
                    .conversations({ conversationId })
                    .messages.get({ query: { after }, ...readOptions(signal) })
            ).messages
    )
}

/**
 * Admit one message in server order. The caller keeps the same `sendId`
 * across a retry after an uncertain outcome, so a message the server
 * already admitted is never posted twice.
 */
export async function sendSharedMessage(
    client: PostdotClient,
    conversationId: string,
    sendId: string,
    content: string
): Promise<unknown> {
    return unwrap(
        await client.api.assistant.shared
            .conversations({ conversationId })
            .messages.post({ sendId, content })
    )
}

/** The live turn status of one shared conversation, for the poll. */
export async function getSharedStatus(
    client: PostdotClient,
    conversationId: string,
    signal?: AbortSignal
): Promise<SharedTurnStatus> {
    return withReadSignal(signal, async () =>
        unwrap(
            await client.api.assistant.shared
                .conversations({ conversationId })
                .status.get(readOptions(signal))
        )
    )
}

/** Stop the running turn, or cancel the queued turn, at one position. */
export async function stopSharedTurn(
    client: PostdotClient,
    conversationId: string,
    position: number
): Promise<unknown> {
    return unwrap(
        await client.api.assistant.shared.conversations({ conversationId }).stop.post({ position })
    )
}

/** The session of one installation, for the routes Eden cannot type here. */
export interface SharedConnection {
    readonly serverUrl: string
    readonly credentials: MobileCredentials
}

export async function sharedJson(
    connection: SharedConnection,
    path: string,
    init: {
        readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
        readonly body?: unknown
        /** For the routes that refuse a cookie without one. */
        readonly withOrigin?: boolean
        readonly signal?: AbortSignal
    },
    timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<unknown> {
    const send = reachability.watch(createTimedFetcher(fetch, timeoutMs))
    const response = await send(`${connection.serverUrl}${path}`, {
        method: init.method,
        credentials: 'omit',
        redirect: 'error',
        headers: {
            ...authHeaders(connection.credentials),
            ...(init.withOrigin === true ? originOf(connection.serverUrl) : {}),
            ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        ...(init.signal === undefined ? {} : { signal: init.signal }),
    })
    const body = await readJsonBody(response)
    if (!response.ok) {
        releaseBodyDeadline(response)
        throw parseApiError(response.status, body)
    }
    return body
}

function sharedConversationPath(conversationId: string): string {
    return `/api/assistant/shared/conversations/${encodeURIComponent(conversationId)}`
}

/**
 * Decide one parked effect of the caller's own turn. The server rechecks the
 * pinned target and its revision when the effect runs, so a stale card is
 * refused instead of applied.
 */
export async function decideSharedApproval(
    connection: SharedConnection,
    conversationId: string,
    position: number,
    callId: string,
    decision: 'approve' | 'decline'
): Promise<{ readonly state: 'allowed' | 'declined' }> {
    return (await sharedJson(
        connection,
        `${sharedConversationPath(conversationId)}/approvals/${encodeURIComponent(callId)}/${decision}`,
        { method: 'POST', body: { position } }
    )) as { readonly state: 'allowed' | 'declined' }
}

/** Rename one shared conversation, change its model, or narrow who reads it. */
export async function updateSharedConversation(
    connection: SharedConnection,
    conversationId: string,
    body: {
        readonly revision: number
        readonly title?: string
        readonly connectionId?: string
        readonly model?: string
        readonly reasoningLevel?: string | null
        readonly private?: true
    } & Partial<{
        readonly projectId: string
        readonly channelId: string
        readonly projectIds: readonly string[]
    }>
): Promise<SharedConversation> {
    const result = (await sharedJson(connection, sharedConversationPath(conversationId), {
        method: 'PATCH',
        body,
    })) as { readonly conversation: SharedConversation }
    return result.conversation
}

export async function setSharedConversationState(
    connection: SharedConnection,
    conversationId: string,
    revision: number,
    state: 'active' | 'archived'
): Promise<SharedConversation> {
    const result = (await sharedJson(
        connection,
        `${sharedConversationPath(conversationId)}/lifecycle`,
        {
            method: 'POST',
            body: { revision, state },
        }
    )) as { readonly conversation: SharedConversation }
    return result.conversation
}

export async function deleteSharedConversation(
    connection: SharedConnection,
    conversationId: string,
    revision: number
): Promise<unknown> {
    return sharedJson(
        connection,
        `/api/assistant/shared/conversations/${encodeURIComponent(conversationId)}?revision=${revision}`,
        { method: 'DELETE' }
    )
}

/** People the caller may mention in one shared conversation. */
export async function listSharedMentionCandidates(
    connection: SharedConnection,
    conversationId: string,
    signal?: AbortSignal
): Promise<readonly { readonly id: string; readonly name: string }[]> {
    const body = (await withReadSignal(signal, () =>
        sharedJson(
            connection,
            `/api/assistant/shared/mention-candidates?conversationId=${encodeURIComponent(
                conversationId
            )}`,
            { method: 'GET' }
        )
    )) as { readonly people: readonly { readonly id: string; readonly name: string }[] }
    return body.people
}

/** Whether the account runs this installation, and the Labs features turned on there. */
export const readInstallationAccess = (connection: SharedConnection, signal?: AbortSignal) =>
    withReadSignal(signal, () =>
        sharedJson(connection, '/api/access', { method: 'GET' })
    ) as Promise<{
        readonly isAdmin: boolean
        readonly enabledLabsFeatures: readonly string[]
        readonly twoFactorRequired?: boolean
    }>

/** The models a conversation can use, or null when the installation has none. */
export async function listAssistantModelChoices(
    connection: SharedConnection,
    signal?: AbortSignal
): Promise<readonly AssistantPickerConnection[] | null> {
    const read = (path: string) =>
        withReadSignal(signal, () => sharedJson(connection, path, { method: 'GET' })) as Promise<{
            readonly enabled?: boolean
            readonly connections?: readonly AssistantPickerConnection[]
        }>
    if (connection.credentials.kind === 'cookie') {
        const body = await read('/api/assistant')
        return body.enabled === false ? null : (body.connections ?? null)
    }
    try {
        // A key is told the names alone: not who makes each model, nor how it can think.
        const { connections } = await read('/api/assistant/shared/models')
        return (
            connections?.map(item => ({
                ...item,
                provider: item.provider ?? 'openai-compatible',
            })) ?? null
        )
    } catch (caught) {
        if (caught instanceof MobileApiError && caught.status === 503) return null
        throw caught
    }
}

/**
 * Content search across the caller's projects, publications included
 * (`references`), the same endpoint the Studio palette searches. People
 * stay out of the phone results.
 */
export async function searchPostdot(
    client: PostdotClient,
    query: string,
    signal?: AbortSignal
): Promise<readonly SearchResultItem[]> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api.search.get({
                    query: { q: query, references: true },
                    ...readOptions(signal),
                })
            ).results
    )
}

/** People stay out of the other search: only a project or a workspace that shows them answers. */
export async function searchPeople(
    client: PostdotClient,
    query: string,
    signal?: AbortSignal
): Promise<readonly SearchPerson[]> {
    return withReadSignal(signal, async () => {
        const { results } = unwrap(
            await client.api.search.get({
                query: { q: query, kind: 'person' },
                ...readOptions(signal),
            })
        ) as { readonly results: readonly (SearchResultItem | SearchPerson)[] }
        return results.filter(result => result.kind === 'person')
    })
}

/** The last days of the project, or an exact window, of all its channels or one of them. */
export interface PerformanceQuery {
    readonly days?: number
    readonly from?: number
    readonly to?: number
    readonly channelId?: string
    readonly campaignId?: string
}

const performanceQuery = ({ days, from, to, channelId, campaignId }: PerformanceQuery) => ({
    ...(from === undefined || to === undefined ? { days } : { from, to }),
    ...(channelId === undefined ? {} : { channelId }),
    ...(campaignId === undefined ? {} : { campaignId }),
})

export async function getProjectAnalytics(
    client: PostdotClient,
    projectId: string,
    options: PerformanceQuery & { readonly signal?: AbortSignal }
): Promise<ProjectAnalytics> {
    return withReadSignal(options.signal, async () =>
        unwrap(
            await client.api.projects({ projectId }).analytics.get({
                query: performanceQuery(options),
                ...readOptions(options.signal),
            })
        )
    )
}

/**
 * The engagement read of one project: per-channel totals beside one reading per measured
 * publication, so the phone totals and buckets without a second request.
 */
export async function getProjectEngagement(
    client: PostdotClient,
    projectId: string,
    options: PerformanceQuery & { readonly signal?: AbortSignal }
): Promise<ProjectEngagement> {
    return withReadSignal(options.signal, async () =>
        unwrap(
            await client.api.projects({ projectId }).analytics.engagement.get({
                query: performanceQuery(options),
                ...readOptions(options.signal),
            })
        )
    )
}

/** How each project of a workspace did. */
export async function getWorkspaceAnalytics(
    client: PostdotClient,
    workspaceId: string,
    options: { readonly days: number; readonly signal?: AbortSignal }
): Promise<WorkspaceAnalytics> {
    return withReadSignal(options.signal, async () =>
        unwrap(
            await client.api.workspaces({ workspaceId }).analytics.get({
                query: { days: options.days },
                ...readOptions(options.signal),
            })
        )
    )
}

/** What worked, ranked by the strongest signal each post reported. */
export async function listTopPublications(
    client: PostdotClient,
    projectId: string,
    options: PerformanceQuery & { readonly limit: number; readonly signal?: AbortSignal }
) {
    return withReadSignal(options.signal, async () =>
        unwrap(
            await client.api.projects({ projectId }).analytics['top-publications'].get({
                query: { ...performanceQuery(options), limit: options.limit },
                ...readOptions(options.signal),
            })
        )
    )
}

/** How a channel's posts did, by weekday and band of the day. */
export async function getBestTimeMatrix(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    signal?: AbortSignal
) {
    return withReadSignal(signal, async () =>
        unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                ['best-time'].matrix.get(readOptions(signal))
        )
    )
}

export interface ListMediaPageOptions {
    readonly view?: 'library' | 'trash'
    readonly family?: 'all' | 'image' | 'video'
    readonly search?: string
    readonly cursor?: string
    readonly limit?: number
    readonly signal?: AbortSignal
}

/** One page of the project media library, newest first (the Studio order). */
export async function listMediaPage(
    client: PostdotClient,
    projectId: string,
    options: ListMediaPageOptions = {}
): Promise<MediaListPage> {
    return withReadSignal(options.signal, async () =>
        unwrap(
            await client.api.projects({ projectId }).media.get({
                query: {
                    sort: 'newest',
                    ...(options.view === undefined ? {} : { view: options.view }),
                    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
                    ...(options.limit === undefined ? {} : { limit: options.limit }),
                    ...(options.family === undefined ? {} : { family: options.family }),
                    ...(options.search ? { search: options.search } : {}),
                } satisfies MediaListOptions,
                ...readOptions(options.signal),
            })
        )
    )
}

export type { MediaListPage, MediaReference }

/** The media routes the shared client type leaves out, as the server declares them. */
interface MediaUpkeep {
    (args: { readonly assetId: string }): {
        readonly restore: { post(): Promise<TreatyLikeResult<unknown>> }
        readonly permanent: {
            post(): Promise<TreatyLikeResult<{ readonly status: 'deleted' | 'cleanup_pending' }>>
        }
        readonly usage: {
            get(): Promise<
                TreatyLikeResult<{
                    readonly active: readonly unknown[]
                    readonly history: readonly unknown[]
                    readonly designs?: readonly { readonly name: string }[]
                }>
            >
        }
    }
    readonly 'deletion-requests': {
        post(body: { readonly assetIds: readonly string[] }): Promise<
            TreatyLikeResult<{
                readonly deletions: readonly {
                    readonly assetId: string
                    readonly status: string
                }[]
            }>
        >
    }
}

const mediaUpkeep = (client: PostdotClient, projectId: string) =>
    client.api.projects({ projectId }).media as unknown as MediaUpkeep

/** Sends files to the trash. A file a post still uses stays, and is named. */
export async function deleteMedia(
    client: PostdotClient,
    projectId: string,
    assetIds: readonly string[]
): Promise<{ readonly deleted: readonly string[]; readonly kept: readonly string[] }> {
    const { deletions } = unwrap(
        await mediaUpkeep(client, projectId)['deletion-requests'].post({ assetIds })
    )
    const of = (deleted: boolean) =>
        deletions
            .filter(({ status }) => (status === 'deletion_requested') === deleted)
            .map(({ assetId }) => assetId)
    return { deleted: of(true), kept: of(false) }
}

export async function restoreMedia(
    client: PostdotClient,
    projectId: string,
    assetIds: readonly string[]
): Promise<void> {
    for (const assetId of assetIds)
        unwrap(await mediaUpkeep(client, projectId)({ assetId }).restore.post())
}

/** Deletes a file of the trash for good, now or once its storage answers. */
export async function purgeMedia(client: PostdotClient, projectId: string, assetId: string) {
    return unwrap(await mediaUpkeep(client, projectId)({ assetId }).permanent.post()).status
}

/** The posts in the making and the past ones that use a file. */
export async function getMediaUsage(client: PostdotClient, projectId: string, assetId: string) {
    return unwrap(await mediaUpkeep(client, projectId)({ assetId }).usage.get())
}

/**
 * Authenticated source for one asset's original bytes, for the library
 * detail view. Thumbnails keep using `mediaThumbnailSource` below.
 */
export function mediaContentSource(
    serverUrl: string,
    credentials: MobileCredentials,
    projectId: string,
    assetId: string
): MediaThumbnailSource {
    return {
        uri: `${serverUrl}/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(assetId)}/content`,
        headers: { ...authHeaders(credentials) },
    }
}

/** The signed-in user's inbox, newest first: what the assistant notification block lists. */
export async function listUserNotifications(
    client: PostdotClient,
    options: {
        readonly projectId?: string
        readonly limit?: number
        /** The server's next cursor, sent back as `before`. */
        readonly before?: string
        readonly signal?: AbortSignal
    } = {}
): Promise<NotificationInbox> {
    return withReadSignal(options.signal, async () =>
        unwrap(
            await client.api.notifications.get({
                query: {
                    ...(options.projectId === undefined ? {} : { projectId: options.projectId }),
                    ...(options.before === undefined ? {} : { before: options.before }),
                    ...(options.limit === undefined ? {} : { limit: options.limit }),
                },
                ...readOptions(options.signal),
            })
        )
    )
}

/** The shared source of one post with its publications, for the composer edit load. */
export async function getSourcePost(
    client: PostdotClient,
    projectId: string,
    postId: string,
    signal?: AbortSignal
): Promise<{ readonly post: SourcePost; readonly publications: readonly PublicationSummary[] }> {
    return withReadSignal(signal, async () => {
        const data = unwrap(
            await client.api
                .projects({ projectId })
                .posts({ postId })
                .get({ query: { includePublications: true }, ...readOptions(signal) })
        )
        return { post: data.post, publications: data.publications ?? [] }
    })
}

/**
 * Save an existing post's composition in one transaction: the shared
 * source plus each listed draft against its revision. A revision
 * conflict refuses with 409 and writes nothing.
 */
export async function savePostComposition(
    client: PostdotClient,
    projectId: string,
    postId: string,
    body: SavePostCompositionBody
): Promise<unknown> {
    return unwrap(await client.api.projects({ projectId }).posts({ postId }).composition.put(body))
}

/** Gives an existing post a draft on more channels. */
export async function addPostDestinations(
    client: PostdotClient,
    projectId: string,
    postId: string,
    body: {
        readonly expectedSourceRevision: number
        readonly publications: readonly {
            readonly channelId: string
            readonly deliveryMode: 'manual' | 'automatic'
        }[]
    }
) {
    // Typed here for the same reason as the promotion of a draft.
    const post = client.api.projects({ projectId }).posts({ postId }) as unknown as {
        readonly destinations: {
            post(input: typeof body): Promise<
                TreatyLikeResult<{
                    readonly post: SourcePost
                    readonly publications: readonly PublicationSummary[]
                }>
            >
        }
    }
    return unwrap(await post.destinations.post(body))
}

/** The publication editor state behind the publication sheet: the channel
 * version text, its media and the channel identity. The sheet reads the
 * profile definition structurally (see publication-detail.ts).
 */
export async function getPublicationEditor(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    signal?: AbortSignal
): Promise<PublicationEditorState> {
    return withReadSignal(
        signal,
        async () =>
            unwrap(
                await client.api
                    .projects({ projectId })
                    .publications({ publicationId })
                    .editor.get(readOptions(signal))
            ).editor
    )
}

/**
 * Record that a manual publication was posted by hand, with its published
 * link when given. The shared rule decides the typed value as it stands:
 * a refused value throws before any request is sent.
 */
export async function publishManualPublication(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    externalUrl?: string
): Promise<unknown> {
    const decision = publishedLinkDecision(externalUrl)
    if (decision.kind === 'refuse') throw new MobileApiError(0, 'invalid_published_url', '')
    return unwrap(
        await client.api
            .projects({ projectId })
            .publications({ publicationId })
            .publish.post(
                decision.externalUrl !== undefined ? { externalUrl: decision.externalUrl } : {}
            )
    )
}

/** Undo a mistaken manual "published" record; the publication becomes scheduled again. */
export async function undoManualPublication(
    client: PostdotClient,
    projectId: string,
    publicationId: string
): Promise<unknown> {
    return unwrap(
        await client.api.projects({ projectId }).publications({ publicationId }).publish.undo.post()
    )
}

/**
 * Requeue a failed automatic publication. A cadence conflict surfaces as a
 * `CadenceConflictError`; the caller confirms and retries with the token.
 */
export async function retryPublication(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    cadenceConfirmation?: string
): Promise<unknown> {
    return unwrap(
        await client.api
            .projects({ projectId })
            .publications({ publicationId })
            .retry.post(cadenceConfirmation !== undefined ? { cadenceConfirmation } : {})
    )
}

/** Move one scheduled publication to a new time through the bulk schedule endpoint. */
export async function reschedulePublication(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    scheduledAt: number,
    cadenceConfirmation?: string
): Promise<unknown> {
    return reschedulePublications(client, projectId, [publicationId], scheduledAt, {
        cadenceConfirmation,
    })
}

/** Moves publications together, or each to a time of its own. */
export async function reschedulePublications(
    client: PostdotClient,
    projectId: string,
    publicationIds: readonly string[],
    scheduledAt: number,
    options: {
        readonly scheduledTimes?: Readonly<Record<string, number>>
        readonly cadenceConfirmation?: string | undefined
    } = {}
): Promise<unknown> {
    return unwrap(
        await client.api.projects({ projectId }).publications.schedule.patch({
            publicationIds: [...publicationIds],
            scheduledAt,
            ...(options.scheduledTimes === undefined
                ? {}
                : { scheduledTimes: options.scheduledTimes }),
            ...(options.cadenceConfirmation === undefined
                ? {}
                : { cadenceConfirmation: options.cadenceConfirmation }),
        })
    )
}

/** Changes the tags or the time of several posts; each takes it whole or says why not. */
export async function bulkEditPublications(
    client: PostdotClient,
    projectId: string,
    input: {
        readonly postIds: readonly string[]
        readonly addTagIds?: readonly string[]
        readonly removeTagIds?: readonly string[]
        readonly addChannelIds?: readonly string[]
        readonly removeChannelIds?: readonly string[]
        readonly shift?: { readonly amount: number; readonly unit: 'hours' | 'days' }
    }
): Promise<{
    readonly appliedPostIds: readonly string[]
    readonly refused: readonly { readonly postId: string; readonly code: string }[]
}> {
    // Typed here for the same reason as the promotion of a draft.
    const publications = client.api.projects({ projectId }).publications as unknown as {
        readonly 'bulk-edit': {
            patch(body: typeof input): Promise<
                TreatyLikeResult<{
                    readonly appliedPostIds: readonly string[]
                    readonly refused: readonly {
                        readonly postId: string
                        readonly code: string
                    }[]
                }>
            >
        }
    }
    return unwrap(await publications['bulk-edit'].patch(input))
}

/**
 * Confirm a planned publication to Scheduled at its planned time, through
 * the project approval policy: the server applies the policy exactly as a
 * schedule from Studio would. A cadence conflict surfaces as a
 * `CadenceConflictError`; the caller confirms and retries with the token.
 */
export async function confirmPlannedPublication(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    expectedRevision: number,
    cadenceConfirmation?: string
): Promise<unknown> {
    return promotePublicationDraft(client, projectId, publicationId, {
        expectedRevision,
        ...(cadenceConfirmation !== undefined ? { cadenceConfirmation } : {}),
    })
}

export interface PromoteDraftBody {
    readonly expectedRevision: number
    readonly scheduledAt?: number
    readonly deliveryMode?: 'manual' | 'automatic'
    readonly expectedPublicationUpdatedAt?: number
    readonly planned?: boolean
    readonly cadenceConfirmation?: string
}

/** Turns a draft into what will be published, at its time and in its way. */
export async function promotePublicationDraft(
    client: PostdotClient,
    projectId: string,
    publicationId: string,
    body: PromoteDraftBody
): Promise<unknown> {
    // The treaty type composed for this client omits the draft/promote
    // route (the server mounts it; Studio calls the same path), so the one
    // call is typed locally instead of widening the shared client type.
    const publication = client.api
        .projects({ projectId })
        .publications({ publicationId }) as unknown as {
        readonly draft: {
            readonly promote: {
                post(input: PromoteDraftBody): Promise<TreatyLikeResult<unknown>>
            }
        }
    }
    return unwrap(await publication.draft.promote.post(body))
}

/** Cancel one scheduled or planned publication. */
export async function cancelPublication(
    client: PostdotClient,
    projectId: string,
    publicationId: string
): Promise<unknown> {
    return cancelPublications(client, projectId, [publicationId])
}

export async function cancelPublications(
    client: PostdotClient,
    projectId: string,
    publicationIds: readonly string[]
): Promise<unknown> {
    return unwrap(
        await client.api.projects({ projectId }).publications.cancel.patch({
            publicationIds: [...publicationIds],
        })
    )
}

/** Put cancelled publications back in drafts, without their former time. */
export async function restorePublications(
    client: PostdotClient,
    projectId: string,
    publicationIds: readonly string[]
): Promise<unknown> {
    return unwrap(
        await client.api.projects({ projectId }).publications.restore.patch({
            publicationIds: [...publicationIds],
        })
    )
}

export interface MediaThumbnailSource {
    readonly uri: string
    readonly headers: Record<string, string>
}

/**
 * Authenticated thumbnail source for one project media asset. React Native
 * `Image` sends these headers with the request, so the same session cookie
 * or API key that authenticates the typed client authenticates the bytes.
 */
export async function getMedia(client: PostdotClient, projectId: string, assetId: string) {
    return unwrap(await client.api.projects({ projectId }).media({ assetId }).get())
}

export function mediaThumbnailSource(
    serverUrl: string,
    credentials: MobileCredentials,
    projectId: string,
    assetId: string
): MediaThumbnailSource {
    return {
        uri: `${serverUrl}/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(assetId)}/content?variant=thumbnail`,
        headers: { ...authHeaders(credentials) },
    }
}

/** The same picture wide enough for the screen, for a post shown as it will look. */
export function mediaPreviewSource(
    serverUrl: string,
    credentials: MobileCredentials,
    projectId: string,
    assetId: string
): MediaThumbnailSource {
    const { uri, headers } = mediaContentSource(serverUrl, credentials, projectId, assetId)
    return { uri: `${uri}?variant=preview`, headers }
}

/**
 * Authenticated image source for one channel identity image. The API gives
 * a server-relative identity-image path, so it resolves against the
 * installation origin and carries the same session headers a thumbnail
 * request sends. An absolute URL is used as it stands.
 */
export function channelImageSource(
    imageUrl: string,
    serverUrl: string,
    credentials: MobileCredentials
): MediaThumbnailSource {
    const uri = /^https?:\/\//i.test(imageUrl)
        ? imageUrl
        : `${serverUrl}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`
    return { uri, headers: { ...authHeaders(credentials) } }
}

/**
 * The channel identity image the API returns with every channel read. The
 * client channel type does not declare the field, so it is read narrowly
 * here, in one place, and stays null for a channel with no image.
 */
export function channelImageUrl(channel: unknown): string | null {
    if (typeof channel !== 'object' || channel === null) return null
    const value = (channel as { readonly imageUrl?: unknown }).imageUrl
    return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * Compose intent, mapped to the write the label promises: `now` is a true
 * immediate publish (automatic delivery at once), `later` is a manual
 * scheduled publication, and `draft` carries no schedule.
 */
export type CreateIntent =
    | { readonly kind: 'now' }
    | {
          readonly kind: 'later'
          readonly scheduledAt: number
          /** The channels with a time of their own; null leaves one a draft. */
          readonly own?: Readonly<Record<string, number | null>>
      }
    | { readonly kind: 'draft' }

export function publicationForIntent(
    intent: CreateIntent,
    deliveryMode: 'manual' | 'automatic',
    channelId?: string
): {
    readonly deliveryMode: 'manual' | 'automatic'
    readonly scheduledAt: number | null
    readonly publishNow?: true
} {
    switch (intent.kind) {
        case 'now':
            // The server's clock says when now is: the phone's now is past on arrival.
            return { deliveryMode, scheduledAt: null, publishNow: true }
        case 'later': {
            const own = channelId === undefined ? undefined : intent.own?.[channelId]
            return { deliveryMode, scheduledAt: own === undefined ? intent.scheduledAt : own }
        }
        case 'draft':
            return { deliveryMode, scheduledAt: null }
    }
}

export interface CreateMobilePostMediaRef {
    readonly assetId: string
    readonly accessibilityText?: string
}

export interface CreateMobilePostInput {
    /** Names this act of creating, so a retry after a lost answer returns the same post. */
    readonly submissionId: string
    readonly title?: string
    readonly text: string
    readonly channelIds: readonly string[]
    /** Who publishes on a channel; by hand when nothing is said. */
    readonly delivery?: (channelId: string) => 'manual' | 'automatic'
    readonly intent: CreateIntent
    readonly cadenceConfirmation?: string
    readonly mediaAssetIds?: readonly string[]
    /** Ordered media references with optional accessibility text; supersedes `mediaAssetIds`. */
    readonly media?: readonly CreateMobilePostMediaRef[]
    readonly gif?: GifReference | null
    /** What a channel publishes when it does not publish the text above. */
    readonly contents?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    /** The draft shared with Studio that becomes this post: the server removes it in the same act. */
    readonly composerDraft?: { readonly expectedRevision: number; readonly expectedDraftId: string }
}

export async function createPost(
    client: PostdotClient,
    projectId: string,
    input: CreateMobilePostInput
) {
    const title = input.title?.trim()
    const mediaInput: readonly CreateMobilePostMediaRef[] =
        input.media ?? (input.mediaAssetIds ?? []).map(assetId => ({ assetId }))
    const media = mediaInput.map(item => {
        const alt = item.accessibilityText?.trim()
        return alt ? { assetId: item.assetId, accessibilityText: alt } : { assetId: item.assetId }
    })
    return unwrap(
        await client.api.projects({ projectId }).posts.post({
            submissionId: input.submissionId,
            ...(input.composerDraft === undefined ? {} : { composerDraft: input.composerDraft }),
            ...(input.cadenceConfirmation === undefined
                ? {}
                : { cadenceConfirmation: input.cadenceConfirmation }),
            ...(title !== undefined && title.length > 0 ? { title } : {}),
            sourceContent: {
                ...(title !== undefined && title.length > 0 ? { headline: title } : {}),
                ...(input.gif == null ? {} : { gif: input.gif }),
                ...(input.text.trim().length > 0 || (media.length === 0 && input.gif == null)
                    ? { body: { text: input.text, format: 'plain_text' as const } }
                    : {}),
                media,
            },
            publications: input.channelIds.map(channelId => ({
                channelId,
                ...(input.contents?.[channelId] === undefined
                    ? {}
                    : { targetContent: input.contents[channelId] }),
                ...publicationForIntent(
                    input.intent,
                    input.delivery?.(channelId) ?? 'manual',
                    channelId
                ),
            })),
        })
    )
}

export interface PickedMediaFile {
    readonly uri: string
    readonly fileName: string
    readonly mimeType?: string | null
    readonly mediaType?: 'image' | 'video'
    readonly size?: number
    readonly accessibilityText?: string
    /** The document this picture was drawn from, so it can be opened and changed again. */
    readonly editorState?: string
}

export interface UploadPolicy {
    readonly allowedContentTypes: readonly string[]
    readonly maxFileSize: number | null
}

export async function fetchUploadPolicy(
    client: PostdotClient,
    projectId: string
): Promise<UploadPolicy> {
    return unwrap(await client.api.projects({ projectId }).media['upload-policy'].get())
}

function contentTypeAllowed(
    mimeType: string | null | undefined,
    allowed: readonly string[]
): boolean {
    if (mimeType === null || mimeType === undefined || mimeType.length === 0) return false
    const normalized = mimeType.toLowerCase()
    return allowed.some(pattern => {
        const entry = pattern.toLowerCase()
        if (entry === normalized) return true
        if (entry.endsWith('/*')) return normalized.startsWith(entry.slice(0, -1))
        return false
    })
}

/** Enforce the server upload policy before reserving or sending any bytes. */
export function assertUploadAllowed(
    file: {
        readonly fileName?: string
        readonly mimeType?: string | null
        readonly size?: number
    },
    policy: UploadPolicy
): void {
    if (policy.maxFileSize !== null && file.size !== undefined && file.size > policy.maxFileSize) {
        throw new MobileApiError(0, 'file_too_large', '')
    }
    if (!contentTypeAllowed(file.mimeType, policy.allowedContentTypes)) {
        throw new MobileApiError(0, 'file_type_not_allowed', '')
    }
}

interface NativeFileSystem {
    cacheDirectory: string | null
    getInfoAsync(fileUri: string): Promise<{ exists: boolean; size?: number }>
    readAsStringAsync(fileUri: string, options?: { encoding?: string }): Promise<string>
    writeAsStringAsync(
        fileUri: string,
        data: string,
        options?: { encoding?: string }
    ): Promise<void>
    deleteAsync(fileUri: string, options?: { idempotent?: boolean }): Promise<void>
    uploadAsync(
        url: string,
        fileUri: string,
        options: {
            /** SDK 54's legacy option name; `httpHeaders` (pre-54) is silently dropped. */
            headers?: Record<string, string>
            uploadType?: number
            /** The legacy uploader defaults to POST; the bytes route is PUT-only. */
            httpMethod?: 'POST' | 'PUT' | 'PATCH'
        }
    ): Promise<{ status: number; body: string }>
    FileSystemUploadType: { BINARY_CONTENT: number }
}

/** The slice of `expo-file-system` the upload needs, so a test can stand in for it. */
export type NativeUploadFileSystem = NativeFileSystem

async function loadNativeFileSystem(): Promise<NativeFileSystem | null> {
    try {
        // The legacy upload API lives on the `/legacy` subpath in SDK 54:
        // the main entry re-exports stubs that throw on use, so importing
        // `expo-file-system` here would fail every on-device upload.
        const loaded = (await import('expo-file-system/legacy')) as unknown as NativeFileSystem
        return typeof loaded.uploadAsync === 'function' ? loaded : null
    } catch {
        return null
    }
}

function isLocalFileUri(uri: string): boolean {
    return uri.startsWith('file://') || uri.startsWith('content://')
}

const extensionForFormat = { jpeg: 'jpg', png: 'png', webp: 'webp' } as const

async function readBlob(fetcher: Fetcher, uri: string): Promise<Blob> {
    return (await fetchWithTimeout(fetcher, uri, undefined, UPLOAD_TIMEOUT_MS)).blob()
}

/**
 * Strip one image, reporting a refusal as a typed API error so the composer
 * shows a message instead of an unhandled failure. A file this cannot be done
 * to never reaches the server: its bytes still carry the place it was taken.
 */
function stripOrFail(bytes: Uint8Array, format: StrippableImageFormat) {
    try {
        return stripImageMetadataBytes(bytes, format)
    } catch (error) {
        throw new MobileApiError(
            0,
            'metadata_unstrippable',
            error instanceof Error ? error.message : ''
        )
    }
}

interface StrippedNativeImage {
    readonly uri: string
    readonly size: number
    /** The cache copy to remove once the upload finished, when one was made. */
    readonly temporaryUri: string | null
}

/**
 * Read, strip and park one picked image. The upload then streams the copy that
 * carries no metadata, and `uploadPickedMedia` removes that copy afterwards.
 */
async function stripNativeImage(
    nativeFileSystem: NativeFileSystem,
    file: PickedMediaFile,
    format: StrippableImageFormat
): Promise<StrippedNativeImage> {
    const encoded = await nativeFileSystem.readAsStringAsync(file.uri, { encoding: 'base64' })
    const stripped = stripOrFail(base64ToBytes(encoded), format)
    const size = stripped.bytes.byteLength
    if (!stripped.changed) return { uri: file.uri, size, temporaryUri: null }
    const directory = nativeFileSystem.cacheDirectory
    if (directory === null) throw new MobileApiError(0, 'metadata_unstrippable', '')
    const name = `postdot-upload-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.${extensionForFormat[format]}`
    const temporaryUri = `${directory}${name}`
    try {
        await nativeFileSystem.writeAsStringAsync(temporaryUri, bytesToBase64(stripped.bytes), {
            encoding: 'base64',
        })
    } catch (error) {
        // A half-written cache copy is not worth keeping.
        await nativeFileSystem
            .deleteAsync(temporaryUri, { idempotent: true })
            .catch(() => undefined)
        throw error
    }
    return { uri: temporaryUri, size, temporaryUri }
}

/** The web half of the same step: the picked blob becomes a stripped blob. */
async function stripWebImage(
    blob: Blob,
    format: StrippableImageFormat
): Promise<{ readonly blob: Blob; readonly size: number }> {
    const stripped = stripOrFail(new Uint8Array(await blob.arrayBuffer()), format)
    if (!stripped.changed) return { blob, size: blob.size }
    const next = new Blob([stripped.bytes as unknown as BlobPart], { type: blob.type })
    return { blob: next, size: next.size }
}

/**
 * Fetch the upload policy, strip privacy metadata from an image, enforce the
 * policy on what is left, then reserve, upload and finalize one picked file.
 * Returns the stored asset id.
 *
 * The server PUT streams a raw body (`parse: 'none'`), so native uploads use
 * `expo-file-system` binary upload and web uploads send the blob raw. A
 * multipart FormData body would store the boundaries as part of the file.
 *
 * Stripping happens before the reservation: the size the server is told is
 * the size it stores, and the bytes that travel never carry the place the
 * photo was taken.
 */
export async function uploadPickedMedia(
    serverUrl: string,
    client: PostdotClient,
    credentials: MobileCredentials,
    projectId: string,
    file: PickedMediaFile,
    fetcher: Fetcher = fetch,
    injectedFileSystem?: NativeUploadFileSystem | null
): Promise<string> {
    const policy = await fetchUploadPolicy(client, projectId)
    const nativeFileSystem =
        injectedFileSystem ?? (isLocalFileUri(file.uri) ? await loadNativeFileSystem() : null)

    let uploadUri = file.uri
    let size = file.size
    let blob: Blob | null = null
    let temporaryUri: string | null = null

    try {
        // Refuse a pick the policy already rules out before reading its bytes:
        // a rejected 40 MB photo should not travel through memory first.
        assertUploadAllowed({ mimeType: file.mimeType, size: file.size }, policy)
        const format = imageFormatFor(file)
        if (format !== null) {
            if (nativeFileSystem !== null) {
                const stripped = await stripNativeImage(nativeFileSystem, file, format)
                uploadUri = stripped.uri
                temporaryUri = stripped.temporaryUri
                size = stripped.size
            } else {
                const stripped = await stripWebImage(await readBlob(fetcher, file.uri), format)
                blob = stripped.blob
                size = stripped.size
            }
        }
        if (size === undefined && nativeFileSystem !== null) {
            const info = await nativeFileSystem.getInfoAsync(uploadUri)
            if (info.exists && typeof info.size === 'number') size = info.size
        }
        if (size === undefined && nativeFileSystem === null) {
            blob ??= await readBlob(fetcher, file.uri)
            size = blob.size
        }
        // The second look is the one the server will see: the stripped bytes,
        // whose size can differ from what the picker reported.
        assertUploadAllowed({ mimeType: file.mimeType, size }, policy)

        const reservation = unwrap(
            await client.api.projects({ projectId }).media.uploads.post({
                originalFilename: file.fileName,
                ...(file.mimeType ? { contentType: file.mimeType } : {}),
                ...(size === undefined ? {} : { expectedSize: size }),
                ...(file.editorState === undefined ? {} : { editorState: file.editorState }),
            })
        )
        const intentId = reservation.upload.intentId
        const uploadUrl = `${serverUrl}/api/projects/${encodeURIComponent(projectId)}/media/uploads/${encodeURIComponent(intentId)}`
        const headers = {
            ...authHeaders(credentials),
            'content-type': file.mimeType ?? blob?.type ?? 'application/octet-stream',
        }

        if (nativeFileSystem !== null) {
            // The native uploader cannot be aborted; the race only bounds how
            // long the person waits. A late finish leaves an unused
            // reservation that the server expires on its reconcile pass.
            // httpMethod must be explicit: the legacy uploader defaults to
            // POST, the bytes route accepts PUT only, and a POST there is a
            // 404 that leaves the reservation reserved (QA F1). The headers
            // ride the SDK 54 `headers` option; the pre-54 `httpHeaders`
            // name is dropped by the bridge, which sent no cookie at all.
            const uploaded = await withUploadTimeout(
                nativeFileSystem.uploadAsync(uploadUrl, uploadUri, {
                    headers,
                    httpMethod: 'PUT',
                    uploadType: nativeFileSystem.FileSystemUploadType.BINARY_CONTENT,
                }),
                UPLOAD_TIMEOUT_MS
            )
            if (uploaded.status < 200 || uploaded.status >= 300) {
                let details: unknown = null
                try {
                    details = JSON.parse(uploaded.body) as unknown
                } catch {
                    details = null
                }
                throw parseApiError(uploaded.status, details)
            }
        } else {
            blob ??= await readBlob(fetcher, file.uri)
            const uploaded = await fetchWithTimeout(
                fetcher,
                uploadUrl,
                {
                    method: 'PUT',
                    credentials: 'omit',
                    redirect: 'error',
                    headers,
                    body: blob,
                },
                UPLOAD_TIMEOUT_MS
            )
            if (!uploaded.ok) {
                throw parseApiError(uploaded.status, await uploaded.json().catch(() => null))
            }
        }

        const finalized = unwrap(
            await client.api.projects({ projectId }).media.uploads({ intentId }).finalize.post()
        )
        return finalized.media.asset.id
    } finally {
        if (temporaryUri !== null && nativeFileSystem !== null) {
            await nativeFileSystem
                .deleteAsync(temporaryUri, { idempotent: true })
                .catch(() => undefined)
        }
    }
}
