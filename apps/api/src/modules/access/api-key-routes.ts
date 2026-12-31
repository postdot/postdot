import {
    createPostdotAuthServerActions,
    postdotUserApiKeyConfigId,
    type PostdotApiKeyRecord,
    type PostdotAuth,
} from '@postdot/auth'
import {
    capabilitiesForAutonomy,
    defaultAgentAutonomy,
    metadataForProjectAccess,
    readUserApiKeyMetadata,
    summarizeAutonomy,
    type AgentAutonomy,
} from '@postdot/core'
import type { AccessStore, ApiKeyUsageRecord, ApiKeyUsageStore } from '@postdot/db'
import { everySequential } from '@postdot/db'
import { Type } from 'typebox'

import {
    type AuthenticatedElysia,
    type PostdotAuthenticatedApiKeyPermissions,
    type PostdotAuthenticationMethod,
} from '../../plugins/auth'
import {
    apiKeyHasCapability,
    capabilitiesForPermissions,
    permissionsForCapabilities,
    postdotApiKeyCapabilities,
    type PostdotApiKeyCapability,
} from '../projects/api-key-permissions'
import { capabilitiesWithinProjectRoles } from '../projects/authorization'

const errorResponse = Type.Object({
    error: Type.Object({
        code: Type.String({ minLength: 1 }),
        message: Type.String({ minLength: 1 }),
    }),
})

const userApiKeyProjectAccessSchema = Type.Union([
    Type.Literal('all'),
    Type.Array(Type.String({ minLength: 1 })),
])
export const userApiKeyCapabilitySchema = Type.Union([
    Type.Literal('project:read'),
    Type.Literal('project:manage'),
    Type.Literal('project:permanently_delete'),
    Type.Literal('publication:draft'),
    Type.Literal('publication:manage'),
    Type.Literal('publication:dispatch'),
    Type.Literal('publication:record'),
    Type.Literal('publication:delete'),
    Type.Literal('publication:permanently_delete'),
    Type.Literal('publication:remove_remote'),
    Type.Literal('channel:manage'),
    Type.Literal('channel:share'),
    Type.Literal('media:manage'),
    Type.Literal('analytics:refresh'),
    Type.Literal('media:permanently_delete'),
    Type.Literal('project:access_manage'),
    Type.Literal('publication:approve'),
    Type.Literal('webhook:manage'),
    Type.Literal('workspace:manage'),
    Type.Literal('api_key:manage'),
    Type.Literal('instance:admin'),
    Type.Literal('conversation:read'),
    Type.Literal('conversation:write'),
    Type.Literal('conversation:manage'),
    Type.Literal('conversation:approve'),
    Type.Literal('memory:read'),
    Type.Literal('memory:write'),
    Type.Literal('notifications:read'),
    Type.Literal('notifications:write'),
    Type.Literal('guidelines:read'),
    Type.Literal('guidelines:write'),
    Type.Literal('browser:read'),
    Type.Literal('browser:write'),
    Type.Literal('browser:manage'),
    Type.Literal('browser:lend'),
    Type.Literal('bot:read'),
    Type.Literal('bot:write'),
    Type.Literal('automation:read'),
    Type.Literal('automation:write'),
])
const userApiKeyActionAccessSchema = Type.Union([
    Type.Literal('all'),
    Type.Array(userApiKeyCapabilitySchema),
])
/** What the rights of a key amount to, in the words people choose it with. */
export const autonomySummaryProperties = {
    autonomy: Type.Enum(['read', 'other', 'drafts', 'asks', 'full'], {
        description:
            'How far the key goes on its own: read only, drafts only, prepares and asks for approval, or plans and publishes. other: it writes no post, and does something else than reading.',
    }),
    administration: Type.Boolean({
        description:
            'Whether it also holds rights over people, keys, workspaces, the installation or deleting for good.',
    }),
}
export function describeAutonomy(actionAccess: 'all' | readonly string[]) {
    const { autonomy, administration } = summarizeAutonomy(actionAccess)
    return { autonomy, administration }
}

