import type { AssistantApprovalSnapshot, AssistantBlock } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore, MediaAssetStore, MediaGenerationStore } from '@postdot/db'

import {
    AssistantToolError,
    resolveAssistantToolProject,
    type AssistantApi,
    type AssistantToolSpec,
} from './assistant-tools'
import { untrustedData } from './prompt'
import type { AssistantActiveConfig } from './settings'

/**
 * The assistant's `generate_video` tool (Track A3): the leased runner's front
 * door. It exists only while the Labs switch `assistant-media-generation` is on
 * and a Google connection can serve video. Every call needs a person's
 * approval (`approval: true`) and is refused in automation runs (see
 * `automation-policy-guard.ts`).
 *
 * Nothing here calls the provider. Execution order is the money-safety
 * contract: require the editor role, resolve the target, then record one
 * queued job keyed on the durable call id (`call-<callId>`) — and return.
 * The generation runner (`media-generation-runtime.ts`) fences submission
 * with `effect_started_at` when it claims the row, polls the provider's
 * long-running operation, and ingests the clip with AI provenance. A retry
 * of the same call replays its job instead of queueing (and paying) twice.
 * Raw video data never reaches the transcript: the result carries only a
 * `media-generation-job` block naming the queued job.
 */

export const generateVideoToolName = 'generate_video'

export const defaultVideoModelId = 'gemini-omni-1.2-flash'

export const videoDurationBounds = { minimum: 3, maximum: 15, fallback: 5 } as const

export const videoAspectRatios = ['16:9', '9:16', '1:1'] as const
export type VideoAspectRatio = (typeof videoAspectRatios)[number]

/** Omni 720p list price, $0.0695 per second, in micros (research 2026-12-20). */
const estimatedVideoCostMicrosPerSecond = 69_500

export const generateVideoToolDeclaration = {
    name: generateVideoToolName,
    description:
        'Queue one short AI video (3-15 seconds) for the project media library, recorded as AI-generated when it is ready. The person approves it first: generation runs in the background on the configured Google connection and spends its credits. Use it when the person asks for a new video clip; it does not attach the clip to a post.',
    parameters: {
        type: 'object',
        properties: {
            project: {
                type: 'string',
                description:
                    'The project name or id. Use the project from the Studio context when the person does not name one.',
            },
            prompt: {
                type: 'string',
                minLength: 1,
                maxLength: 2000,
                description: 'What the video should show and how it should move.',
            },
            model: {
                type: 'string',
                maxLength: 200,
                description: 'Optional video model id on the configured Google connection.',
            },
            durationSeconds: {
                type: 'integer',
                minimum: videoDurationBounds.minimum,
                maximum: videoDurationBounds.maximum,
                description: 'Clip length in whole seconds, from 3 to 15. Defaults to 5.',
            },
            aspectRatio: {
                type: 'string',
                enum: [...videoAspectRatios],
                description: 'Frame shape: 16:9, 9:16 or 1:1. Defaults to 16:9.',
            },
        },
        required: ['project', 'prompt'],
        additionalProperties: false,
    },
} as const

/**
 * The registry spec the approval flow parks on. Execution goes through
 * `runGenerateVideoTool` in the personal runtime, which has the conversation's
 * connection and person; this `run` stays fail-closed for any other caller.
 */
export const generateVideoToolSpec: AssistantToolSpec = {
    name: generateVideoToolName,
    description: generateVideoToolDeclaration.description,
    parameters: generateVideoToolDeclaration.parameters,
    approval: true,
    write: true,
    async run() {
        throw new AssistantToolError('Video generation is not available in this conversation.')
    },
}

export interface AssistantVideoTarget {
    readonly connectionId: string
    readonly modelId: string
    readonly providerConnectionId: string | null
}

