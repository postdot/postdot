import type { PostdotAuth } from '@postdot/auth'
import { Elysia } from 'elysia'

import { AssistantBusyError, type AssistantCaller, type AssistantRuntime } from './runtime'

/**
 * Spike (AI-708) routes for the Studio assistant. Session sign-in only: an API key already
 * has MCP. Hidden from the API reference while this is a prototype.
 */
export interface AssistantRoutesOptions {
    readonly auth: PostdotAuth
    readonly runtime: AssistantRuntime | undefined
    readonly heartbeatMs?: number
}

const hidden = { detail: { hide: true } }
const problem = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status })

async function callerOf(auth: PostdotAuth, request: Request): Promise<AssistantCaller | null> {
    if (request.headers.has('authorization') || request.headers.has('x-api-key')) return null
    const session = await auth.api.getSession({ headers: request.headers })
    if (session === null) return null
    const cookie = request.headers.get('cookie')
    if (cookie === null) return null
    return {
        userId: session.user.id,
        origin: new URL(request.url).origin,
        headers: { cookie },
    }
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

    async function guard(request: Request) {
        if (runtime === undefined)
            return { error: problem(404, 'assistant_off', 'The assistant is not configured') }
        const caller = await callerOf(auth, request)
        if (caller === null)
            return { error: problem(401, 'unauthorized', 'Sign in to use the assistant') }
        return { caller, runtime }
    }

    return new Elysia({ name: 'postdot-assistant' })
        .get('/api/assistant', hidden, async ({ request }) => {
            const caller = await callerOf(auth, request)
            if (caller === null) return problem(401, 'unauthorized', 'Sign in to use the assistant')
            return runtime === undefined
                ? { enabled: false }
                : { enabled: true, model: runtime.model }
        })
        .post('/api/assistant/messages', hidden, async ({ request }) => {
            const checked = await guard(request)
            if ('error' in checked) return checked.error
            const body = await readJson(request)
            const text = typeof body?.text === 'string' ? body.text.trim() : ''
            if (text.length === 0 || text.length > 8_000)
                return problem(400, 'invalid_message', 'Write a message of up to 8,000 characters')
            const projectId =
                typeof body?.projectId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(body.projectId)
                    ? body.projectId
                    : undefined
            try {
                return await checked.runtime.send(checked.caller, text, projectId)
            } catch (error) {
                if (error instanceof AssistantBusyError)
                    return problem(
                        429,
                        'assistant_busy',
                        'The assistant is answering other people. Try again in a moment.'
                    )
                throw error
            }
        })
        .post('/api/assistant/approvals', hidden, async ({ request }) => {
            const checked = await guard(request)
            if ('error' in checked) return checked.error
            const body = await readJson(request)
            if (typeof body?.callId !== 'string' || typeof body.allow !== 'boolean')
                return problem(400, 'invalid_decision', 'Expected callId and allow')
            const delivered = await checked.runtime.decide(checked.caller, body.callId, body.allow)
            return delivered
                ? { ok: true }
                : problem(409, 'approval_gone', 'This action no longer waits for approval')
        })
        .post('/api/assistant/stop', hidden, async ({ request }) => {
            const checked = await guard(request)
            if ('error' in checked) return checked.error
            await checked.runtime.stop(checked.caller)
            return { ok: true }
        })
        .delete('/api/assistant/history', hidden, async ({ request }) => {
            const checked = await guard(request)
            if ('error' in checked) return checked.error
            await checked.runtime.forget(checked.caller)
            return { ok: true }
        })
        .get('/api/assistant/stream', hidden, async ({ request }) => {
            const checked = await guard(request)
            if ('error' in checked) return checked.error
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
                    await checked.runtime.watch(
                        checked.caller,
                        frame => write(`event: frame\ndata: ${JSON.stringify(frame)}\n\n`),
                        abort.signal
                    )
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
}
