import type { PostdotAuth } from '@postdot/auth'
import { Elysia } from 'elysia'

import { keepResponseAliveBeyondIdleTimeout } from '../../serving'
import {
    AssistantBusyError,
    AssistantChoiceError,
    AssistantModelError,
    AssistantNotFoundError,
    AssistantOffError,
    type AssistantRuntime,
} from './runtime'

/**
 * Conversation routes behind the Studio panel. Session sign-in only: API keys already have
 * MCP. They are Studio's own transport, so they stay out of the API reference; the settings
 * are the public contract (`settings-routes.ts`).
 */
export interface AssistantRoutesOptions {
    readonly auth: PostdotAuth
    /** Absent when the installation runs several servers, where the assistant is unavailable. */
    readonly runtime: AssistantRuntime | undefined
    readonly heartbeatMs?: number
}

const hidden = { detail: { hide: true } }
const problem = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status })
const off = () => problem(404, 'assistant_off', 'The assistant is not configured')

async function userOf(auth: PostdotAuth, request: Request): Promise<string | null> {
    if (request.headers.has('authorization') || request.headers.has('x-api-key')) return null
    const session = await auth.api.getSession({ headers: request.headers })
    return session?.user.id ?? null
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
    try {
        const value: unknown = await request.json()
        return typeof value === 'object' && value !== null && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : null
    } catch {
        return null
    }
}