const autonomyChoice = {
    autonomy: Type.Optional(
        Type.Enum(['drafts', 'asks', 'full'], {
            description:
                'drafts: writes drafts only. asks: writes drafts and asks for approval (the default). full: plans and publishes. Not together with actionAccess.',
        })
    ),
    administration: Type.Optional(
        Type.Boolean({
            description:
                'Adds the rights over people, API keys, workspaces, installation settings and deleting for good. Off unless asked for. Not together with actionAccess.',
        })
    ),
}
interface RightsChoice {
    readonly autonomy?: AgentAutonomy
    readonly administration?: boolean
    readonly actionAccess?: readonly PostdotApiKeyCapability[] | null
}

export const isMixedRightsChoice = (choice: RightsChoice): boolean =>
    choice.actionAccess !== undefined &&
    (choice.autonomy !== undefined || choice.administration !== undefined)

/** The rights a new key gets: those listed, or those of its level. Null is every right. */
export function chosenRights(choice: RightsChoice): readonly PostdotApiKeyCapability[] | null {
    return choice.actionAccess !== undefined
        ? choice.actionAccess
        : capabilitiesForAutonomy(
              choice.autonomy ?? defaultAgentAutonomy,
              choice.administration ?? false
          )
}

export function mixedRightsResponse() {
    return {
        error: {
            code: 'invalid_capabilities',
            message: 'Choose a level of autonomy or a list of rights (actionAccess), not both',
        },
    }
}

const userApiKeySchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1 }),
    tokenPrefix: Type.String({ minLength: 1 }),
    projectAccess: userApiKeyProjectAccessSchema,
    actionAccess: userApiKeyActionAccessSchema,
    ...autonomySummaryProperties,
    expiresAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
    lastUsedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    lastClient: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    firstUsedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    origin: Type.Union([Type.Literal('quick-start'), Type.Literal('manual')]),
    agent: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
})
const userApiKeysSchema = Type.Object({ keys: Type.Array(userApiKeySchema) })
export const createUserApiKeyBody = Type.Object({
    name: Type.Optional(Type.String({ maxLength: 100 })),
    projectIds: Type.Optional(
        Type.Union([Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }), Type.Null()])
    ),
    ...autonomyChoice,
    actionAccess: Type.Optional(
        Type.Union([Type.Array(userApiKeyCapabilitySchema, { minItems: 1 }), Type.Null()], {
            description:
                'The exact rights, instead of a level. null gives every right, administration included.',
        })
    ),
    expiresAt: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])),
    // Set only by the Studio quick-start flow, which names the agent the key was minted for.
    origin: Type.Optional(Type.Literal('quick-start')),
    agent: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
})
const updateUserApiKeyBody = Type.Object(
    {
        name: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
        projectIds: Type.Optional(
            Type.Union([Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }), Type.Null()])
        ),
        ...autonomyChoice,
        actionAccess: Type.Optional(
            Type.Union([Type.Array(userApiKeyCapabilitySchema, { minItems: 1 }), Type.Null()])
        ),
        expiresAt: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])),
    },
    { minProperties: 1 }
)
const userApiKeyParams = Type.Object({ keyId: Type.String({ minLength: 1 }) })
export const createdUserApiKeySchema = Type.Object({
    key: userApiKeySchema,
    token: Type.String({
        minLength: 1,
        description: 'The plaintext API key. It is returned only once when the key is created.',
    }),
})

export { metadataForProjectAccess, readUserApiKeyMetadata } from '@postdot/core'

function projectAccessFromMetadata(metadata: unknown): 'all' | string[] {
    const parsed = readUserApiKeyMetadata(metadata)
    return parsed?.postdotProjectAccess === 'all' ? 'all' : [...(parsed?.postdotProjectIds ?? [])]
}

export function toUserApiKey(key: PostdotApiKeyRecord, usage?: ApiKeyUsageRecord | null) {
    const metadata = readUserApiKeyMetadata(key.metadata)
    return {
        id: key.id,
        name: key.name ?? 'Unnamed API key',
        tokenPrefix: key.prefix ?? 'postdot_pat_',
        projectAccess: projectAccessFromMetadata(key.metadata),
        actionAccess: capabilitiesForPermissions(key.permissions),
        ...describeAutonomy(capabilitiesForPermissions(key.permissions)),
        expiresAt: key.expiresAt?.getTime() ?? null,
        createdAt: key.createdAt.getTime(),
        updatedAt: key.updatedAt.getTime(),
        lastUsedAt: usage?.lastUsedAt ?? null,
        lastClient: usage?.lastClient ?? null,
        firstUsedAt: usage?.firstUsedAt ?? null,
        origin: metadata?.postdotKeyOrigin ?? 'manual',
        agent: metadata?.postdotAgent ?? null,
    }
}

