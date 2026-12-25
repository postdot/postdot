import { inheritServingRequest } from './serving'

/** Wire limit for normal API and Better Auth requests, including post composition. */
export const apiRequestBodyMaxBytes = 16 * 1024 * 1024

/** Preserve room for a base64 identity image and its JSON-RPC envelope. */
export const mcpRequestBodyMaxBytes = Math.ceil((2 * 1024 * 1024) / 3) * 4 + 64 * 1024

export const payloadTooLarge = {
    error: { code: 'payload_too_large', message: 'The request body exceeds the size limit.' },
}

const nullCharacter = {
    error: { code: 'invalid_input', message: 'The request holds a null character' },
}

/** An escaped null character in JSON text; `\\\\u0000` is a backslash followed by plain letters. */
export function holdsEscapedNull(bytes: Uint8Array): boolean {
    const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let at = text.indexOf('\\u0000'); at !== -1; at = text.indexOf('\\u0000', at + 1)) {
        let slashes = 0
        while (at - slashes > 0 && text[at - slashes - 1] === 0x5c) slashes += 1
        if (slashes % 2 === 0) return true
    }
    return false
}

/**
 * Bounds the body, and refuses the null character: PostgreSQL cannot keep it and SQLite cuts a
 * text at it, so it always ends in a failure further on. It is looked for in the bytes read
 * here, never through a hook on the parsed body, which would take the body away from the
 * routes that read it themselves.
 */
export async function guardRequestBody(context: { request: Request }) {
    const { request } = context
    if (/%00/.test(request.url)) return Response.json(nullCharacter, { status: 400 })
    if (request.body === null && !request.headers.has('content-length')) return

    const { method } = request
    const path = new URL(request.url).pathname
    const limit =
        method === 'POST' && /^\/mcp\/?$/.test(path)
            ? mcpRequestBodyMaxBytes
            : apiRequestBodyMaxBytes

    // These handlers enforce their own bounds while reading the original body.
    // A binary project-archive import is bounded by the import handler itself
    // (128 MiB while it reads), so the 16 MiB JSON guard must not buffer it.
    if (
        (method === 'POST' &&
            /^\/api\/exports\/import\/?$/.test(path) &&
            (request.headers.get('content-type') ?? '')
                .toLowerCase()
                .includes('application/zip')) ||
        (method === 'POST' && /^\/api\/projects\/[^/]+\/image-designs\/file\/?$/.test(path)) ||
        (method === 'PUT' && /^\/api\/projects\/[^/]+\/media\/uploads\/[^/]+\/?$/.test(path)) ||
        // A share whose worker is missing: its files are dropped unread (plugins/web-assets.ts).
        (method === 'POST' && /^\/dashboard\/share\/?$/.test(path)) ||
        (method === 'POST' && /^\/api\/assistant\/transcriptions\/?$/.test(path)) ||
        (method === 'POST' &&
            /^\/api\/(?:account\/avatar|workspaces\/[^/]+\/image|projects\/[^/]+(?:\/channels\/[^/]+)?\/image)\/?$/.test(
                path
            ))
    )
        return

    const result = await readBoundedRequestBytes(request, limit)
    if (!result.ok && result.reason === 'too_large') {
        return Response.json(payloadTooLarge, { status: 413 })
    }
    if (
        result.ok &&
        (request.headers.get('content-type') ?? '').toLowerCase().includes('json') &&
        holdsEscapedNull(result.bytes)
    )
        return Response.json(nullCharacter, { status: 400 })
    if (request.body === null) return

    context.request = inheritServingRequest(
        request,
        new Request(request.url, {
            method,
            headers: request.headers,
            signal: request.signal,
            body: result.ok ? result.bytes : new Uint8Array(0),
        })
    )
}

/** Reads a bounded body from a request or a response, such as a sidecar's answer. */
export async function readBoundedRequestBytes(
    request: Request | Response,
    maxBytes: number
): Promise<
    | { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer> }
    | { readonly ok: false; readonly reason: 'empty' | 'too_large' }
> {
    const contentLengthHeader = request.headers.get('content-length')
    if (contentLengthHeader !== null) {
        const declared = Number(contentLengthHeader)
        if (Number.isSafeInteger(declared) && declared > maxBytes) {
            return { ok: false, reason: 'too_large' }
        }
    }
    const reader = request.body?.getReader()
    if (!reader) {
        return { ok: false, reason: 'empty' }
    }
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        while (true) {
            const next = await reader.read()
            if (next.done) break
            total += next.value.byteLength
            if (total > maxBytes) {
                void reader.cancel().catch(() => {})
                return { ok: false, reason: 'too_large' }
            }
            chunks.push(next.value)
        }
    } finally {
        reader.releaseLock()
    }
    if (total === 0) {
        return { ok: false, reason: 'empty' }
    }
    const combined = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        combined.set(chunk, offset)
        offset += chunk.byteLength
    }
    return { ok: true, bytes: combined }
}