export interface AssistantVideoAccess {
    /** The Labs switch `assistant-media-generation`, read on every check. */
    enabled(): Promise<boolean>
    /** Whether this conversation could generate now (Labs on, Google connection present). */
    current(input: {
        readonly connectionId?: string
        readonly chatModel?: string
    }): Promise<boolean>
    resolveTarget(input: {
        readonly connectionId?: string
        readonly modelId?: string
    }): Promise<AssistantVideoTarget | undefined>
    /** Whether the person may edit this project (editor role or higher). */
    canEditProject(projectId: string, userId: string): Promise<boolean>
    readonly jobs: Pick<MediaGenerationStore, 'reserveVideoJob'>
}

export interface GenerateVideoResult {
    readonly text: string
    readonly block: AssistantBlock
}

export interface VideoJobParameters {
    readonly durationSeconds: number
    readonly aspectRatio: VideoAspectRatio
}

function requiredPrompt(value: unknown): string {
    if (typeof value !== 'string' || value.trim().length === 0)
        throw new AssistantToolError('Give the video a prompt.')
    const prompt = value.trim()
    if (prompt.length > 2000) throw new AssistantToolError('The video prompt is too long.')
    return prompt
}

function optionalModelId(value: unknown): string | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > 200)
        throw new AssistantToolError('Use a video model id from the configured connection.')
    return value.trim()
}

function optionalDuration(value: unknown): number {
    if (value === undefined) return videoDurationBounds.fallback
    if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < videoDurationBounds.minimum ||
        value > videoDurationBounds.maximum
    )
        throw new AssistantToolError(
            `Video duration must be a whole number of seconds between ${videoDurationBounds.minimum} and ${videoDurationBounds.maximum}.`
        )
    return value
}

function optionalAspectRatio(value: unknown): VideoAspectRatio {
    if (value === undefined) return '16:9'
    if (typeof value !== 'string' || !(videoAspectRatios as readonly string[]).includes(value))
        throw new AssistantToolError('Video aspect ratio must be 16:9, 9:16 or 1:1.')
    return value as VideoAspectRatio
}

/** Reads the duration and aspect the tool stored on a job, with safe defaults. */
export function readVideoJobParameters(parametersJson: string): VideoJobParameters {
    let durationSeconds: number = videoDurationBounds.fallback
    let aspectRatio: VideoAspectRatio = '16:9'
    try {
        const parsed: unknown = JSON.parse(parametersJson)
        if (typeof parsed === 'object' && parsed !== null) {
            const record = parsed as Record<string, unknown>
            if (
                typeof record.durationSeconds === 'number' &&
                Number.isInteger(record.durationSeconds) &&
                record.durationSeconds >= videoDurationBounds.minimum &&
                record.durationSeconds <= videoDurationBounds.maximum
            )
                durationSeconds = record.durationSeconds
            if (
                typeof record.aspectRatio === 'string' &&
                (videoAspectRatios as readonly string[]).includes(record.aspectRatio)
            )
                aspectRatio = record.aspectRatio as VideoAspectRatio
        }
    } catch {
        // A hand-written row keeps the defaults; the tool always writes valid ones.
    }
    return { durationSeconds, aspectRatio }
}

/**
 * Runs one approved `generate_video` call: validates, checks the editor role,
 * and queues exactly one job for the runner. Refusals are `AssistantToolError`s
 * the runtime shows to the model; no provider credits are spent here.
 */
