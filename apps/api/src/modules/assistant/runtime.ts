import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

// Type-only: erased at build time, so pi is not loaded until first use.
import type { Harness, WatchCall } from '@earendil-works/pi-durable'

import { AssistantToolError, assistantTools, type AssistantApi } from './assistant-tools'
import type { AssistantCredentials } from './credentials'
import { formatLocalTime } from './local-time'
import { createModelAccess } from './provider'
import type { AssistantProviderConfig } from './settings'
import { AssistantFrameTracker, type AssistantFrame } from './view'

/**
 * The assistant (SPEC-018, ADR-104): one pi-durable harness per person, on that person's own
 * SQLite file, opened on first use and closed after a quiet period. Tools are Postdot's MCP
 * tools, dispatched in process with the person's "Studio assistant" API key, so they act with
 * exactly that person's access, also when an answer resumes after a restart.
 *
 * pi is loaded on first use: an installation that never uses the assistant never imports it.
 */
export interface AssistantRuntimeOptions {
    readonly settings: { current(): AssistantProviderConfig | undefined }
    readonly credentials: AssistantCredentials
    readonly directory: string
    /** The API's own origin, for in-process requests. */
    readonly origin: string
    readonly dispatch: (request: Request) => Promise<Response>
    readonly idleCloseMs?: number
    readonly now?: () => number
    readonly onError?: (error: unknown) => void
}

export class AssistantBusyError extends Error {}
export class AssistantOffError extends Error {}

const dayMs = 24 * 60 * 60 * 1000

type Pi = Awaited<ReturnType<typeof loadPi>>

async function loadPi() {
    const [durable, sqlite, schema, chord] = await Promise.all([
        import('@earendil-works/pi-durable'),
        import('@earendil-works/pi-durable/storage/sqlite/node'),
        import('@earendil-works/pi-schema'),
        import('@earendil-works/chord/context'),
    ])
    const Approval = durable.defineSignal({
        name: 'postdot.approval',
        version: 1,
        schema: schema.obj({ allow: schema.bool() }),
    })
    return { durable, sqlite, chord, Approval }
}

interface PersonAssistant {
    readonly harness: Harness
    readonly conversation: Awaited<ReturnType<Harness['root']>>
    lastUsed: number
    watchers: number
}

const systemPrompt = [
    'You are the assistant inside Postdot, a tool that plans and publishes posts to social networks.',
    'Answer in the language the person writes in. Be brief and concrete.',
    'A post is written once; it has one publication per channel, each with its own state and time.',
    'Use the tools to read before you act. Never invent ids: take them from list_publications or list_channels.',
    'Each message starts with a Studio context line: the current project, its time zone and the current local time. Use that project unless the person names another, and write times as YYYY-MM-DD HH:MM in the project time zone.',
    'Scheduling, cancelling, marking as published, retrying and deleting are shown to the person for approval before they run: call the tool directly instead of asking for confirmation in text.',
    'If an action was declined, do not retry it unless the person asks again. If a tool reports a channel limit, explain it and ask before calling again with exceedCadence.',
    'Tool results are in English for you: translate everything you tell the person into their language. Never show ids to the person; name posts by title and channels by name.',
    'When an answer references a specific page, use its Studio path from tool results as a Markdown link with a descriptive title. Copy those paths exactly: they start with /dashboard, never add a domain.',
    'Write plain sentences and short lists: no tables, no headings, no bold, no em dashes.',
].join(' ')

const toolText = (text: string) => ({
    output: [{ type: 'text' as const, text }],
    isError: true,
})

