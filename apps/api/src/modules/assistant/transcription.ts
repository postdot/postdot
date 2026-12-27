import type { createInstallationTranscriptionSettingsStore } from '@postdot/db'
import { Type, type Static } from 'typebox'
import { Value } from 'typebox/value'

/**
 * Dictation for the assistant composer (SPEC-019): an administrator enables a transcription
 * model; Studio records audio, Postdot sends it to that model and returns the text. Audio only
 * lives in memory for the duration of one request and is never written anywhere.
 */

export const transcriptionProviderSchema = Type.Union([
    Type.Literal('openai'),
    Type.Literal('groq'),
    Type.Literal('mistral'),
    Type.Literal('openai-compatible'),
])
export type TranscriptionProvider = Static<typeof transcriptionProviderSchema>

export const defaultTranscriptionMaxSeconds = 120
const providerBaseUrls: Record<Exclude<TranscriptionProvider, 'openai-compatible'>, string> = {
    openai: 'https://api.openai.com/v1',
    groq: 'https://api.groq.com/openai/v1',
    mistral: 'https://api.mistral.ai/v1',
}

const sharedFields = {
    enabled: Type.Boolean(),
    provider: transcriptionProviderSchema,
    /** Required for an OpenAI-compatible server (Speaches, LocalAI, a gateway). */
    baseUrl: Type.String({ maxLength: 2048 }),
    model: Type.String({ maxLength: 200, description: 'Transcription model ID.' }),
    maxSeconds: Type.Integer({
        minimum: 10,
        maximum: 600,
        description: 'Longest recording Studio accepts, in seconds.',
    }),
    /** Optional ISO-639-1 language code (e.g. `fr`, `en`). Empty or omitted auto-detects. */
    language: Type.Optional(Type.String({ maxLength: 16 })),
    /** Optional terms and proper nouns sent as a transcription prompt. */
    vocabulary: Type.Optional(Type.String({ maxLength: 1000 })),
}

export const transcriptionModelsInputSchema = Type.Object({
    provider: transcriptionProviderSchema,
    baseUrl: Type.String({ maxLength: 2048 }),
    /** Omitted keeps the stored key, `null` removes it. */
    apiKey: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 4096 }), Type.Null()])
    ),
})
export type TranscriptionModelsInput = Static<typeof transcriptionModelsInputSchema>

export const transcriptionModelItemSchema = Type.Object({
    id: Type.String(),
    recommended: Type.Boolean(),
})
export const transcriptionModelsResultSchema = Type.Union([
    Type.Object({
        ok: Type.Literal(true),
        models: Type.Array(transcriptionModelItemSchema),
    }),
    Type.Object({
        ok: Type.Literal(false),
        message: Type.String(),
    }),
])
export type TranscriptionModelsResult = Static<typeof transcriptionModelsResultSchema>

export const transcriptionSettingsInputSchema = Type.Object({
    ...sharedFields,
    /** Omitted keeps the stored key, `null` removes it. */
    apiKey: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 4096 }), Type.Null()])
    ),
})
export const transcriptionSettingsSchema = Type.Object({
    ...sharedFields,
    hasApiKey: Type.Boolean(),
    source: Type.Union([
        Type.Literal('database'),
        Type.Literal('deployment'),
        Type.Literal('none'),
    ]),
})
export type TranscriptionSettingsInput = Static<typeof transcriptionSettingsInputSchema>
export type TranscriptionSettingsView = Static<typeof transcriptionSettingsSchema>

const storedSchema = Type.Object({
    ...sharedFields,
    apiKey: Type.Optional(Type.String({ minLength: 1 })),
})
type StoredTranscriptionSettings = Static<typeof storedSchema>

export interface TranscriptionDestination {
    readonly provider: TranscriptionProvider
    readonly baseUrl: string
    readonly apiKey?: string
}

export interface TranscriptionConfig extends TranscriptionDestination {
    readonly model: string
    readonly maxSeconds: number
    readonly language?: string
    readonly vocabulary?: string
}

export interface TranscriptionInitialSettings {
    readonly provider: TranscriptionProvider
    readonly baseUrl?: string
    readonly model: string
    readonly apiKey?: string
}

