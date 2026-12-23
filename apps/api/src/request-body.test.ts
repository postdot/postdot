import { expect, test } from 'bun:test'

import { guardRequestBody, readBoundedRequestBytes } from './request-body'

test('bounds streamed bodies without trusting their declared length', async () => {
    let cancelled = false
    const body = new ReadableStream({
        start(controller) {
            controller.enqueue(new Uint8Array(9))
        },
        cancel() {
            cancelled = true
        },
    })
    const request = new Request('https://postdot.local/upload', {
        method: 'POST',
        headers: { 'content-length': '1' },
        body,
    })
    expect(await readBoundedRequestBytes(request, 8)).toEqual({ ok: false, reason: 'too_large' })
    expect(cancelled).toBe(true)
    const accepted = await readBoundedRequestBytes(
        new Request('https://postdot.local/upload', { method: 'POST', body: '12345678' }),
        8
    )
    expect(accepted.ok).toBe(true)
    if (accepted.ok) expect(accepted.bytes.byteLength).toBe(8)
})

test('rejects a declared length over the limit before reading', async () => {
    const request = new Request('https://postdot.local/upload', {
        method: 'POST',
        headers: { 'content-length': '9' },
        body: 'small',
    })
    expect(await readBoundedRequestBytes(request, 8)).toEqual({ ok: false, reason: 'too_large' })
    expect(request.bodyUsed).toBe(false)
})

test.each([8, 9])(
    'checks the byte boundary across chunks without a length (%i bytes)',
    async size => {
        const request = new Request('https://postdot.local/upload', {
            method: 'POST',
            body: new ReadableStream({
                start(controller) {
                    controller.enqueue(new Uint8Array([1, 2, 3, 4]))
                    controller.enqueue(new Uint8Array(size - 4).fill(5))
                    controller.close()
                },
            }),
        })
        expect(request.headers.has('content-length')).toBe(false)
        const result = await readBoundedRequestBytes(request, 8)
        if (size === 8) {
            expect(result).toEqual({ ok: true, bytes: new Uint8Array([1, 2, 3, 4, 5, 5, 5, 5]) })
        } else {
            expect(result).toEqual({ ok: false, reason: 'too_large' })
        }
    }
)

test('refuses a null character no database can keep, and leaves the rest readable', async () => {
    const guarded = async (body: string, path = '/api/things') => {
        const context = {
            request: new Request(`https://postdot.local${path}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body,
            }),
        }
        const refusal = await guardRequestBody(context)
        return refusal?.status ?? (await context.request.text())
    }
    expect(await guarded(JSON.stringify({ list: [{ deep: 'a\u0000b' }] }))).toBe(400)
    expect(await guarded('{}', '/api/things/%00')).toBe(400)
    expect(await guarded('{}', '/api/things?q=%00')).toBe(400)
    // Someone writing about it: a backslash and letters, not the character.
    const written = JSON.stringify({ text: 'Never store \\u0000. Été 🌊' })
    expect(await guarded(written)).toBe(written)
})