export async function runGenerateVideoTool(
    input: Record<string, unknown>,
    api: AssistantApi,
    snapshot: AssistantApprovalSnapshot | undefined,
    access: AssistantVideoAccess,
    actor: {
        readonly userId: string
        readonly connectionId?: string
        /** Durable tool call id; retries of this call replay its job, never re-queue. */
        readonly callId?: string
    },
    now: () => number = Date.now
): Promise<GenerateVideoResult> {
    if (snapshot === undefined)
        throw new AssistantToolError('approval details are missing. Ask again.')
    if (!(await access.enabled()))
        throw new AssistantToolError(
            'Video generation is turned off. An administrator can turn on the assistant-media-generation Labs feature in Settings > General > Labs.'
        )
    const prompt = requiredPrompt(input.prompt)
    const requestedModel = optionalModelId(input.model)
    const durationSeconds = optionalDuration(input.durationSeconds)
    const aspectRatio = optionalAspectRatio(input.aspectRatio)
    const project = await resolveAssistantToolProject(api, snapshot.project.id, true)
    if (!(await access.canEditProject(project.id, actor.userId)))
        throw new AssistantToolError(
            'You need the editor role in this project to generate videos. Nothing was queued.'
        )

    const target = await access.resolveTarget({
        connectionId: actor.connectionId,
        modelId: requestedModel,
    })
    if (target === undefined)
        throw new AssistantToolError(
            'No Google connection is available for video. Video generation needs a Google connection with an API key in Settings > Assistant.'
        )

    const reservation = await access.jobs.reserveVideoJob({
        projectId: project.id,
        userId: actor.userId,
        providerConnectionId: target.providerConnectionId,
        modelId: target.modelId,
        prompt,
        parameters: {
            durationSeconds,
            aspectRatio,
            ...(requestedModel === undefined ? {} : { requestedModel }),
        },
        estimatedCostMicros: durationSeconds * estimatedVideoCostMicrosPerSecond,
        idempotencyKey: actor.callId === undefined ? null : `call-${actor.callId}`,
        at: now(),
    })
    const job = reservation.job
    if (reservation.kind === 'existing') {
        if (job.projectId !== project.id)
            throw new AssistantToolError(
                'This video generation belongs to another project. Nothing was queued again.'
            )
        if (job.status === 'completed' && job.mediaAssetId !== null) {
            const model = job.modelId ?? target.modelId
            return {
                text: `Generated a video with ${model} and added it to the ${project.name} media library as AI-generated.`,
                block: {
                    kind: 'media-asset',
                    projectId: job.projectId,
                    mediaAssetId: job.mediaAssetId,
                    jobId: job.id,
                    prompt: job.prompt,
                    model,
                },
            }
        }
        const stored = readVideoJobParameters(job.parametersJson)
        const model = job.modelId ?? target.modelId
        const block: AssistantBlock = {
            kind: 'media-generation-job',
            projectId: job.projectId,
            jobId: job.id,
            modality: 'video',
            status: job.status,
            prompt: job.prompt,
            model,
            durationSeconds: stored.durationSeconds,
            aspectRatio: stored.aspectRatio,
        }
        if (job.status === 'queued' || job.status === 'submitting' || job.status === 'running')
            return {
                text: `This video generation is already in progress (${job.status}) with ${model}, so it was not queued again. It will appear in the ${project.name} media library as AI-generated when it is ready.`,
                block,
            }
        if (job.status === 'submit_ambiguous')
            return {
                text: 'The provider submission of this video was interrupted and may have been charged, so it was not queued again. Ask for a new video to try again.',
                block,
            }
        return {
            text: `The earlier attempt at this video ended (${job.status}), so it was not queued again. Ask for a new video to try again.`,
            block,
        }
    }

    return {
        text: `Queued a ${durationSeconds}-second ${aspectRatio} video with ${target.modelId} for ${project.name}. Generation runs in the background and the clip will appear in the media library as AI-generated when it is ready.`,
        block: {
            kind: 'media-generation-job',
            projectId: project.id,
            jobId: job.id,
            modality: 'video',
            status: job.status,
            prompt,
            model: target.modelId,
            durationSeconds,
            aspectRatio,
        },
    }
}

export function videoToolResultText(name: string, result: GenerateVideoResult): string {
    return untrustedData(name, result.text)
}

type AssistantSettingsSource = {
    current(): AssistantActiveConfig | undefined
}

/**
 * Builds the real video access from Postdot's own wiring: the Labs switch and
 * the assistant settings service (the only key source). The tool itself never
 * holds a key — it names the connection on the job and the runner resolves
 * the key when it submits.
 */