const apiKeyNameAdjectives = [
    'Amber',
    'Bright',
    'Calm',
    'Clever',
    'Golden',
    'Gentle',
    'Noble',
    'Quiet',
    'Silver',
    'Sunny',
    'Swift',
    'Warm',
] as const
const apiKeyNameNouns = [
    'Cedar',
    'Comet',
    'Fox',
    'Horizon',
    'Maple',
    'Meadow',
    'Orbit',
    'Pine',
    'River',
    'Sparrow',
    'Stone',
    'Willow',
] as const

export function generatedUserApiKeyName() {
    const entropy = crypto.randomUUID().replaceAll('-', '')
    const adjective =
        apiKeyNameAdjectives[Number.parseInt(entropy.slice(0, 8), 16) % apiKeyNameAdjectives.length]
    const noun = apiKeyNameNouns[Number.parseInt(entropy.slice(8, 16), 16) % apiKeyNameNouns.length]
    return `Postdot ${adjective} ${noun} ${entropy.slice(-6).toUpperCase()}`
}

function invalidProjectAccessResponse() {
    return {
        error: {
            code: 'invalid_project_access',
            message: 'Every selected project must be accessible to the current user',
        },
    }
}

export function apiKeyEscalationDeniedResponse() {
    return {
        error: {
            code: 'api_key_escalation_denied',
            message:
                'An API key cannot grant or modify permissions or projects beyond its own scope',
        },
    }
}

export function canApiKeyGrantScope(input: {
    readonly authMethod: PostdotAuthenticationMethod
    readonly callerProjectIds: readonly string[] | null | undefined
    readonly callerPermissions: PostdotAuthenticatedApiKeyPermissions | undefined
    readonly targetProjectIds: readonly string[] | null | undefined
    readonly targetActionAccess: 'all' | readonly PostdotApiKeyCapability[] | null | undefined
}): boolean {
    if (input.authMethod !== 'user_api_key') return true

    if (input.callerProjectIds != null && input.targetProjectIds !== undefined) {
        if (input.targetProjectIds === null) return false
        const allowed = new Set(input.callerProjectIds)
        if (input.targetProjectIds.some(projectId => !allowed.has(projectId))) return false
    }

    if (input.callerPermissions != null && input.targetActionAccess !== undefined) {
        if (input.targetActionAccess === null || input.targetActionAccess === 'all') return false
        if (
            input.targetActionAccess.some(
                capability => !apiKeyHasCapability(input.callerPermissions ?? null, capability)
            )
        ) {
            return false
        }
    }

    return true
}

function existingKeyExceedsCaller(input: {
    readonly authMethod: PostdotAuthenticationMethod
    readonly callerProjectIds: readonly string[] | null | undefined
    readonly callerPermissions: PostdotAuthenticatedApiKeyPermissions | undefined
    readonly existing: PostdotApiKeyRecord
}): boolean {
    const mapped = toUserApiKey(input.existing)
    return !canApiKeyGrantScope({
        authMethod: input.authMethod,
        callerProjectIds: input.callerProjectIds,
        callerPermissions: input.callerPermissions,
        targetProjectIds: mapped.projectAccess === 'all' ? null : mapped.projectAccess,
        targetActionAccess: mapped.actionAccess,
    })
}

export function expiresInFrom(
    expiresAt: number | null | undefined,
    now: number
): number | undefined {
    if (expiresAt === undefined || expiresAt === null) return undefined
    const expiresIn = Math.ceil((expiresAt - now) / 1_000)
    return expiresIn < 24 * 60 * 60 ? -1 : expiresIn
}

