import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'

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

    // The build emits Brotli and gzip siblings for compressible files (see
    // precompressAssets in apps/web/vite.config.ts). Serve the sibling the
    // client accepts, inside this Studio instance only, merging the plain
    // response headers instead of rebuilding them. Nothing is compressed
    // per request.
    const indexPath = join(directory, 'index.html')
    const etagCores = new Map<string, string>()
    const app = new Elysia().mapResponse('plugin', async context =>
        serveStudioVariant(context, indexPath, etagCores)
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

interface StudioResponseContext {
    readonly request: Request
    readonly responseValue: unknown
    readonly set: {
        status?: unknown
        headers: Record<string, unknown>
    }
}

type StudioEncoding = 'br' | 'gzip'

function acceptedEncodings(header: string | null): StudioEncoding[] {
    if (header === null) return []
    const explicit = new Map<string, number>()
    let starAccepted = false
    for (const part of header.split(',')) {
        const [tokenPart, ...params] = part.split(';')
        const token = tokenPart!.trim().toLowerCase()
        if (token === '') continue
        let quality = 1
        for (const param of params) {
            const [name, value] = param.split('=')
            if (name?.trim().toLowerCase() === 'q') quality = Number.parseFloat(value ?? '')
        }
        if (token === '*') starAccepted = quality > 0
        else explicit.set(token, quality)
    }
    const accepts = (encoding: StudioEncoding) =>
        explicit.has(encoding) ? explicit.get(encoding)! > 0 : starAccepted

    return (['br', 'gzip'] as const).filter(accepts)
}

function headerValues(headers: Headers, values: Record<string, unknown>): void {
    for (const [name, value] of Object.entries(values)) {
        if (value === undefined) continue
        headers.set(name, Array.isArray(value) ? value.join(', ') : String(value))
    }
}

function addVary(headers: Headers): void {
    const vary = headers.get('vary')
    if (vary === null) headers.set('vary', 'Accept-Encoding')
    else if (!vary.toLowerCase().includes('accept-encoding')) {
        headers.set('vary', `${vary}, Accept-Encoding`)
    }
}

async function etagCoreFor(path: string, cache: Map<string, string>): Promise<string> {
    const cached = cache.get(path)
    if (cached !== undefined) return cached
    const hasher = new Bun.CryptoHasher('sha256')
    hasher.update(await Bun.file(path).arrayBuffer())
    const core = hasher.digest('hex')
    cache.set(path, core)
    return core
}

function ifNoneMatchMatches(
    header: string | null,
    etag: string,
    rawEtag: string | undefined
): boolean {
    if (header === null) return false
    return header.split(',').some(candidate => {
        const token = candidate.trim()
        return (
            token === '*' ||
            token === etag ||
            token === `W/${etag}` ||
            (rawEtag !== undefined && token === rawEtag)
        )
    })
}

async function serveStudioVariant(
    context: StudioResponseContext,
    indexPath: string,
    etagCores: Map<string, string>
): Promise<Response | undefined> {
    const { request, responseValue, set } = context
    if (request.method !== 'GET' || request.headers.has('range')) return undefined

    const pathname = new URL(request.url).pathname
    const pathFor = async (): Promise<string> => {
        if (pathname === '/' || pathname === '/index.html') return indexPath
        const candidate = join(dirname(indexPath), pathname)
        return (await Bun.file(candidate).exists()) ? candidate : indexPath
    }

    // Static files arrive as a Blob (the Bun file), documents as a Response.
    // Anything else (errors, streamed values) passes through untouched.
    const headers = new Headers()
    let sourcePath: string
    if (responseValue instanceof Response) {
        for (const [name, value] of responseValue.headers) headers.append(name, value)
        // The static plugin also leaves its validator in set.headers; merge.
        for (const [name, value] of Object.entries(set.headers)) {
            if (value === undefined || headers.has(name)) continue
            headers.set(name, Array.isArray(value) ? value.join(', ') : String(value))
        }
        if (responseValue.status === 304) {
            // The plugin's own 304 carries no validator; issue ours so the
            // next revalidation can match it.
            if (!headers.has('etag')) {
                headers.set('etag', `"${await etagCoreFor(await pathFor(), etagCores)}"`)
            }
            addVary(headers)
            return new Response(null, { status: 304, headers })
        }
        if (responseValue.status !== 200) return undefined
        sourcePath = await pathFor()
    } else if (responseValue instanceof Blob) {
        const name = (responseValue as { readonly name?: unknown }).name
        if (typeof name !== 'string' || name === '') return undefined
        sourcePath = name
        headerValues(headers, set.headers)
        if (!headers.has('content-type') && responseValue.type !== '') {
            headers.set('content-type', responseValue.type)
        }
    } else {
        return undefined
    }

    const pluginEtag = headers.get('etag') ?? undefined
    headers.delete('content-length')
    headers.delete('content-encoding')

    let encoding: StudioEncoding | undefined
    let variantFile = Bun.file(sourcePath)
    for (const candidate of acceptedEncodings(request.headers.get('accept-encoding'))) {
        const sibling = Bun.file(`${sourcePath}.${candidate === 'br' ? 'br' : 'gz'}`)
        if (await sibling.exists()) {
            encoding = candidate
            variantFile = sibling
            break
        }
    }
    if (!(await variantFile.exists())) return undefined

    // One quoted validator per variant, derived from the raw bytes. The
    // plugin tag cannot be reused: it arrives unquoted and is dropped on
    // plugin-generated 304 responses.
    const core = await etagCoreFor(sourcePath, etagCores)
    const etag = encoding === undefined ? `"${core}"` : `"${core}-${encoding}"`
    headers.set('etag', etag)
    // Elysia applies set.headers after this hook, which would restore the
    // plugin tag over ours; mark the set value to match instead.
    if (typeof set.headers.etag === 'string') set.headers.etag = etag
    addVary(headers)

    if (ifNoneMatchMatches(request.headers.get('if-none-match'), etag, pluginEtag)) {
        headers.delete('content-length')
        headers.delete('content-encoding')
        return new Response(null, { status: 304, headers })
    }

    if (encoding !== undefined) headers.set('content-encoding', encoding)
    headers.set('content-length', String(variantFile.size))
    return new Response(variantFile, { status: 200, headers })
}

function isServerPath(path: string) {
    // Consent and device pages are Studio routes under the OAuth prefix; the
    // API routes registered ahead of this fallback still win for their paths.
    if (path === '/oauth/consent' || path === '/oauth/device') return false
    return serverPathPrefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`))
}