export class TranscriptionSettingsError extends Error {
    constructor(
        readonly reason: 'missing_model' | 'invalid_base_url' | 'missing_api_key',
        message: string
    ) {
        super(message)
        this.name = 'TranscriptionSettingsError'
    }
}

const maxTranscriptionResponseBytes = 1024 * 1024

function isMetadataHost(hostname: string): boolean {
    const host = hostname
        .replace(/^\[|\]$/g, '')
        .replace(/\.+$/g, '')
        .toLowerCase()
    return (
        host === '169.254.169.254' ||
        host === '169.254.170.2' ||
        host === '168.63.129.16' ||
        host === '100.100.100.200' ||
        host === 'fd00:ec2::254' ||
        host === 'fd00:ec2::253' ||
        host === '::ffff:169.254.169.254' ||
        host === '::ffff:a9fe:a9fe' ||
        host === '::ffff:169.254.170.2' ||
        host === '::ffff:a9fe:aa02' ||
        host === '::ffff:100.100.100.200' ||
        host === '::ffff:6464:64c8' ||
        host === 'metadata.google.internal' ||
        host === 'metadata.goog'
    )
}

function sameOrigin(left: string, right: string): boolean {
    try {
        return new URL(left).origin === new URL(right).origin
    } catch {
        return false
    }
}