export function createAssistantRoutes(options: AssistantRoutesOptions) {
    const { runtime, auth } = options
    const heartbeatMs = options.heartbeatMs ?? 15_000

    async function guarded(
        request: Request,
        run: (userId: string, runtime: AssistantRuntime) => Promise<Response | object>
    ): Promise<Response | object> {
        if (runtime === undefined) return off()
        const userId = await userOf(auth, request)
        if (userId === null) return problem(401, 'unauthorized', 'Sign in to use the assistant')
        try {
            return await run(userId, runtime)
        } catch (error) {
            if (error instanceof AssistantOffError) return off()
            if (error instanceof AssistantBusyError)
                return problem(429, 'assistant_busy', error.message)
            if (error instanceof AssistantChoiceError)
                return problem(409, 'assistant_choice_unavailable', error.message)
            if (error instanceof AssistantModelError)
                return problem(409, 'assistant_model_unavailable', error.message)
            if (error instanceof AssistantNotFoundError)
                return problem(404, 'assistant_conversation_missing', 'Conversation not found')
            throw error
        }
    }

    async function conversationId(
        request: Request,
        userId: string,
        service: AssistantRuntime,
        create = false
    ) {
        const id = new URL(request.url).searchParams.get('conversationId')
        const record = id === null ? (await service.list(userId))[0] : await service.get(userId, id)
        if (record) return record.id
        if (create && id === null) return (await service.create(userId)).id
        throw new AssistantNotFoundError()
    }

    return new Elysia({ name: 'postdot-assistant' })
        .get('/api/assistant', hidden, async ({ request }) => {
            const userId = await userOf(auth, request)
            if (userId === null) return problem(401, 'unauthorized', 'Sign in to use the assistant')
            const status = runtime?.status()
            if (!runtime) return { enabled: false }
            return { ...status, hasConversation: await runtime.hasHistory(userId) }
        })
        .get('/api/assistant/conversations', hidden, ({ request }) =>
            guarded(request, async (userId, service) => ({
                conversations: await service.list(
                    userId,
                    (new URL(request.url).searchParams.get('q') ?? '').slice(0, 200)
                ),
            }))
        )
        .post('/api/assistant/conversations', hidden, ({ request }) =>
            guarded(request, (userId, service) => service.create(userId))
        )
        .patch('/api/assistant/conversations/:id', hidden, ({ request, params }) =>
            guarded(request, async (userId, service) => {
                const body = await readJson(request)
                const title = typeof body?.title === 'string' ? body.title.trim() : undefined
                if (
                    body === null ||
                    (body.title !== undefined && (!title || title.length > 120)) ||
                    (body.model !== undefined && typeof body.model !== 'string') ||
                    (body.pinned !== undefined && typeof body.pinned !== 'boolean')
                )
                    return problem(
                        400,
                        'invalid_conversation',
                        'Enter a title of up to 120 characters and choose an available model.'
                    )
                return service.update(userId, params.id, {
                    ...(title === undefined ? {} : { title }),
                    ...(typeof body.model === 'string' ? { model: body.model } : {}),
                    ...(typeof body.pinned === 'boolean' ? { pinned: body.pinned } : {}),
                })
            })
        )
        .delete('/api/assistant/conversations/:id', hidden, ({ request, params }) =>
            guarded(request, async (userId, service) => {
                await service.remove(userId, params.id)
                return { ok: true }
            })
        )
        .post('/api/assistant/messages', hidden, ({ request }) =>
            guarded(request, async (userId, runtime) => {
                const body = await readJson(request)
                const text = typeof body?.text === 'string' ? body.text.trim() : ''
                if (text.length === 0 || text.length > 8_000)
                    return problem(
                        400,
                        'invalid_message',
                        'Write a message of up to 8,000 characters'
                    )
                const projectId =
                    typeof body?.projectId === 'string' &&
                    /^[A-Za-z0-9_-]{1,100}$/.test(body.projectId)
                        ? body.projectId
                        : undefined
                const choiceEntryId = body?.choiceEntryId
                if (
                    choiceEntryId !== undefined &&
                    (typeof choiceEntryId !== 'string' || !/^\d{1,20}$/.test(choiceEntryId))
                )
                    return problem(
                        400,
                        'invalid_choice',
                        'Expected a choice from this conversation'
                    )
                return runtime.send(
                    userId,
                    await conversationId(request, userId, runtime, true),
                    text,
                    projectId,
                    choiceEntryId
                )
            })
        )
        .post('/api/assistant/approvals', hidden, ({ request }) =>
            guarded(request, async (userId, runtime) => {
                const body = await readJson(request)
                if (typeof body?.callId !== 'string' || typeof body.allow !== 'boolean')
                    return problem(400, 'invalid_decision', 'Expected callId and allow')
                return (await runtime.decide(
                    userId,
                    await conversationId(request, userId, runtime),
                    body.callId,
                    body.allow
                ))
                    ? { ok: true }
                    : problem(409, 'approval_gone', 'This action no longer waits for approval')
            })
        )
        .post('/api/assistant/stop', hidden, ({ request }) =>
            guarded(request, async (userId, runtime) => {
                await runtime.stop(userId, await conversationId(request, userId, runtime))
                return { ok: true }
            })
        )
        .delete('/api/assistant/history', hidden, async ({ request }) => {
            if (runtime === undefined) return off()
            const userId = await userOf(auth, request)
            if (userId === null) return problem(401, 'unauthorized', 'Sign in to use the assistant')
            // Deleting works even after the assistant was turned off.
            await runtime.forget(userId)
            return { ok: true }
        })
        .get('/api/assistant/stream', hidden, ({ request }) =>
            guarded(request, async (userId, runtime) => {
                if (!runtime.status().enabled) return off()
                const id = await conversationId(request, userId, runtime)
                // A model can think longer than the server's idle timeout between two frames.
                keepResponseAliveBeyondIdleTimeout(request)
                const encoder = new TextEncoder()
                const abort = new AbortController()
                let heartbeat: ReturnType<typeof setInterval> | undefined
                const stream = new ReadableStream<Uint8Array>({
                    async start(controller) {
                        const write = (text: string) => {
                            try {
                                controller.enqueue(encoder.encode(text))
                            } catch {
                                abort.abort()
                            }
                        }
                        write(': assistant\n\n')
                        heartbeat = setInterval(() => write(': heartbeat\n\n'), heartbeatMs)
                        abort.signal.addEventListener('abort', () => clearInterval(heartbeat), {
                            once: true,
                        })
                        // Bun aborts request.signal once a streamed response is returned:
                        // the stream ends through cancel() instead.
                        const close = () => {
                            if (abort.signal.aborted) return
                            abort.abort()
                            controller.close()
                        }
                        try {
                            await runtime.watch(
                                userId,
                                id,
                                frame => write(`event: frame\ndata: ${JSON.stringify(frame)}\n\n`),
                                abort.signal,
                                close
                            )
                        } catch {
                            if (!abort.signal.aborted) close()
                        }
                    },
                    cancel() {
                        abort.abort()
                    },
                })
                return new Response(stream, {
                    headers: {
                        'cache-control': 'no-cache, no-store',
                        connection: 'keep-alive',
                        'content-type': 'text/event-stream; charset=utf-8',
                        'x-accel-buffering': 'no',
                    },
                })
            })
        )
}
