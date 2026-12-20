import { describe, expect, it } from 'bun:test'

import { mcpResponseMaxBytes, readBoundedResponseText } from './routes'
import { maximumResultCharacters } from './server'

function textResponse(chunks: readonly string[], onCancel?: () => void): Response {
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
            controller.close()
        },
        cancel() {
            onCancel?.()
        },
    })
    return new Response(body)
}

describe('bounded MCP response reading', () => {
    it('reads a small response whole', async () => {
        expect(await readBoundedResponseText(textResponse(['hello ', 'world']), 1024)).toBe(
            'hello world'
        )
        expect(await readBoundedResponseText(new Response(''), 1024)).toBe('')
        expect(await readBoundedResponseText(new Response(null), 1024)).toBe('')
    })

    it('keeps a response exactly at the ceiling whole', async () => {
        const text = 'a'.repeat(1024)
        expect(await readBoundedResponseText(textResponse([text]), 1024)).toBe(text)
    })

    it('retains only the ceiling prefix and cancels the stream past it', async () => {
        let cancelled = false
        const response = textResponse(['a'.repeat(600), 'b'.repeat(600), 'c'.repeat(600)], () => {
            cancelled = true
        })
        const text = await readBoundedResponseText(response, 1024)
        expect(text).toBe(`${'a'.repeat(600)}${'b'.repeat(424)}`)
        expect(cancelled).toBe(true)
    })

    it('does not throw when the ceiling splits a multibyte character', async () => {
        const text = await readBoundedResponseText(textResponse(['é'.repeat(40)]), 41)
        expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(43)
        expect(text.startsWith('é'.repeat(20))).toBe(true)
    })

    it('bounds the default ceiling near the MCP character limit', () => {
        // One character is at most four UTF-8 bytes; the ceiling adds only a
        // small envelope allowance above that bound.
        expect(mcpResponseMaxBytes).toBeGreaterThanOrEqual(maximumResultCharacters * 4)
        expect(mcpResponseMaxBytes).toBeLessThanOrEqual(maximumResultCharacters * 4 + 128 * 1024)
    })
})
