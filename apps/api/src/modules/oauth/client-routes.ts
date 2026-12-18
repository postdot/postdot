import type { AccessStore, OAuthStore } from '@postdot/db'
import { registeredClientIdPrefix } from '@postdot/db'
import { Type } from 'typebox'

import type { AuthenticatedElysia } from '../../plugins/auth'
import { isAllowedRedirectUri } from './client-metadata-document'
import { randomToken, sha256Hex } from './crypto'

/**
 * OAuth clients an operator registers by hand, for the clients that cannot
 * register themselves: an identity provider that needs its exact redirect URI on
 * file (Gemini Enterprise, an enterprise SSO), or a client that only accepts a
 * client ID and secret typed into it.
 *
 * Installation administrators only. The secret is returned once, at creation.
 */

const errorResponse = Type.Object({
    error: Type.Object({
        code: Type.String({ minLength: 1 }),
        message: Type.String({ minLength: 1 }),
    }),
})

const clientView = Type.Object({
    clientId: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1 }),
    redirectUris: Type.Array(Type.String()),
    tokenEndpointAuthMethod: Type.String({ minLength: 1 }),
    createdAt: Type.Integer({ minimum: 0 }),
})

const listResponse = Type.Object({ clients: Type.Array(clientView) })

const createBody = Type.Object({
    name: Type.String({ minLength: 1, maxLength: 100 }),
    redirectUris: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: 10 }),
    /** `none` for a public client, `client_secret_post` or `client_secret_basic` otherwise. */
    tokenEndpointAuthMethod: Type.Optional(
        Type.Union([
            Type.Literal('none'),
            Type.Literal('client_secret_post'),
            Type.Literal('client_secret_basic'),
        ])
    ),
})

const removedResponse = Type.Object({ ok: Type.Boolean() })

const createdResponse = Type.Object({
    client: clientView,
    /** Present only for a confidential client, and only in this response. */
    clientSecret: Type.Optional(Type.String()),
})

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
} as const

const notFound = {
    error: { code: 'oauth_client_not_found', message: 'No such registered client' },
} as const

const invalidRedirect = {
    error: {
        code: 'invalid_redirect_uri',
        message:
            'Every redirect URI must be HTTPS, or HTTP on a loopback address, without a fragment',
    },
} as const

const supportedMethods = ['none', 'client_secret_post', 'client_secret_basic'] as const

export interface OAuthClientRoutesOptions {
    readonly store: OAuthStore
    readonly access: AccessStore
    readonly now?: () => number
}

export function registerOAuthClientRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: OAuthClientRoutesOptions
) {
    const { store, access } = options
    const now = options.now ?? Date.now

    const view = (client: {
        readonly clientId: string
        readonly name: string
        readonly redirectUris: readonly string[]
        readonly tokenEndpointAuthMethod: string
        readonly createdAt: number
    }) => ({
        clientId: client.clientId,
        name: client.name,
        redirectUris: [...client.redirectUris],
        tokenEndpointAuthMethod: client.tokenEndpointAuthMethod,
        createdAt: client.createdAt,
    })

    return app
        .get(
            '/api/oauth/clients',
            {
                auth: true,
                response: {
                    200: listResponse,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'listRegisteredOAuthClients',
                    summary: 'List the OAuth clients registered for this installation',
                    description:
                        'Clients an operator registered by hand, for the clients that cannot register themselves. Dynamically registered clients and clients identified by a metadata document are not listed here.',
                    tags: ['Access'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const clients = await store.listRegisteredClients()
                return { clients: clients.map(view) }
            }
        )
        .post(
            '/api/oauth/clients',
            {
                auth: true,
                body: createBody,
                response: {
                    201: createdResponse,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'registerOAuthClient',
                    summary: 'Register an OAuth client that cannot register itself',
                    description:
                        'Creates a client with fixed redirect URIs for a client that needs them on file, such as an identity provider configured with an exact callback URL. The client secret appears once in the response and is never returned again. The redirect URI must be HTTPS, or HTTP on a loopback address.',
                    tags: ['Access'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const redirectUris = [...new Set(body.redirectUris.map(uri => uri.trim()))]
                if (!redirectUris.every(isAllowedRedirectUri)) {
                    return status(400, invalidRedirect)
                }
                const method = body.tokenEndpointAuthMethod ?? 'none'
                if (!(supportedMethods as readonly string[]).includes(method)) {
                    return status(400, {
                        error: {
                            code: 'invalid_client_metadata',
                            message: 'Unsupported token_endpoint_auth_method',
                        },
                    })
                }
                const clientId = `${registeredClientIdPrefix}${crypto.randomUUID()}`
                const clientSecret = method === 'none' ? null : randomToken(32)
                const createdAt = now()
                await store.registerClient({
                    clientId,
                    clientSecretHash: clientSecret === null ? null : sha256Hex(clientSecret),
                    name: body.name.trim().slice(0, 100),
                    redirectUris,
                    grantTypes: ['authorization_code', 'refresh_token'],
                    responseTypes: ['code'],
                    tokenEndpointAuthMethod: method,
                    registrationTokenHash: null,
                    createdAt,
                })
                return status(201, {
                    client: view({
                        clientId,
                        name: body.name.trim().slice(0, 100),
                        redirectUris,
                        tokenEndpointAuthMethod: method,
                        createdAt,
                    }),
                    ...(clientSecret === null ? {} : { clientSecret }),
                })
            }
        )
        .delete(
            '/api/oauth/clients/:clientId',
            {
                auth: true,
                response: {
                    200: removedResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'deleteRegisteredOAuthClient',
                    summary: 'Remove a registered OAuth client',
                    description:
                        'Revokes every grant and token issued to the client, then deletes it. Any client still configured with its client ID stops connecting.',
                    tags: ['Access'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!params.clientId.startsWith(registeredClientIdPrefix)) {
                    return status(404, notFound)
                }
                const client = await store.getClient(params.clientId)
                if (client === null) return status(404, notFound)
                await store.deleteClient(params.clientId, now())
                return { ok: true }
            }
        )
}
