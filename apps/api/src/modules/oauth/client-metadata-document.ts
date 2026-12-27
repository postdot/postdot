import {
    createNetworkControlledFetcher,
    CustomHttpPolicyError,
    CustomHttpResolutionError,
    type CustomHttpFetcher,
    type CustomHttpRequester,
    type ResolveHostname,
} from '@postdot/custom-http'
import type { OAuthClientRecord, OAuthStore } from '@postdot/db'

/**
 * Client ID Metadata Documents (draft-ietf-oauth-client-id-metadata-document-00),
 * the registration mechanism the MCP authorization specification now prefers over
 * dynamic registration: the client's `client_id` is an HTTPS URL, and the
 * authorization server reads the client's name and redirect URIs from that URL.
 *
 * The URL is attacker-controlled, so it is treated as untrusted input: HTTPS only,
 * no URL credentials or fragment, no IP literal or local host name, no redirects,
 * a size cap and a timeout, and a cache with bounds. The fetch itself goes through
 * the shared network-controlled fetcher, which resolves the host name, refuses
 * metadata and private address ranges, and pins the connection to the verified
 * address so a rebinding answer between the check and the connect cannot redirect
 * the request inward. A refusal is silent to the caller (an unknown client is an
 * unknown client) but is recorded for tests and for the log line the route may write.
 */

export type ClientMetadataRefusal =
    | 'not_a_url'
    | 'insecure'
    | 'credentials_in_url'
    | 'fragment_not_allowed'
    | 'blocked_host'
    | 'fetch_failed'
    | 'redirected'
    | 'too_large'
    | 'timed_out'
    | 'not_json'
    | 'client_id_mismatch'
    | 'missing_redirect_uris'
    | 'invalid_redirect_uri'
    | 'confidential_client'
    | 'unsupported_grant'

export interface ClientMetadataDocument {
    readonly clientId: string
    readonly clientName: string
    readonly redirectUris: readonly string[]
    readonly grantTypes: readonly string[]
    readonly responseTypes: readonly string[]
}

export type ClientMetadataResult =
    | { readonly ok: true; readonly client: ClientMetadataDocument }
    | { readonly ok: false; readonly reason: ClientMetadataRefusal }

export interface ClientMetadataResolver {
    resolve(clientId: string): Promise<ClientMetadataResult>
    /** The reason the most recent resolve refused this URL, for logs and tests. */
    lastRefusal(clientId: string): ClientMetadataRefusal | null
}

export interface ClientMetadataResolverOptions {
    /** Full fetch override, used by tests; the default is the network-controlled fetcher. */
    readonly fetch?: CustomHttpFetcher
    /** Host name resolution and transport, forwarded to the network-controlled fetcher. */
    readonly resolveHostname?: ResolveHostname
    readonly requester?: CustomHttpRequester
    readonly now?: () => number
    readonly timeoutMs?: number
    readonly maxBytes?: number
    readonly cacheTtlMs?: number
    readonly maxEntries?: number
}

const defaultTimeoutMs = 5_000
const defaultMaxBytes = 64 * 1024
const defaultCacheTtlMs = 10 * 60 * 1_000
const defaultMaxEntries = 200
const maximumRedirectUris = 10
const clientNameLimit = 100

const supportedGrantTypes = ['authorization_code', 'refresh_token'] as const
const supportedResponseTypes = ['code'] as const

/** Host names that never serve a legitimate client document. */
const blockedHostSuffixes = ['.localhost', '.local', '.internal', '.home.arpa'] as const
const blockedHostNames = new Set([
    'localhost',
    'metadata.google.internal',
    'metadata',
    'instance-data',
])

function loopbackClass(hostname: string): string | null {
    const normalized = hostname.replace(/^\[(.*)\]$/u, '$1').toLowerCase()
    return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1'
        ? 'loopback'
        : null
}

/**
 * Whether a redirect URI may be registered: HTTPS, or HTTP on loopback without a
 * fragment. The same rule dynamic registration applies, so one client cannot reach
 * a weaker target by choosing a different registration mechanism.
 */
export function isAllowedRedirectUri(value: string): boolean {
    if (value.includes('#')) return false
    try {
        const url = new URL(value)
        if (url.username !== '' || url.password !== '') return false
        if (url.hostname.includes('*')) return false
        if (url.protocol === 'https:') return true
        return url.protocol === 'http:' && loopbackClass(url.hostname) !== null
    } catch {
        return false
    }
}

function isBlockedHost(hostname: string): boolean {
    const host = hostname
        .toLowerCase()
        .replace(/^\[|\]$/gu, '')
        .replace(/\.+$/u, '')
    if (blockedHostNames.has(host)) return true
    if (blockedHostSuffixes.some(suffix => host.endsWith(suffix))) return true
    // Any IP literal: a client document is published on a named host in practice,
    // and refusing literals removes the whole private, link-local and cloud
    // metadata address space without a range table to get wrong.
    if (host.includes(':')) return true
    if (/^\d{1,3}(\.\d{1,3}){3}$/u.test(host)) return true
    return false
}

