import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

// Type-only: erased at build time, so pi is not loaded until first use.
import type { Harness, WatchCall } from '@earendil-works/pi-durable'

import type { McpTool } from '../mcp/openapi-tools'
import {
    assistantToolNames,
    modelSchema,
    needsApproval,
    toolRequest,
    toolResultText,
} from './tools'
import { AssistantFrameTracker, type AssistantFrame } from './view'

/**
 * Spike (AI-708): an assistant per person on pi-durable. Each person has their own storage
 * file, so their history is deleted by deleting the file; a harness is opened on first use
 * and closed after a quiet period. Tools are Postdot's MCP tools, dispatched in process with
 * the person's own session, so they act with exactly that person's access.
 *
 * pi is loaded only when the assistant is first used: an installation without a configured
 * model never imports it.
 */
export interface AssistantRuntimeConfig {
    readonly baseUrl: string
    readonly model: string
    readonly apiKey?: string
    readonly contextWindow: number
    readonly directory: string
    readonly maxRunning: number
}

export interface AssistantRuntimeOptions {
    readonly config: AssistantRuntimeConfig
    readonly loadTools: (origin: string) => Promise<readonly McpTool[]>
    readonly dispatch: (request: Request) => Promise<Response>
    readonly idleCloseMs?: number
    readonly now?: () => number
}

/** What the person's own request carries, used for tool calls made on their behalf. */
export interface AssistantCaller {
    readonly userId: string
    readonly origin: string
    readonly headers: Readonly<Record<string, string>>
}

export class AssistantBusyError extends Error {}

const providerId = 'postdot-assistant'
const maxTurns = 12

type Pi = Awaited<ReturnType<typeof loadPi>>

async function loadPi() {
    const [durable, sqlite, ai, completions, schema, chord] = await Promise.all([
        import('@earendil-works/pi-durable'),
        import('@earendil-works/pi-durable/storage/sqlite/node'),
        import('@earendil-works/pi-ai'),
        import('@earendil-works/pi-ai/api/openai-completions.lazy'),
        import('@earendil-works/pi-schema'),
        import('@earendil-works/chord/context'),
    ])
    return { durable, sqlite, ai, completions, schema, chord }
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
    'Use the tools to read before you act; never invent identifiers: find them with a tool first.',
    'Actions that change delivery (scheduling, rescheduling, cancelling) are shown to the person for approval before they run; call the tool directly, do not ask for confirmation in text.',
    'If an action was declined, do not retry it unless the person asks again.',
].join(' ')

