import type {
    AssistantConversationStore,
    BrowserTabRecord,
    BrowserTabScope,
    BrowserTabSet,
    BrowserTabStore,
    InstallationLabsSettingsStore,
    ProjectBrowserSessionsStore,
} from '@postdot/db'
import {
    BrowserTabConversationGoneError,
    BrowserTabPopupRateLimitedError,
    BrowserTabProjectMismatchError,
    dotOfBrowserSession,
} from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import { AssistantBrowserError } from '../assistant/browser'
import type { BrowserArchivePurger } from '../assistant/browser-purge'
import { requireLabsFeature } from '../labs/gate'
import { apiKeyHasCapability, type PostdotApiKeyPermissions } from './api-key-permissions'
import { forbiddenProjectMutation } from './authorization'
import type { ProjectBrowserAccessGate } from './browser-access'
import type { BrowserSessionQueue } from './browser-queue'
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

const browserUnavailable = {
    error: {
        code: 'browser_unavailable',
        message: 'The browser service is not configured on this installation.',
    },
} as const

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
    activate: Type.Optional(Type.Boolean()),
    source: Type.Optional(Type.Union([Type.Literal('user'), Type.Literal('popup')])),
})

const openConversationTabBody = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    url: Type.String({ minLength: 1, maxLength: 2_048 }),
    title: Type.Optional(Type.String({ maxLength: 500 })),
    session: Type.Optional(sessionNameSchema),
    activate: Type.Optional(Type.Boolean()),
    source: Type.Optional(Type.Union([Type.Literal('user'), Type.Literal('popup')])),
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
        /**
         * Who may open the project browser (SPEC-022 PR 5): editors and owners,
         * or owners only when the installation setting says so. Every route
         * below asks this gate instead of naming a role itself.
         */
        readonly browserAccess: ProjectBrowserAccessGate
        /** The start queue: six live sessions, sixteen waiting, thirty seconds. */
        readonly queue: BrowserSessionQueue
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
        /**
         * Runs one toolbar action on the live page: navigate, back, forward and
         * reload. Absent without a browser service, in which case the route
         * answers 503 instead of pretending the page moved.
         */
        readonly runCommand?: (input: {
            readonly projectId: string
            readonly sessionName: string
            readonly actorUserId: string
            readonly action: 'navigate' | 'back' | 'forward' | 'reload'
            readonly url?: string
        }) => Promise<Record<string, unknown>>
        /** Starts the session the queue admitted; absent without a browser service. */
        readonly startSession?: (input: {
            readonly projectId: string
            readonly sessionName: string
            readonly actorUserId: string
        }) => Promise<void>
    }
) {
    /** The sessions of the project. The browser of a bot is its person's own, and is not named. */
    const projectSessions = async (projectId: string) =>
        ((await input.sessions?.list(projectId)) ?? []).filter(
            session => dotOfBrowserSession(session.name) === null
        )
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

    const queueSnapshotSchema = Type.Object({
        live: Type.Integer(),
        waiting: Type.Integer(),
        maxLive: Type.Integer(),
        maxWaiting: Type.Integer(),
        maxWaitMs: Type.Integer(),
    })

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

    const routeGroup1 = app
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
                        /** Who may open this project's browser, for the panel and the CLI. */
                        access: Type.Union([Type.Literal('editors'), Type.Literal('owners')]),
                        /** Live and waiting starts, with the installation budgets. */
                        queue: queueSnapshotSchema,
                    }),
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'browserStatus',
                    summary: 'Read the project browser session state',
                    description:
                        'Reads whether the project has a browser session, who may open it, and how many starts are live or waiting. Session names only; archive ids, keys and frames never leave the server. Assistant browser sessions are a Labs feature: this route answers 403 `labs_feature_disabled` until an administrator turns on `assistant-browser`.',
                    tags: ['Assistant browser'],
                },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (input.sessions === undefined) return status(404, notFound)
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                    return status(404, notFound)
                }
                const sessions = await projectSessions(projectId)
                return {
                    projectId,
                    sessions: sessions.map(session => ({
                        name: session.name,
                        createdAt: Number(session.createdAt),
                        updatedAt: Number(session.updatedAt),
                    })),
                    access: await input.browserAccess.level(),
                    queue: input.queue.snapshot(),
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
                        dotOfBrowserSession(name) !== null ||
                        !(await input.browserAccess.canManage(projectId, user.id))
                    ) {
                        return status(404, notFound)
                    }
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
                } else if (
                    dotOfBrowserSession(name) === null
                        ? !(await input.browserAccess.canManage(projectId, user.id))
                        : !(await input.browserAccess.canUse(projectId, user.id, name))
                ) {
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
                // The archive is gone, so any live slot for this project can
                // start a sign-in again instead of counting a dead page.
                const ticket = input.queue.liveTicketFor(projectId, name)
                if (dotOfBrowserSession(name) === null) input.queue.releaseProject(projectId)
                else if (ticket !== undefined) input.queue.release(ticket)
                return {
                    projectId,
                    name,
                    signedOut: true as const,
                    wasSignedIn: removed !== null,
                }
            }
        )
        .post(
            '/api/projects/:projectId/browser/sessions',
            {
                auth: true,
                params: projectParams,
                body: Type.Object({ name: Type.Optional(sessionNameSchema) }),
                response: {
                    200: Type.Object({
                        projectId: Type.String(),
                        name: Type.String(),
                        state: Type.Literal('ready'),
                        session: Type.Union([
                            Type.Object({
                                name: Type.String(),
                                createdAt: Type.Integer(),
                                updatedAt: Type.Integer(),
                            }),
                            Type.Null(),
                        ]),
                        queue: queueSnapshotSchema,
                    }),
                    202: Type.Object({
                        projectId: Type.String(),
                        name: Type.String(),
                        state: Type.Literal('queued'),
                        ticket: Type.String(),
                        position: Type.Integer(),
                        waiting: Type.Integer(),
                        maxWaitMs: Type.Integer(),
                        waitMsRemaining: Type.Integer(),
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                    429: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'browserStart',
                    summary:
                        'Start a project browser session, waiting in line when the server is full',
                    description:
                        'Ensures the named project browser session and starts its page. Six sessions run per installation, two per project and two per person: beyond that the request waits in line and answers 202 with its position, then 200 once a slot frees. Sixteen requests may wait, thirty seconds each, and a full queue answers 429 `browser_busy`. Cancel a waiting request with `cancelBrowserStart`. Needs `browser:write` for the project, or an editor session in Studio.',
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
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                    return status(404, notFound)
                }
                const name = body.name ?? 'default'
                // A session that already holds a slot is only touched, never
                // queued behind itself: the queue counts starts, not views.
                const existingTicket = input.queue.liveTicketFor(projectId, name)
                if (existingTicket !== undefined) {
                    const existingState = input.queue.status(existingTicket)?.state
                    // The wait ends when startup begins. Rendering the first frame can
                    // take longer than the time left on a promoted ticket.
                    if (existingState === 'ready') input.queue.claim(existingTicket)
                    else input.queue.touch(existingTicket)
                    try {
                        await input.startSession?.({
                            projectId,
                            sessionName: name,
                            actorUserId: user.id,
                        })
                    } catch (error) {
                        if (existingState === 'ready') input.queue.release(existingTicket)
                        if (error instanceof AssistantBrowserError) {
                            return status(503, {
                                error: {
                                    code: error.code ?? 'browser_unavailable',
                                    message: error.message,
                                },
                            })
                        }
                        throw error
                    }
                    input.queue.touch(existingTicket)
                    const sessions = await projectSessions(projectId)
                    const session = sessions.find(candidate => candidate.name === name)
                    return {
                        projectId,
                        name,
                        state: 'ready' as const,
                        session:
                            session === undefined
                                ? null
                                : {
                                      name: session.name,
                                      createdAt: Number(session.createdAt),
                                      updatedAt: Number(session.updatedAt),
                                  },
                        queue: input.queue.snapshot(),
                    }
                }
                const reserved = input.queue.request({ projectId, userId: user.id, profile: name })
                if (reserved.state === 'busy') {
                    return status(429, {
                        error: {
                            code: 'browser_busy',
                            message:
                                'The browser is busy on this server. Try again once another browser finishes.',
                        },
                    })
                }
                if (reserved.state === 'queued') {
                    return status(202, {
                        projectId,
                        name,
                        state: 'queued' as const,
                        ticket: reserved.ticket ?? '',
                        position: reserved.position,
                        waiting: reserved.waiting,
                        maxWaitMs: reserved.maxWaitMs,
                        waitMsRemaining: reserved.waitMsRemaining,
                    })
                }
                if (reserved.ticket !== undefined) input.queue.claim(reserved.ticket)
                try {
                    await input.startSession?.({
                        projectId,
                        sessionName: name,
                        actorUserId: user.id,
                    })
                } catch (error) {
                    // The slot was reserved but the page never started: give it
                    // back to the line before reporting why.
                    if (reserved.ticket !== undefined) input.queue.release(reserved.ticket)
                    if (error instanceof AssistantBrowserError) {
                        return status(503, {
                            error: {
                                code: error.code ?? 'browser_unavailable',
                                message: error.message,
                            },
                        })
                    }
                    throw error
                }
                if (reserved.ticket !== undefined) input.queue.touch(reserved.ticket)
                const sessions = await projectSessions(projectId)
                const session = sessions.find(candidate => candidate.name === name)
                return {
                    projectId,
                    name,
                    state: 'ready' as const,
                    session:
                        session === undefined
                            ? null
                            : {
                                  name: session.name,
                                  createdAt: Number(session.createdAt),
                                  updatedAt: Number(session.updatedAt),
                              },
                    queue: input.queue.snapshot(),
                }
            }
        )
        .post(
            '/api/projects/:projectId/browser/sessions/queue/cancel',
            {
                auth: true,
                params: projectParams,
                body: Type.Object({ ticket: Type.String({ minLength: 1, maxLength: 128 }) }),
                response: {
                    200: Type.Object({
                        projectId: Type.String(),
                        state: Type.Union([
                            Type.Literal('cancelled'),
                            Type.Literal('live'),
                            Type.Literal('busy'),
                        ]),
                        position: Type.Integer(),
                        waiting: Type.Integer(),
                        maxWaitMs: Type.Integer(),
                        waitMsRemaining: Type.Integer(),
                    }),
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'cancelBrowserStart',
                    summary: 'Cancel a waiting browser start',
                    description:
                        'Removes a queued browser start from the line, so nothing starts. Only the person who requested the start can cancel it, and cancelling a request that already holds a session leaves that session live: sign out instead. Needs `browser:write` for the project, or an editor session in Studio.',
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
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                    return status(404, notFound)
                }
                if (input.queue.projectOf(body.ticket) !== projectId) {
                    return status(404, {
                        error: {
                            code: 'queue_ticket_not_found',
                            message: 'This browser start is no longer waiting.',
                        },
                    })
                }
                const state = input.queue.cancel(body.ticket, { projectId, userId: user.id })
                if (state === null) {
                    return status(404, {
                        error: {
                            code: 'queue_ticket_not_found',
                            message: 'This browser start is no longer waiting.',
                        },
                    })
                }
                const snapshot = input.queue.snapshot()
                return {
                    projectId,
                    state:
                        state === 'cancelled'
                            ? ('cancelled' as const)
                            : state === 'live'
                              ? ('live' as const)
                              : ('busy' as const),
                    position: 0,
                    waiting: snapshot.waiting,
                    maxWaitMs: snapshot.maxWaitMs,
                    waitMsRemaining: 0,
                }
            }
        )
        .get(
            '/api/projects/:projectId/browser/sessions/queue/:ticket',
            {
                auth: true,
                params: Type.Object({
                    ...projectParams.properties,
                    ticket: Type.String({ minLength: 1, maxLength: 128 }),
                }),
                response: {
                    200: Type.Object({
                        projectId: Type.String(),
                        ticket: Type.String(),
                        state: Type.Union([
                            Type.Literal('ready'),
                            Type.Literal('queued'),
                            Type.Literal('live'),
                            Type.Literal('busy'),
                        ]),
                        position: Type.Integer(),
                        waiting: Type.Integer(),
                        maxWaitMs: Type.Integer(),
                        waitMsRemaining: Type.Integer(),
                    }),
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'browserQueueStatus',
                    summary: 'Read the position of a waiting browser start',
                    description:
                        'Reports where a queued browser start stands: its position in line, or ready, live or busy once the wait ended. Poll this with the ticket from browserStart, which only its requester can read, instead of starting again. Needs `browser:read` for the project, or an editor session in Studio.',
                    tags: ['Assistant browser'],
                },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const blocked = await requireLabsFeature(input.labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                const { projectId, ticket } = params
                if (authMethod === 'user_api_key') {
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                    return status(404, notFound)
                }
                if (
                    input.queue.projectOf(ticket) !== projectId ||
                    input.queue.requesterOf(ticket) !== user.id
                ) {
                    return status(404, {
                        error: {
                            code: 'queue_ticket_not_found',
                            message: 'This browser start is no longer waiting.',
                        },
                    })
                }
                const current = input.queue.status(ticket)
                if (current === null) {
                    return status(404, {
                        error: {
                            code: 'queue_ticket_not_found',
                            message: 'This browser start is no longer waiting.',
                        },
                    })
                }
                return {
                    projectId,
                    ticket: current.ticket,
                    state: current.state === 'cancelled' ? ('busy' as const) : current.state,
                    position: current.position,
                    waiting: current.waiting,
                    maxWaitMs: current.maxWaitMs,
                    waitMsRemaining: current.waitMsRemaining,
                }
            }
        )
        .post(
            '/api/projects/:projectId/browser/navigate',
            {
                auth: true,
                params: projectParams,
                body: Type.Object({
                    url: Type.String({ minLength: 1, maxLength: 2_048 }),
                    session: Type.Optional(sessionNameSchema),
                }),
                response: {
                    200: Type.Object({
                        projectId: Type.String(),
                        name: Type.String(),
                        url: Type.String(),
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'browserNavigate',
                    summary: 'Open an address in the project browser',
                    description:
                        'Navigates the project browser page to an http or https address and returns where it landed. Needs `browser:write` for the project, or an editor session in Studio. Never returns page content or a frame.',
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
                if (input.runCommand === undefined) return status(503, browserUnavailable)
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                    return status(404, notFound)
                }
                if (!isOpenableUrl(body.url) || body.url === 'about:blank') {
                    return status(400, {
                        error: {
                            code: 'invalid_url',
                            message: 'Use an http or https address.',
                        },
                    })
                }
                const name = body.session ?? 'default'
                const result = await input.runCommand({
                    projectId,
                    sessionName: name,
                    actorUserId: user.id,
                    action: 'navigate',
                    url: body.url,
                })
                return {
                    projectId,
                    name,
                    url: typeof result.url === 'string' ? result.url : body.url,
                }
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1)
        .post(
            '/api/projects/:projectId/browser/history/back',
            {
                auth: true,
                params: projectParams,
                body: Type.Object({ session: Type.Optional(sessionNameSchema) }),
                response: {
                    200: Type.Object({
                        projectId: Type.String(),
                        name: Type.String(),
                        direction: Type.Literal('back'),
                        url: Type.String(),
                    }),
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'browserBack',
                    summary: 'Go back in the project browser history',
                    description:
                        'Steps the project browser page back through its own history and returns where it landed. Needs `browser:write` for the project, or an editor session in Studio. Never returns page content or a frame.',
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
                if (input.runCommand === undefined) return status(503, browserUnavailable)
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                    return status(404, notFound)
                }
                const name = body.session ?? 'default'
                const result = await input.runCommand({
                    projectId,
                    sessionName: name,
                    actorUserId: user.id,
                    action: 'back',
                })
                return {
                    projectId,
                    name,
                    direction: 'back' as const,
                    url: typeof result.url === 'string' ? result.url : '',
                }
            }
        )
        .post(
            '/api/projects/:projectId/browser/history/forward',
            {
                auth: true,
                params: projectParams,
                body: Type.Object({ session: Type.Optional(sessionNameSchema) }),
                response: {
                    200: Type.Object({
                        projectId: Type.String(),
                        name: Type.String(),
                        direction: Type.Literal('forward'),
                        url: Type.String(),
                    }),
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'browserForward',
                    summary: 'Go forward in the project browser history',
                    description:
                        'Steps the project browser page forward through its own history and returns where it landed. Needs `browser:write` for the project, or an editor session in Studio. Never returns page content or a frame.',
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
                if (input.runCommand === undefined) return status(503, browserUnavailable)
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                    return status(404, notFound)
                }
                const name = body.session ?? 'default'
                const result = await input.runCommand({
                    projectId,
                    sessionName: name,
                    actorUserId: user.id,
                    action: 'forward',
                })
                return {
                    projectId,
                    name,
                    direction: 'forward' as const,
                    url: typeof result.url === 'string' ? result.url : '',
                }
            }
        )
        .post(
            '/api/projects/:projectId/browser/reload',
            {
                auth: true,
                params: projectParams,
                body: Type.Object({ session: Type.Optional(sessionNameSchema) }),
                response: {
                    200: Type.Object({
                        projectId: Type.String(),
                        name: Type.String(),
                        url: Type.String(),
                    }),
                    401: errorResponse,
                    403: labsForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'browserReload',
                    summary: 'Reload the project browser page',
                    description:
                        'Reloads the current project browser page and returns where it landed. Needs `browser:write` for the project, or an editor session in Studio. Never returns page content or a frame.',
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
                if (input.runCommand === undefined) return status(503, browserUnavailable)
                const { projectId } = params
                if (authMethod === 'user_api_key') {
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                    return status(404, notFound)
                }
                const name = body.session ?? 'default'
                const result = await input.runCommand({
                    projectId,
                    sessionName: name,
                    actorUserId: user.id,
                    action: 'reload',
                })
                return {
                    projectId,
                    name,
                    url: typeof result.url === 'string' ? result.url : '',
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
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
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
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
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
                            activate: body.activate,
                            source: body.source,
                        }
                    )
                } catch (error) {
                    if (error instanceof BrowserTabPopupRateLimitedError) {
                        return status(409, {
                            error: {
                                code: 'browser_popup_rate_limited',
                                message: 'Too many popup tabs opened in a short time.',
                            },
                        })
                    }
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
                const outcome =
                    body.activate === false
                        ? { materialization: 'skipped' as const }
                        : await materialize(projectId, opened.set.sessionName, opened.tab, user.id)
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
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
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
    const routeGroup3 = widenAuthenticatedElysia(routeGroup2)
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
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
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
                    if (!(await input.browserAccess.canAccess(projectId, user.id))) {
                        return status(404, notFound)
                    }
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
                } else if (!(await input.browserAccess.canAccess(projectId, user.id))) {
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
                        set.projectId !== null &&
                        !(await input.browserAccess.canAccess(set.projectId, user.id))
                    )
                        return status(404, conversationNotFound)
                    if (
                        !apiKeyHasCapability(apiKeyPermissions ?? null, 'browser:read') ||
                        !keyProjectAllowed(apiKeyProjectIds, set.projectId)
                    )
                        return status(403, browserForbidden('read'))
                } else if (
                    set.projectId !== null &&
                    !(await input.browserAccess.canAccess(set.projectId, user.id))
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
                    if (!(await input.browserAccess.canAccess(body.projectId, user.id)))
                        return status(404, conversationNotFound)
                    if (
                        !apiKeyHasCapability(apiKeyPermissions ?? null, 'browser:write') ||
                        !keyProjectAllowed(apiKeyProjectIds, body.projectId)
                    )
                        return status(403, browserForbidden('write'))
                } else if (!(await input.browserAccess.canAccess(body.projectId, user.id))) {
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
                        activate: body.activate,
                        source: body.source,
                    })
                } catch (error) {
                    if (error instanceof BrowserTabPopupRateLimitedError) {
                        return status(409, {
                            error: {
                                code: 'browser_popup_rate_limited',
                                message: 'Too many popup tabs opened in a short time.',
                            },
                        })
                    }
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
                const outcome =
                    body.activate === false
                        ? { materialization: 'skipped' as const }
                        : await materialize(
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
                    if (!(await input.browserAccess.canAccess(existing.projectId, user.id)))
                        return status(404, conversationNotFound)
                    if (
                        !apiKeyHasCapability(apiKeyPermissions ?? null, 'browser:write') ||
                        !keyProjectAllowed(apiKeyProjectIds, existing.projectId)
                    )
                        return status(403, browserForbidden('write'))
                } else if (!(await input.browserAccess.canAccess(existing.projectId, user.id))) {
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
                    if (!(await input.browserAccess.canAccess(existing.projectId, user.id)))
                        return status(404, conversationNotFound)
                    if (
                        !apiKeyHasCapability(apiKeyPermissions ?? null, 'browser:write') ||
                        !keyProjectAllowed(apiKeyProjectIds, existing.projectId)
                    )
                        return status(403, browserForbidden('write'))
                } else if (!(await input.browserAccess.canAccess(existing.projectId, user.id))) {
                    return status(404, conversationNotFound)
                }
                const set = await input.tabs.closeTab(scope, Number(params.ordinal))
                if (set === null) return status(404, tabNotFound)
                return toConversationTabSet(params.id, set)
            }
        )
    const routeGroup4 = widenAuthenticatedElysia(routeGroup3).patch(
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
                !(await input.browserAccess.canAccess(existing.projectId, user.id))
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
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] &
            (typeof routeGroup2)['~Routes'] &
            (typeof routeGroup3)['~Routes'] &
            (typeof routeGroup4)['~Routes']
    >(routeGroup4)
}
