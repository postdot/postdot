import type { AccessStore, OAuthGrantRecord, OAuthStore } from '@postdot/db'
import { Type } from 'typebox'

import type { AuthenticatedElysia } from '../../plugins/auth'
import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import type { PostdotApiKeyCapability } from '../projects/api-key-permissions'
import { capabilitiesWithinProjectRoles } from '../projects/authorization'
import { createClientLookup, type ClientMetadataResolver } from './client-metadata-document'
import {
    normalizeUserCode,
    oauthBrowserCookieName,
    randomToken,
    readCookieValue,
    sha256Hex,
    verifyBrowserBinding,
} from './crypto'
import { oauthCliClientId } from './routes'
import {
    defaultConsentCapabilities,
    oauthGrantableCapabilities,
    oauthMcpResource,
    oauthOfflineAccessScope,
    parseOAuthScope,
    scopeStringFor,
    validateChosenCapabilities,
} from './scopes'

const errorResponse = Type.Object({
    error: Type.Object({
        code: Type.String({ minLength: 1 }),
        message: Type.String({ minLength: 1 }),
        /** With `invalid_project_access`: the project that cannot be granted. */
        blockers: Type.Optional(Type.Array(Type.String())),
    }),
})

const consentDetailSchema = Type.Object({
    clientName: Type.String({ minLength: 1 }),
    /**
     * Host of the client id when the client identifies itself with a URL, so the
     * screen can say where the name it declares comes from. Null for a client
     * identified by a registration.
     */
    clientHost: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    requestedScopes: Type.Array(Type.String()),
    defaultCapabilities: Type.Array(Type.String()),
    consentCapabilities: Type.Array(Type.String()),
    expiresAt: Type.Integer({ minimum: 0 }),
    /** Host the browser returns to after approval; null for the device flow. */
    redirectUriHost: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    /** The name is the client's own claim; no operator vetted it. */
    unverified: Type.Boolean(),
    /** RFC 8707 resource the grant will be issued for. */
    resource: Type.String(),
    /**
     * The projects this person can grant. Someone who manages a workspace sees projects they are not
     * a member of, and an approval with one of those is refused.
     */
    grantableProjectIds: Type.Array(Type.String()),
})

const decisionBodySchema = Type.Object({
    projectIds: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
    capabilities: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
})

const redirectResultSchema = Type.Object({
    redirectTo: Type.String({ minLength: 1 }),
})

const okResultSchema = Type.Object({ ok: Type.Boolean() })

const grantSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    clientName: Type.String({ minLength: 1 }),
    clientId: Type.String({ minLength: 1 }),
    projectIds: Type.Array(Type.String()),
    capabilities: Type.Array(Type.String()),
    scope: Type.String(),
    createdAt: Type.Integer({ minimum: 0 }),
    lastUsedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    lastClient: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
})

const grantsSchema = Type.Object({ grants: Type.Array(grantSchema) })

function appendParams(uri: string, params: Record<string, string>): string {
    const url = new URL(uri)
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
    return url.href
}

export interface OAuthConsentRoutesOptions {
    readonly store: OAuthStore
    readonly access: AccessStore
    readonly now?: () => number
    /** Configured issuer origin for `iss` and the default MCP resource. */
    readonly issuer?: string
    /** HMAC secret for the browser-binding cookie set at `/oauth/authorize`. */
    readonly cookieSecret?: string
    /** Client ID Metadata Documents, so a document client shows its own name. */
    readonly clientMetadata?: ClientMetadataResolver
}

const maxActiveGrantsPerClient = 5

const codeTtlMs = 10 * 60 * 1_000

function toGrantView(grant: OAuthGrantRecord) {
    return {
        id: grant.id,
        clientName: grant.clientName,
        clientId: grant.clientId,
        projectIds: [...grant.projectIds],
        capabilities: [...grant.capabilities],
        scope: grant.scope,
        createdAt: grant.createdAt,
        lastUsedAt: grant.lastUsedAt,
        lastClient: grant.lastClient,
    }
}

