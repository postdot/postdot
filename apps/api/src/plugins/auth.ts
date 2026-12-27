import type { PostdotApiKeyRecord, PostdotAuth } from '@postdot/auth'
import { actedThroughName, type ActedThrough } from '@postdot/core'
import { setActingThrough, type ResourceLifecycleStore } from '@postdot/db'
import { Elysia } from 'elysia'

import type { ConnectionLinkService } from '../modules/connect/service'
import { mcpDispatchHeader, verifyMcpDispatchMarker } from '../modules/oauth/crypto'

type PostdotApiKeyPermissions = PostdotApiKeyRecord['permissions']
export type PostdotAuthenticatedApiKeyPermissions = PostdotApiKeyPermissions

interface UserApiKeyAuthentication {
    readonly keyId?: string
    /** The name the key was created with, when the issuer stored one. */
    readonly name: string | null
    /** null means all projects currently available to the key owner. */
    readonly projectIds: readonly string[] | null
    readonly ownerUserId: string
    readonly displayName: string
    /** Whether an agent or a plain key acts for the owner, for the history. */
    readonly actsAs?: ActedThrough['kind']
    readonly permissions: PostdotApiKeyPermissions
}

export function createAuthRoutes(auth: Pick<PostdotAuth, 'handler'>) {
    return (
        new Elysia({ name: 'postdot-auth-routes' })
            // A method-specific SPA fallback otherwise wins over the root ALL mount.
            .get('/api/auth/*', { parse: 'none', detail: { hide: true } }, ({ request }) =>
                auth.handler(request)
            )
            // Late-bound: the auth instance is rebuilt when the sign-in settings change.
            .mount(request => auth.handler(request))
    )
}

export interface AuthenticatedElysiaOptions {
    readonly resourceLifecycle?: ResourceLifecycleStore
    readonly authorizeRetirementReceipt?: (
        projectId: string,
        userId: string,
        path: string
    ) => Promise<boolean>
    readonly authenticateBetterAuthProjectApiKey?: (
        token: string,
        context?: { readonly userAgent?: string | null; readonly viaMcp?: boolean }
    ) => Promise<UserApiKeyAuthentication | null>
    /**
     * A connection link standing in for the person who asked for it, on its own channel's
     * authorization and nowhere else (SPEC-026).
     */
    readonly connectionLinks?: Pick<ConnectionLinkService, 'accessPath' | 'pass' | 'settleCallback'>
    /** Verifies the signed MCP dispatch marker for resource-scoped grants. */
    readonly mcpDispatchSecret?: string
    readonly authorizeUserApiKeyRequest?: (
        method: string,
        requestPath: string,
        permissions: PostdotApiKeyPermissions,
        projectIds?: readonly string[] | null
    ) => boolean
    /** Which right the refused request needed, so that the refusal can say it. */
    readonly explainApiKeyRefusal?: (
        method: string,
        requestPath: string,
        permissions: PostdotApiKeyPermissions
    ) => string
    /**
     * Current project access for an authenticated caller. Session requests and
     * API-key requests share this single decision so machine access can never
     * drift from human access: both answer with the same hidden 404.
     */
    readonly authorizeProjectAccess?: (
        projectId: string,
        userId: string,
        requestPath: string,
        requestContext?: {
            readonly method: string
            readonly authMethod: PostdotAuthenticationMethod
            readonly apiKeyProjectIds?: readonly string[] | null
            readonly apiKeyPermissions?: PostdotApiKeyPermissions
        }
    ) => Promise<boolean>
    /** Whether the request targets a post in the trash, or one of its channels (ADR-107). */
    readonly isInTrash?: (
        projectId: string,
        requestPath: string,
        method: string
    ) => Promise<boolean>
    /** When true, this cookie-authenticated person must set up two-factor first. */
    readonly isTwoFactorRequired?: (userId: string) => Promise<boolean>
}

type PostdotAuthSession = NonNullable<Awaited<ReturnType<PostdotAuth['api']['getSession']>>>
export type PostdotAuthenticatedUser = Pick<PostdotAuthSession['user'], 'id' | 'name'> & {
    readonly email: string | null
    readonly twoFactorEnabled: boolean
}
export type PostdotAuthenticationMethod = 'session' | 'user_api_key'

