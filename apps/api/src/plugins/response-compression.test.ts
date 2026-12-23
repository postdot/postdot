import { describe, expect, it } from 'bun:test'

import { Elysia } from 'elysia'

import { createHttpPolicy } from './http-policy'
import { createResponseCompression } from './response-compression'

const rows = Array.from({ length: 200 }, (_, id) => ({ id, name: `Publication ${id}` }))
const app: Elysia = new Elysia()
    .use(createResponseCompression())
    .use(createHttpPolicy(async request => app.handle(request)))
    .get('/rows', ({ set }) => {
        set.headers['cache-control'] = 'no-store'
        set.headers.vary = 'Cookie'
        return { rows }
    })
    .get('/small', () => ({ ok: true }))
    .get('/file', () => new Response('x'.repeat(5_000)))
    .get(
        '/events',
        () =>
            new Response(
                new ReadableStream({ start: c => (c.enqueue('data: 1\n\n'), c.close()) }),
                {
                    headers: { 'content-type': 'text/event-stream' },
                }
            )
    ) as unknown as Elysia

const get = (path: string, encoding = 'gzip, deflate, br', method = 'GET') =>
    app.handle(
        new Request(`http://localhost${path}`, { method, headers: { 'accept-encoding': encoding } })
    )

describe('response compression', () => {
    it('compresses a JSON answer and keeps its headers', async () => {
        const response = await get('/rows')
        expect(response.status).toBe(200)
        expect(response.headers.get('content-encoding')).toBe('gzip')
        expect(response.headers.get('content-type')).toContain('application/json')
        expect(response.headers.get('x-content-type-options')).toBe('nosniff')
        const packed = await response.bytes()
        expect(packed.length).toBeLessThan(JSON.stringify({ rows }).length / 4)
        expect(JSON.parse(new TextDecoder().decode(Bun.gunzipSync(packed.slice().buffer)))).toEqual(
            { rows }
        )
        expect(response.headers.get('vary')).toBe('Cookie, Accept-Encoding')
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect((await get('/rows', 'gzip', 'HEAD')).status).toBe(200)
    })

    it('leaves small answers, files, streams and clients without gzip alone', async () => {
        for (const path of ['/small', '/file', '/events'])
            expect((await get(path)).headers.get('content-encoding')).toBeNull()
        for (const encoding of ['', 'identity', 'gzip;q=0, br']) {
            const response = await get('/rows', encoding)
            expect(response.headers.get('content-encoding')).toBeNull()
            expect(await response.json()).toEqual({ rows })
        }
    })
})
