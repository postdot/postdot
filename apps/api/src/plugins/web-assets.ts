import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

import { staticPlugin } from '@elysia/static'
import { parseErrorReportingDsn } from '@postdot/browser-errors/dsn'
import type { InstallationErrorReportingStore } from '@postdot/db'
import { Elysia } from 'elysia'

const serverPathPrefixes = ['/api', '/oauth', '/openapi', '/health', '/ready', '/.well-known']

export async function createWebAssets(
    directory: string,
    errorReporting?: InstallationErrorReportingStore
) {
    const index = Bun.file(join(directory, 'index.html'))

    if (!(await index.exists())) {
        throw new Error(`Web assets are missing an index.html file: ${index.name}`)
    }

    // Build output under assets/ is content hashed, so a year of caching is safe there.
    // Files outside it (studio-build.json, the favicon) keep plain revalidation. The static
    // plugin scans its directory when created, so mount it only when the directory exists.
    const hashedAssetsDirectory = join(directory, 'assets')
    const hashedAssets =
        (await stat(hashedAssetsDirectory).catch(() => undefined))?.isDirectory() === true
            ? await staticPlugin({
                  alwaysStatic: true,
                  assets: hashedAssetsDirectory,
                  directive: 'immutable',
                  indexHTML: false,
                  maxAge: 31_536_000,
                  prefix: '/assets',
              })
            : undefined
    const assets = await staticPlugin({
        alwaysStatic: true,
        assets: directory,
        indexHTML: false,
        ignorePatterns: [
            '.DS_Store',
            '.git',
            '.env',
            /^[/\\]index\.html$/,
            /^[/\\]assets([/\\]|$)/,
        ],
        maxAge: 0,
        prefix: '',
    })

    const serveIndex = async () => {
        const settings = await errorReporting?.read().catch(() => undefined)
        const target =
            settings?.enabled && settings.dsn !== null ? parseErrorReportingDsn(settings.dsn) : null
        return new Response(index, {
            headers: {
                'cache-control': 'no-store',
                'x-frame-options': 'DENY',
                // Studio never frames itself and never submits a form off this origin. The
                // error-reporting origin joins connect-src only while reporting is on (#216).
                'content-security-policy':
                    `frame-ancestors 'none'; base-uri 'self'; form-action 'self'; ` +
                    `connect-src 'self'${target ? ` ${target.origin}` : ''}`,
            },
        })
    }

    // The static plugin sends files uncompressed, so a first Studio load pays
    // full size on the wire (the entry chunk alone is 515 KiB raw against
    // 155 KiB gzip). Gzip compressible responses here, inside the Studio
    // serving instance only, and keep the hashed variants for the process
    // lifetime: content-hashed names never change under a running server.
    const compressedAssets = new Map<string, Buffer>()
    const app = new Elysia().mapResponse('plugin', async context =>
        compressStudioResponse(context, compressedAssets)
    )
    if (hashedAssets !== undefined) app.use(hashedAssets)
    app.use(assets)

    return app
        .get('/', serveIndex)
        .get('/index.html', serveIndex)
        .get('/*', ({ path }) => {
            if (isServerPath(path) || path.includes('.')) {
                return new Response('Not Found', { status: 404 })
            }

            return serveIndex()
        })
}

const gzipMinimumBytes = 1024
const maxCachedCompressedAssets = 1024

interface StudioResponseContext {
    readonly request: Request
    readonly responseValue: unknown
    readonly set: {
        status?: unknown
        headers: Record<string, unknown>
    }
}

async function compressStudioResponse(
    context: StudioResponseContext,
    compressedAssets: Map<string, Buffer>
): Promise<Response | undefined> {
    const { request, responseValue, set } = context
    if (request.method !== 'GET' || request.headers.has('range')) return undefined
    if (!/\bgzip\b/i.test(request.headers.get('accept-encoding') ?? '')) return undefined
    if (set.status !== undefined && set.status !== 200) return undefined

    // Static files arrive as a Blob (the Bun file), documents as a Response.
    // Anything else (errors, streamed values) passes through untouched.
    const headers = new Headers()
    let status = 200
    let body: Buffer
    if (responseValue instanceof Response) {
        status = responseValue.status
        if (status !== 200 || responseValue.headers.has('content-encoding')) return undefined
        headers.append('content-type', responseValue.headers.get('content-type') ?? '')
        body = Buffer.from(await responseValue.clone().arrayBuffer())
    } else if (responseValue instanceof Blob) {
        if (responseValue.type !== '') headers.append('content-type', responseValue.type)
        body = Buffer.from(await responseValue.arrayBuffer())
    } else {
        return undefined
    }
    if (!isCompressibleType(headers.get('content-type') ?? '')) return undefined

    const path = new URL(request.url).pathname
    const cacheablePath = path.startsWith('/assets/')
    let compressed = cacheablePath ? compressedAssets.get(path) : undefined
    if (compressed === undefined) {
        if (body.byteLength < gzipMinimumBytes) return undefined
        compressed = gzipSync(body)
        if (compressed.byteLength >= body.byteLength) return undefined
        if (cacheablePath) {
            if (compressedAssets.size >= maxCachedCompressedAssets) compressedAssets.clear()
            compressedAssets.set(path, compressed)
        }
    }

    headers.delete('content-length')
    headers.set('content-encoding', 'gzip')
    const vary = headers.get('vary')
    if (vary === null) headers.set('vary', 'Accept-Encoding')
    else if (!vary.toLowerCase().includes('accept-encoding')) {
        headers.set('vary', `${vary}, Accept-Encoding`)
    }
    // Elysia applies set.headers after this hook; keep the validator honest
    // by marking the encoded variant instead of reusing the raw file tag.
    const etag = set.headers.etag
    if (typeof etag === 'string') {
        set.headers.etag = etag.endsWith('"') ? `${etag.slice(0, -1)}-gzip"` : `${etag}-gzip`
    }

    return new Response(Uint8Array.from(compressed), { status, headers })
}

function isCompressibleType(contentType: string): boolean {
    const mime = contentType.split(';', 1)[0]!.trim().toLowerCase()
    return (
        mime.startsWith('text/') ||
        mime === 'application/javascript' ||
        mime === 'application/json' ||
        mime === 'image/svg+xml' ||
        mime.endsWith('+json')
    )
}

function isServerPath(path: string) {
    // Consent and device pages are Studio routes under the OAuth prefix; the
    // API routes registered ahead of this fallback still win for their paths.
    if (path === '/oauth/consent' || path === '/oauth/device') return false
    return serverPathPrefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`))
}
