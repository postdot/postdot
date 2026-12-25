import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompress, constants, gzip } from 'node:zlib'

import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, normalizePath, type Plugin } from 'vite'

import { readStudioBuildIdentity, type ReleaseIdentity } from './src/lib/release-identity'

function translationCatalog(): Plugin {
    const webRoot = normalizePath(fileURLToPath(new URL('./', import.meta.url)))
    const messages = join(webRoot, 'messages')
    const project = join(webRoot, 'project.inlang')
    const compiler = fileURLToPath(new URL('../../scripts/i18n-compile.ts', import.meta.url))
    const stampPath = join(webRoot, '.i18n/catalog.json')
    const generatedRoot = join(webRoot, 'src')

    function listFiles(directory: string): string[] {
        return readdirSync(directory, { recursive: true, withFileTypes: true })
            .filter(entry => entry.isFile())
            .map(entry => join(entry.parentPath, entry.name))
    }

    /** Content fingerprint matching scripts/i18n-compile.ts so stale timestamps cannot fool it. */
    function catalogDigest(): string {
        const rootDirectory = resolve(webRoot, '../..')
        const inputs = [
            compiler,
            fileURLToPath(new URL('../../scripts/i18n-split-locales.ts', import.meta.url)),
            join(rootDirectory, 'bun.lock'),
            ...listFiles(messages),
            join(project, 'settings.json'),
            ...readdirSync(project)
                .filter(name => name.startsWith('paraglide.config.'))
                .map(name => join(project, name)),
        ]
        const hash = createHash('sha256')
        for (const path of inputs.sort()) {
            const contents = readFileSync(path)
            hash.update(JSON.stringify([relative(rootDirectory, path), contents.length]))
            hash.update(contents)
        }
        return hash.digest('hex')
    }

    /**
     * The package scripts already run i18n:compile before dev/build, so buildStart only
     * spawns the compiler when that run did not happen (clean checkout, a direct `vite`
     * call) or when the input content digest differs from the stamp. watchChange below
     * still recompiles on every message edit in dev.
     */
    function compiledCatalogIsFresh(): boolean {
        try {
            if (!existsSync(stampPath)) return false
            const stamp = JSON.parse(readFileSync(stampPath, 'utf8')) as {
                digest?: unknown
                files?: unknown
            }
            if (
                typeof stamp.digest !== 'string' ||
                !Array.isArray(stamp.files) ||
                stamp.files.length === 0
            ) {
                return false
            }
            return (
                stamp.digest === catalogDigest() &&
                stamp.files.every(
                    file => typeof file === 'string' && existsSync(join(generatedRoot, file))
                )
            )
        } catch {
            return false
        }
    }

    function compile() {
        return new Promise<void>((resolve, reject) => {
            const child = spawn('bun', [compiler], { stdio: 'inherit' })
            child.once('error', reject)
            child.once('close', (code, signal) => {
                if (code === 0) resolve()
                else reject(new Error(`Translation catalog compile failed (${signal ?? code})`))
            })
        })
    }

    return {
        name: 'postdot-i18n-catalog',
        enforce: 'pre',
        async buildStart() {
            this.addWatchFile(messages)
            this.addWatchFile(project)
            if (!compiledCatalogIsFresh()) await compile()
        },
        async watchChange(path) {
            if (
                path.startsWith(messages) ||
                path === project + 'settings.json' ||
                path.startsWith(project + 'paraglide.config.')
            ) {
                await compile()
            }
        },
    }
}

export default defineConfig(({ mode }) => {
    const environment = loadEnv(mode, process.cwd(), '')
    const apiOrigin = parseApiOrigin(environment.POSTDOT_API_ORIGIN)
    const allowedHost = parseAllowedHost(environment.POSTDOT_VITE_ALLOWED_HOST)
    const studioRelease = readStudioBuildIdentity(environment)

    return {
        define: { __POSTDOT_STUDIO_RELEASE__: JSON.stringify(studioRelease) },
        // Browser tests use development routes but repeatedly reload a fixed catalog.
        // Bundle its re-exports once, including shared locale state to avoid duplicates.
        ...(process.env.NODE_ENV === 'test'
            ? {
                  optimizeDeps: {
                      force: true,
                      include: [
                          '@/paraglide/messages.js',
                          '@/paraglide/runtime.js',
                          '@/lib/i18n-store.js',
                      ],
                  },
              }
            : {}),
        build: {
            manifest: true,
            rolldownOptions: {
                output: {
                    // Route loaders load the authenticated client on demand, which splits
                    // modules shared with the entry into many small chunks. One initial
                    // chunk keeps startup code in a single gzip stream (the anonymous
                    // budget sums per-file gzip) without pulling on-demand code into it.
                    codeSplitting: {
                        groups: [{ name: 'initial', tags: ['$initial'] }],
                    },
                },
            },
        },
        plugins: [
            studioBuildMetadata(studioRelease),
            tanstackRouter({
                target: 'react',
                autoCodeSplitting: true,
            }),
            translationCatalog(),
            emojiDataAssets(),
            react(),
            tailwindcss(),
            precompressAssets(),
        ],
        resolve: {
            alias: {
                '@': fileURLToPath(new URL('./src', import.meta.url)),
            },
        },
        server: {
            ...(allowedHost === undefined ? {} : { allowedHosts: [allowedHost] }),
            port: 5173,
            watch: { ignored: ['**/.i18n/**'] },
            proxy: {
                '/api': apiOrigin,
                // A review link is a page the API renders without Studio, so the
                // dev origin shows it exactly as an installation does.
                '/review': apiOrigin,
                // A share link is the same kind of page: calendar and report
                // pages the API renders without Studio.
                '/share': apiOrigin,
                // The public page of links of a project. A pattern, so that /login stays Studio's.
                '^/l/': apiOrigin,
                // The page behind a connection link, for people without an account here.
                '/connect': apiOrigin,
                '/oauth': {
                    target: apiOrigin,
                    // Studio consent pages share the prefix with API endpoints.
                    bypass: request =>
                        request.url === '/oauth/consent' ||
                        request.url?.startsWith('/oauth/consent?') ||
                        request.url === '/oauth/device' ||
                        request.url?.startsWith('/oauth/device?')
                            ? request.url
                            : undefined,
                },
                '/.well-known': apiOrigin,
            },
        },
    }
})

