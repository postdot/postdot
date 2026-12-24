import {
    assistantReferenceToken,
    splitAssistantMessageParts,
    type AssistantReference,
} from '@postdot/core'

import { untrustedData } from './prompt'

export interface ResolvedAssistantImage {
    readonly data: string
    readonly mimeType: string
    /** Raw byte size, before base64. */
    readonly bytes: number
}

/** Why a library image was not sent to the model; `not_image` is silent. */
export type AssistantImageSkipReason =
    | 'not_image'
    | 'unavailable'
    | 'preview_not_ready'
    | 'too_large'
    | 'message_limit'

export type AssistantImageLoad =
    | { readonly image: ResolvedAssistantImage }
    | { readonly skipped: AssistantImageSkipReason }

export type AssistantUserContentPart =
    | { readonly type: 'text'; readonly text: string }
    | { readonly type: 'image'; readonly data: string; readonly mimeType: string }

export const assistantSupportedImageTypes: ReadonlySet<string> = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
])

/** 3.5 MiB raw keeps each base64 image under the 5 MB most providers accept. */
export const assistantMaxModelImageBytes = Math.floor(3.5 * 1024 * 1024)
/** Raw bytes of all images in one message. */
export const assistantMaxModelImageTotalBytes = 12 * 1024 * 1024
export const assistantMaxModelImagesPerMessage = 8
/** Each image read gets this long before it is skipped. */
export const assistantImageLoadTimeoutMs = 5_000

const mediaKey = (reference: AssistantReference) => `${reference.projectId}:${reference.id}`

/** The distinct media references of a message, in order, at most `maxImages`. */
export function assistantMessageMedia(
    reply: string,
    maxImages = assistantMaxModelImagesPerMessage
): AssistantReference[] {
    const seen = new Set<string>()
    const media: AssistantReference[] = []
    for (const part of splitAssistantMessageParts(reply)) {
        if (part.type !== 'reference' || part.reference.kind !== 'media') continue
        const key = mediaKey(part.reference)
        if (seen.has(key)) continue
        seen.add(key)
        if (media.length >= maxImages) continue
        media.push(part.reference)
    }
    return media
}

/**
 * Loads the media of a message in parallel, each read bounded by `timeoutMs`. Runs before the
 * runtime's shared queue so a slow read never delays other people's conversations.
 */
export async function loadAssistantMessageImages(
    references: readonly AssistantReference[],
    load: (reference: AssistantReference, signal: AbortSignal) => Promise<AssistantImageLoad>,
    timeoutMs = assistantImageLoadTimeoutMs
): Promise<ReadonlyMap<string, AssistantImageLoad>> {
    const loads = await Promise.all(
        references.map(async reference => {
            const signal = AbortSignal.timeout(timeoutMs)
            const aborted = new Promise<AssistantImageLoad>(resolve => {
                signal.addEventListener('abort', () => resolve({ skipped: 'unavailable' }), {
                    once: true,
                })
            })
            const result = await Promise.race([
                load(reference, signal).catch((): AssistantImageLoad => ({
                    skipped: 'unavailable',
                })),
                aborted,
            ])
            return [mediaKey(reference), result] as const
        })
    )
    return new Map(loads)
}

const skipText: Record<Exclude<AssistantImageSkipReason, 'not_image'>, string> = {
    unavailable: 'could not be read',
    preview_not_ready: 'its preview is not ready yet',
    too_large: 'its preview is too large',
    message_limit: 'this message already carries the maximum of images',
}

/**
 * A media title on the note line: library names are editable by others, so the title is
 * enveloped like reference titles. Characters that would end the line or its brackets are removed
 * after normalization, so compatibility forms cannot reintroduce them.
 */
const noteTitle = (title: string) =>
    untrustedData(
        'reference_title',
        title
            .normalize('NFKC')
            .replace(/[[\]\r\n\u2028\u2029]+/g, ' ')
            .trim()
    )

