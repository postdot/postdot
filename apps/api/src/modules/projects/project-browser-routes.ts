import type {
    AccessStore,
    AssistantConversationStore,
    BrowserTabRecord,
    BrowserTabScope,
    BrowserTabSet,
    BrowserTabStore,
    InstallationLabsSettingsStore,
    ProjectBrowserSessionsStore,
} from '@postdot/db'
import { BrowserTabConversationGoneError, BrowserTabProjectMismatchError } from '@postdot/db'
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

const tabNotFound = {
    error: { code: 'tab_not_found', message: 'Browser tab not found' },
} as const

const conversationNotFound = {
    error: { code: 'not_found', message: 'Conversation not found' },
} as const

const tabSchema = Type.Object({
    ordinal: Type.Integer(),
    url: Type.String(),
    title: Type.String(),
    source: Type.Union([Type.Literal('user'), Type.Literal('popup')]),
    lastActiveAt: Type.Integer(),
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
})

const materializationSchema = Type.Union([
    Type.Literal('navigated'),
    Type.Literal('skipped'),
    Type.Literal('failed'),
])

const projectTabSetSchema = Type.Object({
    projectId: Type.String(),
    sessionName: Type.String(),
    activeOrdinal: Type.Union([Type.Integer(), Type.Null()]),
    tabs: Type.Array(tabSchema),
})

const projectTabSetResultSchema = Type.Object({
    ...projectTabSetSchema.properties,
    materialization: materializationSchema,
    materializeError: Type.Optional(Type.String()),
})

const conversationTabSetSchema = Type.Object({
    conversationId: Type.String(),
    projectId: Type.Union([Type.String(), Type.Null()]),
    sessionName: Type.String(),
    activeOrdinal: Type.Union([Type.Integer(), Type.Null()]),
    tabs: Type.Array(tabSchema),
})

const conversationTabSetResultSchema = Type.Object({
    ...conversationTabSetSchema.properties,
    materialization: materializationSchema,
    materializeError: Type.Optional(Type.String()),
})

const sessionNameSchema = Type.String({ pattern: '^[a-z0-9][a-z0-9-]{0,39}$' })

const openTabBody = Type.Object({
    url: Type.String({ minLength: 1, maxLength: 2_048 }),
    title: Type.Optional(Type.String({ maxLength: 500 })),
    session: Type.Optional(sessionNameSchema),
})

const openConversationTabBody = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    url: Type.String({ minLength: 1, maxLength: 2_048 }),
    title: Type.Optional(Type.String({ maxLength: 500 })),
    session: Type.Optional(sessionNameSchema),
})

const recordNavigationBody = Type.Object({
    url: Type.String({ minLength: 1, maxLength: 2_048 }),
    title: Type.Optional(Type.String({ maxLength: 500 })),
})

const ordinalParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    ordinal: Type.String({ pattern: '^[0-9]+$' }),
})

const conversationParams = Type.Object({
    id: Type.String({ minLength: 1 }),
})

const conversationOrdinalParams = Type.Object({
    id: Type.String({ minLength: 1 }),
    ordinal: Type.String({ pattern: '^[0-9]+$' }),
})