const precompressMinimumBytes = 1024
const precompressPattern = /\.(?:js|css|json|svg|html|txt|xml)$/

/**
 * Emit `.br` (Brotli quality 11) and `.gz` (gzip level 9) siblings for every
 * compressible build file of at least 1 KiB, emoji picker datasets included.
 * This runs in writeBundle on the files as written: Vite still rewrites chunk
 * code (the preload helper) after generateBundle, so only the written bytes
 * are safe to compress. The integrated server serves the sibling matching
 * the client's Accept-Encoding instead of compressing on every request.
 */
function precompressAssets(): Plugin {
    let outDir = ''

    return {
        name: 'postdot-precompress-assets',
        configResolved(config) {
            outDir = config.build.outDir
        },
        async writeBundle(options, bundle) {
            const directory = options.dir ?? outDir
            const targets = Object.values(bundle).filter(
                entry =>
                    precompressPattern.test(entry.fileName) &&
                    entry.fileName !== 'precompress-manifest.json'
            )

            const queue = [...targets]
            const workers = Array.from({ length: Math.min(8, queue.length) }, async () => {
                for (let entry = queue.shift(); entry !== undefined; entry = queue.shift()) {
                    const source = await readFile(join(directory, entry.fileName))
                    if (source.byteLength < precompressMinimumBytes) continue
                    const [brotli, gzipped] = await Promise.all([
                        new Promise<Buffer>((resolvePromise, rejectPromise) => {
                            brotliCompress(
                                source,
                                { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } },
                                (error, result) =>
                                    error ? rejectPromise(error) : resolvePromise(result)
                            )
                        }),
                        new Promise<Buffer>((resolvePromise, rejectPromise) => {
                            gzip(source, { level: 9 }, (error, result) =>
                                error ? rejectPromise(error) : resolvePromise(result)
                            )
                        }),
                    ])
                    await writeFile(join(directory, `${entry.fileName}.br`), brotli)
                    await writeFile(join(directory, `${entry.fileName}.gz`), gzipped)
                }
            })
            await Promise.all(workers)
        },
    }
}

function studioBuildMetadata(identity: ReleaseIdentity): Plugin {
    return {
        name: 'postdot-studio-build-identity',
        generateBundle() {
            this.emitFile({
                type: 'asset',
                fileName: 'studio-build.json',
                source: JSON.stringify(identity),
            })
        },
    }
}

function parseApiOrigin(value: string | undefined): string {
    const rawValue = value ?? 'http://localhost:3000'
    let url: URL

    try {
        url = new URL(rawValue)
    } catch {
        throw new Error('POSTDOT_API_ORIGIN must be an absolute HTTP or HTTPS origin')
    }

    if (
        (url.protocol !== 'http:' && url.protocol !== 'https:') ||
        url.pathname !== '/' ||
        url.search !== '' ||
        url.hash !== ''
    ) {
        throw new Error('POSTDOT_API_ORIGIN must be an absolute HTTP or HTTPS origin')
    }

    return url.origin
}

function parseAllowedHost(value: string | undefined): string | undefined {
    const host = value?.trim()
    if (host === undefined || host === '') return undefined
    if (host.includes('/') || host.includes(':') || host.includes(' ')) {
        throw new Error('POSTDOT_VITE_ALLOWED_HOST must be a hostname without a scheme or port')
    }
    return host
}

/** Serve the picker datasets locally in both development and production. */
function emojiDataAssets(): Plugin {
    const assets = new Map<string, Buffer>()
    for (const locale of [
        'en',
        'fr',
        'es',
        'de',
        'it',
        'pt',
        'nl',
        'pl',
        'ja',
        'zh',
        'ko',
        'ru',
        'vi',
        'th',
        'hi',
    ]) {
        for (const name of ['data', 'messages']) {
            assets.set(
                `emoji-data/17.0.0/${locale}/${name}.json`,
                readFileSync(
                    fileURLToPath(import.meta.resolve(`emojibase-data/${locale}/${name}.json`))
                )
            )
        }
    }
    assets.set(
        'emoji-data/17.0.0/LICENSE',
        readFileSync(fileURLToPath(import.meta.resolve('emojibase-data/LICENSE')))
    )
    return {
        name: 'postdot-emoji-data',
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                const source = assets.get((request.url ?? '').split('?')[0]!.slice(1))
                if (source === undefined) return next()
                response.setHeader('Content-Type', 'application/json; charset=utf-8')
                response.end(request.method === 'HEAD' ? undefined : source)
            })
        },
        generateBundle() {
            for (const [fileName, source] of assets)
                this.emitFile({ type: 'asset', fileName, source })
        },
    }
}