/**
 * Session-only consent APIs (SPEC-023 sections 4 and 6). API keys and OAuth
 * tokens hold no capability for these paths, so the capability map refuses
 * them before any handler runs; only the signed-in person who consents can
 * approve, deny, list or revoke grants.
 */
export function registerOAuthConsentRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: OAuthConsentRoutesOptions
) {
    const { store, access } = options
    const now = options.now ?? Date.now
    const lookupClient = createClientLookup(store, options.clientMetadata)

    const grantableProjectIds = async (userId: string) => [
        ...new Set(
            (await access.listProjectMembershipsForUser(userId)).map(({ projectId }) => projectId)
        ),
    ]

    const validateDecision = async (input: {
        readonly userId: string
        readonly projectIds: readonly string[]
        readonly capabilities: readonly string[]
    }): Promise<
        | {
              readonly ok: true
              readonly capabilities: readonly PostdotApiKeyCapability[]
              readonly projectIds: string[]
          }
        | {
              readonly ok: false
              readonly body: { error: { code: string; message: string; blockers?: string[] } }
          }
    > => {
        const capabilities = validateChosenCapabilities(input.capabilities)
        if (capabilities === null) {
            return {
                ok: false,
                body: {
                    error: {
                        code: 'invalid_capabilities',
                        message:
                            'A connected agent can only receive drafts, pictures or publishing',
                    },
                },
            }
        }
        const projectIds = [...new Set(input.projectIds)]
        for (const projectId of projectIds) {
            if (!(await access.canAccessProject(projectId, input.userId))) {
                return {
                    ok: false,
                    body: {
                        error: {
                            code: 'invalid_project_access',
                            message:
                                'Every selected project must be accessible to the current user',
                            blockers: [projectId],
                        },
                    },
                }
            }
        }
        return { ok: true, capabilities, projectIds }
    }

    const issuer = options.issuer?.replace(/\/+$/u, '')
    const cookieSecret = options.cookieSecret
    const defaultResource = issuer === undefined ? '' : oauthMcpResource(issuer)
    const browserBindingOk = (request: Request, requestId: string): boolean =>
        cookieSecret !== undefined &&
        verifyBrowserBinding(
            readCookieValue(request.headers.get('cookie'), oauthBrowserCookieName),
            requestId,
            cookieSecret
        )
    const bindingRefused = {
        error: {
            code: 'oauth_browser_binding_required',
            message: 'Open this request from the browser that started it.',
        },
    } as const
    const redirectHostOf = (uri: string): string | null => {
        try {
            return new URL(uri).host
        } catch {
            return null
        }
    }
    const clientHostOf = (clientId: string): string | null => {
        try {
            const url = new URL(clientId)
            return url.protocol === 'https:' ? url.host : null
        } catch {
            return null
        }
    }

    const buildGrant = (input: {
        readonly userId: string
        readonly clientId: string
        readonly clientName: string
        readonly projectIds: readonly string[]
        readonly capabilities: readonly PostdotApiKeyCapability[]
        readonly refresh: boolean
        readonly resource: string
    }): OAuthGrantRecord => {
        const at = now()
        return {
            id: crypto.randomUUID(),
            userId: input.userId,
            clientId: input.clientId,
            clientName: input.clientName,
            projectIds: [...input.projectIds],
            capabilities: [...input.capabilities],
            scope: scopeStringFor(input.capabilities, { refresh: input.refresh }),
            resource: input.resource,
            createdAt: at,
            revokedAt: null,
            lastUsedAt: null,
            lastClient: null,
        }
    }

    const routeGroup1 = app
        .get(
            '/api/oauth/authorize/:requestId',
            {
                auth: true,
                response: {
                    200: consentDetailSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getOAuthConsentRequest',
                    summary: 'Read a pending OAuth authorization request for the consent screen',
                    tags: ['Access'],
                },
            },
            async ({ user, params, request: httpRequest, status }) => {
                if (!browserBindingOk(httpRequest, params.requestId)) {
                    return status(403, bindingRefused)
                }
                const request = await store.getAuthorizationRequest(params.requestId)
                if (
                    request === null ||
                    request.status !== 'pending' ||
                    request.expiresAt <= now()
                ) {
                    return status(404, {
                        error: {
                            code: 'oauth_request_not_found',
                            message: 'This authorization request is no longer available',
                        },
                    })
                }
                const client = await lookupClient(request.clientId)
                if (client === null) {
                    return status(404, {
                        error: {
                            code: 'oauth_request_not_found',
                            message: 'This authorization request is no longer available',
                        },
                    })
                }
                const requestedScopes = parseOAuthScope(request.scope)
                return {
                    clientName: client.name,
                    clientHost: clientHostOf(request.clientId),
                    requestedScopes,
                    defaultCapabilities: defaultConsentCapabilities(requestedScopes),
                    grantableProjectIds: await grantableProjectIds(user.id),
                    consentCapabilities: [...oauthGrantableCapabilities],
                    expiresAt: request.expiresAt,
                    redirectUriHost: redirectHostOf(request.redirectUri),
                    unverified: true,
                    resource: request.resource ?? defaultResource,
                }
            }
        )
        .post(
            '/api/oauth/authorize/:requestId/approve',
            {
                auth: true,
                body: decisionBodySchema,
                response: {
                    200: redirectResultSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'approveOAuthConsentRequest',
                    summary: 'Approve an OAuth authorization request and mint its code',
                    tags: ['Access'],
                },
            },
            async ({ body, params, request: httpRequest, status, user }) => {
                if (!browserBindingOk(httpRequest, params.requestId)) {
                    return status(403, bindingRefused)
                }
                const pending = await store.getAuthorizationRequest(params.requestId)
                if (
                    pending === null ||
                    pending.status !== 'pending' ||
                    pending.expiresAt <= now()
                ) {
                    return status(404, {
                        error: {
                            code: 'oauth_request_not_found',
                            message: 'This authorization request is no longer available',
                        },
                    })
                }
                const client = await lookupClient(pending.clientId)
                if (client === null) {
                    return status(404, {
                        error: {
                            code: 'oauth_request_not_found',
                            message: 'This authorization request is no longer available',
                        },
                    })
                }
                const decision = await validateDecision({
                    userId: user.id,
                    projectIds: body.projectIds,
                    capabilities: body.capabilities,
                })
                if (!decision.ok) return status(400, decision.body)
                if (
                    !(await capabilitiesWithinProjectRoles({
                        access,
                        userId: user.id,
                        projectIds: decision.projectIds,
                        capabilities: decision.capabilities,
                    }))
                ) {
                    return status(400, {
                        error: {
                            code: 'oauth_capability_exceeds_role',
                            message:
                                'Your project role does not allow every action this connection requests.',
                        },
                    })
                }
                if (
                    (await store.countActiveGrants(user.id, pending.clientId)) >=
                    maxActiveGrantsPerClient
                ) {
                    return status(400, {
                        error: {
                            code: 'oauth_grant_limit',
                            message:
                                'This agent already has the maximum number of connected accounts. Revoke one in Connected agents first.',
                        },
                    })
                }
                const requestedScopes = parseOAuthScope(pending.scope)
                const grant = buildGrant({
                    userId: user.id,
                    clientId: pending.clientId,
                    clientName: client.name,
                    projectIds: decision.projectIds,
                    capabilities: decision.capabilities,
                    refresh: requestedScopes.includes(oauthOfflineAccessScope),
                    resource: pending.resource ?? defaultResource,
                })
                const code = `postdot_code_${randomToken(32)}`
                const approved = await store.approveAuthorizationRequest({
                    requestId: pending.id,
                    userId: user.id,
                    grant,
                    codeHash: sha256Hex(code),
                    codeExpiresAt: now() + codeTtlMs,
                    now: now(),
                })
                if (!approved) {
                    return status(409, {
                        error: {
                            code: 'oauth_request_decided',
                            message: 'This authorization request was already decided',
                        },
                    })
                }
                return {
                    redirectTo: appendParams(pending.redirectUri, {
                        code,
                        ...(issuer === undefined ? {} : { iss: issuer }),
                        ...(pending.state === null ? {} : { state: pending.state }),
                    }),
                }
            }
        )
        .post(
            '/api/oauth/authorize/:requestId/deny',
            {
                auth: true,
                response: {
                    200: redirectResultSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'denyOAuthConsentRequest',
                    summary: 'Deny an OAuth authorization request',
                    tags: ['Access'],
                },
            },
            async ({ params, request: httpRequest, status, user }) => {
                if (!browserBindingOk(httpRequest, params.requestId)) {
                    return status(403, bindingRefused)
                }
                const pending = await store.getAuthorizationRequest(params.requestId)
                if (
                    pending === null ||
                    pending.status !== 'pending' ||
                    pending.expiresAt <= now()
                ) {
                    return status(404, {
                        error: {
                            code: 'oauth_request_not_found',
                            message: 'This authorization request is no longer available',
                        },
                    })
                }
                const denied = await store.denyAuthorizationRequest(pending.id, user.id, now())
                if (!denied) {
                    return status(409, {
                        error: {
                            code: 'oauth_request_decided',
                            message: 'This authorization request was already decided',
                        },
                    })
                }
                return {
                    redirectTo: appendParams(pending.redirectUri, {
                        error: 'access_denied',
                        error_description: 'The user denied this request',
                        ...(issuer === undefined ? {} : { iss: issuer }),
                        ...(pending.state === null ? {} : { state: pending.state }),
                    }),
                }
            }
        )
        .get(
            '/api/oauth/device/:userCode',
            {
                auth: true,
                response: {
                    200: consentDetailSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getOAuthDeviceRequest',
                    summary: 'Read a pending device authorization request for the consent screen',
                    tags: ['Access'],
                },
            },
            async ({ user, params, status }) => {
                const normalized = normalizeUserCode(params.userCode)
                const request = await store.getDeviceRequestByUserCodeHash(sha256Hex(normalized))
                if (
                    request === null ||
                    request.status !== 'pending' ||
                    request.expiresAt <= now()
                ) {
                    return status(404, {
                        error: {
                            code: 'oauth_request_not_found',
                            message: 'This code is no longer available',
                        },
                    })
                }
                const requestedScopes = parseOAuthScope(request.scope)
                return {
                    clientName: request.clientName,
                    clientHost: clientHostOf(request.clientId),
                    requestedScopes,
                    defaultCapabilities: defaultConsentCapabilities(requestedScopes),
                    grantableProjectIds: await grantableProjectIds(user.id),
                    consentCapabilities: [...oauthGrantableCapabilities],
                    expiresAt: request.expiresAt,
                    redirectUriHost: null,
                    unverified: request.clientId !== oauthCliClientId,
                    resource: request.resource ?? defaultResource,
                }
            }
        )
        .post(
            '/api/oauth/device/:userCode/approve',
            {
                auth: true,
                body: decisionBodySchema,
                response: {
                    200: okResultSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'approveOAuthDeviceRequest',
                    summary: 'Approve a device authorization request',
                    tags: ['Access'],
                },
            },
            async ({ body, params, status, user }) => {
                const normalized = normalizeUserCode(params.userCode)
                const userCodeHash = sha256Hex(normalized)
                const pending = await store.getDeviceRequestByUserCodeHash(userCodeHash)
                if (
                    pending === null ||
                    pending.status !== 'pending' ||
                    pending.expiresAt <= now()
                ) {
                    return status(404, {
                        error: {
                            code: 'oauth_request_not_found',
                            message: 'This code is no longer available',
                        },
                    })
                }
                const decision = await validateDecision({
                    userId: user.id,
                    projectIds: body.projectIds,
                    capabilities: body.capabilities,
                })
                if (!decision.ok) return status(400, decision.body)
                if (
                    !(await capabilitiesWithinProjectRoles({
                        access,
                        userId: user.id,
                        projectIds: decision.projectIds,
                        capabilities: decision.capabilities,
                    }))
                ) {
                    return status(400, {
                        error: {
                            code: 'oauth_capability_exceeds_role',
                            message:
                                'Your project role does not allow every action this connection requests.',
                        },
                    })
                }
                if (
                    (await store.countActiveGrants(user.id, pending.clientId)) >=
                    maxActiveGrantsPerClient
                ) {
                    return status(400, {
                        error: {
                            code: 'oauth_grant_limit',
                            message:
                                'This agent already has the maximum number of connected accounts. Revoke one in Connected agents first.',
                        },
                    })
                }
                const grant = buildGrant({
                    userId: user.id,
                    clientId: pending.clientId,
                    clientName: pending.clientName,
                    projectIds: decision.projectIds,
                    capabilities: decision.capabilities,
                    refresh: parseOAuthScope(pending.scope).includes(oauthOfflineAccessScope),
                    resource: pending.resource ?? defaultResource,
                })
                const approved = await store.approveDeviceRequest({
                    userCodeHash,
                    userId: user.id,
                    grant,
                    now: now(),
                })
                if (!approved) {
                    return status(409, {
                        error: {
                            code: 'oauth_request_decided',
                            message: 'This code was already decided',
                        },
                    })
                }
                return { ok: true }
            }
        )
        .post(
            '/api/oauth/device/:userCode/deny',
            {
                auth: true,
                response: {
                    200: okResultSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'denyOAuthDeviceRequest',
                    summary: 'Deny a device authorization request',
                    tags: ['Access'],
                },
            },
            async ({ params, status, user }) => {
                const normalized = normalizeUserCode(params.userCode)
                const userCodeHash = sha256Hex(normalized)
                const pending = await store.getDeviceRequestByUserCodeHash(userCodeHash)
                if (
                    pending === null ||
                    pending.status !== 'pending' ||
                    pending.expiresAt <= now()
                ) {
                    return status(404, {
                        error: {
                            code: 'oauth_request_not_found',
                            message: 'This code is no longer available',
                        },
                    })
                }
                const denied = await store.denyDeviceRequest(userCodeHash, user.id, now())
                if (!denied) {
                    return status(409, {
                        error: {
                            code: 'oauth_request_decided',
                            message: 'This code was already decided',
                        },
                    })
                }
                return { ok: true }
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1)
        .get(
            '/api/oauth/grants',
            {
                auth: true,
                response: { 200: grantsSchema, 401: errorResponse, 403: errorResponse },
                detail: {
                    operationId: 'listOAuthGrants',
                    summary: 'List the current user connected agents',
                    tags: ['Access'],
                },
            },
            async ({ user }) => ({
                grants: (await store.listGrantsForUser(user.id)).map(toGrantView),
            })
        )
        .delete(
            '/api/oauth/grants/:grantId',
            {
                auth: true,
                response: {
                    200: okResultSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'revokeOAuthGrant',
                    summary: 'Revoke one of the current user connected agents',
                    tags: ['Access'],
                },
            },
            async ({ params, status, user }) => {
                const grant = await store.getGrant(params.grantId)
                if (grant === null || grant.userId !== user.id || grant.revokedAt !== null) {
                    return status(404, {
                        error: {
                            code: 'oauth_grant_not_found',
                            message: 'This connected agent was not found',
                        },
                    })
                }
                await store.revokeGrant(params.grantId, now())
                return { ok: true }
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] & (typeof routeGroup2)['~Routes']
    >(routeGroup2)
}
