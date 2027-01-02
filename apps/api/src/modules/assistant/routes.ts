import type { PostdotAuth } from '@postdot/auth'
import { Elysia } from 'elysia'

import { readBoundedRequestBytes } from '../../request-body'
import { keepResponseAliveBeyondIdleTimeout } from '../../serving'
import { assistantUnavailable } from './relay'
import {
    AssistantBusyError,
    AssistantChoiceError,
    AssistantModelError,
    AssistantUndoError,
    AssistantNotFoundError,
    AssistantOffError,
    AssistantRuntimeUnavailableError,
    AssistantStoppingError,
    type AssistantRuntime,
} from './runtime'
import { assistantUnauthorized, assistantUserId } from './session'
import { isAssistantReasoningLevel, type AssistantReasoningLevel } from './settings'
import {
    TranscriptionError,
    transcribe,
    transcriptionAudioType,
    transcriptionMaxBytes,
    type TranscriptionConfig,
} from './transcription'
import { AssistantBudgetError } from './usage'

/**
 * Conversation routes behind the Studio panel. Session sign-in only: API keys already have
 * MCP. They are Studio's own transport, so they stay out of the API reference; the settings
 * are the public contract (`settings-routes.ts`).
 */
export interface AssistantRoutesOptions {
    readonly auth: PostdotAuth
    readonly runtime: AssistantRuntime | undefined | (() => AssistantRuntime | undefined)
    readonly configured?: () => boolean
    readonly browserEnabled?: () => boolean | Promise<boolean>
    readonly heartbeatMs?: number
    /** Dictation settings; the microphone appears only when they name a model. */
    readonly transcription?: { current(): TranscriptionConfig | undefined }
    /** Replaces the network call to the transcription model in tests. */
    readonly transcriptionFetch?: typeof fetch
    /** When true, this cookie-authenticated person must set up two-factor first. */
    readonly requiresTwoFactorSetup?: (userId: string) => Promise<boolean>
    /** Aborted when the server starts shutting down, ending open SSE streams at once. */
    readonly shutdownSignal?: AbortSignal
}

