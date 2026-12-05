import { expect, test } from 'bun:test'

import { deleteInstagramMedia, instagramFacebookGraphOrigin } from './removal'

const input = {
    graphOrigin: instagramFacebookGraphOrigin,
    mediaId: '17890000000000001',
    accessToken: 'synthetic-token',
    signal: new AbortController().signal,
}

test('deletes the recorded Instagram media on the Facebook Graph host', async () => {
    const outcome = await deleteInstagramMedia({
        ...input,
        async fetcher(url, init) {
            expect(String(url)).toBe(`${instagramFacebookGraphOrigin}/v26.0/${input.mediaId}`)
            expect(init?.method).toBe('DELETE')
            expect(init?.redirect).toBe('error')
            expect(new Headers(init?.headers).get('authorization')).toBe('Bearer synthetic-token')
            return Response.json({ success: true })
        },
    })
    expect(outcome).toEqual({ type: 'removed' })
})

test('treats a definitive absence as already gone and a hidden object as uncertain', async () => {
    expect(
        await deleteInstagramMedia({
            ...input,
            fetcher: async () => new Response(null, { status: 404 }),
        })
    ).toEqual({ type: 'removed', alreadyGone: true })
    expect(
        await deleteInstagramMedia({
            ...input,
            fetcher: async () =>
                Response.json({ error: { code: 100, error_subcode: 33 } }, { status: 400 }),
        })
    ).toMatchObject({ type: 'ambiguous', code: 'unexpected_response' })
})

test('classifies invalid authentication and missing permissions separately', async () => {
    expect(
        await deleteInstagramMedia({
            ...input,
            fetcher: async () => Response.json({ error: { code: 190 } }, { status: 400 }),
        })
    ).toMatchObject({ type: 'permanent_failure', code: 'authentication_required' })
    expect(
        await deleteInstagramMedia({
            ...input,
            fetcher: async () => Response.json({ error: { code: 10 } }, { status: 400 }),
        })
    ).toMatchObject({ type: 'permanent_failure', code: 'delete_permission_required' })
})

test('keeps an Instagram timeout uncertain', async () => {
    expect(
        await deleteInstagramMedia({
            ...input,
            fetcher: async () => {
                throw new DOMException('Timed out', 'TimeoutError')
            },
        })
    ).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })
})

test('refuses direct Instagram Login and invalid media IDs before making a request', async () => {
    const fetcher = async () => {
        throw new Error('Unexpected request')
    }
    for (const overrides of [
        { graphOrigin: 'https://graph.instagram.com' },
        { mediaId: '../me' },
    ]) {
        expect(await deleteInstagramMedia({ ...input, ...overrides, fetcher })).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_request',
        })
    }
})
