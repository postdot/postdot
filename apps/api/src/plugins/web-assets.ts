import { stat } from 'node:fs/promises'
import { join } from 'node:path'

import { staticPlugin } from '@elysia/static'
import { parseErrorReportingDsn } from '@postdot/browser-errors/dsn'
import type { InstallationErrorReportingStore } from '@postdot/db'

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

    const app = hashedAssets === undefined ? assets : hashedAssets.use(assets)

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

function isServerPath(path: string) {
    // Consent and device pages are Studio routes under the OAuth prefix; the
    // API routes registered ahead of this fallback still win for their paths.
    if (path === '/oauth/consent' || path === '/oauth/device') return false
    return serverPathPrefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`))
}
