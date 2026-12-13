import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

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

    /** Inputs whose change makes the compiled catalog stale (mirrors scripts/i18n-compile.ts). */
    function catalogInputs(): string[] {
        return [
            compiler,
            fileURLToPath(new URL('../../scripts/i18n-split-locales.ts', import.meta.url)),
            join(webRoot, '../../bun.lock'),
            ...listFiles(messages),
            ...listFiles(project),
        ]
    }

    /**
     * The package scripts already run i18n:compile before dev/build, so buildStart only
     * spawns the compiler when that run did not happen (clean checkout, a direct `vite`
     * call) or when an input changed after the stamp was written. watchChange below still
     * recompiles on every message edit in dev.
     */
    function compiledCatalogIsFresh(): boolean {
        try {
            if (!existsSync(stampPath)) return false
            const stamp = JSON.parse(readFileSync(stampPath, 'utf8')) as { files?: unknown }
            if (!Array.isArray(stamp.files) || stamp.files.length === 0) return false
            const generated = stamp.files.every(
                file => typeof file === 'string' && existsSync(join(generatedRoot, file))
            )
            if (!generated) return false
            const stampTime = statSync(stampPath).mtimeMs
            return catalogInputs().every(file => statSync(file).mtimeMs < stampTime)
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
    for (const locale of ['en', 'fr', 'es', 'de', 'it']) {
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
