// Build-smoke proof for the Bun 1.5 AOT compilation path (issue #572).
//
// Protects the observable contract that `bun run build:aot` produces a
// standalone binary which boots against a fresh database and serves the API
// (health, readiness, auth sign-up/sign-in, authenticated projects, OpenAPI)
// with clean shutdown. A regression makes it fail when the capture entry
// stops exporting a buildable app, the plugin stops freezing routes, or the
// compiled binary cannot run outside the workspace.
//
// The build captures from a web directory holding two asset files while the
// runtime directory holds 1100, written in reverse order. That drift is
// exactly issue #621: any route set derived from scanning the build
// directory (per-file static routes) leaves runtime-only chunks answering
// 500 from the stripped JIT compiler in the frozen binary.
//
// `build:aot` requires Bun >= 1.5.0, which CI and the package `engines`
// already pin; on older Bun this test returns early so local suites on
// Bun 1.4 stay green. Run it explicitly with the 1.5 binary to exercise it.

import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const binaryPath = join(
    appRoot,
    'dist-aot',
    process.platform === 'win32' ? 'postdot.exe' : 'postdot'
)
const migrationsDirectory = fileURLToPath(
    new URL('../../../packages/db/migrations', import.meta.url)
)

const [major = 0, minor = 0] = Bun.version.split('.').map(Number)
const supported = major > 1 || (major === 1 && minor >= 5)

async function freePort(): Promise<number> {
    return await new Promise<number>((resolve, reject) => {
        const probe = createServer()
        probe.once('error', reject)
        probe.listen(0, '127.0.0.1', () => {
            const address = probe.address()
            probe.close(() =>
                resolve(typeof address === 'object' && address !== null ? address.port : 0)
            )
        })
    })
}

function tail(text: string, lines = 30): string {
    return text.split('\n').slice(-lines).join('\n')
}