/**
 * Explicit browser grants are bound by the creator's project role: a key can
 * never be minted with `browser:*` power its creator does not hold on every
 * scoped project (editors read and write, only owners manage signing out).
 * Keys minted with every permission (no explicit list) keep the legacy flow
 * agent onboarding depends on; the browser routes' runtime role gate still
 * refuses them on projects their owner cannot open.
 */
async function browserGrantExceedsRole(input: {
    readonly access: AccessStore
    readonly userId: string
    readonly projectIds: readonly string[] | null
    readonly actionAccess: readonly PostdotApiKeyCapability[] | null | undefined
}): Promise<boolean> {
    // No explicit capability list (omitted or null) keeps the legacy
    // all-permissions flow; only an explicit list can grant browser:*.
    if (input.actionAccess === undefined || input.actionAccess === null) return false
    const requested = input.actionAccess.filter(capability =>
        (capability as string).startsWith('browser:')
    )
    if (requested.length === 0) return false
    if (input.projectIds === null || input.projectIds.length === 0) return true
    const requiredRole = requested.some(capability => capability === 'browser:manage')
        ? 'owner'
        : 'editor'
    return !(await everySequential(input.projectIds, projectId =>
        input.access.canAccessProject(projectId, input.userId, requiredRole)
    ))
}

async function projectIdsForRequest(
    projectIds: readonly string[] | null | undefined,
    access: AccessStore,
    userId: string
): Promise<readonly string[] | null | undefined> {
    if (projectIds === undefined || projectIds === null) return null
    const uniqueProjectIds = [...new Set(projectIds)]
    return (await everySequential(uniqueProjectIds, projectId =>
        access.canAccessProject(projectId, userId)
    ))
        ? uniqueProjectIds
        : undefined
}

