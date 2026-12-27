import type { OAuthClientRecord, OAuthGrantRecord, OAuthStore } from '@postdot/db'
import { Elysia } from 'elysia'

import { FixedWindowRateLimiter, rateLimitKey } from '../rate-limit'
import { createClientLookup, type ClientMetadataResolver } from './client-metadata-document'
import {
    formatUserCode,
    generateUserCode,
    hashesEqual,
    isValidCodeVerifier,
    normalizeUserCode,
    oauthBrowserCookieName,
    pkceS256Challenge,
    randomToken,
    sha256Hex,
    signBrowserBinding,
} from './crypto'
import {
    oauthApiResource,
    oauthConsentCapabilities,
    oauthOfflineAccessScope,
    oauthSupportedScopes,
    parseOAuthScope,
    resolveRequestedResource,
    scopeStringFor,
    toCapabilityList,
} from './scopes'

export const oauthCliClientId = 'postdot-cli'
export const oauthCliClientName = 'Postdot CLI'

const deviceCodeGrantType = 'urn:ietf:params:oauth:grant-type:device_code'
const accessTokenTtlMs = 60 * 60 * 1_000
const refreshTokenTtlMs = 30 * 24 * 60 * 60 * 1_000
const authorizationRequestTtlMs = 10 * 60 * 1_000
const deviceRequestTtlMs = 10 * 60 * 1_000
const devicePollIntervalSeconds = 5
const supportedGrantTypes = ['authorization_code', 'refresh_token', deviceCodeGrantType] as const
const supportedTokenAuthMethods = ['none', 'client_secret_basic', 'client_secret_post'] as const

export interface OAuthRoutesOptions {
    readonly store: OAuthStore
    readonly now?: () => number
    /**
     * Issuer origin from server configuration. Discovery, metadata, resource
     * indicators and `iss` always use it, never the request Host header.
     */
    readonly issuer?: string
    /** HMAC secret for the browser-binding cookie (see `crypto.ts`). */
    readonly cookieSecret?: string
    /** Studio page the browser lands on for consent (SPEC-023 section 4). */
    readonly consentPath?: string
    /** Studio page where a person approves a device code. */
    readonly devicePath?: string
    /**
     * Studio origin when it differs from the API issuer (local development);
     * consent and device pages live there, protocol endpoints stay here.
     */
    readonly webOrigin?: string
    /**
     * Client ID Metadata Documents. A client may present an HTTPS URL as its
     * `client_id` instead of registering first; this resolves and validates it.
     */
    readonly clientMetadata?: ClientMetadataResolver
}

const hidden = () => ({ detail: { hide: true } })

function requestOrigin(request: Request): string {
    return new URL(request.url).origin
}

function oauthError(
    status: number,
    error: string,
    description: string,
    headers: Record<string, string> = {}
): Response {
    return Response.json(
        { error, error_description: description },
        { status, headers: { 'cache-control': 'no-store', ...headers } }
    )
}

function appendParams(uri: string, params: Record<string, string>): string {
    const url = new URL(uri)
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
    return url.href
}

function loopbackClass(hostname: string): string | null {
    const normalized = hostname.replace(/^\[(.*)\]$/u, '$1').toLowerCase()
    return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1'
        ? 'loopback'
        : null
}