export function createAssistantVideoAccess(options: {
    readonly enabled: () => Promise<boolean>
    readonly settings: AssistantSettingsSource
    readonly access: Pick<AccessStore, 'canAccessProject'>
    readonly jobs: MediaGenerationStore
}): AssistantVideoAccess {
    async function resolveTarget(input: {
        readonly connectionId?: string
        readonly modelId?: string
    }): Promise<AssistantVideoTarget | undefined> {
        const active = options.settings.current()
        if (active === undefined) return undefined
        const googles = active.connections.filter(
            connection => connection.provider === 'google' && connection.apiKey !== undefined
        )
        const connection =
            input.connectionId !== undefined
                ? googles.find(candidate => candidate.id === input.connectionId)
                : (googles.find(candidate => candidate.id === active.defaultConnectionId) ??
                  googles[0])
        if (connection === undefined) return undefined
        return {
            connectionId: connection.id,
            modelId: input.modelId ?? defaultVideoModelId,
            providerConnectionId: connection.id,
        }
    }

    return {
        enabled: options.enabled,
        async current(input) {
            if (!(await options.enabled())) return false
            return (await resolveTarget({ connectionId: input.connectionId })) !== undefined
        },
        resolveTarget,
        async canEditProject(projectId, userId) {
            return options.access.canAccessProject(projectId, userId, 'editor')
        },
        jobs: options.jobs,
    }
}

/** Error text without the key, in case a provider echoes it (mirrors `image-tools`). */
function safeMessage(text: string, apiKey: string | undefined): string {
    const cleaned =
        apiKey === undefined || apiKey.length < 8 ? text : text.split(apiKey).join('[key]')
    return cleaned.slice(0, 300)
}

/**
 * A failed video submission, classified for the money fence. `rejected` means
 * the provider definitely refused the request (a parsed 4xx error body: no
 * charge, safe to fail the job). `ambiguous` means the request may have
 * landed (timeout, network error, unreadable reply, accepted response
 * without a job id): the runner parks the job as `submit_ambiguous` and
 * never submits again, because a retry could pay twice.
 */
export class VideoSubmitError extends Error {
    constructor(
        readonly kind: 'rejected' | 'ambiguous',
        message: string
    ) {
        super(message)
        this.name = 'VideoSubmitError'
    }
}

export interface VideoSubmitInput {
    readonly apiKey: string
    readonly modelId: string
    readonly prompt: string
    readonly durationSeconds: number
    readonly aspectRatio: VideoAspectRatio
    readonly signal: AbortSignal
}

export type VideoPollResult =
    | { readonly status: 'pending' }
    | {
          readonly status: 'ready'
          readonly downloadUrl?: string
          readonly inlineBytes?: Uint8Array
          readonly mimeType: string
      }
    | { readonly status: 'failed'; readonly message: string }

/**
 * One asynchronous video provider: submit once, poll until the clip is ready.
 * The runner owns leases, fences and ingest; an adapter only speaks HTTP.
 */
export interface VideoProviderAdapter {
    submit(input: VideoSubmitInput): Promise<{ readonly externalJobId: string }>
    poll(input: {
        readonly apiKey: string
        readonly externalJobId: string
        readonly signal: AbortSignal
    }): Promise<VideoPollResult>
}

/** Fetch-shaped transport so tests can script the provider without sockets. */
export type VideoTransport = (
    url: string,
    init: {
        readonly method?: string
        readonly headers?: Readonly<Record<string, string>>
        readonly body?: string
        readonly signal?: AbortSignal
    }
) => Promise<Response>

const googleVideoBaseUrl = 'https://generativelanguage.googleapis.com'

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
    const value = record[key]
    return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Finds the finished clip in a completed interaction: a downloadable URI when
 * the provider delivered by reference, otherwise inline base64 bytes. The
 * shapes checked here are the Gemini interactions responses (research
 * 2026-12-20); this extraction is the one place to adjust if Google moves it.
 */
function extractVideo(
    body: Record<string, unknown>
): { downloadUrl: string } | { inlineData: string; mimeType: string } | undefined {
    const outputVideo = body.output_video
    if (isRecord(outputVideo)) {
        const uri = stringField(outputVideo, 'uri')
        if (uri !== undefined) return { downloadUrl: uri }
    }
    const steps = body.steps
    if (Array.isArray(steps)) {
        for (const step of steps) {
            if (!isRecord(step)) continue
            const content = step.content
            if (!Array.isArray(content)) continue
            for (const part of content) {
                if (!isRecord(part)) continue
                const uri = stringField(part, 'uri') ?? stringField(part, 'video_url')
                if (uri !== undefined) return { downloadUrl: uri }
                const video = part.video
                if (isRecord(video)) {
                    const nested = stringField(video, 'uri')
                    if (nested !== undefined) return { downloadUrl: nested }
                }
                const data = stringField(part, 'data')
                if (data !== undefined)
                    return {
                        inlineData: data,
                        mimeType:
                            stringField(part, 'mimeType') ??
                            stringField(part, 'mime_type') ??
                            'video/mp4',
                    }
            }
        }
    }
    return undefined
}

