import { describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { createInstallationErrorReportingStore } from '@postdot/db'
import { openTestDatabase } from '@postdot/db/testing'
import { Elysia } from 'elysia'

import { createAuthRoutes } from './auth'
import { createHttpPolicy } from './http-policy'
import { createWebAssets } from './web-assets'

describe('Postdot web assets', () => {
    it('serves static files and falls back to the SPA for browser routes', async () => {
        await withAssetFixture(async directory => {
            const app = await createWebAssets(directory)

            const rootResponse = await app.handle(new Request('http://localhost/'))
            expect(rootResponse.status).toBe(200)
            expect(rootResponse.headers.get('content-type')).toContain('text/html')
            expect(await rootResponse.text()).toContain('<title>Postdot fixture</title>')

            const browserRouteResponse = await app.handle(new Request('http://localhost/dashboard'))
            expect(browserRouteResponse.status).toBe(200)
            expect(await browserRouteResponse.text()).toContain('<title>Postdot fixture</title>')

            const assetResponse = await app.handle(new Request('http://localhost/assets/app.js'))
            expect(assetResponse.status).toBe(200)
            expect(assetResponse.headers.get('content-type')).toContain('text/javascript')
            expect(await assetResponse.text()).toBe('console.log("fixture")')

            const unknownServerPathResponse = await app.handle(
                new Request('http://localhost/api/unknown')
            )
            expect(unknownServerPathResponse.status).toBe(404)

            const unknownReadinessPathResponse = await app.handle(
                new Request('http://localhost/ready/unknown')
            )
            expect(unknownReadinessPathResponse.status).toBe(404)

            const unknownAssetResponse = await app.handle(
                new Request('http://localhost/assets/missing.js')
            )
            expect(unknownAssetResponse.status).toBe(404)
        })
    })

    it('allows only the active tracker on each Studio document response', async () => {
        const opened = await openTestDatabase()
        try {
            await withAssetFixture(async directory => {
                const settings = createInstallationErrorReportingStore(opened.database)
                const app = await createWebAssets(directory, settings)
                const tracker = new URL('/42', 'https://tracker.example.invalid')
                tracker.username = 'public-test-key'
                const policy = async (path: string) => {
                    const response = await app.handle(new Request(`http://localhost${path}`))
                    expect(response.status).toBe(200)
                    return response.headers.get('content-security-policy')
                }

                const basePolicy =
                    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; connect-src 'self'"
                for (const path of ['/', '/index.html', '/dashboard'])
                    expect(await policy(path)).toBe(basePolicy)

                await settings.write({ dsn: tracker.href, enabled: true })
                for (const path of ['/', '/index.html', '/dashboard'])
                    expect(await policy(path)).toBe(`${basePolicy} ${tracker.origin}`)
                expect(await policy('/assets/app.js')).toBeNull()

                await settings.write({ dsn: tracker.href, enabled: false })
                expect(await policy('/dashboard')).toBe(basePolicy)
            })
        } finally {
            await opened.close()
        }
    })

    it('keeps mounted auth GET and POST routes ahead of the dashboard fallback', async () => {
        await withAssetFixture(async directory => {
            const auth = {
                handler: async (request: Request) =>
                    Response.json({
                        path: new URL(request.url).pathname,
                        method: request.method,
                        body: request.method === 'POST' ? await request.json() : null,
                    }),
            }
            const app = new Elysia()
                .use(createHttpPolicy(async (request): Promise<Response> => app.handle(request)))
                .use(createAuthRoutes(auth))
                .use(await createWebAssets(directory))

            for (const path of [
                '/',
                '/dashboard',
                '/assets/app.js',
                '/assets/missing.js',
                '/api/auth/get-session',
            ]) {
                const get = await app.handle(new Request(`http://localhost${path}`))
                const head = await app.handle(
                    new Request(`http://localhost${path}`, { method: 'HEAD' })
                )
                expect(head.status).toBe(get.status)
                expect(head.headers.get('content-type')).toBe(get.headers.get('content-type'))
                expect(head.headers.get('x-robots-tag')).toBe('noindex, nofollow')
                expect(get.headers.get('x-robots-tag')).toBe('noindex, nofollow')
                expect(await head.text()).toBe('')
            }
            const session = await app.handle(new Request('http://localhost/api/auth/get-session'))
            expect(session.status).toBe(200)
            expect(await session.json()).toEqual({
                path: '/api/auth/get-session',
                method: 'GET',
                body: null,
            })
            const signIn = await app.handle(
                new Request('http://localhost/api/auth/sign-in/email', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ email: 'operator@example.com' }),
                })
            )
            expect(signIn.status).toBe(200)
            expect(await signIn.json()).toEqual({
                path: '/api/auth/sign-in/email',
                method: 'POST',
                body: { email: 'operator@example.com' },
            })
            const dashboard = await app.handle(new Request('http://localhost/dashboard'))
            expect(dashboard.status).toBe(200)
            expect(await dashboard.text()).toContain('<title>Postdot fixture</title>')

            for (const path of ['/', '/dashboard', '/assets/app.js', '/studio-build.json']) {
                const response = await app.handle(new Request(`http://localhost${path}`))
                expect(response.headers.get('x-content-type-options')).toBe('nosniff')
                expect(response.headers.get('x-frame-options')).toBe('DENY')
                expect(response.headers.get('referrer-policy')).toBe(
                    'strict-origin-when-cross-origin'
                )
                expect(response.headers.get('permissions-policy')).toContain('microphone=(self)')
                expect(response.headers.get('permissions-policy')).toContain('camera=(self)')
            }
            const asset = await app.handle(new Request('http://localhost/assets/app.js'))
            expect(asset.headers.get('cache-control')).toBe('immutable, max-age=31536000')
        })
    })

    it('caches hashed assets for a year and revalidates files outside assets', async () => {
        await withAssetFixture(async directory => {
            const app = await createWebAssets(directory)

            const document = await app.handle(new Request('http://localhost/'))
            expect(document.headers.get('cache-control')).toBe('no-store')
            expect(document.headers.get('content-security-policy')).toContain(
                "frame-ancestors 'none'"
            )

            const asset = await app.handle(new Request('http://localhost/assets/app.js'))
            expect(asset.headers.get('cache-control')).toBe('immutable, max-age=31536000')

            const buildInfo = await app.handle(new Request('http://localhost/studio-build.json'))
            expect(buildInfo.status).toBe(200)
            expect(buildInfo.headers.get('cache-control')).toBe('public')
        })
    })

    it('serves a build without an assets directory', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-web-assets-'))
        try {
            await writeFile(
                join(directory, 'index.html'),
                '<!doctype html><html><head><title>Postdot fixture</title></head></html>'
            )
            await writeFile(join(directory, 'studio-build.json'), '{"version":"fixture"}')
            const app = await createWebAssets(directory)

            const document = await app.handle(new Request('http://localhost/'))
            expect(document.status).toBe(200)
            expect(await document.text()).toContain('<title>Postdot fixture</title>')

            const buildInfo = await app.handle(new Request('http://localhost/studio-build.json'))
            expect(buildInfo.status).toBe(200)
        } finally {
            await rm(directory, { force: true, recursive: true })
        }
    })

    it('fails fast when the web build is missing', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-web-assets-'))

        try {
            await expect(createWebAssets(directory)).rejects.toThrow('index.html')
        } finally {
            await rm(directory, { force: true, recursive: true })
        }
    })
    it('compresses assets with gzip only when the client accepts gzip', async () => {
        await withAssetFixture(async directory => {
            const source = 'console.log("fixture")\n'.repeat(200)
            await writeFile(join(directory, 'assets/app.js'), source)
            const app = await createWebAssets(directory)

            const gzipped = await app.handle(
                new Request('http://localhost/assets/app.js', {
                    headers: { 'accept-encoding': 'gzip' },
                })
            )
            expect(gzipped.status).toBe(200)
            expect(gzipped.headers.get('content-encoding')).toBe('gzip')
            expect(gzipped.headers.get('vary')).toContain('Accept-Encoding')
            const gzippedBody = Buffer.from(await gzipped.arrayBuffer())
            expect(gzippedBody.byteLength).toBeLessThan(source.length)
            expect(gunzipSync(gzippedBody).toString()).toBe(source)

            const plain = await app.handle(new Request('http://localhost/assets/app.js'))
            expect(plain.headers.get('content-encoding')).toBeNull()
            expect(await plain.text()).toBe(source)
        })
    })

    it('leaves small assets uncompressed', async () => {
        await withAssetFixture(async directory => {
            const app = await createWebAssets(directory)
            const response = await app.handle(
                new Request('http://localhost/assets/app.js', {
                    headers: { 'accept-encoding': 'gzip' },
                })
            )
            expect(response.status).toBe(200)
            expect(response.headers.get('content-encoding')).toBeNull()
            expect(await response.text()).toBe('console.log("fixture")')
        })
    })
})

async function withAssetFixture(run: (directory: string) => Promise<void>) {
    const directory = await mkdtemp(join(tmpdir(), 'postdot-web-assets-'))

    try {
        await mkdir(join(directory, 'assets'))
        await writeFile(
            join(directory, 'index.html'),
            '<!doctype html><html><head><title>Postdot fixture</title></head></html>'
        )
        await writeFile(join(directory, 'assets/app.js'), 'console.log("fixture")')
        await writeFile(join(directory, 'studio-build.json'), '{"version":"fixture"}')
        await run(directory)
    } finally {
        await rm(directory, { force: true, recursive: true })
    }
}
