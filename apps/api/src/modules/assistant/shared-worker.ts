import {
    createPostdotAuthServerActions,
    postdotUserApiKeyConfigId,
    type PostdotAuth,
} from '@postdot/auth'
import { metadataForProjectAccess, type AssistantApprovalSnapshot } from '@postdot/core'
import {
    createAssistantMemoryStore,
    createSharedAssistantApprovalStore,
    createSharedAssistantConversationStore,
    createSharedAssistantPrincipalResolver,
    createSharedAssistantTurnStore,
    createSharedProjectMemoryStore,
    type DatabaseHandle,
    type InstallationLabsSettingsStore,
    readSharedAdmissionCeiling,
} from '@postdot/db'

import {
    apiKeyHasCapability,
    permissionsForCapabilities,
    type PostdotApiKeyCapability,
    type PostdotApiKeyPermissions,
} from '../projects/api-key-permissions'
import {
    structuredTextHeader,
    structureAcknowledgementHeader,
} from '../projects/structure-warnings'
import {
    assistantAllTools,
    assistantKeyCapabilities,
    captureApprovalSnapshot,
    type AssistantApi,
} from './assistant-tools'
import { createModelAccess } from './provider'
import type { AssistantActiveConfig } from './settings'
import { createSharedAssistantRuntime, type SharedEffectAuthor } from './shared-runtime'
import { sharedEffectConfined, sharedToolProject, sharedToolSpecs } from './shared-tools'

const feature = 'shared-assistant-conversations'
/** The whole shared allowlist: Postdot tools inside the conversation set, plus project memory. */
const sharedTools = sharedToolSpecs().map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
}))
/** Capabilities a read tool needs from the author's original credential, when it is a key. */
const readCapabilities = ['project:read'] as const
/** Capabilities an effect needs: the author may change the project and approve their own effect. */
const effectCapabilities = [
    'project:read',
    'publication:manage',
    'publication:dispatch',
    'publication:delete',
    'conversation:approve',
] as const
/** What the short-lived author key holds: the assistant's tool capabilities, never memory. */
const toolKeyCapabilities = assistantKeyCapabilities.filter(
    capability => capability !== 'memory:read' && capability !== 'memory:write'
)

/** Fallback cadence while the shared Assistant is idle and Labs is on. */
export const sharedWorkerEnabledDelayMs = 30_000
/** Fallback cadence while Labs is off: the switch is rechecked, nothing else runs. */
export const sharedWorkerDisabledDelayMs = 60_000

export interface SharedWorkerSchedulerOptions {
    /** One poll. Resolves with whether Labs is enabled after the poll. */
    readonly run: () => Promise<boolean>
    readonly onError: (cause: unknown) => void
    readonly enabledDelayMs?: number
    readonly disabledDelayMs?: number
    readonly setTimer?: (callback: () => void, delayMs: number) => unknown
    readonly clearTimer?: (handle: unknown) => void
}

export interface SharedWorkerScheduler {
    start(): void
    /** Run a poll now instead of waiting for the fallback timer. */
    wake(): void
    stop(): void
}

/**
 * Runs the shared Assistant poll without idle hammering: one immediate run
 * at start, then a gentle fallback timer (30s with Labs on, 60s with Labs
 * off). Work created through the routes wakes the scheduler, so a new turn
 * starts at once while an idle installation reads Labs rarely and writes
 * nothing. A wake during a run queues exactly one follow-up run.
 */