/**
 * Turns a serialized user message into interleaved text and image content blocks for the model.
 * Keeps every `@[title](media:project:id)` token in the text part right before its image so:
 * - the model sees text and images in exact user order alongside the exact reference tokens,
 * - text-only models still see the media tokens in place when pi-ai strips unsupported images, and
 * - Studio's history view reconstructs the exact serialized message from the text parts alone.
 * Images that are not sent are named on one `[Studio note: ...]` line after the context line,
 * which the history view removes.
 */
export function buildAssistantUserContent(input: {
    readonly context: string
    readonly choicePrefix: string
    readonly reply: string
    /** Null when the model takes no images: tokens stay text, without a note. */
    readonly images: ReadonlyMap<string, AssistantImageLoad> | null
    readonly maxTotalBytes?: number
}): string | AssistantUserContentPart[] {
    const { context, choicePrefix, reply, images } = input
    if (images === null) return `${context}${choicePrefix}${reply}`
    const maxTotalBytes = input.maxTotalBytes ?? assistantMaxModelImageTotalBytes
    const parts = splitAssistantMessageParts(reply)
    const output: AssistantUserContentPart[] = []
    const notes: string[] = []
    const noted = new Set<string>()
    const sent = new Set<string>()
    let buffer = choicePrefix
    let totalBytes = 0

    for (const part of parts) {
        if (part.type === 'text') {
            buffer += part.text
            continue
        }
        buffer += assistantReferenceToken(part.reference)
        if (part.reference.kind !== 'media') continue
        const key = mediaKey(part.reference)
        const load = images.get(key) ?? { skipped: 'message_limit' as const }
        let skipped: AssistantImageSkipReason | undefined
        if ('skipped' in load) skipped = load.skipped
        else if (!sent.has(key) && totalBytes + load.image.bytes > maxTotalBytes)
            skipped = 'message_limit'
        if (skipped !== undefined) {
            if (skipped !== 'not_image' && !noted.has(key)) {
                noted.add(key)
                notes.push(`${noteTitle(part.reference.title)} (${skipText[skipped]})`)
            }
            continue
        }
        if (!('image' in load)) continue
        if (!sent.has(key)) {
            sent.add(key)
            totalBytes += load.image.bytes
        }
        if (buffer !== '') {
            output.push({ type: 'text', text: buffer })
            buffer = ''
        }
        output.push({ type: 'image', data: load.image.data, mimeType: load.image.mimeType })
    }

    const note =
        notes.length === 0 ? '' : `[Studio note: images not shown to you: ${notes.join(', ')}]\n`
    if (sent.size === 0) return `${context}${note}${choicePrefix}${reply}`
    if (buffer !== '') output.push({ type: 'text', text: buffer })
    const first = output[0]
    if (first?.type === 'text') output[0] = { type: 'text', text: `${context}${note}${first.text}` }
    else output.unshift({ type: 'text', text: `${context}${note}` })
    return output
}

interface MediaRepresentationView {
    readonly kind?: string
    readonly state?: string
    readonly family?: string | null
    readonly processorId?: string | null
    readonly processorVersion?: string | null
    readonly recipeJson?: string | null
    readonly byteSize?: number | null
    readonly sha256?: string | null
}

const readyStates = new Set(['ready', 'deletion_requested'])

function previewVariant(recipeJson: string | null | undefined): string | undefined {
    if (!recipeJson) return undefined
    try {
        const recipe: unknown = JSON.parse(recipeJson)
        return typeof recipe === 'object' && recipe !== null && 'variant' in recipe
            ? String(recipe.variant)
            : undefined
    } catch {
        return undefined
    }
}

/**
 * Reads the `preview` variant of a library image with the person's own access, bounded for LLM
 * image input. The original file is never sent: without a ready preview the image is skipped.
 */