export function createAssistantRuntime(options: AssistantRuntimeOptions) {
    const { config } = options
    const now = options.now ?? Date.now
    const idleCloseMs = options.idleCloseMs ?? 10 * 60_000
    const callers = new Map<string, AssistantCaller>()
    const people = new Map<string, Promise<PersonAssistant>>()
    let pi: Promise<Pi> | undefined
    const loadedPi = () => (pi ??= loadPi())

    async function openPerson(userId: string, origin: string): Promise<PersonAssistant> {
        const lib = await loadedPi()
        const tools = (await options.loadTools(origin)).filter(tool =>
            (assistantToolNames as readonly string[]).includes(tool.name)
        )
        const byName = new Map(tools.map(tool => [tool.name, tool]))

        const models = lib.ai.createModels({
            authContext: { env: async () => undefined, fileExists: async () => false },
            identity: { userAgent: { custom: 'Postdot' }, attribution: null },
        })
        models.setProvider(
            lib.ai.createProvider({
                id: providerId,
                name: 'Postdot assistant',
                baseUrl: config.baseUrl,
                auth: {
                    apiKey: {
                        name: 'Assistant',
                        // Local servers take any key; a missing key is sent as a placeholder.
                        resolve: async () => ({ auth: { apiKey: config.apiKey ?? 'none' } }),
                    },
                },
                models: [
                    {
                        id: config.model,
                        name: config.model,
                        api: 'openai-completions',
                        provider: providerId,
                        baseUrl: config.baseUrl,
                        reasoning: false,
                        input: ['text'],
                        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                        contextWindow: config.contextWindow,
                        maxTokens: Math.min(8_000, Math.floor(config.contextWindow / 4)),
                        compat: { supportsDeveloperRole: false, supportsReasoningEffort: false },
                    },
                ],
                api: lib.completions.openAICompletionsApi(),
            })
        )

        const Approval = lib.durable.defineSignal({
            name: 'postdot.approval',
            version: 1,
            schema: lib.schema.obj({ allow: lib.schema.bool() }),
        })
        const postdotTools = tools.map(tool =>
            lib.durable.defineTool({
                name: tool.name,
                description: tool.description,
                parameters: modelSchema(tool),
                async execute(args: Record<string, unknown>) {
                    const caller = callers.get(userId)
                    if (caller === undefined)
                        return {
                            output: [
                                {
                                    type: 'text' as const,
                                    text: 'Not done: the person is not connected. Ask them to open the assistant again.',
                                },
                            ],
                            isError: true,
                        }
                    // Approval was given by the person (see the gate below): MCP's confirm flag follows.
                    const input = needsApproval(tool, args) ? { ...args, confirm: true } : args
                    const response = await options.dispatch(
                        toolRequest(tool, input, caller.origin, caller.headers)
                    )
                    const text = toolResultText({
                        ok: response.ok,
                        status: response.status,
                        body: await response.text(),
                    })
                    return {
                        output: [{ type: 'text' as const, text }],
                        isError: !response.ok,
                    }
                },
            })
        )
        const approvals = lib.durable.defineExtension({
            name: 'postdot-approvals',
            hooks: [
                lib.durable.hook(lib.durable.ToolTask, {
                    beforeTool: async (call, api, context) => {
                        const tool = byName.get(call.name)
                        if (tool === undefined || !needsApproval(tool, call.arguments))
                            return undefined
                        const state = await api.readSignal(Approval, call.id, context)
                        if (state === undefined)
                            return { sleep: { signals: [Approval.key(call.id)] } }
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

        await mkdir(config.directory, { recursive: true })
        const storage = await lib.sqlite.openNodeSqliteStorage(storageFile(userId))
        const reserve = Math.min(16_384, Math.floor(config.contextWindow / 4))
        const harness = await lib.durable.Harness.open(
            storage,
            {
                models,
                registry,
                identity: { attribution: null },
                settings: {
                    compaction: {
                        reserveTokens: reserve,
                        keepRecentTokens: Math.floor(config.contextWindow / 4),
                        backgroundTokens: reserve,
                    },
                    retry: { maxRetries: 2 },
                    stream: { timeoutMs: 120_000 },
                    contextRetentionMs: idleCloseMs,
                },
            },
            lib.chord.BACKGROUND_CONTEXT
        )
        const conversation = await harness.root(lib.chord.BACKGROUND_CONTEXT, {
            agent: { model: { provider: providerId, modelId: config.model }, maxTurns },
        })
        harness.resume()
        return { harness, conversation, lastUsed: now(), watchers: 0 }
    }

    function storageFile(userId: string): string {
        if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new Error('Unexpected user identifier')
        return join(config.directory, `${userId}.sqlite`)
    }

    async function person(caller: AssistantCaller): Promise<PersonAssistant> {
        callers.set(caller.userId, caller)
        let opened = people.get(caller.userId)
        if (opened === undefined) {
            opened = openPerson(caller.userId, caller.origin)
            people.set(caller.userId, opened)
            opened.catch(() => people.delete(caller.userId))
        }
        const assistant = await opened
        assistant.lastUsed = now()
        return assistant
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

    const sweep = setInterval(() => {
        for (const [userId, opened] of people) {
            void opened.then(async assistant => {
                if (assistant.watchers > 0 || now() - assistant.lastUsed < idleCloseMs) return
                if (await isRunning(assistant)) return
                people.delete(userId)
                callers.delete(userId)
                await assistant.harness.close((await loadedPi()).chord.BACKGROUND_CONTEXT)
            })
        }
    }, 60_000)
    sweep.unref?.()

    return {
        model: config.model,

        async send(caller: AssistantCaller, text: string, projectId?: string) {
            const assistant = await person(caller)
            if (
                !(await isRunning(assistant)) &&
                (await runningCount(caller.userId)) >= config.maxRunning
            )
                throw new AssistantBusyError('Too many conversations are running')
            const content =
                projectId === undefined ? text : `[Studio context: project ${projectId}]\n${text}`
            const submission = await assistant.conversation.submit(
                { type: 'input', content },
                (await loadedPi()).chord.BACKGROUND_CONTEXT
            )
            return { submissionId: String(submission.id) }
        },

        async decide(caller: AssistantCaller, callId: string, allow: boolean) {
            const assistant = await person(caller)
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
            const Approval = lib.durable.defineSignal({
                name: 'postdot.approval',
                version: 1,
                schema: lib.schema.obj({ allow: lib.schema.bool() }),
            })
            const result = await assistant.harness.signal(
                slot.taskId as never,
                Approval,
                callId,
                { allow },
                context
            )
            return result === 'delivered'
        },

        async stop(caller: AssistantCaller) {
            const assistant = await person(caller)
            await assistant.conversation.abort((await loadedPi()).chord.BACKGROUND_CONTEXT)
        },

        async forget(caller: AssistantCaller) {
            const opened = people.get(caller.userId)
            people.delete(caller.userId)
            if (opened !== undefined) {
                const assistant = await opened.catch(() => undefined)
                if (assistant !== undefined)
                    await assistant.harness.close((await loadedPi()).chord.BACKGROUND_CONTEXT)
            }
            const file = storageFile(caller.userId)
            await Promise.all(
                ['', '-wal', '-shm'].map(suffix => rm(file + suffix, { force: true }))
            )
        },

        /** Streams frames until `signal` aborts. The first frame holds the newest entries. */
        async watch(
            caller: AssistantCaller,
            onFrame: (frame: AssistantFrame) => void,
            signal: AbortSignal
        ) {
            const assistant = await person(caller)
            const lib = await loadedPi()
            // Only the approval gate parks a call, so every sleeping call is an approval card.
            const approvalTools = new Set<string>(assistantToolNames)
            const tracker = new AssistantFrameTracker(approvalTools)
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
                    console.error('[assistant] frame failed', error)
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
            const lib = await pi
            for (const opened of people.values()) {
                const assistant = await opened.catch(() => undefined)
                if (assistant !== undefined)
                    await assistant.harness.close(lib.chord.BACKGROUND_CONTEXT)
            }
            people.clear()
        },
    }
}

export type AssistantRuntime = ReturnType<typeof createAssistantRuntime>
