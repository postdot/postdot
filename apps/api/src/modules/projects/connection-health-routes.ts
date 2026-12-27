import {
    describeConnectionHealth,
    type ConnectionHealthFacts,
    type ProviderConnectionPolicy,
} from '@postdot/core'
import { createConnectionHealthStore, type AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { providerConnectionHealthPolicy } from '../../providers/registry'
import { createChannelAccessPolicy } from './channel-access-policy'
import { errorResponse } from './models'
import type { AuthenticatedElysia } from './types'

/**
 * Reading a channel's connection health: what Postdot knows about the grant, and what a person
 * should do about it.
 *
 * The read is served from what the background job and the worker observed, never by calling the
 * platform. A channel with no observations yet reports `healthy` and no timestamps: absence of
 * evidence is not a promise, and the credential's own expiry is enough to warn before it lapses.
 */

const params = Type.Object({ workspaceId: Type.String({ minLength: 1 }) })

const healthSchema = Type.Object({
    state: Type.Union([
        Type.Literal('healthy'),
        Type.Literal('expires_soon'),
        Type.Literal('reconnect_required'),
        Type.Literal('failing'),
    ]),
    providerId: Type.String(),
    tokenExpiresAt: Type.Union([Type.Integer(), Type.Null()]),
    refreshTokenExpiresAt: Type.Union([Type.Integer(), Type.Null()]),
    lastSuccessAt: Type.Union([Type.Integer(), Type.Null()]),
    lastFailure: Type.Union([
        Type.Null(),
        Type.Object({
            at: Type.Integer(),
            reason: Type.Union([
                Type.Literal('unauthorized'),
                Type.Literal('quota'),
                Type.Literal('unavailable'),
            ]),
            detail: Type.Union([Type.String(), Type.Null()]),
        }),
    ]),
    quota: Type.Union([
        Type.Null(),
        Type.Object({
            remaining: Type.Integer(),
            limit: Type.Union([Type.Integer(), Type.Null()]),
            resetsAt: Type.Union([Type.Integer(), Type.Null()]),
        }),
    ]),
    /** When the connection stops working unless a person reconnects it. Null when refreshing keeps it alive. */
    reconnectAt: Type.Union([Type.Integer(), Type.Null()]),
})

const channelSchema = Type.Object({
    channelId: Type.String(),
    name: Type.String(),
    archived: Type.Boolean(),
    projectIds: Type.Array(Type.String()),
    connectionState: Type.Union([
        Type.Literal('active'),
        Type.Literal('reconnect_required'),
        Type.Literal('revoked'),
    ]),
    health: healthSchema,
})

export interface ConnectionHealthRouteOptions {
    readonly access: AccessStore
    readonly database: Parameters<typeof createConnectionHealthStore>[0]
    readonly now?: () => number
    readonly policyOf?: (providerId: string) => ProviderConnectionPolicy
}

export function registerConnectionHealthRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: ConnectionHealthRouteOptions
) {
    const now = options.now ?? Date.now
    const policyOf = options.policyOf ?? providerConnectionHealthPolicy
    const store = createConnectionHealthStore(options.database, { now })

    return app.get(
        '/api/workspaces/:workspaceId/connection-health',
        {
            auth: true,
            params,
            response: {
                200: Type.Object({ channels: Type.Array(channelSchema) }),
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
            },
            detail: {
                operationId: 'getWorkspaceConnectionHealth',
                summary: 'Read every channel connection health in a workspace',
                tags: ['Channels'],
            },
        },
        async ({ params, user, authMethod, apiKeyPermissions, apiKeyProjectIds, status }) => {
            if (!(await options.access.canAccessWorkspace(params.workspaceId, user.id))) {
                return status(404, {
                    error: { code: 'not_found', message: 'Workspace not found' },
                })
            }
            const channelAccess = createChannelAccessPolicy({
                access: options.access,
                userId: user.id,
                authMethod,
                apiKeyPermissions,
                apiKeyProjectIds,
            })
            const at = now()
            const records = await store.listWorkspaceConnectionHealth(params.workspaceId)
            const readable = await channelAccess.authorizeProjects(
                [...new Set(records.flatMap(record => record.projectIds))],
                'read_channels'
            )
            const canManageWorkspace = await channelAccess.authorizeWorkspace(
                params.workspaceId,
                'manage_channels'
            )
            const channels = []
            for (const record of records) {
                const visibleProjectIds = record.projectIds.filter(
                    projectId => readable.get(projectId) === true
                )
                if (visibleProjectIds.length === 0 && !canManageWorkspace) continue
                const policy = policyOf(record.providerId)
                const facts: ConnectionHealthFacts = {
                    providerId: record.providerId,
                    connectionState: record.connectionState,
                    hasRefreshToken: record.hasRefreshToken,
                    connectedAt: record.connectedAt,
                    tokenExpiresAt: record.tokenExpiresAt,
                    refreshTokenIssuedAt: record.refreshTokenIssuedAt,
                    refreshTokenLifetimeMs: record.refreshTokenLifetimeMs,
                    lastSuccessAt: record.lastSuccessAt,
                    lastFailure: record.lastFailure,
                    quota: record.quota,
                }
                const health = describeConnectionHealth(facts, policy, at)
                if (health === null) continue
                channels.push({
                    channelId: record.channelId,
                    name: record.channelName,
                    archived: record.channelArchived,
                    projectIds: visibleProjectIds,
                    connectionState: record.connectionState,
                    health,
                })
            }
            return { channels }
        }
    )
}
