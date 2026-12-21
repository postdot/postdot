import { describe, expect, test } from 'bun:test'

import type { PostdotAuth } from '@postdot/auth'

import { guardRequestBody } from '../../request-body'
import { createAssistantRoutes } from './routes'
import type { AssistantRuntime } from './runtime'
import {
    createTranscriptionSettingsService,
    listTranscriptionModels,
    silentWav,
    testTranscription,
    transcribe,
    TranscriptionSettingsError,
    transcriptionAudioType,
    transcriptionMaxBytes,
    type TranscriptionConfig,
    type TranscriptionSettingsInput,
} from './transcription'

function memoryStore() {
    let value: string | null = null
    return {
        read: async () => value,
        write: async (payload: string) => {
            value = payload
        },
        remove: async () => {
            value = null
        },
        peek: () => value,
    }
}

const speaches: TranscriptionSettingsInput = {
    enabled: true,
    provider: 'openai-compatible',
    baseUrl: 'http://speaches:8000/v1',
    model: 'Systran/faster-whisper-small',
    maxSeconds: 60,
}

describe('transcription settings', () => {
    test('is off by default and follows the deployment seed until saved', async () => {
        const off = await createTranscriptionSettingsService({ store: memoryStore() })
        expect(off.current()).toBeUndefined()
        expect(off.view()).toMatchObject({ enabled: false, source: 'none', maxSeconds: 120 })

        const store = memoryStore()
        const seeded = await createTranscriptionSettingsService({
            store,
            initial: { provider: 'openai', model: 'gpt-4o-mini-transcribe', apiKey: 'sk-seed' },
        })
        expect(seeded.view()).toMatchObject({
            enabled: true,
            source: 'deployment',
            hasApiKey: true,
            baseUrl: '',
        })
        expect(seeded.current()?.baseUrl).toBe('https://api.openai.com/v1')
        await seeded.save({ ...speaches, enabled: false })
        expect(seeded.view().source).toBe('database')
        expect(seeded.current()).toBeUndefined()
    })

    test('validates enabled settings and keeps the key private', async () => {
        const store = memoryStore()
        let changes = 0
        const service = await createTranscriptionSettingsService({
            store,
            onChange: () => changes++,
        })
        await expect(service.save({ ...speaches, model: ' ' })).rejects.toMatchObject({
            reason: 'missing_model',
        })
        await expect(service.save({ ...speaches, baseUrl: 'speaches:8000' })).rejects.toThrow(
            TranscriptionSettingsError
        )
        await expect(
            service.save({ ...speaches, baseUrl: 'ftp://speaches/v1' })
        ).rejects.toMatchObject({ reason: 'invalid_base_url' })
        await expect(
            service.save({ ...speaches, baseUrl: 'http://user:pass@speaches:8000/v1' })
        ).rejects.toMatchObject({ reason: 'invalid_base_url' })
        await expect(
            service.save({ ...speaches, baseUrl: 'http://speaches:8000/v1?x=1' })
        ).rejects.toMatchObject({ reason: 'invalid_base_url' })
        await expect(
            service.save({ ...speaches, baseUrl: 'http://speaches:8000/v1#frag' })
        ).rejects.toMatchObject({ reason: 'invalid_base_url' })
        await expect(
            service.save({ ...speaches, baseUrl: 'http://169.254.169.254/latest' })
        ).rejects.toMatchObject({ reason: 'invalid_base_url' })
        await expect(
            service.save({ ...speaches, baseUrl: 'http://metadata.google.internal/v1' })
        ).rejects.toMatchObject({ reason: 'invalid_base_url' })
        await expect(
            service.save({ ...speaches, provider: 'openai', model: 'whisper-1' })
        ).rejects.toMatchObject({ reason: 'missing_api_key' })
        expect(changes).toBe(0)

        await service.save({
            ...speaches,
            provider: 'openai',
            model: 'whisper-1',
            apiKey: 'sk-secret-key',
        })
        expect(JSON.stringify(service.view())).not.toContain('sk-secret-key')
        expect(service.view()).toMatchObject({ baseUrl: '', hasApiKey: true })
        await service.save({ ...speaches, provider: 'openai', model: 'whisper-1' })
        expect(service.current()?.apiKey).toBe('sk-secret-key')
        // Switching providers or origins never carries the stored API key to another destination.
        expect(service.candidate(speaches).apiKey).toBeUndefined()
        await service.save({ ...speaches, apiKey: 'sk-speaches-1' })
        expect(
            service.candidate({ ...speaches, baseUrl: 'http://other-host:8000/v1' }).apiKey
        ).toBeUndefined()
        expect(service.candidate({ ...speaches, baseUrl: 'http://speaches:8000/v2' }).apiKey).toBe(
            'sk-speaches-1'
        )
        await service.save({ ...speaches, apiKey: null })
        expect(service.view().hasApiKey).toBe(false)
        expect(changes).toBe(4)

        const reopened = await createTranscriptionSettingsService({ store })
        expect(reopened.current()).toMatchObject({
            baseUrl: 'http://speaches:8000/v1',
            maxSeconds: 60,
        })
        // A disabled form may be incomplete.
        await service.save({ ...speaches, enabled: false, model: '' })
    })

    test('supports Groq and Mistral built-in transcription presets with isolated keys', async () => {
        const service = await createTranscriptionSettingsService({ store: memoryStore() })

        await expect(
            service.save({
                enabled: true,
                provider: 'groq',
                baseUrl: '',
                model: 'whisper-large-v3-turbo',
                maxSeconds: 120,
            })
        ).rejects.toMatchObject({ reason: 'missing_api_key' })

        await service.save({
            enabled: true,
            provider: 'groq',
            baseUrl: 'https://ignored.example/v1',
            model: 'whisper-large-v3-turbo',
            maxSeconds: 120,
            apiKey: 'gsk-groq-key',
        })
        expect(service.view()).toMatchObject({
            provider: 'groq',
            baseUrl: '',
            model: 'whisper-large-v3-turbo',
            hasApiKey: true,
        })
        expect(service.current()).toMatchObject({
            provider: 'groq',
            baseUrl: 'https://api.groq.com/openai/v1',
            model: 'whisper-large-v3-turbo',
            apiKey: 'gsk-groq-key',
        })

        // Switching from Groq to Mistral must never carry over the Groq API key.
        await expect(
            service.save({
                enabled: true,
                provider: 'mistral',
                baseUrl: '',
                model: 'voxtral-mini-latest',
                maxSeconds: 120,
            })
        ).rejects.toMatchObject({ reason: 'missing_api_key' })

        await service.save({
            enabled: true,
            provider: 'mistral',
            baseUrl: '',
            model: 'voxtral-mini-latest',
            maxSeconds: 120,
            apiKey: 'mistral-secret-key',
        })
        expect(service.current()).toMatchObject({
            provider: 'mistral',
            baseUrl: 'https://api.mistral.ai/v1',
            model: 'voxtral-mini-latest',
            apiKey: 'mistral-secret-key',
        })
    })

    test('persists optional language and vocabulary and forwards them to transcribe', async () => {
        const service = await createTranscriptionSettingsService({ store: memoryStore() })
        await service.save({
            enabled: true,
            provider: 'groq',
            baseUrl: '',
            model: 'whisper-large-v3-turbo',
            maxSeconds: 120,
            language: 'fr',
            vocabulary: 'Postdot, Mastodon',
            apiKey: 'gsk-groq-key',
        })
        expect(service.view()).toMatchObject({
            language: 'fr',
            vocabulary: 'Postdot, Mastodon',
        })
        const current = service.current()!
        const { fetcher, requests } = fakeProvider(() => Response.json({ text: 'Bonjour Postdot' }))
        const text = await transcribe(current, silentWav(), 'audio/wav', { fetch: fetcher })
        expect(text).toBe('Bonjour Postdot')
        expect(requests[0]?.url).toBe('https://api.groq.com/openai/v1/audio/transcriptions')
        expect(requests[0]?.form.get('language')).toBe('fr')
        expect(requests[0]?.form.get('prompt')).toBe('Postdot, Mastodon')
    })

    test('lists live models from /models with speech models prioritized and keys redacted', async () => {
        const result = await listTranscriptionModels(
            {
                provider: 'groq',
                baseUrl: 'https://api.groq.com/openai/v1',
                apiKey: 'gsk-secret-123456',
            },
            {
                fetch: (async (input: string | URL | Request) => {
                    expect(String(input)).toBe('https://api.groq.com/openai/v1/models')
                    return Response.json({
                        data: [
                            { id: 'llama-3.3-70b-versatile' },
                            { id: 'whisper-large-v3-turbo' },
                            { id: 'whisper-large-v3' },
                            { id: 'whisper-large-v3' },
                        ],
                    })
                }) as unknown as typeof fetch,
            }
        )
        expect(result).toEqual({
            ok: true,
            models: [
                { id: 'whisper-large-v3', recommended: true },
                { id: 'whisper-large-v3-turbo', recommended: true },
                { id: 'llama-3.3-70b-versatile', recommended: false },
            ],
        })

        const failed = await listTranscriptionModels(
            {
                provider: 'groq',
                baseUrl: 'https://api.groq.com/openai/v1',
                apiKey: 'gsk-secret-123456',
            },
            {
                fetch: (async () =>
                    Response.json(
                        { error: { message: 'Invalid key gsk-secret-123456' } },
                        { status: 401 }
                    )) as unknown as typeof fetch,
            }
        )
        expect(failed).toEqual({
            ok: false,
            message: 'Invalid key [key]',
        })
    })

    test('bounds recordings by type and by size for the allowed length', () => {
        expect(transcriptionAudioType('audio/webm;codecs=opus')).toBe('audio/webm')
        expect(transcriptionAudioType('AUDIO/MP4')).toBe('audio/mp4')
        expect(transcriptionAudioType('video/webm')).toBeNull()
        expect(transcriptionAudioType(null)).toBeNull()
        expect(transcriptionMaxBytes(10)).toBe(10 * 32 * 1024 + 64 * 1024)
        expect(transcriptionMaxBytes(600)).toBe(12 * 1024 * 1024)
    })
})