const hidden = { detail: { hide: true } }
const problem = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status })
const off = () => problem(404, 'assistant_off', 'The assistant is not configured')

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
    const { auth } = options
    const current = () =>
        typeof options.runtime === 'function' ? options.runtime() : options.runtime
    const unavailable = () =>
        options.configured?.() ? assistantUnavailable('runtime_unavailable') : off()
    const heartbeatMs = options.heartbeatMs ?? 15_000
    /** One recording per person at a time: each holds its audio in memory until answered. */
    const transcribing = new Set<string>()
    const dictation = (runtime: AssistantRuntime) =>
        runtime.enabled() ? options.transcription?.current() : undefined

    async function guarded(
        request: Request,
        run: (userId: string, runtime: AssistantRuntime) => Promise<Response | object>
    ): Promise<Response | object> {
        const userId = await assistantUserId(auth, request)
        if (userId === null) return assistantUnauthorized()
        if (await options.requiresTwoFactorSetup?.(userId))
            return problem(
                403,
                'two_factor_setup_required',
                'Two-factor authentication must be set up before accessing Postdot'
            )
        const runtime = current()
        if (runtime === undefined) return unavailable()
        if (!runtime.healthy()) return assistantUnavailable('runtime_unavailable')
        try {
            return await run(userId, runtime)
        } catch (error) {
            if (error instanceof AssistantOffError) return off()
            if (error instanceof AssistantStoppingError) return assistantUnavailable('handover')
            if (error instanceof AssistantRuntimeUnavailableError)
                return assistantUnavailable('runtime_unavailable')
            if (error instanceof AssistantBudgetError)
                return problem(429, 'assistant_budget_exceeded', error.message)
            if (error instanceof AssistantBusyError)
                return problem(429, 'assistant_busy', error.message)
            if (error instanceof AssistantChoiceError)
                return problem(409, 'assistant_choice_unavailable', error.message)
            if (error instanceof AssistantUndoError)
                return problem(409, 'memory_undo_unavailable', error.message)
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
            const userId = await assistantUserId(auth, request)
            if (userId === null) return assistantUnauthorized()
            if (await options.requiresTwoFactorSetup?.(userId))
                return problem(
                    403,
                    'two_factor_setup_required',
                    'Two-factor authentication must be set up before accessing Postdot'
                )
            const runtime = current()
            if (runtime === undefined)
                return options.configured?.()
                    ? assistantUnavailable('runtime_unavailable', true)
                    : { enabled: false, reason: 'not_configured' }
            if (!runtime.healthy() && options.configured?.() === false)
                return { enabled: false, reason: 'not_configured' }
            try {
                const status = await runtime.status()
                const transcription = dictation(runtime)
                return {
                    ...status,
                    ...((await options.browserEnabled?.()) ? { browserEnabled: true } : {}),
                    hasConversation: await runtime.hasHistory(userId),
                    ...(transcription === undefined
                        ? {}
                        : { transcription: { maxSeconds: transcription.maxSeconds } }),
                }
            } catch (error) {
                if (error instanceof AssistantRuntimeUnavailableError)
                    return assistantUnavailable('runtime_unavailable', true)
                throw error
            }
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
            guarded(request, async (userId, service) => {
                const body = await readJson(request)
                if (body === null) return service.create(userId)
                const connectionId =
                    typeof body.connectionId === 'string' ? body.connectionId : undefined
                const model = typeof body.model === 'string' ? body.model : undefined
                const reasoningLevel =
                    body.reasoningLevel === null
                        ? null
                        : isAssistantReasoningLevel(body.reasoningLevel)
                          ? body.reasoningLevel
                          : undefined
                if (
                    (body.connectionId !== undefined && connectionId === undefined) ||
                    (body.model !== undefined && model === undefined) ||
                    (body.reasoningLevel !== undefined && reasoningLevel === undefined)
                )
                    return problem(
                        400,
                        'invalid_conversation',
                        'Choose an available model and reasoning level.'
                    )
                return service.create(userId, {
                    ...(connectionId === undefined ? {} : { connectionId }),
                    ...(model === undefined ? {} : { model }),
                    ...(reasoningLevel === undefined ? {} : { reasoningLevel }),
                })
            })
        )
        .patch('/api/assistant/conversations/:id', hidden, ({ request, params }) =>
            guarded(request, async (userId, service) => {
                const body = await readJson(request)
                const title = typeof body?.title === 'string' ? body.title.trim() : undefined
                const reasoningValid =
                    body?.reasoningLevel === undefined ||
                    body.reasoningLevel === null ||
                    isAssistantReasoningLevel(body.reasoningLevel)
                if (
                    body === null ||
                    (body.title !== undefined && (!title || title.length > 120)) ||
                    (body.connectionId !== undefined && typeof body.connectionId !== 'string') ||
                    (body.model !== undefined && typeof body.model !== 'string') ||
                    !reasoningValid ||
                    (body.pinned !== undefined && typeof body.pinned !== 'boolean')
                )
                    return problem(
                        400,
                        'invalid_conversation',
                        'Enter a title of up to 120 characters and choose an available model.'
                    )
                return service.update(userId, params.id, {
                    ...(title === undefined ? {} : { title }),
                    ...(typeof body.connectionId === 'string'
                        ? { connectionId: body.connectionId }
                        : {}),
                    ...(typeof body.model === 'string' ? { model: body.model } : {}),
                    ...(body.reasoningLevel === undefined
                        ? {}
                        : {
                              reasoningLevel: body.reasoningLevel as AssistantReasoningLevel | null,
                          }),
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
                const designId =
                    typeof body?.designId === 'string' &&
                    /^[A-Za-z0-9_-]{1,100}$/.test(body.designId)
                        ? body.designId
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
                    choiceEntryId,
                    false,
                    undefined,
                    designId,
                    body?.inExtension === true
                )
            })
        )
        .post('/api/assistant/transcriptions', hidden, ({ request }) =>
            guarded(request, async (userId, runtime) => {
                // The audio stays in memory for this request only: it is never written anywhere.
                const config = dictation(runtime)
                if (config === undefined)
                    return problem(404, 'transcription_off', 'Dictation is not configured')
                const type = transcriptionAudioType(request.headers.get('content-type'))
                if (type === null)
                    return problem(
                        415,
                        'unsupported_audio',
                        'Send a WebM, Ogg, MP4, MP3 or WAV recording'
                    )
                if (transcribing.has(userId))
                    return problem(
                        429,
                        'transcription_busy',
                        'A recording is already being transcribed'
                    )
                transcribing.add(userId)
                try {
                    const audio = await readBoundedRequestBytes(
                        request,
                        transcriptionMaxBytes(config.maxSeconds)
                    )
                    if (!audio.ok)
                        return audio.reason === 'too_large'
                            ? problem(413, 'recording_too_large', 'The recording is too long')
                            : problem(400, 'empty_recording', 'The recording is empty')
                    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(60_000)])
                    const text = await transcribe(config, audio.bytes, type, {
                        signal,
                        ...(options.transcriptionFetch === undefined
                            ? {}
                            : { fetch: options.transcriptionFetch }),
                    })
                    return { text }
                } catch (error) {
                    if (error instanceof TranscriptionError)
                        return problem(502, 'transcription_failed', error.message)
                    throw error
                } finally {
                    transcribing.delete(userId)
                }
            })
        )
        .post('/api/assistant/approvals', hidden, ({ request }) =>
            guarded(request, async (userId, runtime) => {
                const body = await readJson(request)
                if (
                    typeof body?.callId !== 'string' ||
                    typeof body.allow !== 'boolean' ||
                    (body.remember !== undefined && typeof body.remember !== 'boolean')
                )
                    return problem(400, 'invalid_decision', 'Expected callId and allow')
                // A memory card may carry the person's edits (ADR-106 §7).
                const statement = body.statement
                const scope = body.scope
                const remove = body.remove
                if (
                    (statement !== undefined &&
                        (typeof statement !== 'string' || statement.length > 1_000)) ||
                    (scope !== undefined && scope !== 'all_projects' && scope !== 'project') ||
                    (remove !== undefined &&
                        (!Array.isArray(remove) ||
                            remove.length > 50 ||
                            remove.some(item => typeof item !== 'string' || item.length > 100)))
                )
                    return problem(400, 'invalid_decision', 'Unexpected memory card edits')
                return (await runtime.decide(
                    userId,
                    await conversationId(request, userId, runtime),
                    body.callId,
                    body.allow,
                    {
                        ...(statement === undefined ? {} : { statement: statement as string }),
                        ...(scope === undefined
                            ? {}
                            : { scope: scope as 'all_projects' | 'project' }),
                        ...(remove === undefined ? {} : { remove: remove as string[] }),
                    },
                    body.remember === true
                ))
                    ? { ok: true }
                    : problem(409, 'approval_gone', 'This action no longer waits for approval')
            })
        )
        .post('/api/assistant/memory-undo', hidden, ({ request }) =>
            guarded(request, async (userId, runtime) => {
                const body = await readJson(request)
                if (
                    typeof body?.callId !== 'string' ||
                    body.callId.length > 200 ||
                    (body.entryId !== undefined && typeof body.entryId !== 'string')
                )
                    return problem(400, 'invalid_undo', 'Expected callId')
                await runtime.undoMemory(
                    userId,
                    await conversationId(request, userId, runtime),
                    body.callId,
                    body.entryId
                )
                return { ok: true }
            })
        )
        .post('/api/assistant/stop', hidden, ({ request }) =>
            guarded(request, async (userId, runtime) => {
                await runtime.stop(userId, await conversationId(request, userId, runtime))
                return { ok: true }
            })
        )
        .delete('/api/assistant/history', hidden, ({ request }) =>
            guarded(request, async (userId, runtime) => {
                // Deleting works even after the assistant was turned off.
                await runtime.forget(userId)
                return { ok: true }
            })
        )
        .get('/api/assistant/stream', hidden, ({ request }) =>
            guarded(request, async (userId, runtime) => {
                const workspace = new URL(request.url).searchParams.get('scope') === 'workspace'
                if (!workspace && !runtime.enabled()) return off()
                const id = workspace ? undefined : await conversationId(request, userId, runtime)
                // A model can think longer than the server's idle timeout between two frames.
                keepResponseAliveBeyondIdleTimeout(request)
                const encoder = new TextEncoder()
                const abort = new AbortController()
                let heartbeat: ReturnType<typeof setInterval> | undefined
                const stream = new ReadableStream<Uint8Array>({
                    start(controller) {
                        const write = (text: string) => {
                            try {
                                controller.enqueue(encoder.encode(text))
                            } catch {
                                abort.abort()
                            }
                        }
                        // Bun aborts request.signal once a streamed response is returned:
                        // the stream ends through cancel() instead.
                        const close = () => {
                            if (abort.signal.aborted) return
                            abort.abort()
                            try {
                                controller.close()
                            } catch {
                                // The reader may already have cancelled the stream.
                            }
                        }
                        if (options.shutdownSignal?.aborted) {
                            close()
                            return
                        }
                        const onShutdown = () => close()
                        options.shutdownSignal?.addEventListener('abort', onShutdown, {
                            once: true,
                        })
                        abort.signal.addEventListener(
                            'abort',
                            () => options.shutdownSignal?.removeEventListener('abort', onShutdown),
                            { once: true }
                        )
                        // Synchronous registration lets guarded() return a handover before
                        // committing the response if the runtime is already stopping.
                        if (id === undefined) {
                            runtime.watchWorkspace(
                                userId,
                                event => write(`event: ${event}\ndata: {}\n\n`),
                                abort.signal,
                                close
                            )
                        }
                        write(': assistant\n\n')
                        const heartbeatFrame = workspace
                            ? 'event: keepalive\ndata: {}\n\n'
                            : ': heartbeat\n\n'
                        // The session was read once, at open: read it again on every beat, so
                        // signing out, a revoked session or a ban also ends an open stream.
                        const beat = async () => {
                            const current = await assistantUserId(auth, request).catch(() => null)
                            const twoFactorPending =
                                current === userId &&
                                (await options
                                    .requiresTwoFactorSetup?.(userId)
                                    .catch(() => true)) === true
                            if (current === userId && !twoFactorPending) write(heartbeatFrame)
                            else close()
                        }
                        heartbeat = setInterval(() => void beat(), heartbeatMs)
                        abort.signal.addEventListener('abort', () => clearInterval(heartbeat), {
                            once: true,
                        })
                        if (id !== undefined)
                            void runtime
                                .watch(
                                    userId,
                                    id,
                                    frame =>
                                        write(`event: frame\ndata: ${JSON.stringify(frame)}\n\n`),
                                    abort.signal,
                                    close
                                )
                                .catch(close)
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