export function createSharedWorkerScheduler(
    options: SharedWorkerSchedulerOptions
): SharedWorkerScheduler {
    const setTimer = options.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs))
    const clearTimer =
        options.clearTimer ??
        ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
    let timer: unknown
    let running = false
    let queued = false
    let stopped = false
    let enabled = false

    async function tick(): Promise<void> {
        if (stopped) return
        if (running) {
            queued = true
            return
        }
        running = true
        try {
            enabled = await options.run()
        } catch (cause) {
            options.onError(cause)
        } finally {
            running = false
            if (!stopped && queued) {
                queued = false
                void tick()
            } else {
                schedule()
            }
        }
    }

    function schedule(): void {
        if (stopped) return
        const delay = enabled
            ? (options.enabledDelayMs ?? sharedWorkerEnabledDelayMs)
            : (options.disabledDelayMs ?? sharedWorkerDisabledDelayMs)
        timer = setTimer(() => void tick(), delay)
        const unref = (timer as { unref?: unknown } | null)?.unref
        if (typeof unref === 'function') unref.call(timer)
    }

    return {
        start() {
            void tick()
        },
        wake() {
            if (stopped) return
            if (running) {
                queued = true
                return
            }
            clearTimer(timer)
            timer = undefined
            void tick()
        },
        stop() {
            stopped = true
            clearTimer(timer)
            timer = undefined
        },
    }
}

/** Stops the shared Assistant worker; `wake` asks it to poll right away. */
export type SharedAssistantWorkerStop = (() => Promise<void>) & {
    readonly wake: () => void
}