/**
 * Google Gemini long-running video generation (`gemini-omni-1.2-flash` or the
 * configured model) over the interactions API: submit in background mode,
 * poll the operation, then hand the clip (URI or inline bytes) to the runner.
 * Zero new dependencies: pure `fetch` through an injectable transport whose
 * default is the network-controlled fetcher with no private destinations.
 */
export function createGoogleVideoAdapter(options: {
    readonly transport?: VideoTransport
    readonly baseUrl?: string
    readonly timeoutMs?: number
}): VideoProviderAdapter {
    const baseUrl = (options.baseUrl ?? googleVideoBaseUrl).replace(/\/+$/, '')
    const parsed = new URL(baseUrl)
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '')
        throw new Error('The Google video endpoint must be an https address without credentials')
    const timeoutMs = options.timeoutMs ?? 60_000
    const transport: VideoTransport =
        options.transport ??
        ((url, init) => {
            const fetcher = createNetworkControlledFetcher({ privateDestinations: [] })
            return fetcher(url, init)
        })

    async function requestJson(
        apiKey: string,
        url: string,
        init: { method: string; body?: string },
        signal: AbortSignal,
        operation: 'submit' | 'poll' = 'poll'
    ): Promise<Record<string, unknown>> {
        const timeout = AbortSignal.timeout(timeoutMs)
        const combined = AbortSignal.any([signal, timeout])
        let response: Response
        try {
            response = await transport(url, {
                method: init.method,
                headers: {
                    'content-type': 'application/json',
                    'x-goog-api-key': apiKey,
                    accept: 'application/json',
                },
                ...(init.body === undefined ? {} : { body: init.body }),
                signal: combined,
            })
        } catch (error) {
            if (combined.aborted && !signal.aborted) {
                const message = 'The Google video API did not answer in time.'
                throw operation === 'submit'
                    ? new VideoSubmitError('ambiguous', message)
                    : new Error(message)
            }
            if (operation === 'submit' && !signal.aborted)
                throw new VideoSubmitError(
                    'ambiguous',
                    `The Google video API could not be reached: ${error instanceof Error ? safeMessage(error.message, apiKey) : 'network error'}`
                )
            throw error
        }
        const text = await response.text().catch(() => '')
        if (!response.ok) {
            if (operation === 'submit') {
                // Definite only: a 4xx whose JSON body carries a provider
                // error. Anything else (5xx, gateway text, unparseable) may
                // still have accepted the work, so it stays ambiguous.
                let definiteMessage: string | undefined
                if (response.status >= 400 && response.status < 500) {
                    try {
                        const parsedBody: unknown = JSON.parse(text)
                        if (isRecord(parsedBody)) {
                            const providerError = parsedBody.error
                            definiteMessage = isRecord(providerError)
                                ? stringField(providerError, 'message')
                                : (stringField(parsedBody, 'message') ??
                                  stringField(parsedBody, 'code'))
                        }
                    } catch {
                        definiteMessage = undefined
                    }
                }
                if (definiteMessage !== undefined)
                    throw new VideoSubmitError(
                        'rejected',
                        `The Google video API refused the request (${response.status}): ${safeMessage(definiteMessage, apiKey)}`
                    )
                throw new VideoSubmitError(
                    'ambiguous',
                    `The Google video API answered ${response.status}: ${safeMessage(text || 'request refused', apiKey)}`
                )
            }
            throw new Error(
                `The Google video API answered ${response.status}: ${safeMessage(text || 'request refused', apiKey)}`
            )
        }
        try {
            const parsedBody: unknown = JSON.parse(text)
            if (!isRecord(parsedBody)) throw new Error('not an object')
            return parsedBody
        } catch {
            const message = 'The Google video API answered with an unreadable response.'
            throw operation === 'submit'
                ? new VideoSubmitError('ambiguous', message)
                : new Error(message)
        }
    }

    return {
        async submit(input) {
            const body = await requestJson(
                input.apiKey,
                `${baseUrl}/v1beta/interactions`,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        model: input.modelId,
                        input: input.prompt,
                        background: true,
                        delivery: 'uri',
                        duration_seconds: input.durationSeconds,
                        aspect_ratio: input.aspectRatio,
                    }),
                },
                input.signal,
                'submit'
            )
            const externalJobId = stringField(body, 'id') ?? stringField(body, 'name')
            if (externalJobId === undefined)
                throw new VideoSubmitError(
                    'ambiguous',
                    'The Google video API accepted the request without a job id.'
                )
            return { externalJobId }
        },
        async poll(input) {
            const body = await requestJson(
                input.apiKey,
                `${baseUrl}/v1beta/interactions/${encodeURIComponent(input.externalJobId)}`,
                { method: 'GET' },
                input.signal
            )
            const status = (stringField(body, 'status') ?? '').toLowerCase()
            if (status === 'completed' || status === 'succeeded' || status === 'done') {
                const video = extractVideo(body)
                if (video === undefined)
                    return {
                        status: 'failed',
                        message: 'The Google video API finished without returning a video.',
                    }
                if ('downloadUrl' in video)
                    return {
                        status: 'ready',
                        downloadUrl: video.downloadUrl,
                        mimeType: 'video/mp4',
                    }
                return {
                    status: 'ready',
                    inlineBytes: Buffer.from(video.inlineData, 'base64'),
                    mimeType: video.mimeType,
                }
            }
            if (status === 'failed' || status === 'error' || status === 'cancelled') {
                const error = body.error
                const message = isRecord(error) ? stringField(error, 'message') : undefined
                return {
                    status: 'failed',
                    message: safeMessage(
                        message ?? `Video generation ended (${status}).`,
                        input.apiKey
                    ),
                }
            }
            return { status: 'pending' }
        },
    }
}