function parseClientId(value: string): URL | ClientMetadataRefusal {
    let url: URL
    try {
        url = new URL(value)
    } catch {
        return 'not_a_url'
    }
    if (url.protocol !== 'https:') return 'insecure'
    if (url.username !== '' || url.password !== '') return 'credentials_in_url'
    if (url.hash !== '') return 'fragment_not_allowed'
    if (isBlockedHost(url.hostname)) return 'blocked_host'
    return url
}

function stringList(value: unknown): string[] | null {
    if (value === undefined) return []
    if (!Array.isArray(value)) return null
    return value.filter((item): item is string => typeof item === 'string')
}

/** Validates a fetched document against the draft, or says why it is unusable. */
export function readClientMetadataDocument(value: unknown, clientId: string): ClientMetadataResult {
    if (typeof value !== 'object' || value === null) return { ok: false, reason: 'not_json' }
    const document = value as Record<string, unknown>
    if (document.client_id !== clientId) return { ok: false, reason: 'client_id_mismatch' }
    if (document.token_endpoint_auth_method !== undefined) {
        // Only public clients exchange tokens here: the authorization code and
        // its PKCE verifier authenticate the exchange, so a client that also
        // supports `none` is read as a public client even when its document
        // prefers a confidential method such as ChatGPT's private_key_jwt. A
        // client that cannot do `none` at all keeps its secret with DCR or with
        // an operator who registered it by hand.
        if (document.token_endpoint_auth_method !== 'none') {
            const methods = stringList(document.token_endpoint_auth_methods_supported)
            if (methods === null || !methods.includes('none')) {
                return { ok: false, reason: 'confidential_client' }
            }
        }
    }
    const redirectUris = stringList(document.redirect_uris)
    if (redirectUris === null || redirectUris.length === 0) {
        return { ok: false, reason: 'missing_redirect_uris' }
    }
    if (redirectUris.length > maximumRedirectUris) {
        return { ok: false, reason: 'invalid_redirect_uri' }
    }
    if (!redirectUris.every(isAllowedRedirectUri)) {
        return { ok: false, reason: 'invalid_redirect_uri' }
    }
    const grantTypes = stringList(document.grant_types)
    if (grantTypes === null) return { ok: false, reason: 'unsupported_grant' }
    const listed = grantTypes.length === 0 ? ['authorization_code', 'refresh_token'] : grantTypes
    // Grants this server cannot run (ChatGPT also lists jwt-bearer) are dropped,
    // not refused: the document stands or falls on the code flow it needs here.
    const grants = listed.filter(grant =>
        (supportedGrantTypes as readonly string[]).includes(grant)
    )
    if (!grants.includes('authorization_code')) {
        return { ok: false, reason: 'unsupported_grant' }
    }
    const responseTypes = stringList(document.response_types)
    if (
        responseTypes === null ||
        responseTypes.some(type => !(supportedResponseTypes as readonly string[]).includes(type))
    ) {
        return { ok: false, reason: 'not_json' }
    }
    const name =
        typeof document.client_name === 'string' && document.client_name.trim().length > 0
            ? document.client_name.trim().slice(0, clientNameLimit)
            : new URL(clientId).host
    return {
        ok: true,
        client: {
            clientId,
            clientName: name,
            redirectUris,
            grantTypes: [...grants],
            responseTypes: ['code'],
        },
    }
}

/** Reads a body without trusting its length header. */
async function readBounded(response: Response, maxBytes: number): Promise<string | null> {
    if (response.body === null) return ''
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value === undefined) continue
        total += value.byteLength
        if (total > maxBytes) {
            await reader.cancel().catch(() => undefined)
            return null
        }
        chunks.push(value)
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        merged.set(chunk, offset)
        offset += chunk.byteLength
    }
    return new TextDecoder().decode(merged)
}

/**
 * Maps a fetch failure to the refusal the caller records. A host that resolved to
 * a metadata or private address is refused as a blocked host; a name that did not
 * resolve, or any other transport failure, is a failed fetch; a body over the cap
 * is too large; an aborted clock is a timeout.
 */
function refusalForFetchError(error: unknown): ClientMetadataRefusal {
    if (error instanceof CustomHttpPolicyError) return 'blocked_host'
    if (error instanceof CustomHttpResolutionError) return 'fetch_failed'
    if (error instanceof Error && error.name === 'TimeoutError') return 'timed_out'
    if (error instanceof Error && error.name === 'AbortError') return 'timed_out'
    if (error instanceof Error && error.message.includes('exceeded the configured limit')) {
        return 'too_large'
    }
    return 'fetch_failed'
}