/** Runs on the same elected host as the private Assistant, with separate context and credentials. */
export function startSharedAssistantWorker(options: {
    readonly database: DatabaseHandle
    readonly auth: PostdotAuth
    readonly origin: string
    readonly dispatch: (request: Request) => Promise<Response>
    readonly settings: { current(): AssistantActiveConfig | undefined }
    readonly labs: Pick<InstallationLabsSettingsStore, 'isEnabled'>
    readonly onError: (cause: unknown) => void
}): SharedAssistantWorkerStop {
    const { database, auth } = options
    const conversations = createSharedAssistantConversationStore(database)
    const turns = createSharedAssistantTurnStore(database)
    const labsEnabled = () => options.labs.isEnabled(feature)
    const approvals = createSharedAssistantApprovalStore(database, { labsEnabled })
    const resolveAuthor = createSharedAssistantPrincipalResolver(database)
    const memory = createAssistantMemoryStore(database)
    const keys = createPostdotAuthServerActions(auth)
    const stop = new AbortController()

    const getKey = database.sql.statement<
        { permissions: string | null },
        [string, string, string, number]
    >(
        `select permissions from apikey where id = ?1 and reference_id = ?2 and config_id = ?3
         and enabled = 1 and (expires_at is null or expires_at > ?4)`
    )
    /**
     * Whether the author's original credential may carry this call. A session carries itself;
     * a key must still hold every needed capability, at admission and live, inside its project
     * ceiling. The short-lived key below never exceeds what this check allows.
     */
    async function mayAct(author: SharedEffectAuthor, needed: readonly string[]) {
        if (author.credentialId === undefined) return true
        const original = readSharedAdmissionCeiling(author.admissionCeiling)?.key?.actionAccess
        if (
            !original ||
            (original !== 'all' && !needed.every(capability => original.includes(capability)))
        )
            return false
        const current = await getKey.get(
            author.credentialId,
            author.userId,
            postdotUserApiKeyConfigId,
            Date.now()
        )
        if (!current) return false
        const permissions =
            current.permissions === null
                ? null
                : (JSON.parse(current.permissions) as PostdotApiKeyPermissions)
        return needed.every(capability =>
            apiKeyHasCapability(permissions, capability as PostdotApiKeyCapability)
        )
    }

    /**
     * Runs one tool call as its author through a short-lived key scoped to the one target
     * project. The key holds the assistant's tool capabilities (never memory), the author's
     * live project role still gates every route, and the original credential's ceiling was
     * checked first. The last structured response body is captured for audience filtering.
     */
    async function withAuthorKey<T>(
        author: SharedEffectAuthor,
        projectId: string,
        needed: readonly string[],
        operation: (api: AssistantApi, captured: () => unknown) => Promise<T>
    ): Promise<T> {
        if (!(await mayAct(author, needed)))
            throw new Error('The original credential cannot run this action')
        const key = await auth.api.createApiKey({
            body: {
                configId: postdotUserApiKeyConfigId,
                name: 'Shared Assistant',
                userId: author.userId,
                metadata: metadataForProjectAccess([projectId]),
                permissions: permissionsForCapabilities([...toolKeyCapabilities]),
                // Better Auth enforces a one-day minimum. The token stays in memory and is deleted below.
                expiresIn: 86_400,
            },
        })
        let capturedBody: unknown
        try {
            return await operation(
                {
                    now: Date.now,
                    async call(method, path, body, structureAcknowledgement) {
                        const pathOnly = path.split('?')[0] ?? ''
                        if (pathOnly !== '/api/projects' && !pathOnly.startsWith('/api/projects/'))
                            return { status: 403, body: null }
                        const response = await options.dispatch(
                            new Request(new URL(path, options.origin).href, {
                                method,
                                headers: {
                                    authorization: `Bearer ${key.key}`,
                                    accept: 'application/json',
                                    [structuredTextHeader]: 'require',
                                    ...(structureAcknowledgement === undefined
                                        ? {}
                                        : {
                                              [structureAcknowledgementHeader]:
                                                  structureAcknowledgement,
                                          }),
                                    ...(body === undefined
                                        ? {}
                                        : { 'content-type': 'application/json' }),
                                },
                                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                            })
                        )
                        const parsed = (await response.json().catch(() => null)) as unknown
                        capturedBody = parsed
                        return { status: response.status, body: parsed }
                    },
                },
                () => capturedBody
            )
        } finally {
            await keys
                .deleteUserApiKey({
                    userId: author.userId,
                    keyId: key.id,
                    configId: postdotUserApiKeyConfigId,
                })
                .catch(options.onError)
        }
    }

    const runtime = createSharedAssistantRuntime({
        turns,
        approvals,
        settings: options.settings,
        memory: createSharedProjectMemoryStore(database),
        async conversation(author, id) {
            const actor = await resolveAuthor(author, Date.now())
            if (!actor) return null
            const record = await conversations.read(actor, id)
            if (!record) return null
            return { ...record, scopeHistory: record.scopeHistory.map(entry => entry.scope) }
        },
        async projects(ids) {
            const projects = await Promise.all(
                ids.map(async id => ({ id, name: await memory.projectName(id) }))
            )
            return projects.flatMap(({ id, name }) => (name === null ? [] : [{ id, name }]))
        },
        channels: memory.projectChannels,
        async execute(call, scope, author) {
            const tool = assistantAllTools.find(candidate => candidate.name === call.name)
            if (tool === undefined) return { text: '' }
            // authorizeSharedTool has already settled the target project or refused the call.
            // Only an omitted project argument (undefined) may default to the one project of
            // the conversation; a null names a foreign project and must never fall back.
            const named = sharedToolProject(call.arguments, scope)
            const projectId =
                named === undefined
                    ? scope.projects.length === 1
                        ? scope.projects[0]!.id
                        : undefined
                    : named
            if (projectId === undefined || projectId === null) return { text: '' }
            try {
                return await withAuthorKey(
                    author,
                    projectId,
                    readCapabilities,
                    async (api, captured) => {
                        const result = await tool.run({ ...call.arguments }, api)
                        const text =
                            typeof result === 'string'
                                ? result
                                : typeof (result as { text?: unknown })?.text === 'string'
                                  ? (result as { text: string }).text
                                  : ''
                        const body = captured()
                        const details =
                            body !== null && typeof body === 'object'
                                ? body
                                : { tool: call.name, projectId, text }
                        return { text, details }
                    }
                )
            } catch (error) {
                const message = error instanceof Error ? error.message : 'that action failed.'
                return {
                    text: '',
                    details: { tool: call.name, projectId, error: message },
                }
            }
        },
        // No target revision is pinned on the card: each tool's verifyPinned check enforces
        // drift against its snapshot at execution time.
        effect: {
            async capture(call, author, scope, projectId) {
                try {
                    return await withAuthorKey(author, projectId, effectCapabilities, async api => {
                        const snapshot = await captureApprovalSnapshot(
                            call.name,
                            { ...call.arguments, project: projectId },
                            api
                        )
                        return sharedEffectConfined(snapshot, scope) ? snapshot : null
                    })
                } catch {
                    return null
                }
            },
            async apply(call, author, scope, snapshot: AssistantApprovalSnapshot, run, admit) {
                if (!sharedEffectConfined(snapshot, scope))
                    throw new Error('The approved action is outside its original scope')
                const tool = assistantAllTools.find(candidate => candidate.name === call.name)
                if (tool === undefined) throw new Error('That action is not available here')
                return withAuthorKey(author, snapshot.project.id, effectCapabilities, api =>
                    database.sql.transaction(async () => {
                        if (!(await admit())) throw new Error('The approval expired')
                        const effectId = await turns.beginEffect(run, call.name)
                        if (!effectId) throw new Error('The action was already admitted')
                        const result = await tool.run(
                            { ...call.arguments, project: snapshot.project.id },
                            api,
                            snapshot
                        )
                        const text =
                            typeof result === 'string'
                                ? result
                                : typeof (result as { text?: unknown })?.text === 'string'
                                  ? (result as { text: string }).text
                                  : null
                        if (text === null || !(await turns.settleEffect(run, effectId, text)))
                            throw new Error('The action receipt could not be saved')
                        return text
                    }, 'immediate')
                )
            },
        },
        model: {
            async complete(request, selection, onPartial) {
                const access = await createModelAccess(selection)
                const abort = new AbortController()
                const seconds = options.settings.current()?.limits.answerTimeoutSeconds ?? 60
                const stream = access.models.streamSimple(
                    access.model,
                    {
                        systemPrompt: request.system,
                        messages: request.messages.map(message =>
                            message.role === 'user'
                                ? { ...message, role: 'user' as const, timestamp: Date.now() }
                                : {
                                      role: 'user' as const,
                                      // Older answers are transcript context, with no tool or provider state.
                                      content: `<earlier_assistant_answer>${message.content.replaceAll('<', '&lt;')}</earlier_assistant_answer>`,
                                      timestamp: Date.now(),
                                  }
                        ),
                        tools: sharedTools,
                    },
                    {
                        signal: AbortSignal.any([
                            abort.signal,
                            stop.signal,
                            AbortSignal.timeout(seconds * 1000),
                        ]),
                    }
                )
                let text = ''
                let lastSaved = 0
                for await (const event of stream) {
                    if (event.type !== 'text_delta') continue
                    text += event.delta
                    const now = Date.now()
                    if (now - lastSaved < 150) continue
                    lastSaved = now
                    if (!(await onPartial(text))) abort.abort()
                }
                const answer = await stream.result()
                if (answer.stopReason === 'error' || answer.stopReason === 'aborted')
                    throw new Error('Shared Assistant model request did not complete')
                return {
                    text: answer.content
                        .flatMap(part => (part.type === 'text' ? [part.text] : []))
                        .join(''),
                    toolCalls: answer.content.flatMap(part =>
                        part.type === 'toolCall'
                            ? [{ callId: part.id, name: part.name, arguments: part.arguments }]
                            : []
                    ),
                }
            },
        },
    })

    const active = new Map<string, Promise<unknown>>()
    let scheduler: SharedWorkerScheduler | undefined
    async function poll(): Promise<boolean> {
        if (stop.signal.aborted) return false
        const settings = options.settings.current()
        if (!settings || !(await labsEnabled())) return false
        await approvals.expireOverdue()
        for (const id of await turns.pendingConversations()) {
            if (stop.signal.aborted || active.size >= settings.limits.maxRunning) break
            if (active.has(id)) continue
            const task = (async () => {
                const card = await approvals.ready(id)
                if (card) await runtime.executeApproved({ conversationId: id, ...card })
                else await runtime.run(id)
            })()
                .catch(options.onError)
                .finally(() => {
                    active.delete(id)
                    // A freed slot may admit the next pending conversation now,
                    // instead of at the next fallback tick.
                    scheduler?.wake()
                })
            active.set(id, task)
        }
        return true
    }
    scheduler = createSharedWorkerScheduler({
        run: poll,
        onError: options.onError,
    })
    scheduler.start()
    const stopWorker = async () => {
        scheduler?.stop()
        stop.abort()
        await Promise.allSettled(active.values())
    }
    return Object.assign(stopWorker, { wake: () => scheduler?.wake() })
}