function isOpenableUrl(value: string): boolean {
    if (value === 'about:blank') return true
    try {
        const parsed = new URL(value)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch {
        return false
    }
}

function toTabSet(set: BrowserTabSet) {
    return {
        projectId: set.projectId ?? '',
        sessionName: set.sessionName,
        activeOrdinal: set.activeOrdinal,
        tabs: set.tabs.map(tab => ({ ...tab })),
    }
}

function toConversationTabSet(conversationId: string, set: BrowserTabSet) {
    return {
        conversationId,
        projectId: set.projectId,
        sessionName: set.sessionName,
        activeOrdinal: set.activeOrdinal,
        tabs: set.tabs.map(tab => ({ ...tab })),
    }
}

function browserForbidden(capability: 'read' | 'write') {
    return {
        error: {
            code: 'forbidden',
            message: `This operation needs a browser:${capability} API key for the project, or an editor session in Studio.`,
        },
    } as const
}

/**
 * Project browser sessions (SPEC-022 PR 2): a sign-in belongs to the project,
 * never to the person who made it. Status answers editors (or a `browser:read`
 * key); signing out destroys the project's session and needs a project owner
 * (or a `browser:manage` key) plus an explicit `confirm: true`, because the
 * next scheduled run then stops as signed out until someone signs in again.
 *
 * Tab records (SPEC-022 PR 3) hang off the same registration: a conversation
 * keeps its own strip, a pane outside any conversation uses the project
 * strip, and both share the project session. Both strip route families
 * follow the spec capabilities: `browser:read` lists, `browser:write` opens,
 * activates and closes, each scoped to the bound project for API keys. A
 * conversation strip still answers only its owner (a key acts as its owner).
 * Opening and activating materialize the tab on the one live page; the
 * outcome is reported in the response, never swallowed.
 */
export function registerProjectBrowserRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    input: {
        readonly access: AccessStore
        readonly labsSettings: Pick<InstallationLabsSettingsStore, 'isEnabled'>
        readonly sessions: ProjectBrowserSessionsStore | undefined
        readonly purger: BrowserArchivePurger | undefined
        /** Tab records (SPEC-022 PR 3); absent in minimal test apps. */
        readonly tabs?: BrowserTabStore
        /** Reads private conversations for tab ownership; absent in minimal test apps. */
        readonly conversations?: Pick<AssistantConversationStore, 'read'>
        /**
         * Materializes an opened or activated tab when one is supplied:
         * phase 1 keeps one live page per project session, so the hook
         * navigates that page to the tab URL in the set's named session.
         * A hook failure is reported in the response, never swallowed.
         */
        readonly onTabActivated?: (
            projectId: string,
            sessionName: string,
            tab: BrowserTabRecord,
            actorUserId: string
        ) => void | Promise<void>
    }
) {
    const keyAllowed = (
        authMethod: string,
        apiKeyPermissions: PostdotApiKeyPermissions | undefined,
        apiKeyProjectIds: readonly string[] | null | undefined,
        projectId: string,
        capability: 'browser:read' | 'browser:write' | 'browser:manage'
    ) =>
        authMethod !== 'user_api_key' ||
        (apiKeyHasCapability(apiKeyPermissions ?? null, capability) &&
            (apiKeyProjectIds == null || apiKeyProjectIds.includes(projectId)))

    const tabsDetail = {
        summary: 'Browser tabs are a Labs feature',
        description:
            'Assistant browser sessions are a Labs feature: this route answers 403 `labs_feature_disabled` until an administrator turns on `assistant-browser`.',
        tags: ['Assistant browser'],
    }

    type MaterializationOutcome =
        | { readonly materialization: 'navigated' | 'skipped' }
        | { readonly materialization: 'failed'; readonly materializeError: string }

    async function materialize(
        projectId: string,
        sessionName: string,
        tab: BrowserTabRecord,
        actorUserId: string
    ): Promise<MaterializationOutcome> {
        if (input.onTabActivated === undefined) return { materialization: 'skipped' }
        try {
            await input.onTabActivated(projectId, sessionName, tab, actorUserId)
            return { materialization: 'navigated' }
        } catch (error) {
            // The record is durable and the HTTP write still succeeds, but
            // the failure is a real error state in the response: the person
            // sees that the live page did not move, and why.
            return {
                materialization: 'failed',
                materializeError:
                    error instanceof Error
                        ? error.message.slice(0, 200)
                        : 'The browser could not open the tab page.',
            }
        }
    }

    function keyProjectAllowed(
        apiKeyProjectIds: readonly string[] | null | undefined,
        projectId: string | null
    ): boolean {
        return (
            projectId === null || apiKeyProjectIds == null || apiKeyProjectIds.includes(projectId)
        )
    }

    function conversationScope(userId: string, conversationId: string): BrowserTabScope {
        return { kind: 'conversation', userId, conversationId }
    }

    async function ownedConversation(userId: string, conversationId: string): Promise<boolean> {
        if (input.tabs === undefined || input.conversations === undefined) return false
        return (await input.conversations.read(userId, conversationId)) !== null
    }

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
        .get(
            '/api/projects/:projectId/browser/tabs',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: projectTabSetSchema,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: { ...tabsDetail, operationId: 'browserListTabs' },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (input.tabs === undefined) return status(404, notFound)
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
                        return status(403, browserForbidden('read'))
                } else if (!(await input.access.canAccessProject(projectId, user.id, 'editor'))) {
                    return status(404, notFound)
                }
                const set = await input.tabs.readSet({ kind: 'project', projectId })
                return toTabSet(set)
            }
        )
        .post(
            '/api/projects/:projectId/browser/tabs',
            {
                auth: true,
                params: projectParams,
                body: openTabBody,
                response: {
                    201: Type.Object({
                        tab: tabSchema,
                        ...projectTabSetSchema.properties,
                        materialization: materializationSchema,
                        materializeError: Type.Optional(Type.String()),
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: { ...tabsDetail, operationId: 'browserOpenTab' },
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
                if (input.tabs === undefined) return status(404, notFound)
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (
                        !keyAllowed(
                            authMethod,
                            apiKeyPermissions,
                            apiKeyProjectIds,
                            projectId,
                            'browser:write'
                        )
                    )
                        return status(403, browserForbidden('write'))
                } else if (!(await input.access.canAccessProject(projectId, user.id, 'editor'))) {
                    return status(404, notFound)
                }
                if (!isOpenableUrl(body.url)) {
                    return status(400, {
                        error: {
                            code: 'invalid_url',
                            message: 'Use an http or https address, or about:blank.',
                        },
                    })
                }
                let opened: Awaited<ReturnType<BrowserTabStore['openTab']>>
                try {
                    opened = await input.tabs.openTab(
                        { kind: 'project', projectId },
                        {
                            projectId,
                            url: body.url,
                            title: body.title,
                            sessionName: body.session,
                        }
                    )
                } catch (error) {
                    if (error instanceof BrowserTabProjectMismatchError) {
                        return status(409, {
                            error: {
                                code: 'browser_tab_project_mismatch',
                                message:
                                    'This browser tab set already belongs to another project or session.',
                            },
                        })
                    }
                    throw error
                }
                const outcome = await materialize(
                    projectId,
                    opened.set.sessionName,
                    opened.tab,
                    user.id
                )
                return status(201, { tab: opened.tab, ...toTabSet(opened.set), ...outcome })
            }
        )
        .post(
            '/api/projects/:projectId/browser/tabs/:ordinal/activate',
            {
                auth: true,
                params: ordinalParams,
                response: {
                    200: projectTabSetResultSchema,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: { ...tabsDetail, operationId: 'browserActivateTab' },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (input.tabs === undefined) return status(404, notFound)
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (
                        !keyAllowed(
                            authMethod,
                            apiKeyPermissions,
                            apiKeyProjectIds,
                            projectId,
                            'browser:write'
                        )
                    )
                        return status(403, browserForbidden('write'))
                } else if (!(await input.access.canAccessProject(projectId, user.id, 'editor'))) {
                    return status(404, notFound)
                }
                const activated = await input.tabs.activateTab(
                    { kind: 'project', projectId },
                    Number(params.ordinal)
                )
                if (activated === null) return status(404, tabNotFound)
                const outcome = await materialize(
                    projectId,
                    activated.set.sessionName,
                    activated.tab,
                    user.id
                )
                return { ...toTabSet(activated.set), ...outcome }
            }
        )
        .delete(
            '/api/projects/:projectId/browser/tabs/:ordinal',
            {
                auth: true,
                params: ordinalParams,
                response: {
                    200: projectTabSetSchema,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: { ...tabsDetail, operationId: 'browserCloseTab' },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (input.tabs === undefined) return status(404, notFound)
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (
                        !keyAllowed(
                            authMethod,
                            apiKeyPermissions,
                            apiKeyProjectIds,
                            projectId,
                            'browser:write'
                        )
                    )
                        return status(403, browserForbidden('write'))
                } else if (!(await input.access.canAccessProject(projectId, user.id, 'editor'))) {
                    return status(404, notFound)
                }
                const set = await input.tabs.closeTab(
                    { kind: 'project', projectId },
                    Number(params.ordinal)
                )
                if (set === null) return status(404, tabNotFound)
                return toTabSet(set)
            }
        )
        .patch(
            '/api/projects/:projectId/browser/tabs/:ordinal',
            {
                auth: true,
                params: ordinalParams,
                body: recordNavigationBody,
                response: {
                    200: tabSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: { ...tabsDetail, operationId: 'browserRecordTabNavigation' },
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
                if (input.tabs === undefined) return status(404, notFound)
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (
                        !keyAllowed(
                            authMethod,
                            apiKeyPermissions,
                            apiKeyProjectIds,
                            projectId,
                            'browser:write'
                        )
                    )
                        return status(403, forbiddenProjectMutation())
                } else if (!(await input.access.canAccessProject(projectId, user.id, 'editor'))) {
                    return status(404, notFound)
                }
                if (!isOpenableUrl(body.url)) {
                    return status(400, {
                        error: {
                            code: 'invalid_url',
                            message: 'Use an http or https address, or about:blank.',
                        },
                    })
                }
                const tab = await input.tabs.recordNavigation(
                    { kind: 'project', projectId },
                    Number(params.ordinal),
                    { url: body.url, title: body.title }
                )
                if (tab === null) return status(404, tabNotFound)
                return { ...tab }
            }
        )
        .get(
            '/api/assistant/conversations/:id/browser/tabs',
            {
                auth: true,
                params: conversationParams,
                response: {
                    200: conversationTabSetSchema,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: { ...tabsDetail, operationId: 'browserListConversationTabs' },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (input.tabs === undefined) return status(404, conversationNotFound)
                if (!(await ownedConversation(user.id, params.id))) {
                    return status(404, conversationNotFound)
                }
                const scope = conversationScope(user.id, params.id)
                const set = await input.tabs.readSet(scope)
                if (authMethod === 'user_api_key') {
                    if (
                        !apiKeyHasCapability(apiKeyPermissions ?? null, 'browser:read') ||
                        !keyProjectAllowed(apiKeyProjectIds, set.projectId)
                    )
                        return status(403, browserForbidden('read'))
                } else if (
                    set.projectId !== null &&
                    !(await input.access.canAccessProject(set.projectId, user.id, 'editor'))
                ) {
                    return status(404, conversationNotFound)
                }
                return toConversationTabSet(params.id, set)
            }
        )
        .post(
            '/api/assistant/conversations/:id/browser/tabs',
            {
                auth: true,
                params: conversationParams,
                body: openConversationTabBody,
                response: {
                    201: Type.Object({
                        tab: tabSchema,
                        ...conversationTabSetSchema.properties,
                        materialization: materializationSchema,
                        materializeError: Type.Optional(Type.String()),
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: { ...tabsDetail, operationId: 'browserOpenConversationTab' },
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
                if (input.tabs === undefined) return status(404, conversationNotFound)
                if (!(await ownedConversation(user.id, params.id))) {
                    return status(404, conversationNotFound)
                }
                if (authMethod === 'user_api_key') {
                    if (
                        !apiKeyHasCapability(apiKeyPermissions ?? null, 'browser:write') ||
                        !keyProjectAllowed(apiKeyProjectIds, body.projectId)
                    )
                        return status(403, browserForbidden('write'))
                } else if (
                    !(await input.access.canAccessProject(body.projectId, user.id, 'editor'))
                ) {
                    return status(404, conversationNotFound)
                }
                if (!isOpenableUrl(body.url)) {
                    return status(400, {
                        error: {
                            code: 'invalid_url',
                            message: 'Use an http or https address, or about:blank.',
                        },
                    })
                }
                let opened: Awaited<ReturnType<BrowserTabStore['openTab']>>
                try {
                    opened = await input.tabs.openTab(conversationScope(user.id, params.id), {
                        projectId: body.projectId,
                        url: body.url,
                        title: body.title,
                        sessionName: body.session,
                    })
                } catch (error) {
                    if (error instanceof BrowserTabConversationGoneError) {
                        return status(404, conversationNotFound)
                    }
                    if (error instanceof BrowserTabProjectMismatchError) {
                        return status(409, {
                            error: {
                                code: 'browser_tab_project_mismatch',
                                message:
                                    'This conversation browser tab set already belongs to another project or session.',
                            },
                        })
                    }
                    throw error
                }
                const outcome = await materialize(
                    body.projectId,
                    opened.set.sessionName,
                    opened.tab,
                    user.id
                )
                return status(201, {
                    tab: opened.tab,
                    ...toConversationTabSet(params.id, opened.set),
                    ...outcome,
                })
            }
        )
        .post(
            '/api/assistant/conversations/:id/browser/tabs/:ordinal/activate',
            {
                auth: true,
                params: conversationOrdinalParams,
                response: {
                    200: conversationTabSetResultSchema,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: { ...tabsDetail, operationId: 'browserActivateConversationTab' },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (input.tabs === undefined) return status(404, conversationNotFound)
                if (!(await ownedConversation(user.id, params.id))) {
                    return status(404, conversationNotFound)
                }
                const scope = conversationScope(user.id, params.id)
                const existing = await input.tabs.readSet(scope)
                if (existing.projectId === null) return status(404, tabNotFound)
                if (authMethod === 'user_api_key') {
                    if (
                        !apiKeyHasCapability(apiKeyPermissions ?? null, 'browser:write') ||
                        !keyProjectAllowed(apiKeyProjectIds, existing.projectId)
                    )
                        return status(403, browserForbidden('write'))
                } else if (
                    !(await input.access.canAccessProject(existing.projectId, user.id, 'editor'))
                ) {
                    return status(404, conversationNotFound)
                }
                const activated = await input.tabs.activateTab(scope, Number(params.ordinal))
                if (activated === null) return status(404, tabNotFound)
                const outcome = await materialize(
                    existing.projectId,
                    activated.set.sessionName,
                    activated.tab,
                    user.id
                )
                return { ...toConversationTabSet(params.id, activated.set), ...outcome }
            }
        )
        .delete(
            '/api/assistant/conversations/:id/browser/tabs/:ordinal',
            {
                auth: true,
                params: conversationOrdinalParams,
                response: {
                    200: conversationTabSetSchema,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: { ...tabsDetail, operationId: 'browserCloseConversationTab' },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (input.tabs === undefined) return status(404, conversationNotFound)
                if (!(await ownedConversation(user.id, params.id))) {
                    return status(404, conversationNotFound)
                }
                const scope = conversationScope(user.id, params.id)
                const existing = await input.tabs.readSet(scope)
                if (existing.projectId === null) return status(404, tabNotFound)
                if (authMethod === 'user_api_key') {
                    if (
                        !apiKeyHasCapability(apiKeyPermissions ?? null, 'browser:write') ||
                        !keyProjectAllowed(apiKeyProjectIds, existing.projectId)
                    )
                        return status(403, browserForbidden('write'))
                } else if (
                    !(await input.access.canAccessProject(existing.projectId, user.id, 'editor'))
                ) {
                    return status(404, conversationNotFound)
                }
                const set = await input.tabs.closeTab(scope, Number(params.ordinal))
                if (set === null) return status(404, tabNotFound)
                return toConversationTabSet(params.id, set)
            }
        )
        .patch(
            '/api/assistant/conversations/:id/browser/tabs/:ordinal',
            {
                auth: true,
                params: conversationOrdinalParams,
                body: recordNavigationBody,
                response: {
                    200: tabSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: { ...tabsDetail, operationId: 'browserRecordConversationTabNavigation' },
            },
            async ({ params, body, status, user, authMethod }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (input.tabs === undefined || authMethod === 'user_api_key') {
                    return status(403, forbiddenProjectMutation())
                }
                if (!(await ownedConversation(user.id, params.id))) {
                    return status(404, conversationNotFound)
                }
                if (!isOpenableUrl(body.url)) {
                    return status(400, {
                        error: {
                            code: 'invalid_url',
                            message: 'Use an http or https address, or about:blank.',
                        },
                    })
                }
                const scope = conversationScope(user.id, params.id)
                const existing = await input.tabs.readSet(scope)
                if (
                    existing.projectId !== null &&
                    !(await input.access.canAccessProject(existing.projectId, user.id, 'editor'))
                ) {
                    return status(404, conversationNotFound)
                }
                const tab = await input.tabs.recordNavigation(scope, Number(params.ordinal), {
                    url: body.url,
                    title: body.title,
                })
                if (tab === null) return status(404, tabNotFound)
                return { ...tab }
            }
        )
}
