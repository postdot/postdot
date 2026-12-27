import { describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
    brotliCompressSync,
    brotliDecompressSync,
    constants,
    gunzipSync,
    gzipSync,
} from 'node:zlib'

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

    it('sends a share its worker did not receive back to the page that says so', async () => {
        await withAssetFixture(async directory => {
            const app = await createWebAssets(directory)
            const form = new FormData()
            form.append('text', 'A morning at sea')
            form.append('files', new File(['picture'], 'sea.png', { type: 'image/png' }))
            const response = await app.handle(
                new Request('http://localhost/dashboard/share', { method: 'POST', body: form })
            )
            expect(response.status).toBe(303)
            expect(response.headers.get('location')).toBe('/dashboard/share?missed=true')
        })
    })

    it('lets one connected extension hold Studio, and nobody else', async () => {
        await withAssetFixture(async directory => {
            const extension = 'moz-extension://2f221690-188c-479a-9cb3-8dc2bb08f37e'
            const app = new Elysia().use(createHttpPolicy(async () => new Response())).use(
                await createWebAssets(directory, undefined, {
                    originOf: async request =>
                        request.headers.get('cookie') === 'held' ? extension : null,
                })
            )
            const document = async (cookie?: string) => {
                const { headers } = await app.handle(
                    new Request('http://localhost/dashboard', {
                        headers: cookie === undefined ? {} : { cookie },
                    })
                )
                return [
                    headers.get('x-frame-options'),
                    headers.get('content-security-policy')?.split(';')[0],
                ]
            }
            expect(await document()).toEqual(['DENY', "frame-ancestors 'none'"])
            expect(await document('held')).toEqual([null, `frame-ancestors ${extension}`])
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
    it('serves the accepted precompressed sibling, Brotli before gzip', async () => {
        await withAssetFixture(async directory => {
            const source = 'console.log("fixture")\n'.repeat(200)
            await writeFile(join(directory, 'assets/app.js'), source)
            await writeFile(
                join(directory, 'assets/app.js.br'),
                brotliCompressSync(source, {
                    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
                })
            )
            await writeFile(join(directory, 'assets/app.js.gz'), gzipSync(source, { level: 9 }))
            const app = await createWebAssets(directory)

            const brotli = await app.handle(
                new Request('http://localhost/assets/app.js', {
                    headers: { 'accept-encoding': 'gzip, br' },
                })
            )
            expect(brotli.headers.get('content-encoding')).toBe('br')
            expect(brotli.headers.get('etag')).toContain('-br"')
            expect(brotli.headers.get('vary')).toContain('Accept-Encoding')
            const brotliBody = Buffer.from(await brotli.arrayBuffer())
            expect(brotli.headers.get('content-length')).toBe(String(brotliBody.byteLength))
            expect(brotliDecompressSync(brotliBody).toString()).toBe(source)

            const gzipped = await app.handle(
                new Request('http://localhost/assets/app.js', {
                    headers: { 'accept-encoding': 'gzip' },
                })
            )
            expect(gzipped.headers.get('content-encoding')).toBe('gzip')
            expect(gzipped.headers.get('etag')).toContain('-gzip"')
            expect(gunzipSync(Buffer.from(await gzipped.arrayBuffer())).toString()).toBe(source)

            const identity = await app.handle(new Request('http://localhost/assets/app.js'))
            expect(identity.headers.get('content-encoding')).toBeNull()
            expect(identity.headers.get('vary')).toContain('Accept-Encoding')
            expect(await identity.text()).toBe(source)
        })
    })

    it('honours q=0 refusals and wildcard acceptance', async () => {
        await withAssetFixture(async directory => {
            const source = 'console.log("fixture")\n'.repeat(200)
            await writeFile(join(directory, 'assets/app.js'), source)
            await writeFile(join(directory, 'assets/app.js.br'), brotliCompressSync(source))
            await writeFile(join(directory, 'assets/app.js.gz'), gzipSync(source))
            const app = await createWebAssets(directory)
            const get = async (acceptEncoding: string) =>
                app.handle(
                    new Request('http://localhost/assets/app.js', {
                        headers: { 'accept-encoding': acceptEncoding },
                    })
                )

            expect((await get('br;q=0, gzip')).headers.get('content-encoding')).toBe('gzip')
            expect((await get('gzip;q=0, *;q=0.5')).headers.get('content-encoding')).toBe('br')
            expect((await get('br;q=0, gzip;q=0')).headers.get('content-encoding')).toBeNull()
            expect((await get('*')).headers.get('content-encoding')).toBe('br')
        })
    })

    it('answers 304 for the validator of each variant', async () => {
        await withAssetFixture(async directory => {
            const source = 'console.log("fixture")\n'.repeat(200)
            await writeFile(join(directory, 'assets/app.js'), source)
            await writeFile(join(directory, 'assets/app.js.br'), brotliCompressSync(source))
            await writeFile(join(directory, 'assets/app.js.gz'), gzipSync(source))
            const app = await createWebAssets(directory)

            for (const acceptEncoding of ['br', 'gzip', undefined]) {
                const first = await app.handle(
                    new Request('http://localhost/assets/app.js', {
                        headers:
                            acceptEncoding === undefined
                                ? {}
                                : { 'accept-encoding': acceptEncoding },
                    })
                )
                const etag = first.headers.get('etag')
                expect(etag).not.toBeNull()
                await first.arrayBuffer()

                const revalidated = await app.handle(
                    new Request('http://localhost/assets/app.js', {
                        headers: {
                            ...(acceptEncoding === undefined
                                ? {}
                                : { 'accept-encoding': acceptEncoding }),
                            'if-none-match': etag!,
                        },
                    })
                )
                expect(revalidated.status).toBe(304)
                expect(revalidated.headers.get('etag')).toBe(etag)
                expect(revalidated.headers.get('vary')).toContain('Accept-Encoding')
                expect(await revalidated.text()).toBe('')
            }
        })
    })

    it('keeps document security headers on a compressed Studio document', async () => {
        await withAssetFixture(async directory => {
            const source = `<!doctype html><html><head><title>Postdot fixture</title></head><body>${'fixture '.repeat(300)}</body></html>`
            await writeFile(join(directory, 'index.html'), source)
            await writeFile(
                join(directory, 'index.html.br'),
                brotliCompressSync(source, {
                    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
                })
            )
            const app = await createWebAssets(directory)

            const response = await app.handle(
                new Request('http://localhost/dashboard', {
                    headers: { 'accept-encoding': 'br' },
                })
            )
            expect(response.status).toBe(200)
            expect(response.headers.get('content-encoding')).toBe('br')
            expect(response.headers.get('cache-control')).toBe('no-store')
            expect(response.headers.get('content-security-policy')).toBe(
                "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; connect-src 'self'"
            )
            expect(response.headers.get('vary')).toContain('Accept-Encoding')
            expect(brotliDecompressSync(Buffer.from(await response.arrayBuffer())).toString()).toBe(
                source
            )
        })
    })

    it('serves emoji picker datasets compressed', async () => {
        await withAssetFixture(async directory => {
            const source = JSON.stringify({ fixture: 'x'.repeat(4096) })
            await mkdir(join(directory, 'emoji-data/17.0.0/en'), { recursive: true })
            await writeFile(join(directory, 'emoji-data/17.0.0/en/data.json'), source)
            await writeFile(
                join(directory, 'emoji-data/17.0.0/en/data.json.gz'),
                gzipSync(source, { level: 9 })
            )
            const app = await createWebAssets(directory)

            const response = await app.handle(
                new Request('http://localhost/emoji-data/17.0.0/en/data.json', {
                    headers: { 'accept-encoding': 'gzip' },
                })
            )
            expect(response.status).toBe(200)
            expect(response.headers.get('content-encoding')).toBe('gzip')
            expect(gunzipSync(Buffer.from(await response.arrayBuffer())).toString()).toBe(source)
        })
    })

    it('matches GET headers on HEAD for a compressed asset', async () => {
        await withAssetFixture(async directory => {
            const source = 'console.log("fixture")\n'.repeat(200)
            await writeFile(join(directory, 'assets/app.js'), source)
            await writeFile(join(directory, 'assets/app.js.gz'), gzipSync(source, { level: 9 }))
            const app = new Elysia()
                .use(createHttpPolicy(async (request): Promise<Response> => app.handle(request)))
                .use(await createWebAssets(directory))

            const get = await app.handle(
                new Request('http://localhost/assets/app.js', {
                    headers: { 'accept-encoding': 'gzip' },
                })
            )
            const head = await app.handle(
                new Request('http://localhost/assets/app.js', {
                    method: 'HEAD',
                    headers: { 'accept-encoding': 'gzip' },
                })
            )
            expect(head.status).toBe(get.status)
            for (const name of [
                'content-type',
                'content-encoding',
                'content-length',
                'etag',
                'cache-control',
                'vary',
            ]) {
                expect(head.headers.get(name)).toBe(get.headers.get(name))
            }
            expect(await head.text()).toBe('')
        })
    })

    // Regression for #621: the compiled binary freezes the route table at
    // build time, so the registered routes must not depend on which files a
    // directory scan finds. One wildcard route resolves every asset from
    // disk, whatever its name, count, or listing order.
    it('registers one wildcard asset route and resolves files added after startup', async () => {
        await withAssetFixture(async directory => {
            await writeFile(join(directory, 'assets/lazy-one.js'), 'console.log("one")')
            await writeFile(join(directory, 'assets/lazy-two.js'), 'console.log("two")')
            const app = await createWebAssets(directory)

            const assetRoutes = app.routes.filter(route => route.path.startsWith('/assets'))
            expect(assetRoutes.map(route => route.path)).toEqual(['/assets/*'])

            await writeFile(join(directory, 'assets/late-chunk.js'), 'console.log("late")')
            const late = await app.handle(new Request('http://localhost/assets/late-chunk.js'))
            expect(late.status).toBe(200)
            expect(await late.text()).toBe('console.log("late")')
        })
    })

    it('serves every asset file when the build has more files than the old static route cap', async () => {
        await withAssetFixture(async directory => {
            const names: string[] = []
            // Write in reverse order so listing order cannot match creation order.
            for (let index = 1099; index >= 0; index -= 1) {
                const name = `chunk-${index}.js`
                names.push(name)
                await writeFile(join(directory, 'assets', name), `console.log("${name}")`)
            }
            const app = await createWebAssets(directory)

            const failures: string[] = []
            for (const name of names) {
                const response = await app.handle(new Request(`http://localhost/assets/${name}`))
                if (response.status !== 200 || (await response.text()) !== `console.log("${name}")`)
                    failures.push(`${name}: ${response.status}`)
            }
            expect(failures).toEqual([])
        })
    }, 30_000)

    it('refuses traversal and hidden segments instead of serving files outside the assets', async () => {
        await withAssetFixture(async directory => {
            await writeFile(join(directory, '.env'), 'SECRET=fixture')
            await writeFile(join(directory, 'assets/.hidden.js'), 'console.log("hidden")')
            const app = await createWebAssets(directory)

            for (const path of [
                `/assets/${encodeURIComponent('../index.html')}`,
                `/assets/${encodeURIComponent('..\\index.html')}`,
                '/assets/.hidden.js',
                '/.env',
                `/${encodeURIComponent('../.env')}`,
            ]) {
                const response = await app.handle(new Request(`http://localhost${path}`))
                expect(response.status, path).toBe(404)
                const body = await response.text()
                expect(body, path).not.toContain('SECRET')
                expect(body, path).not.toContain('hidden')
            }
        })
    })

    it('leaves small assets without siblings uncompressed but varied', async () => {
        await withAssetFixture(async directory => {
            const app = await createWebAssets(directory)
            const response = await app.handle(
                new Request('http://localhost/assets/app.js', {
                    headers: { 'accept-encoding': 'br, gzip' },
                })
            )
            expect(response.status).toBe(200)
            expect(response.headers.get('content-encoding')).toBeNull()
            expect(response.headers.get('vary')).toContain('Accept-Encoding')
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