const config: TranscriptionConfig = {
    provider: 'openai-compatible',
    baseUrl: 'http://speaches:8000/v1/',
    model: 'whisper-small',
    apiKey: 'sk-transcription-key',
    maxSeconds: 10,
}

type Form = Awaited<ReturnType<Request['formData']>>

function fakeProvider(answer: (form: Form, request: Request) => Response | Promise<Response>) {
    const requests: { url: string; form: Form; authorization: string | null }[] = []
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(String(input instanceof Request ? input.url : input), init)
        const form = await request.formData()
        requests.push({
            url: request.url,
            form,
            authorization: request.headers.get('authorization'),
        })
        return answer(form, request)
    }) as typeof fetch
    return { fetcher, requests }
}

describe('transcribe', () => {
    test('posts the recording to the OpenAI-style endpoint and returns its text', async () => {
        const { fetcher, requests } = fakeProvider(() =>
            Response.json({ text: '  Move the newsletter to Friday. ' })
        )
        expect(
            await transcribe(config, new Uint8Array([1, 2, 3]), 'audio/webm', { fetch: fetcher })
        ).toBe('Move the newsletter to Friday.')
        expect(requests[0]!.url).toBe('http://speaches:8000/v1/audio/transcriptions')
        expect(requests[0]!.authorization).toBe('Bearer sk-transcription-key')
        expect(requests[0]!.form.get('model')).toBe('whisper-small')
        const file = requests[0]!.form.get('file') as File
        expect(file.name).toBe('dictation.webm')
        expect(file.size).toBe(3)
    })

    test('reports provider failures without the key', async () => {
        const { fetcher } = fakeProvider(() =>
            Response.json(
                { error: { message: 'Invalid key sk-transcription-key' } },
                { status: 401 }
            )
        )
        const result = await testTranscription(config, { fetch: fetcher })
        expect(result).toEqual({ ok: false, message: 'Invalid key [key]' })
        const silent = fakeProvider(form => {
            expect((form.get('file') as File).name).toBe('dictation.wav')
            return Response.json({ text: '' })
        })
        expect(await testTranscription(config, { fetch: silent.fetcher })).toMatchObject({
            ok: true,
        })
        expect(silentWav().byteLength).toBe(32_044)
    })

    test('rejects oversized provider responses and metadata addresses', async () => {
        const { fetcher } = fakeProvider(
            () =>
                new Response(JSON.stringify({ text: 'a'.repeat(1024 * 1024 + 64) }), {
                    headers: { 'content-type': 'application/json' },
                })
        )
        await expect(
            transcribe(config, new Uint8Array([1, 2, 3]), 'audio/webm', { fetch: fetcher })
        ).rejects.toThrow('oversized response')
        await expect(
            transcribe(
                { ...config, baseUrl: 'http://169.254.169.254/latest' },
                new Uint8Array([1, 2, 3]),
                'audio/webm',
                { fetch: fetcher }
            )
        ).rejects.toThrow('metadata')
    })
})