export function createClientMetadataResolver(
    options: ClientMetadataResolverOptions = {}
): ClientMetadataResolver {
    const now = options.now ?? Date.now
    const timeoutMs = options.timeoutMs ?? defaultTimeoutMs
    const maxBytes = options.maxBytes ?? defaultMaxBytes
    const cacheTtlMs = options.cacheTtlMs ?? defaultCacheTtlMs
    const maxEntries = options.maxEntries ?? defaultMaxEntries
    // The default fetcher resolves the host name, refuses metadata and private
    // address ranges, and pins the connection to the verified address, so neither
    // a host name that resolves inward nor a rebinding answer between the check
    // and the connect can turn this server-side fetch into SSRF. Tests override
    // `fetch` to exercise document validation without a network.
    const fetcher: CustomHttpFetcher =
        options.fetch ??
        createNetworkControlledFetcher({
            maxResponseBytes: maxBytes,
            ...(options.resolveHostname === undefined
                ? {}
                : { resolveHostname: options.resolveHostname }),
            ...(options.requester === undefined ? {} : { requester: options.requester }),
        })
    const cache = new Map<
        string,
        { readonly client: ClientMetadataDocument; readonly expiresAt: number }
    >()
    const refusals = new Map<string, ClientMetadataRefusal>()

    const remember = (clientId: string, reason: ClientMetadataRefusal): ClientMetadataResult => {
        refusals.set(clientId, reason)
        return { ok: false, reason }
    }

    return {
        async resolve(clientId: string): Promise<ClientMetadataResult> {
            const cached = cache.get(clientId)
            if (cached !== undefined && cached.expiresAt > now()) {
                refusals.delete(clientId)
                return { ok: true, client: cached.client }
            }
            if (cached !== undefined) cache.delete(clientId)

            const parsed = parseClientId(clientId)
            if (typeof parsed === 'string') return remember(clientId, parsed)

            let response: Response
            try {
                response = await fetcher(parsed.href, {
                    method: 'GET',
                    redirect: 'manual',
                    headers: { accept: 'application/json', 'accept-encoding': 'identity' },
                    signal: AbortSignal.timeout(timeoutMs),
                })
            } catch (error) {
                return remember(clientId, refusalForFetchError(error))
            }
            // No redirects: a document URL that moves is not the URL the client
            // presented, and following one is the classic way past a host check.
            if (response.status >= 300 && response.status < 400) {
                return remember(clientId, 'redirected')
            }
            if (!response.ok) return remember(clientId, 'fetch_failed')
            let body: string | null
            try {
                body = await readBounded(response, maxBytes)
            } catch (error) {
                return remember(clientId, refusalForFetchError(error))
            }
            if (body === null) return remember(clientId, 'too_large')
            let parsedBody: unknown
            try {
                parsedBody = JSON.parse(body)
            } catch {
                return remember(clientId, 'not_json')
            }
            const result = readClientMetadataDocument(parsedBody, clientId)
            if (!result.ok) return remember(clientId, result.reason)

            if (cache.size >= maxEntries) {
                const oldest = cache.keys().next()
                if (!oldest.done) cache.delete(oldest.value)
            }
            cache.set(clientId, { client: result.client, expiresAt: now() + cacheTtlMs })
            refusals.delete(clientId)
            return result
        },
        lastRefusal(clientId: string): ClientMetadataRefusal | null {
            return refusals.get(clientId) ?? null
        },
    }
}

/**
 * Whether this client identifies itself with a metadata document URL rather than
 * a registration. Only the shape is decided here; whether the document answers is
 * the resolver's call.
 */
export function isClientMetadataDocumentId(clientId: string): boolean {
    try {
        return new URL(clientId).protocol === 'https:'
    } catch {
        return false
    }
}

/** The stored-client shape a metadata document stands in for. */
export function clientRecordFromDocument(
    document: ClientMetadataDocument,
    now: number
): OAuthClientRecord {
    return {
        clientId: document.clientId,
        clientSecretHash: null,
        name: document.clientName,
        redirectUris: document.redirectUris,
        grantTypes: document.grantTypes,
        responseTypes: document.responseTypes,
        tokenEndpointAuthMethod: 'none',
        registrationTokenHash: null,
        createdAt: now,
    }
}

/**
 * One client lookup for every surface that needs a client. A client identified by
 * a metadata document is re-read on every use, so the name and redirect URIs on the
 * consent screen and in the token request are the ones the client publishes now: a
 * republished document is picked up, and a document that stops answering ends the
 * connection instead of leaving its last row behind to be trusted forever. The
 * resolver caches successes for its TTL and never caches a refusal. Other clients
 * are registrations (dynamic, or made by an operator) and come from the row.
 */
export function createClientLookup(
    store: OAuthStore,
    resolver?: ClientMetadataResolver,
    now: () => number = Date.now
): (clientId: string) => Promise<OAuthClientRecord | null> {
    return async (clientId: string) => {
        if (resolver !== undefined && isClientMetadataDocumentId(clientId)) {
            const resolved = await resolver.resolve(clientId)
            if (!resolved.ok) return null
            const client = clientRecordFromDocument(resolved.client, now())
            // The consent and token surfaces read a client row, and the schema keeps
            // authorization requests tied to one, so a document becomes a row on first
            // use. The insert updates the row on conflict, so the latest document wins.
            await store.registerClient(client)
            return client
        }
        return store.getClient(clientId)
    }
}