describe('build:aot compiled binary', () => {
    test('builds, boots, serves auth and projects, and shuts down cleanly', async () => {
        if (!supported) return

        const work = await mkdtemp(join(tmpdir(), 'postdot-aot-smoke-'))
        // Capture-time web directory: two assets, created in name order.
        const captureDir = join(work, 'capture-web')
        await mkdir(join(captureDir, 'assets'), { recursive: true })
        await writeFile(
            join(captureDir, 'index.html'),
            '<!doctype html><title>Postdot</title><div id="root"></div>'
        )
        await writeFile(join(captureDir, 'assets/capture-a.js'), 'console.log("capture-a")')
        await writeFile(join(captureDir, 'assets/capture-b.js'), 'console.log("capture-b")')

        const build = Bun.spawnSync([process.execPath, join(appRoot, 'scripts/build-aot.ts')], {
            cwd: appRoot,
            env: { ...process.env, POSTDOT_WEB_ASSETS_DIR: captureDir },
        })
        const buildOutput = `${build.stdout.toString()}\n${build.stderr.toString()}`
        expect(build.exitCode, tail(buildOutput)).toBe(0)

        // Runtime web directory: 1100 chunks the capture never saw, written
        // in reverse order so directory listing order cannot coincide.
        const webDir = join(work, 'web')
        await mkdir(join(webDir, 'assets'), { recursive: true })
        await writeFile(
            join(webDir, 'index.html'),
            '<!doctype html><title>Postdot</title><div id="root"></div>'
        )
        await writeFile(join(webDir, 'studio-build.json'), '{"version":"aot-smoke"}')
        const chunkNames: string[] = []
        for (let index = 1099; index >= 0; index -= 1) {
            const name = `chunk-${index}.js`
            chunkNames.push(name)
            await writeFile(join(webDir, 'assets', name), `console.log("${name}")`)
        }
        const port = await freePort()
        const origin = `http://localhost:${port}`
        const stdoutPath = join(work, 'stdout.log')
        const stderrPath = join(work, 'stderr.log')
        const server = Bun.spawn([binaryPath], {
            cwd: appRoot,
            stdout: Bun.file(stdoutPath),
            stderr: Bun.file(stderrPath),
            env: {
                ...process.env,
                NODE_ENV: 'production',
                PORT: String(port),
                DB_FILE_NAME: join(work, 'db.sqlite'),
                POSTDOT_MIGRATIONS_DIR: migrationsDirectory,
                POSTDOT_MEDIA_DIRECTORY: join(work, 'media'),
                BETTER_AUTH_SECRET: 'postdot-aot-smoke-secret-at-least-32-characters',
                POSTDOT_MEDIA_PUBLIC_URL_SECRET: 'postdot-aot-smoke-media-secret-at-least-32-chars',
                POSTDOT_PUBLISHER_ENCRYPTION_KEY: '09'.repeat(32),
                POSTDOT_WEB_ASSETS_DIR: webDir,
                POSTDOT_BOOTSTRAP_MODE: 'open',
            },
        })
        try {
            const base = `http://127.0.0.1:${port}`
            let exited = false
            void server.exited.then(() => {
                exited = true
            })
            const deadline = Date.now() + 60_000
            let healthy = false
            while (Date.now() < deadline && !exited) {
                try {
                    const response = await fetch(`${base}/health`)
                    if (response.ok) {
                        healthy = true
                        break
                    }
                } catch {
                    // Not listening yet; keep polling until the deadline.
                }
                await Bun.sleep(50)
            }
            const serverLog = `${await readFile(stdoutPath, 'utf8').catch(() => '')}\n${await readFile(stderrPath, 'utf8').catch(() => '')}`
            expect(healthy, tail(serverLog)).toBe(true)

            const ready = await fetch(`${base}/ready`)
            expect(ready.status).toBe(200)
            expect(await ready.json()).toMatchObject({ status: 'ready' })

            const unauthenticated = await fetch(`${base}/api/projects`)
            expect(unauthenticated.status).toBe(401)

            const credentials = {
                email: 'aot-smoke@postdot.local',
                password: 'correct-horse-battery-staple-1',
            }
            const signUp = await fetch(`${base}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin },
                body: JSON.stringify({ ...credentials, name: 'AOT Smoke' }),
            })
            expect(signUp.status).toBe(200)
            const cookie = signUp.headers
                .getSetCookie()
                .map(value => value.split(';')[0])
                .join('; ')
            expect(cookie.length).toBeGreaterThan(0)

            const projects = await fetch(`${base}/api/projects`, {
                headers: { cookie },
            })
            expect(projects.status).toBe(200)
            expect(await projects.json()).toMatchObject({ projects: [] })

            const signIn = await fetch(`${base}/api/auth/sign-in/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin },
                body: JSON.stringify(credentials),
            })
            expect(signIn.status).toBe(200)

            const openapi = await fetch(`${base}/openapi/json`)
            expect(openapi.status).toBe(200)

            // #621: every runtime chunk must serve from the frozen binary,
            // including chunks the capture-time directory never contained.
            const buildInfo = await fetch(`${base}/studio-build.json`)
            expect(buildInfo.status).toBe(200)
            const assetFailures: string[] = []
            for (const name of chunkNames) {
                const response = await fetch(`${base}/assets/${name}`)
                if (response.status !== 200 || (await response.text()) !== `console.log("${name}")`)
                    assetFailures.push(`${name}: ${response.status}`)
            }
            expect(assetFailures.slice(0, 10)).toEqual([])
        } finally {
            server.kill('SIGTERM')
            const exitCode = await Promise.race([
                server.exited,
                Bun.sleep(30_000).then(() => {
                    server.kill('SIGKILL')
                    return -1
                }),
            ])
            await rm(work, { recursive: true, force: true })
            await rm(join(appRoot, 'dist-aot'), { recursive: true, force: true })
            expect(exitCode).toBe(0)
        }
    }, 300_000)
})