function isValidRegistrationRedirectUri(value: string): boolean {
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

/** Exact match, except loopback ports may vary between registration and request (RFC 8252). */
function redirectUriMatches(registered: readonly string[], candidate: string): boolean {
    if (candidate.includes('#')) return false
    if (registered.includes(candidate)) return true
    let candidateUrl: URL
    try {
        candidateUrl = new URL(candidate)
    } catch {
        return false
    }
    if (candidateUrl.protocol !== 'http:' || loopbackClass(candidateUrl.hostname) === null) {
        return false
    }
    return registered.some(registeredUri => {
        try {
            const url = new URL(registeredUri)
            return (
                url.protocol === 'http:' &&
                loopbackClass(url.hostname) !== null &&
                url.pathname === candidateUrl.pathname &&
                url.search === candidateUrl.search
            )
        } catch {
            return false
        }
    })
}

function parseBasicCredentials(request: Request): { id: string; secret: string } | null {
    const header = request.headers.get('authorization') ?? ''
    const match = /^Basic\s+(\S+)$/iu.exec(header)
    if (match === null) return null
    try {
        const decoded = Buffer.from(match[1]!, 'base64').toString('utf8')
        const colon = decoded.indexOf(':')
        if (colon < 0) return null
        const decodePart = (part: string) => {
            try {
                return decodeURIComponent(part)
            } catch {
                return part
            }
        }
        return {
            id: decodePart(decoded.slice(0, colon)),
            secret: decodePart(decoded.slice(colon + 1)),
        }
    } catch {
        return null
    }
}

interface ResolvedClient {
    readonly clientId: string
    readonly clientName: string
    readonly grantTypes: readonly string[]
    readonly client: OAuthClientRecord | null
}

async function resolveTokenClient(
    lookupClient: (clientId: string) => Promise<OAuthClientRecord | null>,
    request: Request,
    form: URLSearchParams,
    grantType: string
): Promise<ResolvedClient | Response> {
    const basic = parseBasicCredentials(request)
    const clientId = basic?.id ?? form.get('client_id') ?? undefined
    if (clientId === undefined || clientId.length === 0) {
        return oauthError(401, 'invalid_client', 'Client authentication required', {
            'www-authenticate': 'Basic realm="Postdot"',
        })
    }
    if (clientId === oauthCliClientId) {
        if (grantType !== deviceCodeGrantType && grantType !== 'refresh_token') {
            return oauthError(400, 'unauthorized_client', 'The CLI client cannot use this grant')
        }
        return {
            clientId,
            clientName: oauthCliClientName,
            grantTypes: [deviceCodeGrantType, 'refresh_token'],
            client: null,
        }
    }
    const client = await lookupClient(clientId)
    if (client === null) {
        return oauthError(401, 'invalid_client', 'Unknown client', {
            'www-authenticate': 'Basic realm="Postdot"',
        })
    }
    if (client.tokenEndpointAuthMethod !== 'none') {
        const presented = basic?.secret ?? form.get('client_secret') ?? undefined
        if (
            presented === undefined ||
            client.clientSecretHash === null ||
            !hashesEqual(sha256Hex(presented), client.clientSecretHash)
        ) {
            return oauthError(401, 'invalid_client', 'Client authentication failed', {
                'www-authenticate': 'Basic realm="Postdot"',
            })
        }
    }
    return {
        clientId: client.clientId,
        clientName: client.name,
        grantTypes: client.grantTypes,
        client,
    }
}

async function issueTokenPair(
    store: OAuthStore,
    grant: OAuthGrantRecord,
    options: { readonly refresh: boolean; readonly now: number; readonly familyId?: string }
): Promise<Record<string, unknown>> {
    const accessToken = `postdot_oat_${randomToken(32)}`
    const refreshToken = options.refresh ? `postdot_ort_${randomToken(32)}` : null
    await store.issueTokenPair({
        id: crypto.randomUUID(),
        grantId: grant.id,
        familyId: options.familyId ?? crypto.randomUUID(),
        accessHash: sha256Hex(accessToken),
        refreshHash: refreshToken === null ? null : sha256Hex(refreshToken),
        accessExpiresAt: options.now + accessTokenTtlMs,
        refreshExpiresAt: options.refresh ? options.now + refreshTokenTtlMs : null,
        now: options.now,
    })
    return {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: accessTokenTtlMs / 1_000,
        scope: scopeStringFor(toCapabilityList(grant.capabilities), { refresh: options.refresh }),
        ...(refreshToken === null ? {} : { refresh_token: refreshToken }),
    }
}

function tokenResponse(body: Record<string, unknown>): Response {
    return Response.json(body, {
        headers: { 'cache-control': 'no-store', pragma: 'no-cache' },
    })
}

async function readForm(request: Request): Promise<URLSearchParams | Response> {
    const contentType = request.headers.get('content-type') ?? ''
    if (!contentType.includes('application/x-www-form-urlencoded')) {
        return oauthError(
            400,
            'invalid_request',
            'Expected an application/x-www-form-urlencoded body'
        )
    }
    return new URLSearchParams(await request.text())
}

function metadataFor(issuer: string) {
    return {
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/oauth/token`,
        revocation_endpoint: `${issuer}/oauth/revoke`,
        registration_endpoint: `${issuer}/oauth/register`,
        device_authorization_endpoint: `${issuer}/oauth/device/code`,
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: [...supportedGrantTypes],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: [...supportedTokenAuthMethods],
        // Claude, ChatGPT and VS Code read a client document only when this is
        // advertised; without it they fall back to dynamic registration.
        client_id_metadata_document_supported: true,
        revocation_endpoint_auth_methods_supported: [...supportedTokenAuthMethods],
        scopes_supported: [...oauthSupportedScopes],
        // Every authorization response carries `iss`; the specification asks a
        // server that does to say so here (RFC 9207).
        authorization_response_iss_parameter_supported: true,
    }
}

function protectedResourceFor(issuer: string) {
    return {
        resource: `${issuer}/mcp`,
        authorization_servers: [issuer],
        // Only what consent can grant. A client that finds no `scope` in the 401
        // requests exactly this list, and `offline_access` is not a resource
        // requirement, so it stays out of this document.
        scopes_supported: [...oauthConsentCapabilities],
        bearer_methods_supported: ['header'],
        resource_name: 'Postdot MCP',
    }
}

/**
 * The OAuth 2.1 authorization server surface (SPEC-023, ADR-111): discovery,
 * dynamic registration, authorization, tokens, revocation and the device flow.
 * Consent itself happens in Studio and calls the session APIs in
 * `consent-routes.ts`, so the browser never carries scope or project choices
 * the server has not stored.
 */
export function createOAuthRoutes(options: OAuthRoutesOptions) {
    const store = options.store
    const now = options.now ?? Date.now
    const consentPath = options.consentPath ?? '/oauth/consent'
    const devicePath = options.devicePath ?? '/oauth/device'
    const browserOrigin = options.webOrigin?.replace(/\/+$/u, '')
    const registerLimiter = new FixedWindowRateLimiter(60, 60 * 60 * 1_000)
    const tokenLimiter = new FixedWindowRateLimiter(120, 60 * 1_000)
    const deviceLimiter = new FixedWindowRateLimiter(30, 60 * 60 * 1_000)
    const authorizeIpLimiter = new FixedWindowRateLimiter(30, 60 * 1_000)
    const authorizeClientLimiter = new FixedWindowRateLimiter(60, 60 * 60 * 1_000)
    const revokeLimiter = new FixedWindowRateLimiter(60, 60 * 1_000)
    const configuredIssuer = options.issuer?.replace(/\/+$/u, '')
    const cookieSecret = options.cookieSecret ?? randomToken(32)
    const issuerOf = (request: Request) => configuredIssuer ?? requestOrigin(request)
    const lookupClient = createClientLookup(store, options.clientMetadata)
    let lastSweepAt = 0
    const maybeSweep = () => {
        const current = now()
        if (current - lastSweepAt > 60 * 60 * 1_000) {
            lastSweepAt = current
            void store.sweepExpired(current).catch(() => undefined)
        }
    }

    return new Elysia({ name: 'postdot-oauth' })
        .get('/.well-known/oauth-authorization-server', hidden(), ({ request }) =>
            metadataFor(issuerOf(request))
        )
        .get('/.well-known/oauth-protected-resource/mcp', hidden(), ({ request }) =>
            protectedResourceFor(issuerOf(request))
        )
        .get('/.well-known/oauth-protected-resource', hidden(), ({ request }) =>
            protectedResourceFor(issuerOf(request))
        )
        .post('/oauth/register', { ...hidden(), parse: 'none' }, async ({ request }) => {
            maybeSweep()
            if (!registerLimiter.allow(rateLimitKey(request, 'register'), now())) {
                return oauthError(429, 'invalid_request', 'Too many registration requests')
            }
            const body: unknown = await request.json().catch(() => null)
            if (typeof body !== 'object' || body === null) {
                return oauthError(400, 'invalid_client_metadata', 'A JSON object body is required')
            }
            const input = body as Record<string, unknown>
            const redirectUris = input.redirect_uris
            if (
                !Array.isArray(redirectUris) ||
                redirectUris.length === 0 ||
                redirectUris.length > 10 ||
                redirectUris.some(
                    uri => typeof uri !== 'string' || !isValidRegistrationRedirectUri(uri)
                )
            ) {
                return oauthError(
                    400,
                    'invalid_redirect_uri',
                    'Every redirect URI must be HTTPS, or HTTP on a loopback address, without a fragment'
                )
            }
            const grantTypes =
                input.grant_types === undefined
                    ? ['authorization_code', 'refresh_token']
                    : input.grant_types
            if (
                !Array.isArray(grantTypes) ||
                grantTypes.length === 0 ||
                grantTypes.some(
                    grant =>
                        typeof grant !== 'string' ||
                        !(supportedGrantTypes as readonly string[]).includes(grant)
                )
            ) {
                return oauthError(400, 'invalid_client_metadata', 'Unsupported grant_types')
            }
            const responseTypes =
                input.response_types === undefined ? ['code'] : input.response_types
            if (!Array.isArray(responseTypes) || responseTypes.some(type => type !== 'code')) {
                return oauthError(
                    400,
                    'invalid_client_metadata',
                    'Only response_type code is supported'
                )
            }
            const authMethod =
                typeof input.token_endpoint_auth_method === 'string'
                    ? input.token_endpoint_auth_method
                    : 'none'
            if (!(supportedTokenAuthMethods as readonly string[]).includes(authMethod)) {
                return oauthError(
                    400,
                    'invalid_client_metadata',
                    'Unsupported token_endpoint_auth_method'
                )
            }
            const clientName =
                typeof input.client_name === 'string' && input.client_name.trim().length > 0
                    ? input.client_name.trim().slice(0, 100)
                    : 'Unnamed client'
            const clientId = crypto.randomUUID()
            const clientSecret = authMethod === 'none' ? null : randomToken(32)
            const registrationToken = randomToken(32)
            const createdAt = now()
            await store.registerClient({
                clientId,
                clientSecretHash: clientSecret === null ? null : sha256Hex(clientSecret),
                name: clientName,
                redirectUris: redirectUris as string[],
                grantTypes: grantTypes as string[],
                responseTypes: responseTypes as string[],
                tokenEndpointAuthMethod: authMethod,
                registrationTokenHash: sha256Hex(registrationToken),
                createdAt,
            })
            return Response.json(
                {
                    client_id: clientId,
                    client_name: clientName,
                    redirect_uris: redirectUris,
                    grant_types: grantTypes,
                    response_types: responseTypes,
                    token_endpoint_auth_method: authMethod,
                    registration_access_token: registrationToken,
                    client_id_issued_at: Math.floor(createdAt / 1_000),
                    ...(clientSecret === null
                        ? {}
                        : { client_secret: clientSecret, client_secret_expires_at: 0 }),
                },
                { status: 201, headers: { 'cache-control': 'no-store' } }
            )
        })
        .delete(
            '/oauth/register/:clientId',
            { ...hidden(), parse: 'none' },
            async ({ params, request }) => {
                const bearer = /^Bearer\s+(\S+)$/iu.exec(
                    request.headers.get('authorization') ?? ''
                )?.[1]
                if (bearer === undefined) {
                    return oauthError(
                        401,
                        'invalid_client',
                        'A registration access token is required'
                    )
                }
                const client = await store.getClient(params.clientId)
                if (
                    client === null ||
                    client.registrationTokenHash === null ||
                    !hashesEqual(sha256Hex(bearer), client.registrationTokenHash)
                ) {
                    return oauthError(
                        403,
                        'invalid_client',
                        'The registration token does not match this client'
                    )
                }
                await store.deleteClient(params.clientId, now())
                return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
            }
        )
        .get('/oauth/authorize', { ...hidden(), parse: 'none' }, async ({ request }) => {
            maybeSweep()
            if (!authorizeIpLimiter.allow(rateLimitKey(request, 'authorize-ip'), now())) {
                return oauthError(429, 'invalid_request', 'Too many authorization requests')
            }
            const query = new URL(request.url).searchParams
            const clientId = query.get('client_id')
            if (
                clientId !== null &&
                !authorizeClientLimiter.allow(`authorize-client:${clientId}`, now())
            ) {
                return oauthError(
                    429,
                    'invalid_request',
                    'Too many authorization requests for this client'
                )
            }
            const redirectUri = query.get('redirect_uri')
            const state = query.get('state')
            const client = clientId === null ? null : await lookupClient(clientId)
            // Before the redirect URI is validated, errors never redirect.
            if (client === null || clientId === null) {
                return oauthError(400, 'invalid_client', 'Unknown client_id')
            }
            if (redirectUri === null || !redirectUriMatches(client.redirectUris, redirectUri)) {
                return oauthError(
                    400,
                    'invalid_request',
                    'The redirect_uri does not match this client'
                )
            }
            const redirectError = (error: string, description: string) =>
                Response.redirect(
                    appendParams(redirectUri, {
                        error,
                        error_description: description,
                        iss: issuerOf(request),
                        ...(state === null ? {} : { state }),
                    }),
                    302
                )
            if (query.get('response_type') !== 'code') {
                return redirectError(
                    'unsupported_response_type',
                    'Only response_type code is supported'
                )
            }
            if (!client.responseTypes.includes('code')) {
                return redirectError(
                    'unauthorized_client',
                    'This client cannot use the authorization code flow'
                )
            }
            const challenge = query.get('code_challenge')
            if (challenge === null || query.get('code_challenge_method') !== 'S256') {
                return redirectError('invalid_request', 'PKCE with S256 is required')
            }
            const scopes = parseOAuthScope(query.get('scope'))
            if (scopes.some(scope => !oauthSupportedScopes.includes(scope))) {
                return redirectError('invalid_scope', 'A requested scope is not supported')
            }
            const resource = resolveRequestedResource(query.get('resource'), issuerOf(request))
            if (resource === null) {
                return redirectError(
                    'invalid_target',
                    'The requested resource is not supported by this installation'
                )
            }
            const createdAt = now()
            const requestId = crypto.randomUUID()
            await store.createAuthorizationRequest({
                id: requestId,
                clientId,
                userId: null,
                redirectUri,
                state,
                codeChallenge: challenge,
                scope: scopes.join(' '),
                resource,
                status: 'pending',
                grantId: null,
                expiresAt: createdAt + authorizationRequestTtlMs,
                createdAt,
                decidedAt: null,
            })
            const secure = issuerOf(request).startsWith('https://')
            const headers = new Headers()
            headers.append(
                'set-cookie',
                `${oauthBrowserCookieName}=${signBrowserBinding(requestId, cookieSecret)}; HttpOnly; SameSite=Lax; Path=/api/oauth; Max-Age=600${secure ? '; Secure' : ''}`
            )
            headers.set(
                'location',
                `${browserOrigin ?? issuerOf(request)}${consentPath}?request_id=${requestId}`
            )
            return new Response(null, { status: 302, headers })
        })
        .post('/oauth/token', { ...hidden(), parse: 'none' }, async ({ request }) => {
            if (!tokenLimiter.allow(rateLimitKey(request, 'token'), now())) {
                return oauthError(429, 'invalid_request', 'Too many token requests')
            }
            const formOrError = await readForm(request)
            if (formOrError instanceof Response) return formOrError
            const form = formOrError
            const grantType = form.get('grant_type')
            if (grantType === null || grantType.length === 0) {
                return oauthError(400, 'invalid_request', 'grant_type is required')
            }
            if (!(supportedGrantTypes as readonly string[]).includes(grantType)) {
                return oauthError(400, 'unsupported_grant_type', 'This grant type is not supported')
            }
            const resolved = await resolveTokenClient(lookupClient, request, form, grantType)
            if (resolved instanceof Response) return resolved
            if (!resolved.grantTypes.includes(grantType)) {
                return oauthError(
                    400,
                    'unauthorized_client',
                    'This client cannot use this grant type'
                )
            }
            const current = now()
            const requestedResource = form.get('resource')
            const resourceMismatch = (grantResource: string): Response | null => {
                if (requestedResource === null) return null
                const resolvedResource = resolveRequestedResource(
                    requestedResource,
                    issuerOf(request)
                )
                return resolvedResource !== null && resolvedResource === grantResource
                    ? null
                    : oauthError(
                          400,
                          'invalid_target',
                          'The token was not issued for the requested resource'
                      )
            }

            if (grantType === 'authorization_code') {
                const code = form.get('code')
                const redirectUri = form.get('redirect_uri')
                const verifier = form.get('code_verifier')
                if (code === null || redirectUri === null || verifier === null) {
                    return oauthError(
                        400,
                        'invalid_request',
                        'code, redirect_uri and code_verifier are required'
                    )
                }
                if (!isValidCodeVerifier(verifier)) {
                    return oauthError(400, 'invalid_grant', 'PKCE verification failed')
                }
                // Consuming first burns the code on any later mismatch, so a
                // code can never be probed twice.
                const consumed = await store.consumeAuthorizationCode(sha256Hex(code), current)
                if (consumed === null) {
                    return oauthError(
                        400,
                        'invalid_grant',
                        'The authorization code is invalid or expired'
                    )
                }
                if (
                    consumed.clientId !== resolved.clientId ||
                    consumed.redirectUri !== redirectUri
                ) {
                    return oauthError(
                        400,
                        'invalid_grant',
                        'The authorization code does not match this request'
                    )
                }
                if (!hashesEqual(pkceS256Challenge(verifier), consumed.codeChallenge)) {
                    return oauthError(400, 'invalid_grant', 'PKCE verification failed')
                }
                const grant = await store.getGrant(consumed.grantId)
                if (grant === null || grant.revokedAt !== null) {
                    return oauthError(
                        400,
                        'invalid_grant',
                        'The authorization code is invalid or expired'
                    )
                }
                const resourceErrorForCode = resourceMismatch(grant.resource)
                if (resourceErrorForCode !== null) return resourceErrorForCode
                const refresh = parseOAuthScope(consumed.scope).includes(oauthOfflineAccessScope)
                return tokenResponse(await issueTokenPair(store, grant, { refresh, now: current }))
            }

            if (grantType === 'refresh_token') {
                const presented = form.get('refresh_token')
                if (presented === null || presented.length === 0) {
                    return oauthError(400, 'invalid_request', 'refresh_token is required')
                }
                const located = await store.getTokenGrantByAnyHash(sha256Hex(presented))
                if (located !== null) {
                    const locatedGrant = await store.getGrant(located.grantId)
                    if (locatedGrant !== null) {
                        const resourceErrorForRefresh = resourceMismatch(locatedGrant.resource)
                        if (resourceErrorForRefresh !== null) return resourceErrorForRefresh
                    }
                }
                const accessToken = `postdot_oat_${randomToken(32)}`
                const refreshToken = `postdot_ort_${randomToken(32)}`
                const rotation = await store.rotateRefreshToken({
                    presentedRefreshHash: sha256Hex(presented),
                    expectedClientId: resolved.clientId,
                    newTokenId: crypto.randomUUID(),
                    newAccessHash: sha256Hex(accessToken),
                    newRefreshHash: sha256Hex(refreshToken),
                    accessExpiresAt: current + accessTokenTtlMs,
                    refreshExpiresAt: current + refreshTokenTtlMs,
                    now: current,
                })
                if (rotation !== 'rotated') {
                    return oauthError(400, 'invalid_grant', 'The refresh token is no longer valid')
                }
                const context = await store.getAccessTokenContext(sha256Hex(accessToken), current)
                if (context === null) {
                    return oauthError(500, 'server_error', 'Token issuance failed')
                }
                return tokenResponse({
                    access_token: accessToken,
                    token_type: 'Bearer',
                    expires_in: accessTokenTtlMs / 1_000,
                    scope: scopeStringFor(toCapabilityList(context.grant.capabilities), {
                        refresh: true,
                    }),
                    refresh_token: refreshToken,
                })
            }

            // Device code grant (RFC 8628 section 3.4).
            const deviceCode = form.get('device_code')
            if (deviceCode === null || deviceCode.length === 0) {
                return oauthError(400, 'invalid_request', 'device_code is required')
            }
            const deviceHash = sha256Hex(deviceCode)
            const deviceRequest = await store.getDeviceRequestByDeviceCodeHash(deviceHash)
            if (deviceRequest === null || deviceRequest.status === 'consumed') {
                return oauthError(
                    400,
                    'invalid_grant',
                    'The device code is invalid or already used'
                )
            }
            if (deviceRequest.clientId !== resolved.clientId) {
                return oauthError(
                    400,
                    'unauthorized_client',
                    'The device code was issued to another client'
                )
            }
            if (deviceRequest.status === 'denied') {
                return oauthError(400, 'access_denied', 'The user denied this request')
            }
            if (deviceRequest.expiresAt <= current) {
                return oauthError(400, 'expired_token', 'The device code has expired')
            }
            if (deviceRequest.status === 'pending') {
                const tooFast =
                    deviceRequest.lastPolledAt !== null &&
                    current - deviceRequest.lastPolledAt < devicePollIntervalSeconds * 1_000
                await store.touchDevicePoll(deviceHash, current)
                return tooFast
                    ? oauthError(400, 'slow_down', 'Poll less often')
                    : oauthError(400, 'authorization_pending', 'Waiting for the user to approve')
            }
            const consumedDevice = await store.consumeDeviceRequest(deviceHash, current)
            if (consumedDevice === null || consumedDevice.grantId === null) {
                return oauthError(
                    400,
                    'invalid_grant',
                    'The device code is invalid or already used'
                )
            }
            const grant = await store.getGrant(consumedDevice.grantId)
            if (grant === null || grant.revokedAt !== null) {
                return oauthError(
                    400,
                    'invalid_grant',
                    'The device code is invalid or already used'
                )
            }
            const resourceErrorForDevice = resourceMismatch(grant.resource)
            if (resourceErrorForDevice !== null) return resourceErrorForDevice
            return tokenResponse(
                await issueTokenPair(store, grant, {
                    refresh: parseOAuthScope(grant.scope).includes(oauthOfflineAccessScope),
                    now: current,
                })
            )
        })
        .post('/oauth/revoke', { ...hidden(), parse: 'none' }, async ({ request }) => {
            if (!revokeLimiter.allow(rateLimitKey(request, 'revoke'), now())) {
                return oauthError(429, 'invalid_request', 'Too many revocation requests')
            }
            const formOrError = await readForm(request)
            if (formOrError instanceof Response) return formOrError
            const form = formOrError
            const token = form.get('token')
            if (token === null || token.length === 0) {
                return oauthError(400, 'invalid_request', 'token is required')
            }
            const basic = parseBasicCredentials(request)
            const clientId = basic?.id ?? form.get('client_id') ?? undefined
            if (clientId === undefined || clientId.length === 0) {
                return oauthError(401, 'invalid_client', 'Client identification is required', {
                    'www-authenticate': 'Basic realm="Postdot"',
                })
            }
            if (clientId !== oauthCliClientId) {
                const client = await lookupClient(clientId)
                if (client === null) {
                    return oauthError(401, 'invalid_client', 'Unknown client', {
                        'www-authenticate': 'Basic realm="Postdot"',
                    })
                }
                if (client.tokenEndpointAuthMethod !== 'none') {
                    const presented = basic?.secret ?? form.get('client_secret') ?? undefined
                    if (
                        presented === undefined ||
                        client.clientSecretHash === null ||
                        !hashesEqual(sha256Hex(presented), client.clientSecretHash)
                    ) {
                        return oauthError(401, 'invalid_client', 'Client authentication failed')
                    }
                }
            }
            const located = await store.getTokenGrantByAnyHash(sha256Hex(token))
            if (located !== null && located.clientId !== clientId) {
                return oauthError(401, 'invalid_client', 'The token was not issued to this client')
            }
            if (located !== null) {
                await store.revokeTokenFamily(located.familyId, now())
            }
            return new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } })
        })
        .post('/oauth/device/code', { ...hidden(), parse: 'none' }, async ({ request }) => {
            if (!deviceLimiter.allow(rateLimitKey(request, 'device'), now())) {
                return oauthError(429, 'invalid_request', 'Too many device requests')
            }
            const formOrError = await readForm(request)
            if (formOrError instanceof Response) return formOrError
            const form = formOrError
            const clientId = form.get('client_id')
            if (clientId === null || clientId.length === 0) {
                return oauthError(400, 'invalid_client', 'client_id is required')
            }
            let clientName: string
            if (clientId === oauthCliClientId) {
                clientName = oauthCliClientName
            } else {
                const client = await lookupClient(clientId)
                if (client === null) {
                    return oauthError(400, 'invalid_client', 'Unknown client_id')
                }
                if (!client.grantTypes.includes(deviceCodeGrantType)) {
                    return oauthError(
                        400,
                        'unauthorized_client',
                        'This client cannot use the device flow'
                    )
                }
                clientName = client.name
            }
            const scopes = parseOAuthScope(form.get('scope'))
            if (scopes.some(scope => !oauthSupportedScopes.includes(scope))) {
                return oauthError(400, 'invalid_scope', 'A requested scope is not supported')
            }
            // The CLI calls the whole API and names no resource; a token for the
            // MCP endpoint alone would be refused at its first command.
            const resource =
                form.get('resource') === null && clientId === oauthCliClientId
                    ? oauthApiResource(issuerOf(request))
                    : resolveRequestedResource(form.get('resource'), issuerOf(request))
            if (resource === null) {
                return oauthError(
                    400,
                    'invalid_target',
                    'The requested resource is not supported by this installation'
                )
            }
            const issuer = browserOrigin ?? issuerOf(request)
            const createdAt = now()
            const deviceCode = randomToken(32)
            let userCode = generateUserCode()
            for (let attempt = 0; attempt < 3; attempt += 1) {
                try {
                    await store.createDeviceRequest({
                        deviceCodeHash: sha256Hex(deviceCode),
                        userCodeHash: sha256Hex(normalizeUserCode(userCode)),
                        clientId,
                        clientName,
                        scope: scopes.join(' '),
                        resource,
                        status: 'pending',
                        userId: null,
                        grantId: null,
                        lastPolledAt: null,
                        expiresAt: createdAt + deviceRequestTtlMs,
                        createdAt,
                        decidedAt: null,
                    })
                    break
                } catch (error) {
                    if (attempt === 2) throw error
                    userCode = generateUserCode()
                }
            }
            const formatted = formatUserCode(userCode)
            return Response.json(
                {
                    device_code: deviceCode,
                    user_code: formatted,
                    verification_uri: `${issuer}${devicePath}`,
                    verification_uri_complete: `${issuer}${devicePath}?user_code=${formatted}`,
                    expires_in: deviceRequestTtlMs / 1_000,
                    interval: devicePollIntervalSeconds,
                },
                { status: 200, headers: { 'cache-control': 'no-store' } }
            )
        })
}