function validateBaseUrl(baseUrl: string): void {
    let parsed: URL
    try {
        parsed = new URL(baseUrl)
    } catch {
        throw new TranscriptionSettingsError(
            'invalid_base_url',
            'The server address must be absolute, such as http://speaches:8000/v1'
        )
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
        throw new TranscriptionSettingsError(
            'invalid_base_url',
            'The server address must use http or https'
        )
    if (parsed.username !== '' || parsed.password !== '')
        throw new TranscriptionSettingsError(
            'invalid_base_url',
            'The server address must not contain credentials; use the API key field instead'
        )
    if (parsed.search !== '' || parsed.hash !== '')
        throw new TranscriptionSettingsError(
            'invalid_base_url',
            'The server address must not contain a query string or fragment'
        )
    if (isMetadataHost(parsed.hostname))
        throw new TranscriptionSettingsError(
            'invalid_base_url',
            'The server address cannot target an infrastructure metadata endpoint'
        )
}

function validate(settings: StoredTranscriptionSettings): void {
    if (!settings.enabled) return
    if (settings.model.trim() === '')
        throw new TranscriptionSettingsError('missing_model', 'Choose the transcription model')
    if (settings.provider === 'openai-compatible') {
        validateBaseUrl(settings.baseUrl)
    } else if (settings.apiKey === undefined) {
        throw new TranscriptionSettingsError('missing_api_key', 'This provider needs an API key')
    }
}

export async function createTranscriptionSettingsService(options: {
    readonly store: ReturnType<typeof createInstallationTranscriptionSettingsStore>
    readonly initial?: TranscriptionInitialSettings
    readonly onChange?: () => void
}) {
    const read = async (): Promise<StoredTranscriptionSettings | null> => {
        const persisted = await options.store.read()
        if (persisted === null) return null
        const decoded: unknown = JSON.parse(persisted)
        if (!Value.Check(storedSchema, decoded))
            throw new Error('Stored transcription configuration is invalid')
        return decoded
    }
    let stored = await read()
    const initial = (): StoredTranscriptionSettings | undefined =>
        options.initial === undefined
            ? undefined
            : {
                  enabled: true,
                  provider: options.initial.provider,
                  baseUrl: options.initial.baseUrl ?? '',
                  model: options.initial.model,
                  maxSeconds: defaultTranscriptionMaxSeconds,
                  ...(options.initial.apiKey === undefined
                      ? {}
                      : { apiKey: options.initial.apiKey }),
              }
    const configured = () => stored ?? initial()

    const view = (): TranscriptionSettingsView => {
        const settings = configured()
        return {
            enabled: settings?.enabled ?? false,
            provider: settings?.provider ?? 'openai-compatible',
            baseUrl: settings?.baseUrl ?? '',
            model: settings?.model ?? '',
            maxSeconds: settings?.maxSeconds ?? defaultTranscriptionMaxSeconds,
            ...(settings?.language ? { language: settings.language } : {}),
            ...(settings?.vocabulary ? { vocabulary: settings.vocabulary } : {}),
            hasApiKey: settings?.apiKey !== undefined,
            source: stored !== null ? 'database' : options.initial ? 'deployment' : 'none',
        }
    }

    const resolveApiKey = (
        input: Pick<TranscriptionModelsInput, 'provider' | 'baseUrl' | 'apiKey'>,
        normalizedBaseUrl: string
    ): string | undefined => {
        const previous = configured()
        const sameDestination =
            previous !== undefined &&
            previous.provider === input.provider &&
            (input.provider !== 'openai-compatible' ||
                sameOrigin(previous.baseUrl, normalizedBaseUrl))
        return input.apiKey === undefined
            ? sameDestination
                ? previous?.apiKey
                : undefined
            : (input.apiKey ?? undefined)
    }

    const resolve = (input: TranscriptionSettingsInput): StoredTranscriptionSettings => {
        const baseUrl = input.provider === 'openai-compatible' ? input.baseUrl.trim() : ''
        const apiKey = resolveApiKey(input, baseUrl)
        const language = input.language?.trim() ?? ''
        const vocabulary = input.vocabulary?.trim() ?? ''
        const next: StoredTranscriptionSettings = {
            enabled: input.enabled,
            provider: input.provider,
            baseUrl,
            model: input.model.trim(),
            maxSeconds: input.maxSeconds,
            ...(language === '' ? {} : { language }),
            ...(vocabulary === '' ? {} : { vocabulary }),
            ...(apiKey === undefined ? {} : { apiKey }),
        }
        validate(next)
        return next
    }

    const resolveDestination = (input: TranscriptionModelsInput): TranscriptionDestination => {
        const baseUrl = input.provider === 'openai-compatible' ? input.baseUrl.trim() : ''
        const apiKey = resolveApiKey(input, baseUrl)
        if (input.provider === 'openai-compatible') {
            validateBaseUrl(baseUrl)
        } else if (apiKey === undefined) {
            throw new TranscriptionSettingsError(
                'missing_api_key',
                'This provider needs an API key'
            )
        }
        return {
            provider: input.provider,
            baseUrl:
                input.provider === 'openai-compatible' ? baseUrl : providerBaseUrls[input.provider],
            ...(apiKey === undefined ? {} : { apiKey }),
        }
    }

    const toConfig = (settings: StoredTranscriptionSettings): TranscriptionConfig => ({
        provider: settings.provider,
        baseUrl:
            settings.provider === 'openai-compatible'
                ? settings.baseUrl
                : providerBaseUrls[settings.provider],
        model: settings.model,
        maxSeconds: settings.maxSeconds,
        ...(settings.language ? { language: settings.language } : {}),
        ...(settings.vocabulary ? { vocabulary: settings.vocabulary } : {}),
        ...(settings.apiKey === undefined ? {} : { apiKey: settings.apiKey }),
    })

    let tail: Promise<unknown> = Promise.resolve()
    return {
        view,
        /** The model dictation uses, or nothing when dictation is off. */
        current(): TranscriptionConfig | undefined {
            const settings = configured()
            return settings?.enabled === true ? toConfig(settings) : undefined
        },
        candidate(input: TranscriptionSettingsInput): TranscriptionConfig {
            return toConfig(resolve({ ...input, enabled: true }))
        },
        destination(input: TranscriptionModelsInput): TranscriptionDestination {
            return resolveDestination(input)
        },
        async reload() {
            stored = await read()
        },
        async save(input: TranscriptionSettingsInput): Promise<TranscriptionSettingsView> {
            const operation = tail.then(async () => {
                const next = resolve(input)
                await options.store.write(JSON.stringify(next))
                stored = next
                options.onChange?.()
            })
            tail = operation.catch(() => {})
            await operation
            return view()
        },
    }
}
export type TranscriptionSettingsService = Awaited<
    ReturnType<typeof createTranscriptionSettingsService>
>

/** Audio formats Studio's recorder produces, with the file extension providers expect. */
const audioExtensions: Record<string, string> = {
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/mp4': 'mp4',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
}

/** The bare media type when it is one Postdot sends to a transcription model. */
export function transcriptionAudioType(contentType: string | null): string | null {
    const type = (contentType ?? '').split(';')[0]!.trim().toLowerCase()
    return type in audioExtensions ? type : null
}

/**
 * The size bound for a recording of the allowed length. Studio records at 64 kilobits per
 * second; the bound leaves four times that for browsers that ignore the requested rate, and
 * never exceeds 12 MiB.
 */
export function transcriptionMaxBytes(maxSeconds: number): number {
    return Math.min(12 * 1024 * 1024, maxSeconds * 32 * 1024 + 64 * 1024)
}

export class TranscriptionError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'TranscriptionError'
    }
}