export interface IngestGeneratedVideoInput {
    readonly projectId: string
    readonly userId: string
    readonly jobId: string
    readonly bytes: Uint8Array
    readonly contentType: string
    readonly prompt: string
    readonly model: string
    readonly generatedAt: string
}

/** Stores generated bytes through the ordinary upload pipeline, with provenance. */
export async function ingestGeneratedVideo(
    media: MediaAssetStore,
    input: IngestGeneratedVideoInput
): Promise<{ readonly mediaAssetId: string }> {
    const generation = {
        origin: 'ai-generated' as const,
        model: input.model,
        prompt: input.prompt,
        generatedAt: input.generatedAt,
    }
    const reservation = await media.reserveUpload({
        projectId: input.projectId,
        subjectId: input.userId,
        originalFilename: `generated-${input.jobId}.mp4`,
        contentType: input.contentType,
        expectedSize: input.bytes.byteLength,
        generation,
    })
    if (reservation === null) throw new Error('the person no longer has access to this project')
    const source = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(input.bytes)
            controller.close()
        },
    })
    const uploaded = await media.upload({
        projectId: input.projectId,
        subjectId: input.userId,
        intentId: reservation.intent.id,
        source,
    })
    if (uploaded.kind !== 'uploaded' && uploaded.kind !== 'already_complete')
        throw new Error(`media upload was refused (${uploaded.kind})`)
    const finalized = await media.finalizeUpload({
        projectId: input.projectId,
        subjectId: input.userId,
        intentId: reservation.intent.id,
    })
    if (finalized.kind === 'ready' || finalized.kind === 'pending')
        return { mediaAssetId: finalized.reservation.asset.id }
    if (finalized.kind === 'failed')
        throw new Error(finalized.reservation.asset.failureMessage ?? 'media inspection failed')
    throw new Error('the generated video could not be stored')
}