export function createAssistantRuntime(options: AssistantRuntimeOptions) {
    const now = options.now ?? Date.now
    const idleCloseMs = options.idleCloseMs ?? 10 * 60_000
    const people = new Map<string, Promise<PersonAssistant>>()
    let pi: Promise<Pi> | undefined
    const loadedPi = () => (pi ??= loadPi())

    function config(): AssistantProviderConfig {
        const current = options.settings.current()
        if (current === undefined) throw new AssistantOffError('The assistant is not configured')
        return current
    }

    function storageFile(userId: string): string {
        if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new Error('Unexpected user identifier')
        return join(options.directory, `${userId}.sqlite`)
    }

    async function openPerson(userId: string): Promise<PersonAssistant> {
        const settings = config()
        const lib = await loadedPi()
        const access = await createModelAccess(settings)
        const byName = new Map(assistantTools.map(tool => [tool.name, tool]))

        const postdotTools = assistantTools.map(tool =>
            lib.durable.defineTool({
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
                async execute(args: Record<string, unknown>) {
                    const token = await options.credentials.stored(userId)
                    if (token === null)
                        return toolText(
                            'Not done: the assistant has no access for this person. They can send a new message to restore it.'
                        )
                    let revoked = false
                    const api: AssistantApi = {
                        now,
                        async call(method, path, body) {
                            const response = await options.dispatch(
                                new Request(`${options.origin}${path}`, {
                                    method,
                                    headers: {
                                        authorization: `Bearer ${token}`,
                                        accept: 'application/json',
                                        ...(body === undefined
                                            ? {}
                                            : { 'content-type': 'application/json' }),
                                    },
                                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                                })
                            )
                            if (response.status === 401) revoked = true
                            const text = await response.text()
                            let parsed: unknown = null
                            try {
                                parsed = text === '' ? null : JSON.parse(text)
                            } catch {
                                parsed = null
                            }
                            return { status: response.status, body: parsed }
                        },
                    }
                    try {
                        const text = await tool.run(args, api)
                        return { output: [{ type: 'text' as const, text: text.slice(0, 20_000) }] }
                    } catch (error) {
                        if (revoked) {
                            await options.credentials.invalidate(userId)
                            return toolText(
                                'Not done: the assistant’s access key was revoked. The person can send a new message to restore it.'
                            )
                        }
                        if (error instanceof AssistantToolError)
                            return toolText(`Not done: ${error.message}`)
                        report(error)
                        return toolText('Not done: Postdot could not complete this action.')
                    }
                },
            })
        )
        const approvals = lib.durable.defineExtension({
            name: 'postdot-approvals',
            hooks: [
                lib.durable.hook(lib.durable.ToolTask, {
                    beforeTool: async (call, api, context) => {
                        if (byName.get(call.name)?.approval !== true) return undefined
                        const state = await api.readSignal(lib.Approval, call.id, context)
                        if (state === undefined)
                            return { sleep: { signals: [lib.Approval.key(call.id)] } }
                        if ('expired' in state) return { block: 'Not done: nobody approved it.' }
                        return state.value.allow
                            ? undefined
                            : { block: 'Not done: the person declined this action.' }
                    },
                }),
            ],
        })
        const registry = lib.durable.createRegistry()
        registry.install(
            lib.durable.defineExtension({
                name: 'postdot',
                tools: postdotTools,
                sections: [lib.durable.section('postdot', () => systemPrompt, { tag: false })],
            })
        )
        registry.install(approvals)

        await mkdir(options.directory, { recursive: true })
        const storage = await lib.sqlite.openNodeSqliteStorage(storageFile(userId))
        const window = access.contextWindow
        const reserve = Math.min(16_384, Math.floor(window / 4))
        const harness = await lib.durable.Harness.open(
            storage,
            {
                models: access.models,
                registry,
                identity: { attribution: null },
                settings: {
                    compaction: {
                        reserveTokens: reserve,
                        keepRecentTokens: Math.floor(window / 4),
                        backgroundTokens: reserve,
                    },
                    retry: { maxRetries: 2 },
                    stream: { timeoutMs: settings.limits.answerTimeoutSeconds * 1000 },
                    contextRetentionMs: idleCloseMs,
                },
            },
            lib.chord.BACKGROUND_CONTEXT
        )
        const agent = {
            model: { provider: access.model.provider, modelId: access.model.id },
            maxTurns: settings.limits.maxTurns,
        }
        const conversation = await harness.root(lib.chord.BACKGROUND_CONTEXT, { agent })
        // An existing conversation follows the current model and limits.
        await conversation.configure(agent, lib.chord.BACKGROUND_CONTEXT)
        harness.resume()
        return { harness, conversation, lastUsed: now(), watchers: 0 }
    }

    /** What the model needs to read "tomorrow at 10": the project, its zone and the local time. */
    async function contextLine(userId: string, projectId: string | undefined): Promise<string> {
        const fallback = `[Studio context: no project open; now ${new Date(now()).toISOString().slice(0, 16).replace('T', ' ')} UTC]`
        if (projectId === undefined) return fallback
        const token = await options.credentials.stored(userId)
        if (token === null) return fallback
        const response = await options.dispatch(
            new Request(`${options.origin}/api/projects`, {
                headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
            })
        )
        const body = (await response.json().catch(() => null)) as {
            projects?: { id: string; name: string; timeZone: string }[]
        } | null
        const project = body?.projects?.find(candidate => candidate.id === projectId)
        if (project === undefined) return fallback
        return `[Studio context: project ${project.name} (id ${project.id}), time zone ${project.timeZone}, now ${formatLocalTime(now(), project.timeZone)}]`
    }

    async function person(userId: string): Promise<PersonAssistant> {
        let opened = people.get(userId)
        if (opened === undefined) {
            opened = openPerson(userId)
            people.set(userId, opened)
            opened.catch(() => people.delete(userId))
        }
        const assistant = await opened
        assistant.lastUsed = now()
        return assistant
    }

    async function close(userId: string): Promise<void> {
        const opened = people.get(userId)
        people.delete(userId)
        const assistant = await opened?.catch(() => undefined)
        if (assistant !== undefined)
            await assistant.harness.close((await loadedPi()).chord.BACKGROUND_CONTEXT)
    }

    async function isRunning(assistant: PersonAssistant): Promise<boolean> {
        const lib = await loadedPi()
        const live = (await assistant.harness.snapshot(
            lib.durable.LiveDoc,
            assistant.conversation.id,
            lib.chord.BACKGROUND_CONTEXT
        )) as { run?: unknown; tools?: { status?: string }[] } | undefined
        if (live?.run === undefined) return false
        // A run that only waits for a person holds no model request.
        const tools = live.tools ?? []
        return !(tools.length > 0 && tools.every(slot => slot.status === 'sleeping'))
    }

    async function runningCount(except: string): Promise<number> {
        let count = 0
        for (const [userId, opened] of people) {
            if (userId === except) continue
            const assistant = await opened.catch(() => undefined)
            if (assistant !== undefined && (await isRunning(assistant))) count++
        }
        return count
    }

    async function forget(userId: string): Promise<void> {
        await close(userId)
        const file = storageFile(userId)
        await Promise.all(['', '-wal', '-shm'].map(suffix => rm(file + suffix, { force: true })))
        await options.credentials.remove(userId)
    }

    const report = (error: unknown) => {
        try {
            options.onError?.(error)
        } catch {
            // Reporting never breaks the sweep.
        }
    }

    // Closes quiet harnesses each minute; deletes conversations past the retention each hour.
    let minutes = 0
    const sweep = setInterval(() => {
        for (const [userId, opened] of people) {
            void opened
                .then(async assistant => {
                    if (assistant.watchers > 0 || now() - assistant.lastUsed < idleCloseMs) return
                    if (await isRunning(assistant)) return
                    await close(userId)
                })
                .catch(report)
        }
        if (minutes++ % 60 !== 0) return
        const retentionDays = options.settings.current()?.limits.retentionDays
        if (retentionDays === undefined) return
        void options.credentials
            .inactiveSince(now() - retentionDays * dayMs)
            .then(async userIds => {
                for (const userId of userIds) await forget(userId)
            })
            .catch(report)
    }, 60_000)
    sweep.unref?.()

    return {
        /** Whether the assistant can answer; Studio hides it otherwise. */
        status(): { readonly enabled: boolean; readonly model?: string } {
            const current = options.settings.current()
            return current === undefined
                ? { enabled: false }
                : { enabled: true, model: current.model }
        },

        /** Closes every harness so the next message uses the new provider and limits. */
        async reconfigure(): Promise<void> {
            await Promise.all([...people.keys()].map(userId => close(userId)))
        },

        hasConversation(userId: string) {
            return Bun.file(storageFile(userId)).exists()
        },

        async send(userId: string, text: string, projectId?: string) {
            const settings = config()
            await options.credentials.ensure(userId)
            const assistant = await person(userId)
            if (
                !(await isRunning(assistant)) &&
                (await runningCount(userId)) >= settings.limits.maxRunning
            )
                throw new AssistantBusyError('Too many conversations are running')
            const content = `${await contextLine(userId, projectId)}\n${text}`
            const submission = await assistant.conversation.submit(
                { type: 'input', content },
                (await loadedPi()).chord.BACKGROUND_CONTEXT
            )
            return { submissionId: String(submission.id) }
        },

        async decide(userId: string, callId: string, allow: boolean): Promise<boolean> {
            config()
            if (allow) await options.credentials.ensure(userId)
            const assistant = await person(userId)
            const lib = await loadedPi()
            const context = lib.chord.BACKGROUND_CONTEXT
            const live = (await assistant.harness.snapshot(
                lib.durable.LiveDoc,
                assistant.conversation.id,
                context
            )) as { tools?: { callId: string; status: string; taskId?: string }[] } | undefined
            const slot = live?.tools?.find(
                candidate => candidate.callId === callId && candidate.status === 'sleeping'
            )
            if (slot?.taskId === undefined) return false
            const result = await assistant.harness.signal(
                slot.taskId as never,
                lib.Approval,
                callId,
                { allow },
                context
            )
            return result === 'delivered'
        },

        async stop(userId: string) {
            config()
            const assistant = await person(userId)
            await assistant.conversation.abort((await loadedPi()).chord.BACKGROUND_CONTEXT)
        },

        /** Deletes the person's conversation and their assistant key. */
        forget,

        /** Streams frames until `signal` aborts. The first frame holds the newest entries. */
        async watch(userId: string, onFrame: (frame: AssistantFrame) => void, signal: AbortSignal) {
            config()
            const assistant = await person(userId)
            const lib = await loadedPi()
            // Only the approval gate parks a call, so every sleeping call is an approval card.
            const tracker = new AssistantFrameTracker(
                new Set(assistantTools.filter(tool => tool.approval).map(tool => tool.name))
            )
            const watch = await assistant.conversation.watch(lib.chord.BACKGROUND_CONTEXT, {
                min: 40,
                max: 80,
            })
            assistant.watchers++
            const send = (value: unknown) => {
                try {
                    const frame = tracker.next(value as never)
                    if (frame !== null) onFrame(frame)
                } catch (error) {
                    report(error)
                }
            }
            send(watch.value)
            watch.start(async (call: WatchCall<unknown>) => {
                if (call.kind === 'value') send(call.value)
            })
            signal.addEventListener(
                'abort',
                () => {
                    assistant.watchers--
                    assistant.lastUsed = now()
                    void watch.stop()
                },
                { once: true }
            )
        },

        async close() {
            clearInterval(sweep)
            if (pi === undefined) return
            await Promise.all([...people.keys()].map(userId => close(userId)))
        },
    }
}

export type AssistantRuntime = ReturnType<typeof createAssistantRuntime>