export function registerUserApiKeyRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    auth: PostdotAuth,
    access: AccessStore,
    now: () => number = Date.now,
    usage?: ApiKeyUsageStore
) {
    const serverActions = createPostdotAuthServerActions(auth)

    return app
        .get(
            '/api/api-keys',
            {
                auth: true,
                response: {
                    200: userApiKeysSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'listUserApiKeys',
                    summary: 'List API keys owned by the current user',
                    tags: ['Access'],
                },
            },
            async ({ apiKeyPermissions, apiKeyProjectIds, authMethod, user }) => {
                const listed = await serverActions.listUserApiKeys({
                    userId: user.id,
                    configId: postdotUserApiKeyConfigId,
                })
                const visible = listed.filter(
                    key =>
                        !existingKeyExceedsCaller({
                            authMethod,
                            callerProjectIds: apiKeyProjectIds,
                            callerPermissions: apiKeyPermissions,
                            existing: key,
                        })
                )
                const usageByKey =
                    usage === undefined
                        ? new Map<string, ApiKeyUsageRecord>()
                        : await usage.readUsage(visible.map(key => key.id))
                return {
                    keys: visible
                        .map(key => toUserApiKey(key, usageByKey.get(key.id) ?? null))
                        .filter(key => key.projectAccess === 'all' || key.projectAccess.length > 0),
                }
            }
        )
        .post(
            '/api/api-keys',
            {
                auth: true,
                body: createUserApiKeyBody,
                response: {
                    201: createdUserApiKeySchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'createUserApiKey',
                    summary: 'Create a user-owned Postdot API key',
                    tags: ['Access'],
                },
            },
            async ({ apiKeyPermissions, apiKeyProjectIds, authMethod, body, status, user }) => {
                if (isMixedRightsChoice(body)) return status(400, mixedRightsResponse())
                const rights = chosenRights(body)
                const projectIds = await projectIdsForRequest(body.projectIds, access, user.id)
                if (projectIds === undefined) return status(400, invalidProjectAccessResponse())
                if (
                    !canApiKeyGrantScope({
                        authMethod,
                        callerProjectIds: apiKeyProjectIds,
                        callerPermissions: apiKeyPermissions,
                        targetProjectIds: projectIds,
                        targetActionAccess: rights,
                    }) ||
                    (await browserGrantExceedsRole({
                        access,
                        userId: user.id,
                        projectIds,
                        actionAccess: body.actionAccess,
                    }))
                ) {
                    return status(403, apiKeyEscalationDeniedResponse())
                }
                // Bound new keys by the creator's project roles, as OAuth
                // consent does: actions beyond reading need an editor role on
                // every selected project. Explicit lists only; 'all' scopes
                // keep relying on live intersection at call time.
                if (
                    projectIds !== null &&
                    body.actionAccess !== undefined &&
                    body.actionAccess !== null &&
                    !(await capabilitiesWithinProjectRoles({
                        access,
                        userId: user.id,
                        projectIds,
                        capabilities: body.actionAccess,
                    }))
                ) {
                    return status(400, {
                        error: {
                            code: 'invalid_capabilities',
                            message:
                                'Your project role does not allow every action this key requests.',
                        },
                    })
                }
                // Quick-start keys accumulate when a person reopens the flow or
                // reloads, and a key's plaintext exists only at creation, so an
                // unused predecessor for the same agent and permission set is
                // revoked as the replacement is minted. Used keys stay untouched.
                if (body.origin === 'quick-start' && usage !== undefined) {
                    const existing = await serverActions.listUserApiKeys({
                        userId: user.id,
                        configId: postdotUserApiKeyConfigId,
                    })
                    const existingUsage = await usage.readUsage(existing.map(key => key.id))
                    const expand = (value: 'all' | readonly PostdotApiKeyCapability[]) =>
                        value === 'all' ? [...postdotApiKeyCapabilities] : [...value]
                    const requested = new Set(
                        expand(
                            capabilitiesForPermissions(
                                rights === null ? null : permissionsForCapabilities(rights)
                            )
                        )
                    )
                    for (const candidate of existing) {
                        const candidateMetadata = readUserApiKeyMetadata(candidate.metadata)
                        if (
                            candidateMetadata?.postdotKeyOrigin !== 'quick-start' ||
                            candidateMetadata.postdotAgent !== body.agent ||
                            existingUsage.has(candidate.id)
                        ) {
                            continue
                        }
                        const granted = expand(capabilitiesForPermissions(candidate.permissions))
                        if (
                            granted.length !== requested.size ||
                            granted.some(capability => !requested.has(capability))
                        ) {
                            continue
                        }
                        await serverActions.deleteUserApiKey({
                            keyId: candidate.id,
                            userId: user.id,
                            configId: postdotUserApiKeyConfigId,
                        })
                    }
                }
                const expiresIn = expiresInFrom(body.expiresAt, now())
                if (expiresIn === -1) {
                    return status(400, {
                        error: {
                            code: 'invalid_time',
                            message: 'expiresAt must be at least one day in the future',
                        },
                    })
                }
                const created = await auth.api.createApiKey({
                    body: {
                        configId: postdotUserApiKeyConfigId,
                        name: body.name?.trim() || generatedUserApiKeyName(),
                        userId: user.id,
                        metadata: metadataForProjectAccess(projectIds, {
                            origin: body.origin,
                            agent: body.agent,
                        }),
                        ...(rights === null
                            ? {}
                            : { permissions: permissionsForCapabilities(rights) }),
                        ...(expiresIn === undefined ? {} : { expiresIn }),
                    },
                })
                return status(201, { key: toUserApiKey(created), token: created.key })
            }
        )
        .patch(
            '/api/api-keys/:keyId',
            {
                auth: true,
                body: updateUserApiKeyBody,
                params: userApiKeyParams,
                response: {
                    200: Type.Object({ key: userApiKeySchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'updateUserApiKey',
                    summary: 'Update a user-owned Postdot API key',
                    tags: ['Access'],
                },
            },
            async ({
                apiKeyPermissions,
                apiKeyProjectIds,
                authMethod,
                body,
                params,
                status,
                user,
            }) => {
                if (isMixedRightsChoice(body)) return status(400, mixedRightsResponse())
                if (body.administration !== undefined && body.autonomy === undefined)
                    return status(400, {
                        error: {
                            code: 'invalid_capabilities',
                            message: 'Name the level of autonomy together with administration',
                        },
                    })
                const nextRights =
                    body.actionAccess === undefined && body.autonomy === undefined
                        ? undefined
                        : chosenRights(body)
                const projectIds =
                    body.projectIds === undefined
                        ? undefined
                        : await projectIdsForRequest(body.projectIds, access, user.id)
                if (projectIds === undefined && body.projectIds !== undefined) {
                    return status(400, invalidProjectAccessResponse())
                }
                const expiresIn = expiresInFrom(body.expiresAt, now())
                if (expiresIn === -1) {
                    return status(400, {
                        error: {
                            code: 'invalid_time',
                            message: 'expiresAt must be at least one day in the future',
                        },
                    })
                }
                const existing = await serverActions.listUserApiKeys({
                    userId: user.id,
                    configId: postdotUserApiKeyConfigId,
                })
                const current = existing.find(key => key.id === params.keyId)
                if (current === undefined) {
                    return status(404, {
                        error: { code: 'not_found', message: 'API key not found' },
                    })
                }
                const currentScope = toUserApiKey(current).projectAccess
                if (
                    existingKeyExceedsCaller({
                        authMethod,
                        callerProjectIds: apiKeyProjectIds,
                        callerPermissions: apiKeyPermissions,
                        existing: current,
                    }) ||
                    !canApiKeyGrantScope({
                        authMethod,
                        callerProjectIds: apiKeyProjectIds,
                        callerPermissions: apiKeyPermissions,
                        targetProjectIds: body.projectIds === undefined ? undefined : projectIds,
                        targetActionAccess: nextRights,
                    }) ||
                    (body.actionAccess !== undefined &&
                        (await browserGrantExceedsRole({
                            access,
                            userId: user.id,
                            projectIds:
                                body.projectIds === undefined
                                    ? currentScope === 'all'
                                        ? null
                                        : currentScope
                                    : (projectIds ?? null),
                            actionAccess: body.actionAccess,
                        })))
                ) {
                    return status(403, apiKeyEscalationDeniedResponse())
                }
                const updated = await auth.api.updateApiKey({
                    body: {
                        configId: postdotUserApiKeyConfigId,
                        keyId: params.keyId,
                        userId: user.id,
                        ...(body.name === undefined ? {} : { name: body.name }),
                        ...(body.projectIds === undefined
                            ? {}
                            : {
                                  metadata: metadataForProjectAccess(projectIds ?? null, {
                                      origin: readUserApiKeyMetadata(current.metadata)
                                          ?.postdotKeyOrigin,
                                      agent: readUserApiKeyMetadata(current.metadata)?.postdotAgent,
                                  }),
                              }),
                        ...(nextRights === undefined
                            ? {}
                            : {
                                  permissions:
                                      nextRights === null
                                          ? null
                                          : permissionsForCapabilities(nextRights),
                              }),
                        ...(body.expiresAt === undefined ? {} : { expiresIn }),
                    },
                })
                const updatedUsage =
                    usage === undefined
                        ? null
                        : ((await usage.readUsage([updated.id])).get(updated.id) ?? null)
                return { key: toUserApiKey(updated, updatedUsage) }
            }
        )
        .delete(
            '/api/api-keys/:keyId',
            {
                auth: true,
                params: userApiKeyParams,
                response: {
                    200: Type.Object({ deleted: Type.Literal(true) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'deleteUserApiKey',
                    summary: 'Delete a user-owned Postdot API key',
                    tags: ['Access'],
                },
            },
            async ({ apiKeyPermissions, apiKeyProjectIds, authMethod, params, status, user }) => {
                const existing = await serverActions.listUserApiKeys({
                    userId: user.id,
                    configId: postdotUserApiKeyConfigId,
                })
                const current = existing.find(key => key.id === params.keyId)
                if (current === undefined) {
                    return status(404, {
                        error: { code: 'not_found', message: 'API key not found' },
                    })
                }
                if (
                    existingKeyExceedsCaller({
                        authMethod,
                        callerProjectIds: apiKeyProjectIds,
                        callerPermissions: apiKeyPermissions,
                        existing: current,
                    })
                ) {
                    return status(403, apiKeyEscalationDeniedResponse())
                }
                try {
                    await serverActions.deleteUserApiKey({
                        userId: user.id,
                        keyId: params.keyId,
                        configId: postdotUserApiKeyConfigId,
                    })
                } catch {
                    return status(404, {
                        error: { code: 'not_found', message: 'API key not found' },
                    })
                }
                return { deleted: true as const }
            }
        )
}