function hasTwoFactorEnabled(user: PostdotAuthSession['user']): boolean {
    return (user as { readonly twoFactorEnabled?: boolean | null }).twoFactorEnabled === true
}

function isTwoFactorSetupExemptPath(pathname: string): boolean {
    return pathname === '/api/access' || pathname === '/api/access/invitations/accept'
}

function parseBearerToken(authorization: string): string | null {
    const match = /^Bearer\s+(\S+)$/i.exec(authorization)
    return match?.[1] ?? null
}

export const sessionSecurity = [{ sessionCookie: [] }]

/**
 * Keep the route-facing macro contract stable. Elysia beta's macro inference
 * cannot model the runtime union between a Better Auth session and an API key
 * without collapsing downstream route schemas to `never`.
 */
function createAuthenticatedElysiaContract(auth: PostdotAuth) {
    return new Elysia().macro({
        auth: {
            async derive({ request: { headers }, status }) {
                const session = await auth.api.getSession({ headers })
                if (session === null) {
                    return status(401, {
                        error: {
                            code: 'unauthorized',
                            message: 'Authentication required',
                        },
                    })
                }

                return {
                    user: {
                        id: session.user.id,
                        name: session.user.name,
                        email: session.user.email,
                        twoFactorEnabled: hasTwoFactorEnabled(session.user),
                    },
                    session: session.session as PostdotAuthSession['session'] | null,
                    authMethod: 'session' as PostdotAuthenticationMethod,
                    apiKeyId: undefined as string | undefined,
                    apiKeyName: undefined as string | null | undefined,
                    apiKeyProjectIds: undefined as readonly string[] | null | undefined,
                    apiKeyPermissions: undefined as PostdotApiKeyPermissions | undefined,
                }
            },
        },
    })
}

function readProjectIdFromRequest(requestUrl: string): string | null {
    const segments = new URL(requestUrl).pathname.split('/').filter(Boolean)
    const projectIndex = segments.indexOf('projects')
    const projectId = projectIndex >= 0 ? segments[projectIndex + 1] : undefined
    return projectId === undefined || projectId.length === 0 ? null : projectId
}

type AuthenticatedElysiaBase = ReturnType<typeof createAuthenticatedElysiaContract>

