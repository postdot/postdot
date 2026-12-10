import type {
    AccessStore,
    InstallationLabsSettingsStore,
    ProjectBrowserSessionsStore,
} from '@postdot/db'
import { Type } from 'typebox'

import type { BrowserArchivePurger } from '../assistant/browser-purge'
import { requireLabsFeature } from '../labs/gate'
import { apiKeyHasCapability, type PostdotApiKeyPermissions } from './api-key-permissions'
import { forbiddenProjectMutation } from './authorization'
import { errorResponse, projectParams } from './models'
import type { AuthenticatedElysia } from './types'

const browserParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    name: Type.String({ pattern: '^[a-z0-9][a-z0-9-]{0,39}$' }),
})

const notFound = {
    error: { code: 'not_found', message: 'Project not found' },
} as const

// The Labs gate payload carries featureId, which the shared errorResponse
// schema would strip, so 403 declares it explicitly like the instruction routes.
const labsForbidden = Type.Object({
    error: Type.Object({
        code: Type.String(),
        message: Type.String(),
        featureId: Type.Optional(Type.String()),
    }),
})

/**
 * Project browser sessions (SPEC-022 PR 2): a sign-in belongs to the project,
 * never to the person who made it. Status answers editors (or a `browser:read`
 * key); signing out destroys the project's session and needs a project owner
 * (or a `browser:manage` key) plus an explicit `confirm: true`, because the
 * next scheduled run then stops as signed out until someone signs in again.
 */
export function registerProjectBrowserRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    input: {
        readonly access: AccessStore
        readonly labsSettings: Pick<InstallationLabsSettingsStore, 'isEnabled'>
        readonly sessions: ProjectBrowserSessionsStore | undefined
        readonly purger: BrowserArchivePurger | undefined
    }
) {
    const keyAllowed = (
        authMethod: string,
        apiKeyPermissions: PostdotApiKeyPermissions | undefined,
        apiKeyProjectIds: readonly string[] | null | undefined,
        projectId: string,
        capability: 'browser:read' | 'browser:manage'
    ) =>
        authMethod !== 'user_api_key' ||
        (apiKeyHasCapability(apiKeyPermissions ?? null, capability) &&
            (apiKeyProjectIds == null || apiKeyProjectIds.includes(projectId)))

    return app
        .get(
            '/api/projects/:projectId/browser',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: Type.Object({
                        projectId: Type.String(),
                        sessions: Type.Array(
                            Type.Object({
                                name: Type.String(),
                                createdAt: Type.Integer(),
                                updatedAt: Type.Integer(),
                            })
                        ),
                    }),
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'browserStatus',
                    summary: 'Read the project browser session state',
                    description:
                        'Assistant browser sessions are a Labs feature: this route answers 403 `labs_feature_disabled` until an administrator turns on `assistant-browser`. Session names only; archive ids and keys never leave the server.',
                    tags: ['Assistant browser'],
                },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (input.sessions === undefined) return status(404, notFound)
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (
                        !keyAllowed(
                            authMethod,
                            apiKeyPermissions,
                            apiKeyProjectIds,
                            projectId,
                            'browser:read'
                        )
                    )
                        return status(403, forbiddenProjectMutation())
                } else if (!(await input.access.canAccessProject(projectId, user.id, 'editor'))) {
                    return status(404, notFound)
                }
                const sessions = await input.sessions.list(projectId)
                return {
                    projectId,
                    sessions: sessions.map(session => ({
                        name: session.name,
                        createdAt: Number(session.createdAt),
                        updatedAt: Number(session.updatedAt),
                    })),
                }
            }
        )
        .post(
            '/api/projects/:projectId/browser/sessions/:name/clear',
            {
                auth: true,
                params: browserParams,
                body: Type.Object({ confirm: Type.Optional(Type.Boolean()) }),
                response: {
                    200: Type.Object({
                        projectId: Type.String(),
                        name: Type.String(),
                        signedOut: Type.Literal(true),
                        wasSignedIn: Type.Boolean(),
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'browserSignOut',
                    summary: "Sign out of this project's browser session",
                    description:
                        'Deletes the project browser archive and its wrapped key, then queues the sidecar archive for purge. Destructive: scheduled browser publishing for this project stops as signed out until someone signs in again. Requires `confirm: true` in the body. Assistant browser sessions are a Labs feature: this route answers 403 `labs_feature_disabled` until an administrator turns on `assistant-browser`.',
                    tags: ['Assistant browser'],
                },
            },
            async ({
                params,
                body,
                status,
                user,
                authMethod,
                apiKeyPermissions,
                apiKeyProjectIds,
            }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (input.sessions === undefined) return status(404, notFound)
                const { projectId, name } = params
                if (authMethod === 'user_api_key') {
                    if (
                        !keyAllowed(
                            authMethod,
                            apiKeyPermissions,
                            apiKeyProjectIds,
                            projectId,
                            'browser:manage'
                        )
                    )
                        return status(403, forbiddenProjectMutation())
                } else if (!(await input.access.canAccessProject(projectId, user.id, 'owner'))) {
                    // Signing out destroys a shared credential: owners only,
                    // and a refusal hides the project like any inaccessible one.
                    return status(404, notFound)
                }
                if (body.confirm !== true) {
                    return status(400, {
                        error: {
                            code: 'confirmation_required',
                            message:
                                'Set confirm to true to sign out of this project browser session.',
                        },
                    })
                }
                const removed = await input.sessions.deleteAndEnqueuePurge(
                    projectId,
                    name,
                    'sign_out',
                    user.id
                )
                if (removed !== null) {
                    await input.sessions
                        .auditSessionCleared({
                            projectId,
                            actorUserId: user.id,
                            name,
                            archiveId: removed.archiveId,
                            reason: 'sign_out',
                        })
                        .catch(error => {
                            console.error('[postdot-browser] sign-out audit failed', error)
                        })
                    // Best effort now; the purge job retries the rest. Signing
                    // out already destroyed the wrapped key row above.
                    await input.purger?.purgePending().catch(() => {})
                }
                return {
                    projectId,
                    name,
                    signedOut: true as const,
                    wasSignedIn: removed !== null,
                }
            }
        )
}