describe('transcription route', () => {
    const auth = {
        api: {
            getSession: async ({ headers }: { headers: Headers }) => {
                const id = headers.get('x-test-user')
                return id ? { user: { id } } : null
            },
        },
    } as unknown as PostdotAuth
    const runtime = {
        enabled: () => true,
        healthy: () => true,
        status: () => ({ enabled: true, model: 'fast', models: [{ id: 'fast' }] }),
        hasHistory: async () => false,
    } as unknown as AssistantRuntime

    function app(
        current: TranscriptionConfig | undefined,
        fetcher: typeof fetch,
        assistant: AssistantRuntime | null = runtime
    ) {
        return createAssistantRoutes({
            auth,
            runtime: assistant ?? undefined,
            transcription: { current: () => current },
            transcriptionFetch: fetcher,
        })
    }
    const send = (
        routes: ReturnType<typeof app>,
        body: NonNullable<RequestInit['body']> | null,
        type = 'audio/webm;codecs=opus',
        user: string | null = 'ada'
    ) =>
        routes.handle(
            new Request('http://localhost/api/assistant/transcriptions', {
                method: 'POST',
                headers: {
                    'content-type': type,
                    ...(user ? { 'x-test-user': user, cookie: 'session=test' } : {}),
                },
                body,
            })
        )

    test('announces dictation only when both the assistant and a model are set', async () => {
        const { fetcher } = fakeProvider(() => Response.json({ text: 'x' }))
        const status = async (routes: ReturnType<typeof app>) =>
            (await routes
                .handle(
                    new Request('http://localhost/api/assistant', {
                        headers: { 'x-test-user': 'ada', cookie: 'session=test' },
                    })
                )
                .then(response => response.json())) as Record<string, unknown>
        expect(await status(app(config, fetcher))).toMatchObject({
            enabled: true,
            transcription: { maxSeconds: 10 },
        })
        expect(await status(app(undefined, fetcher))).not.toHaveProperty('transcription')
        expect(await status(app(config, fetcher, null))).toEqual({
            enabled: false,
            reason: 'not_configured',
        })
        expect((await send(app(undefined, fetcher), new Uint8Array([1]))).status).toBe(404)
        // Unauthenticated requests always get 401 rather than leaking whether dictation is on.
        expect(
            (await send(app(undefined, fetcher), new Uint8Array([1]), 'audio/webm', null)).status
        ).toBe(401)
    })

    test('cancels the upstream transcription request when the client disconnects', async () => {
        let aborted = false
        const upstreamRequested = Promise.withResolvers<void>()
        const fetcher = (async (_input: string | URL | Request, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
                upstreamRequested.resolve()
                init?.signal?.addEventListener('abort', () => {
                    aborted = true
                    reject(new Error('Aborted'))
                })
            })) as typeof fetch
        const routes = app(config, fetcher)
        const controller = new AbortController()
        const pending = routes.handle(
            new Request('http://localhost/api/assistant/transcriptions', {
                method: 'POST',
                headers: {
                    'content-type': 'audio/webm',
                    'x-test-user': 'ada',
                    cookie: 'session=test',
                },
                body: new Uint8Array(128),
                signal: controller.signal,
            })
        )
        await upstreamRequested.promise
        controller.abort()
        const response = await pending
        expect(aborted).toBe(true)
        expect(response.status).toBe(502)
    })

    test('transcribes a bounded recording and refuses the rest in plain words', async () => {
        const release = Promise.withResolvers<void>()
        const firstCall = Promise.withResolvers<void>()
        let calls = 0
        const { fetcher } = fakeProvider(async () => {
            calls++
            if (calls === 1) {
                firstCall.resolve()
                await release.promise
            }
            return Response.json({ text: 'Bonjour' })
        })
        const routes = app(config, fetcher)

        expect((await send(routes, new Uint8Array([1]), 'audio/webm', null)).status).toBe(401)
        const wrong = await send(routes, new Uint8Array([1]), 'video/mp4')
        expect(wrong.status).toBe(415)
        expect(await wrong.json()).toMatchObject({ error: { code: 'unsupported_audio' } })
        expect((await send(routes, null)).status).toBe(400)

        const tooLarge = await send(
            routes,
            new ReadableStream({
                start(controller) {
                    controller.enqueue(new Uint8Array(transcriptionMaxBytes(10)))
                    controller.enqueue(new Uint8Array(1))
                    controller.close()
                },
            })
        )
        expect(tooLarge.status).toBe(413)
        expect(await tooLarge.json()).toMatchObject({
            error: { code: 'recording_too_large', message: 'The recording is too long' },
        })
        expect(calls).toBe(0)

        const first = send(routes, new Uint8Array(2048))
        await firstCall.promise
        const busy = await send(routes, new Uint8Array(2048))
        expect(busy.status).toBe(429)
        expect((await send(routes, new Uint8Array(2048), 'audio/webm', 'bo')).status).toBe(200)
        release.resolve()
        expect(await (await first).json()).toEqual({ text: 'Bonjour' })
        expect((await send(routes, new Uint8Array(2048))).status).toBe(200)
    })

    test('reports a failed transcription as a gateway problem', async () => {
        const { fetcher } = fakeProvider(() => new Response('nope', { status: 500 }))
        const response = await send(app(config, fetcher), new Uint8Array(512))
        expect(response.status).toBe(502)
        expect(await response.json()).toMatchObject({
            error: {
                code: 'transcription_failed',
                message: 'The transcription model answered 500',
            },
        })
    })

    test('skips the general body guard so the route applies its own bound', async () => {
        const context = {
            request: new Request('http://localhost/api/assistant/transcriptions', {
                method: 'POST',
                body: new Uint8Array(8),
            }),
        }
        const original = context.request
        expect(await guardRequestBody(context)).toBeUndefined()
        expect(context.request).toBe(original)
    })
})