export function createAuthenticatedElysia(
    auth: PostdotAuth,
    options: AuthenticatedElysiaOptions = {}
): AuthenticatedElysiaBase {
    const releases = new WeakMap<Request, () => void>()
    async function guardResource(request: Request): Promise<boolean> {
        const lifecycle = options.resourceLifecycle
        if (!lifecycle) return false
        const path = new URL(request.url).pathname
        if (/\/lifecycle(?:\/|$)/.test(path)) return false
        const projectId = readProjectIdFromRequest(request.url)
        const workspaceId = path.match(/^\/api\/workspaces\/([^/]+)/)?.[1]
        const state = projectId
            ? await lifecycle.projectState(projectId)
            : workspaceId
              ? await lifecycle.state('workspace', workspaceId)
              : 'active'
        const writing = request.method !== 'GET' && request.method !== 'HEAD'
        if (state === 'deleting' || state === 'deleted' || (writing && state !== 'active'))
            return true
        if (writing && projectId) releases.set(request, lifecycle.beginRequest(projectId))
        return false
    }
    async function guardTrash(request: Request): Promise<boolean> {
        const projectId = readProjectIdFromRequest(request.url)
        if (projectId === null || options.isInTrash === undefined) return false
        return options.isInTrash(projectId, new URL(request.url).pathname, request.method)
    }
    const postInTrash = {
        error: { code: 'post_in_trash', message: 'This post is in the trash' },
    }
    const authenticated = new Elysia()
        .onAfterHandle(({ request, responseValue }) =>
            options.connectionLinks?.settleCallback(request, responseValue)
        )
        .onAfterResponse(({ request }) => {
            releases.get(request)?.()
            releases.delete(request)
        })
        .as('global')
        .macro({
            auth: {
                async derive({ request: { headers }, status, request }) {
                    const authorization = headers.get('authorization')
                    const token =
                        authorization === null
                            ? headers.get('x-api-key')
                            : parseBearerToken(authorization)
                    if (token !== null) {
                        const viaMcp =
                            options.mcpDispatchSecret !== undefined &&
                            verifyMcpDispatchMarker(
                                headers.get(mcpDispatchHeader),
                                token,
                                options.mcpDispatchSecret
                            )
                        const authentication =
                            (await options.authenticateBetterAuthProjectApiKey?.(token, {
                                userAgent: headers.get('user-agent'),
                                viaMcp,
                            })) ?? null
                        if (authentication === null) {
                            return status(401, {
                                error: {
                                    code: 'unauthorized',
                                    message: 'Authentication required',
                                },
                            })
                        }

                        const projectId = readProjectIdFromRequest(request.url)
                        if (
                            projectId !== null &&
                            authentication.projectIds !== null &&
                            !authentication.projectIds.includes(projectId)
                        ) {
                            return status(404, {
                                error: { code: 'not_found', message: 'Project not found' },
                            })
                        }

                        if (
                            options.authorizeUserApiKeyRequest?.(
                                request.method,
                                new URL(request.url).pathname,
                                authentication.permissions,
                                authentication.projectIds
                            ) !== true
                        ) {
                            return status(403, {
                                error: {
                                    code: 'insufficient_api_key_permissions',
                                    message:
                                        options.explainApiKeyRefusal?.(
                                            request.method,
                                            new URL(request.url).pathname,
                                            authentication.permissions
                                        ) ?? 'This API key is not allowed to perform this action',
                                },
                            })
                        }

                        // A key never outlives the access its owner currently holds:
                        // the stored scope is intersected with the owner's live
                        // project access by the same callback the session path
                        // uses, so revocation is enforced for machine access too.
                        if (
                            projectId !== null &&
                            options.authorizeProjectAccess !== undefined &&
                            !(await options.authorizeProjectAccess(
                                projectId,
                                authentication.ownerUserId,
                                new URL(request.url).pathname,
                                {
                                    method: request.method,
                                    authMethod: 'user_api_key',
                                    apiKeyProjectIds: authentication.projectIds,
                                    apiKeyPermissions: authentication.permissions,
                                }
                            ))
                        ) {
                            return status(404, {
                                error: { code: 'not_found', message: 'Project not found' },
                            })
                        }

                        const refusal = await guardResource(request)
                        if (refusal)
                            return status(409, {
                                error: {
                                    code: 'resource_read_only',
                                    message: 'Resource is archived or retirement is in progress',
                                },
                            })
                        if (await guardTrash(request)) return status(404, postInTrash)
                        setActingThrough({
                            kind: authentication.actsAs ?? 'api_token',
                            name:
                                actedThroughName(authentication.name) ??
                                actedThroughName(authentication.displayName) ??
                                'API key',
                            subjectId: authentication.ownerUserId,
                        })
                        return {
                            user: {
                                id: authentication.ownerUserId,
                                name: authentication.displayName,
                                email: null,
                                twoFactorEnabled: false,
                            },
                            session: null,
                            authMethod: 'user_api_key' as const,
                            apiKeyId: authentication.keyId,
                            apiKeyName: authentication.name,
                            apiKeyProjectIds: authentication.projectIds,
                            apiKeyPermissions: authentication.permissions,
                        }
                    }

                    const link = (await options.connectionLinks?.pass(request)) ?? null
                    if (link !== null && options.connectionLinks !== undefined) {
                        // The link never outlives the rights of whoever asked for it.
                        if (
                            options.authorizeProjectAccess === undefined ||
                            !(await options.authorizeProjectAccess(
                                link.projectId,
                                link.createdByUserId,
                                options.connectionLinks.accessPath(link),
                                { method: 'POST', authMethod: 'session' }
                            ))
                        ) {
                            return status(404, {
                                error: { code: 'not_found', message: 'Project not found' },
                            })
                        }
                        if (await guardResource(request))
                            return status(409, {
                                error: {
                                    code: 'resource_read_only',
                                    message: 'Resource is archived or retirement is in progress',
                                },
                            })
                        return {
                            user: {
                                id: link.createdByUserId,
                                name: link.createdByName,
                                email: null,
                                twoFactorEnabled: false,
                            },
                            session: null,
                            authMethod: 'session' as const,
                            apiKeyPermissions: undefined,
                        }
                    }

                    const session = await auth.api.getSession({ headers })
                    if (session === null) {
                        return status(401, {
                            error: {
                                code: 'unauthorized',
                                message: 'Authentication required',
                            },
                        })
                    }

                    const twoFactorEnabled = hasTwoFactorEnabled(session.user)
                    const requestPathname = new URL(request.url).pathname
                    if (
                        !twoFactorEnabled &&
                        !isTwoFactorSetupExemptPath(requestPathname) &&
                        options.isTwoFactorRequired !== undefined &&
                        (await options.isTwoFactorRequired(session.user.id))
                    ) {
                        return status(403, {
                            error: {
                                code: 'two_factor_setup_required',
                                message:
                                    'Two-factor authentication must be set up before accessing Postdot',
                            },
                        })
                    }

                    const projectId = readProjectIdFromRequest(request.url)
                    if (
                        projectId !== null &&
                        options.authorizeProjectAccess !== undefined &&
                        !(await options.authorizeProjectAccess(
                            projectId,
                            session.user.id,
                            requestPathname,
                            { method: request.method, authMethod: 'session' }
                        )) &&
                        !(
                            request.method === 'GET' &&
                            (await options.authorizeRetirementReceipt?.(
                                projectId,
                                session.user.id,
                                requestPathname
                            ))
                        )
                    ) {
                        return status(404, {
                            error: { code: 'not_found', message: 'Project not found' },
                        })
                    }

                    if (await guardResource(request))
                        return status(409, {
                            error: {
                                code: 'resource_read_only',
                                message: 'Resource is archived or retirement is in progress',
                            },
                        })
                    if (await guardTrash(request)) return status(404, postInTrash)
                    return {
                        user: {
                            id: session.user.id,
                            name: session.user.name,
                            email: session.user.email,
                            twoFactorEnabled,
                        },
                        session: session.session,
                        authMethod: 'session' as const,
                        apiKeyPermissions: undefined,
                    }
                },
            },
        })

    return authenticated as unknown as AuthenticatedElysiaBase
}