export async function loadAssistantMediaImage(
    reference: AssistantReference,
    origin: string,
    token: string,
    dispatch: (request: Request) => Promise<Response>,
    signal?: AbortSignal,
    maxBytes = assistantMaxModelImageBytes
): Promise<AssistantImageLoad> {
    if (reference.kind !== 'media') return { skipped: 'not_image' }
    const base = `${origin}/api/projects/${encodeURIComponent(reference.projectId)}/media/${encodeURIComponent(reference.id)}`
    const headers = { authorization: `Bearer ${token}` }
    const metadata = await dispatch(
        new Request(base, {
            headers: { ...headers, accept: 'application/json' },
            ...(signal ? { signal } : {}),
        })
    )
    if (!metadata.ok) return { skipped: 'unavailable' }
    const body = (await metadata.json()) as {
        readonly representations?: readonly MediaRepresentationView[]
    }
    const representations = body.representations ?? []
    const original = representations.find(item => item.kind === 'original')
    if (original?.family !== 'image') return { skipped: 'not_image' }
    const preview = representations.find(
        item =>
            item.kind === 'derived' &&
            item.processorId === 'postdot-image-preview' &&
            readyStates.has(item.state ?? '') &&
            previewVariant(item.recipeJson) === 'preview'
    )
    if (preview === undefined || !preview.sha256) return { skipped: 'preview_not_ready' }
    if (typeof preview.byteSize === 'number' && preview.byteSize > maxBytes)
        return { skipped: 'too_large' }

    const response = await dispatch(
        new Request(`${base}/content?variant=preview`, {
            headers,
            ...(signal ? { signal } : {}),
        })
    )
    if (!response.ok) return { skipped: 'unavailable' }
    // The content route falls back to the original file: only the preview's own bytes are sent.
    if (response.headers.get('etag') !== `"${preview.sha256}"`) {
        await response.body?.cancel()
        return { skipped: 'preview_not_ready' }
    }
    const rawType = response.headers.get('content-type') ?? ''
    const mimeType = rawType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
    if (!assistantSupportedImageTypes.has(mimeType)) {
        await response.body?.cancel()
        return { skipped: 'not_image' }
    }
    const declaredLength = Number(response.headers.get('content-length') ?? '')
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        await response.body?.cancel()
        return { skipped: 'too_large' }
    }
    const buffer = await readBoundedBytes(response, maxBytes)
    if (buffer === 'too_large') return { skipped: 'too_large' }
    if (buffer === null || buffer.byteLength === 0) return { skipped: 'unavailable' }
    return {
        image: {
            data: Buffer.from(buffer).toString('base64'),
            mimeType,
            bytes: buffer.byteLength,
        },
    }
}

async function readBoundedBytes(
    response: Response,
    maxBytes: number
): Promise<Uint8Array | 'too_large' | null> {
    if (response.body === null) {
        const bytes = new Uint8Array(await response.arrayBuffer())
        return bytes.byteLength <= maxBytes ? bytes : 'too_large'
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            total += value.byteLength
            if (total > maxBytes) {
                await reader.cancel()
                return 'too_large'
            }
            chunks.push(value)
        }
    } catch {
        return null
    }
    const combined = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        combined.set(chunk, offset)
        offset += chunk.byteLength
    }
    return combined
}

/** Keeps image blocks only in the latest `keep` user messages; older ones keep their tokens. */
export function limitHistoryImages<M extends { readonly role: string; readonly content?: unknown }>(
    messages: readonly M[],
    keep = 2
): readonly M[] {
    let remaining = keep
    let changed = false
    const result = [...messages]
    for (let index = result.length - 1; index >= 0; index--) {
        const message = result[index]!
        // What a tool showed is as old as the message it answered.
        if (message.role !== 'user' && message.role !== 'toolResult') continue
        if (remaining > 0) {
            if (message.role === 'user') remaining--
            continue
        }
        if (!Array.isArray(message.content)) continue
        const content = message.content as readonly { readonly type?: unknown }[]
        if (!content.some(part => part.type === 'image')) continue
        result[index] = { ...message, content: content.filter(part => part.type !== 'image') } as M
        changed = true
    }
    return changed ? result : messages
}