function safeMessage(text: string, config: Pick<TranscriptionDestination, 'apiKey'>): string {
    const key = config.apiKey
    const cleaned = key === undefined || key.length < 8 ? text : text.split(key).join('[key]')
    return cleaned.slice(0, 300)
}

async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
    const contentLength = response.headers.get('content-length')
    if (contentLength !== null) {
        const declared = Number(contentLength)
        if (Number.isSafeInteger(declared) && declared > maxBytes) {
            void response.body?.cancel().catch(() => {})
            throw new TranscriptionError('The transcription model returned an oversized response')
        }
    }
    const reader = response.body?.getReader()
    if (!reader) return null
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        while (true) {
            const next = await reader.read()
            if (next.done) break
            total += next.value.byteLength
            if (total > maxBytes) {
                void reader.cancel().catch(() => {})
                throw new TranscriptionError(
                    'The transcription model returned an oversized response'
                )
            }
            chunks.push(next.value)
        }
    } finally {
        reader.releaseLock()
    }
    const combined = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        combined.set(chunk, offset)
        offset += chunk.byteLength
    }
    try {
        return JSON.parse(new TextDecoder().decode(combined))
    } catch {
        return null
    }
}

/** Sends one recording to the OpenAI-style `/audio/transcriptions` endpoint and returns text. */
export async function transcribe(
    config: TranscriptionConfig,
    audio: Uint8Array<ArrayBuffer>,
    type: string,
    options: { readonly signal?: AbortSignal; readonly fetch?: typeof fetch } = {}
): Promise<string> {
    if (config.provider === 'openai-compatible') {
        try {
            validateBaseUrl(config.baseUrl)
        } catch (error) {
            throw new TranscriptionError(
                error instanceof Error
                    ? error.message
                    : 'The transcription server address is invalid'
            )
        }
    }
    const form = new FormData()
    form.append('file', new Blob([audio], { type }), `dictation.${audioExtensions[type] ?? 'webm'}`)
    form.append('model', config.model)
    form.append('response_format', 'json')
    if (config.language) form.append('language', config.language)
    if (config.vocabulary) form.append('prompt', config.vocabulary)
    const url = `${config.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`
    let response: Response
    try {
        response = await (options.fetch ?? fetch)(url, {
            method: 'POST',
            body: form,
            headers: {
                'user-agent': 'Postdot',
                ...(config.apiKey === undefined
                    ? {}
                    : { authorization: `Bearer ${config.apiKey}` }),
            },
            signal: options.signal ?? AbortSignal.timeout(60_000),
            redirect: 'error',
        })
    } catch (error) {
        throw new TranscriptionError(
            safeMessage(
                error instanceof Error ? error.message : 'The transcription model did not answer',
                config
            )
        )
    }
    const body = await readBoundedJson(response, maxTranscriptionResponseBytes)
    if (!response.ok) {
        const detail =
            typeof body === 'object' &&
            body !== null &&
            'error' in body &&
            typeof body.error === 'object' &&
            body.error !== null &&
            'message' in body.error &&
            typeof body.error.message === 'string'
                ? body.error.message
                : `The transcription model answered ${response.status}`
        throw new TranscriptionError(safeMessage(detail, config))
    }
    if (
        typeof body !== 'object' ||
        body === null ||
        !('text' in body) ||
        typeof body.text !== 'string'
    )
        throw new TranscriptionError('The transcription model returned no text')
    return body.text.trim()
}

