export interface PixelfedMultipartInput {
    readonly contentType: string
    readonly filename: string
    readonly accessibilityText: string
    readonly size: number
    readonly stream: ReadableStream<Uint8Array>
}

const SAFE_MIME_TYPE = /^[a-z]+\/[a-z0-9][a-z0-9.+-]*$/u

/**
 * Stream a bounded upload instead of materializing a complete multipart Blob,
 * so a large video does not sit in memory. The accessibility text and filename
 * are stripped of line breaks and quotes first: both are interpolated into
 * multipart headers, where a line break would start a new part.
 */
export function createPixelfedMediaMultipart(input: PixelfedMultipartInput) {
    if (!SAFE_MIME_TYPE.test(input.contentType)) {
        throw new TypeError('Pixelfed media content type is invalid')
    }
    const boundary = `postdot-${crypto.randomUUID()}`
    const filename = input.filename.replace(/["\r\n\\]/g, '_') || 'upload'
    const description = input.accessibilityText.replace(/[\r\n]+/gu, ' ')
    const encoder = new TextEncoder()
    const prefix = encoder.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="description"\r\n\r\n${description}\r\n` +
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${input.contentType}\r\n\r\n`
    )
    const suffix = encoder.encode(`\r\n--${boundary}--\r\n`)
    const openReader = () => input.stream.getReader()
    let reader: ReturnType<typeof openReader> | null = null
    let sent = 0
    let started = false
    const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
            try {
                if (!started) {
                    started = true
                    controller.enqueue(prefix)
                    return
                }
                reader ??= openReader()
                const chunk = await reader.read()
                if (chunk.done) {
                    if (sent !== input.size) throw new Error('Pixelfed media size changed')
                    controller.enqueue(suffix)
                    controller.close()
                    reader.releaseLock()
                    reader = null
                    return
                }
                sent += chunk.value.length
                if (sent > input.size) throw new Error('Pixelfed media size changed')
                controller.enqueue(chunk.value)
            } catch (error) {
                if (reader !== null) {
                    await reader.cancel().catch(() => undefined)
                    reader.releaseLock()
                    reader = null
                }
                controller.error(error)
            }
        },
        async cancel() {
            if (reader === null) await input.stream.cancel()
            else {
                await reader.cancel()
                reader.releaseLock()
                reader = null
            }
        },
    })
    return {
        contentType: `multipart/form-data; boundary=${boundary}`,
        size: prefix.length + input.size + suffix.length,
        stream,
    }
}
