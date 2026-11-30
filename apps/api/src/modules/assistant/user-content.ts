import {
    assistantReferenceToken,
    splitAssistantMessageParts,
    type AssistantReference,
} from '@postdot/core'

export interface ResolvedAssistantImage {
    readonly data: string
    readonly mimeType: string
}

export type AssistantUserContentPart =
    | { readonly type: 'text'; readonly text: string }
    | { readonly type: 'image'; readonly data: string; readonly mimeType: string }

export const assistantSupportedImageTypes: ReadonlySet<string> = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
])

export const assistantMaxModelImageBytes = 4 * 1024 * 1024
export const assistantMaxModelImagesPerMessage = 8

/**
 * Turns a serialized user message into interleaved text and image content blocks for the model.
 * Keeps every `@[title](media:project:id)` token in the text part right before its image so:
 * - the model sees text and images in exact user order alongside the exact reference tokens,
 * - text-only models still see the media tokens in place when pi-ai strips unsupported images, and
 * - Studio's history view reconstructs the exact serialized message from the text parts alone.
 */
export async function buildAssistantUserContent(
    prefix: string,
    reply: string,
    loadImage: (reference: AssistantReference) => Promise<ResolvedAssistantImage | null>,
    maxImages = assistantMaxModelImagesPerMessage
): Promise<string | AssistantUserContentPart[]> {
    const parts = splitAssistantMessageParts(reply)
    const hasMedia = parts.some(
        part => part.type === 'reference' && part.reference.kind === 'media'
    )
    if (!hasMedia) return `${prefix}${reply}`

    const cache = new Map<string, Promise<ResolvedAssistantImage | null>>()
    const output: AssistantUserContentPart[] = []
    let buffer = prefix
    let loadedImages = 0

    for (const part of parts) {
        if (part.type === 'text') {
            buffer += part.text
            continue
        }
        const token = assistantReferenceToken(part.reference)
        buffer += token
        if (part.reference.kind !== 'media' || loadedImages >= maxImages) continue

        const key = `${part.reference.projectId}:${part.reference.id}`
        let pending = cache.get(key)
        if (pending === undefined) {
            pending = loadImage(part.reference).catch(() => null)
            cache.set(key, pending)
        }
        const image = await pending
        if (image === null) continue
        loadedImages++
        if (buffer !== '') {
            output.push({ type: 'text', text: buffer })
            buffer = ''
        }
        output.push({ type: 'image', data: image.data, mimeType: image.mimeType })
    }

    if (loadedImages === 0) return `${prefix}${reply}`
    if (buffer !== '') output.push({ type: 'text', text: buffer })
    return output
}

/** Reads an authenticated media preview (or original fallback) bounded for LLM image input. */
export async function loadAssistantMediaImage(
    reference: AssistantReference,
    origin: string,
    token: string,
    dispatch: (request: Request) => Promise<Response>,
    maxBytes = assistantMaxModelImageBytes
): Promise<ResolvedAssistantImage | null> {
    if (reference.kind !== 'media') return null
    const path = `/api/projects/${encodeURIComponent(reference.projectId)}/media/${encodeURIComponent(reference.id)}/content?variant=preview`
    const response = await dispatch(
        new Request(`${origin}${path}`, {
            headers: { authorization: `Bearer ${token}` },
        })
    )
    if (!response.ok) return null
    const rawType = response.headers.get('content-type') ?? ''
    const mimeType = rawType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
    if (!assistantSupportedImageTypes.has(mimeType)) return null
    const declaredLength = Number(response.headers.get('content-length') ?? '')
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) return null
    const buffer = await readBoundedBytes(response, maxBytes)
    if (buffer === null || buffer.byteLength === 0) return null
    return {
        data: Buffer.from(buffer).toString('base64'),
        mimeType,
    }
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array | null> {
    if (response.body === null) {
        const bytes = new Uint8Array(await response.arrayBuffer())
        return bytes.byteLength <= maxBytes ? bytes : null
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
                return null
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