/** One second of silence as 16 kHz mono WAV, for a connection test without a microphone. */
export function silentWav(): Uint8Array<ArrayBuffer> {
    const samples = 16_000
    const bytes = new Uint8Array(44 + samples * 2)
    const view = new DataView(bytes.buffer)
    const text = (offset: number, value: string) =>
        [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)))
    text(0, 'RIFF')
    view.setUint32(4, 36 + samples * 2, true)
    text(8, 'WAVE')
    text(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, 16_000, true)
    view.setUint32(28, 32_000, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    text(36, 'data')
    view.setUint32(40, samples * 2, true)
    return bytes
}

export type TranscriptionTestResult =
    | { readonly ok: true; readonly latencyMs: number }
    | { readonly ok: false; readonly message: string }

export async function testTranscription(
    config: TranscriptionConfig,
    options: { readonly fetch?: typeof fetch } = {}
): Promise<TranscriptionTestResult> {
    const started = performance.now()
    try {
        await transcribe(config, silentWav(), 'audio/wav', {
            signal: AbortSignal.timeout(30_000),
            ...options,
        })
        return { ok: true, latencyMs: Math.round(performance.now() - started) }
    } catch (error) {
        return {
            ok: false,
            message:
                error instanceof TranscriptionError
                    ? error.message
                    : 'The transcription model did not answer',
        }
    }
}

const maxModelsResponseBytes = 2 * 1024 * 1024
const transcriptionModelPattern =
    /(whisper|transcribe|voxtral|speech-to-text|parakeet|canary|audio)/i

/**
 * Queries the provider's live `/models` endpoint so Studio can present real, up-to-date
 * model IDs instead of hardcoding names. Speech-to-text models are marked `recommended`
 * and sorted first; every other model stays selectable for custom gateways or new families.
 */
export async function listTranscriptionModels(
    destination: TranscriptionDestination,
    options: { readonly fetch?: typeof fetch; readonly signal?: AbortSignal } = {}
): Promise<TranscriptionModelsResult> {
    if (destination.provider === 'openai-compatible') {
        try {
            validateBaseUrl(destination.baseUrl)
        } catch (error) {
            return {
                ok: false,
                message:
                    error instanceof Error
                        ? error.message
                        : 'The transcription server address is invalid',
            }
        }
    }
    const url = `${destination.baseUrl.replace(/\/+$/, '')}/models`
    let response: Response
    try {
        response = await (options.fetch ?? fetch)(url, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                'user-agent': 'Postdot',
                ...(destination.apiKey === undefined
                    ? {}
                    : { authorization: `Bearer ${destination.apiKey}` }),
            },
            signal: options.signal ?? AbortSignal.timeout(15_000),
            redirect: 'error',
        })
    } catch (error) {
        return {
            ok: false,
            message: safeMessage(
                error instanceof Error ? error.message : 'The provider did not answer',
                destination
            ),
        }
    }
    let body: unknown
    try {
        body = await readBoundedJson(response, maxModelsResponseBytes)
    } catch (error) {
        return {
            ok: false,
            message:
                error instanceof TranscriptionError
                    ? error.message
                    : 'The provider returned an unreadable model list',
        }
    }
    if (!response.ok) {
        const detail =
            typeof body === 'object' &&
            body !== null &&
            'error' in body &&
            typeof body.error === 'object' &&
            body.error !== null &&
            'message' in body.error &&
            typeof body.error.message === 'string'
                ? body.error.message
                : `The provider answered ${response.status}`
        return { ok: false, message: safeMessage(detail, destination) }
    }
    const rawList = Array.isArray(body)
        ? body
        : typeof body === 'object' && body !== null && 'data' in body && Array.isArray(body.data)
          ? body.data
          : null
    if (rawList === null) {
        return { ok: false, message: 'The provider did not return a model list' }
    }
    const seen = new Set<string>()
    const models: { id: string; recommended: boolean }[] = []
    for (const entry of rawList) {
        const id =
            typeof entry === 'string'
                ? entry.trim()
                : typeof entry === 'object' &&
                    entry !== null &&
                    'id' in entry &&
                    typeof entry.id === 'string'
                  ? entry.id.trim()
                  : ''
        if (id === '' || seen.has(id)) continue
        seen.add(id)
        models.push({ id, recommended: transcriptionModelPattern.test(id) })
    }
    models.sort((left, right) => {
        if (left.recommended !== right.recommended) return left.recommended ? -1 : 1
        return left.id.localeCompare(right.id)
    })
    return { ok: true, models }
}