// Route modules receive an app that already contains routes from previous
// modules. Keeping the route accumulator open preserves Elysia's contextual
// inference without making every module depend on the exact previous module.
export type AuthenticatedElysia<Routes extends Record<string, unknown> = {}> = Elysia<
    AuthenticatedElysiaBase['~Prefix'],
    Exclude<NonNullable<AuthenticatedElysiaBase['~config']>['as'], undefined>,
    AuthenticatedElysiaBase['~Singleton'],
    AuthenticatedElysiaBase['~Definitions'],
    AuthenticatedElysiaBase['~Metadata'],
    Routes,
    AuthenticatedElysiaBase['~Ephemeral'],
    AuthenticatedElysiaBase['~Volatile']
>

/**
 * Reset the route accumulator at a seam inside one long segment chain.
 *
 * rc.10's `Elysia` carries `Routes` as an invariant, and every route call resolves
 * used-route errors over the accumulated type, so one chain threading dozens
 * of register steps produces a union too complex to represent (TS2590).
 * Starting each segment from a fresh `AuthenticatedElysia` bounds its
 * inference to that segment's own routes. The runtime instance is unchanged:
 * segments keep registering on the same app, in the same order.
 */
export function widenAuthenticatedElysia(app: unknown): AuthenticatedElysia {
    return app as AuthenticatedElysia
}

/**
 * Reattach every segment's route type at a compositor's return boundary.
 *
 * Eden Treaty reads the final app's `~Routes`, so the widened segments must
 * be intersected back into one `AuthenticatedElysia` here. The cast is
 * type-only: the returned runtime app already carries every segment's routes.
 */
export function preserveAuthenticatedRoutes<Routes extends Record<string, unknown>>(
    app: unknown
): AuthenticatedElysia<Routes> {
    return app as AuthenticatedElysia<Routes>
}
