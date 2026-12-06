// cspell:ignore nolisten NEWUSER
import { execFile, spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const runExecFile = promisify(execFile)
const archiveLimit = 200 * 1024 * 1024
const defaultIdleMs = 5 * 60_000
const maxSlots = 4
const maxStartupStderrBytes = 8192

export class ChromiumSandboxError extends Error {
    constructor(message) {
        super(message)
        this.name = 'ChromiumSandboxError'
        this.code = 'SANDBOX_UNAVAILABLE'
    }
}

export function isUnsandboxedAllowed(env = process.env) {
    return env.POSTDOT_BROWSER_ALLOW_UNSANDBOXED === 'true'
}

export function isSandboxFailureMessage(stderr) {
    if (!stderr) return false
    return /Failed to move to new namespace|No usable sandbox|SUID sandbox helper|CLONE_NEWUSER|Operation not permitted/i.test(
        stderr
    )
}

export function buildChromiumArgs(directory, slot, { allowUnsandboxed = false } = {}) {
    return [
        '-a',
        '-n',
        String(100 + slot),
        '-s',
        '-screen 0 1366x900x24 -nolisten tcp',
        '/usr/bin/chromium',
        ...(allowUnsandboxed ? ['--no-sandbox'] : []),
        '--no-first-run',
        '--disable-quic',
        '--disable-background-networking',
        '--proxy-server=http://127.0.0.1:3128',
        '--proxy-bypass-list=<-loopback>',
        '--remote-debugging-port=0',
        '--window-size=1280,800',
        `--user-data-dir=${directory}/data`,
        'about:blank',
    ]
}

export async function createPageTracker(context) {
    const pages = []
    let current

    function attach(page) {
        if (!pages.includes(page)) {
            pages.push(page)
            page.once('close', () => {
                const index = pages.indexOf(page)
                if (index !== -1) pages.splice(index, 1)
                if (current === page) {
                    current = undefined
                    for (let i = pages.length - 1; i >= 0; i--) {
                        if (!pages[i].isClosed()) {
                            current = pages[i]
                            void current.bringToFront?.().catch(() => {})
                            break
                        }
                    }
                }
            })
        }
        if (!page.isClosed()) {
            current = page
            void page.bringToFront?.().catch(() => {})
        }
    }

    for (const existing of context.pages()) {
        attach(existing)
    }
    if (!current) {
        attach(await context.newPage())
    }

    context.on('page', newPage => {
        attach(newPage)
    })

    return {
        get current() {
            return current
        },
        async getPage() {
            if (current && !current.isClosed()) return current
            for (let i = pages.length - 1; i >= 0; i--) {
                if (!pages[i].isClosed()) {
                    current = pages[i]
                    void current.bringToFront?.().catch(() => {})
                    return current
                }
            }
            const openPages = context.pages().filter(page => !page.isClosed())
            if (openPages.length > 0) {
                attach(openPages.at(-1))
                return current
            }
            const created = await context.newPage()
            attach(created)
            return created
        },
    }
}

export async function openProfile(id, key, slot, { onExit } = {}) {
    const directory = await mkdtemp('/run/chromium/profile-')
    const archive = `/profiles/${id}.aes`
    let child
    let exit
    let browser
    const associatedData = Buffer.from(id)
    try {
        await mkdir(`${directory}/data`, { mode: 0o700 })
        const encrypted = await readFile(archive).catch(error => {
            if (error.code !== 'ENOENT') throw error
        })
        if (encrypted) {
            const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12))
            decipher.setAAD(associatedData)
            decipher.setAuthTag(encrypted.subarray(12, 28))
            const restored = Buffer.concat([
                decipher.update(encrypted.subarray(28)),
                decipher.final(),
            ])
            await writeFile(`${directory}/restore.tar.gz`, restored, { mode: 0o600 })
            await runExecFile('tar', [
                '-xzf',
                `${directory}/restore.tar.gz`,
                '--no-same-owner',
                '-C',
                `${directory}/data`,
            ])
            await rm(`${directory}/restore.tar.gz`)
        }
        const allowUnsandboxed = isUnsandboxedAllowed()
        const env = {
            HOME: directory,
            PATH: '/usr/bin:/bin',
        }
        child = spawn('/usr/bin/xvfb-run', buildChromiumArgs(directory, slot, { allowUnsandboxed }), {
            env,
            detached: true,
            stdio: ['ignore', 'ignore', 'pipe'],
        })
        let startupStderr = ''
        let capturingStderr = true
        child.stderr?.on('data', chunk => {
            if (!capturingStderr || startupStderr.length >= maxStartupStderrBytes) return
            startupStderr += chunk.toString('utf8').slice(0, maxStartupStderrBytes - startupStderr.length)
        })
        exit = once(child, 'exit')
        // Prevent a spawn error from becoming an unhandled rejection during startup.
        exit.catch(() => {})
        let port
        for (let attempt = 0; attempt < 100; attempt++) {
            if (child.exitCode !== null || !child.pid) {
                const detail = startupStderr.trim()
                if (!allowUnsandboxed && isSandboxFailureMessage(detail)) {
                    throw new ChromiumSandboxError(
                        `Chromium's user-namespace sandbox failed to start (${detail}). Install containers/postdot-browser/apparmor-profile on Ubuntu 24.04+ or explicitly opt out with POSTDOT_BROWSER_ALLOW_UNSANDBOXED=true.`
                    )
                }
                throw new Error(
                    detail
                        ? `Chromium exited with code ${child.exitCode}: ${detail}`
                        : `Chromium exited with code ${child.exitCode}`
                )
            }
            const endpoint = await readFile(`${directory}/data/DevToolsActivePort`, 'utf8').catch(
                () => ''
            )
            port = endpoint.split('\n')[0]
            if (port) break
            await delay(50)
        }
        capturingStderr = false
        if (!port) {
            const detail = startupStderr.trim()
            if (!allowUnsandboxed && isSandboxFailureMessage(detail)) {
                throw new ChromiumSandboxError(
                    `Chromium's user-namespace sandbox failed to start (${detail}). Install containers/postdot-browser/apparmor-profile on Ubuntu 24.04+ or explicitly opt out with POSTDOT_BROWSER_ALLOW_UNSANDBOXED=true.`
                )
            }
            throw new Error(detail ? `Chromium did not start: ${detail}` : 'Chromium did not start')
        }
        const { chromium } = await import('playwright-core')
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
        try {
            const cdp = await browser.newBrowserCDPSession()
            await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {})
            await cdp.detach().catch(() => {})
        } catch {
            // Continue if the browser does not expose Browser.setDownloadBehavior.
        }
        const context = browser.contexts()[0]
        context.setDefaultTimeout(7500)
        const tracker = await createPageTracker(context)

        let closed = false
        let alive = true
        const markDead = () => {
            if (!alive) return
            alive = false
            if (!closed) onExit?.()
        }
        child.once('exit', markDead)
        browser.on('disconnected', markDead)

        return {
            get page() {
                return tracker.current
            },
            getPage: () => tracker.getPage(),
            slot,
            takenUntil: 0,
            lastUsed: Date.now(),
            isAlive() {
                return (
                    alive &&
                    !closed &&
                    child.exitCode === null &&
                    child.signalCode === null &&
                    browser.isConnected()
                )
            },
            async close({ save = true } = {}) {
                if (closed) return
                const shouldSave = save && alive
                closed = true
                try {
                    if (
                        browser.isConnected() &&
                        child.exitCode === null &&
                        child.signalCode === null
                    ) {
                        try {
                            const session = await browser.newBrowserCDPSession()
                            await session.send('Browser.close').catch(() => {})
                        } catch {
                            // Browser disconnected before CDP close completed.
                        }
                        await Promise.race([exit, delay(5000, undefined, { ref: false })])
                    }
                    if (child.pid && child.exitCode === null && child.signalCode === null) {
                        try {
                            globalThis.process.kill(-child.pid, 'SIGKILL')
                        } catch {
                            // Process group already exited.
                        }
                        await exit.catch(() => {})
                    }
                    if (shouldSave) {
                        const { stdout } = await runExecFile(
                            'tar',
                            [
                                '-czf',
                                '-',
                                '--exclude=Singleton*',
                                '--exclude=DevToolsActivePort',
                                '--exclude=Cache',
                                '--exclude=Code Cache',
                                '--exclude=GPUCache',
                                '-C',
                                `${directory}/data`,
                                '.',
                            ],
                            { encoding: 'buffer', maxBuffer: archiveLimit }
                        )
                        const nonce = randomBytes(12)
                        const cipher = createCipheriv('aes-256-gcm', key, nonce)
                        cipher.setAAD(associatedData)
                        const ciphertext = Buffer.concat([cipher.update(stdout), cipher.final()])
                        await writeFile(
                            `${archive}.tmp`,
                            Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]),
                            { mode: 0o600 }
                        )
                        await rename(`${archive}.tmp`, archive)
                    }
                } finally {
                    await rm(directory, { recursive: true, force: true }).catch(() => {})
                }
            },
        }
    } catch (error) {
        if (child?.pid && child.exitCode === null && child.signalCode === null) {
            try {
                globalThis.process.kill(-child.pid, 'SIGKILL')
            } catch {
                // Process group already exited.
            }
            await exit.catch(() => {})
        }
        await rm(directory, { recursive: true, force: true }).catch(() => {})
        throw error
    }
}

export function createProfiles(options = {}) {
    const open = options.openProfile ?? openProfile
    const now = options.now ?? Date.now
    const idleMs = options.idleMs ?? defaultIdleMs
    const active = new Map()
    const operations = new Map()
    const allocated = new Set()

    function enqueue(id, action) {
        const pending = operations.get(id) ?? Promise.resolve()
        const next = pending.catch(() => {}).then(action)
        operations.set(id, next)
        return next.finally(() => {
            if (operations.get(id) === next) operations.delete(id)
        })
    }

    async function close(id, closeOptions = { save: true }) {
        const profile = active.get(id)
        if (!profile) return
        active.delete(id)
        try {
            await profile.close(closeOptions)
        } finally {
            allocated.delete(profile.slot)
        }
    }

    const sweep = setInterval(() => {
        for (const [id, profile] of active) {
            if (operations.has(id)) continue
            const dead = !profile.isAlive()
            if (!dead && now() - profile.lastUsed < idleMs) continue
            void enqueue(id, () => close(id, { save: !dead })).catch(() => {
                console.error('Browser profile could not be saved')
            })
        }
    }, 15_000).unref()

    let stopping = false
    return {
        run(id, key, action) {
            if (stopping) throw new Error('Browser worker is stopping')
            if (
                !operations.has(id) &&
                new Set([...operations.keys(), ...active.keys()]).size >= maxSlots &&
                !active.has(id)
            )
                throw new Error('Browser worker is full')
            return enqueue(id, async () => {
                let profile = active.get(id)
                if (profile && !profile.isAlive()) {
                    await close(id, { save: false }).catch(() => {})
                    profile = undefined
                }
                if (!profile) {
                    const slot = Array.from({ length: maxSlots }, (_, index) => index).find(
                        candidate => !allocated.has(candidate)
                    )
                    if (slot === undefined) throw new Error('Browser worker is full')
                    allocated.add(slot)
                    try {
                        let opened
                        opened = await open(id, key, slot, {
                            onExit() {
                                if (active.get(id) !== opened || operations.has(id)) return
                                void enqueue(id, () => {
                                    if (active.get(id) !== opened) return
                                    return close(id, { save: false })
                                }).catch(() => {})
                            },
                        })
                        profile = opened
                    } catch (error) {
                        allocated.delete(slot)
                        throw error
                    }
                    active.set(id, profile)
                }
                try {
                    const result = await action(profile)
                    profile.lastUsed = now()
                    return result
                } catch (error) {
                    if (!profile.isAlive()) {
                        await close(id, { save: false }).catch(() => {})
                    }
                    throw error
                }
            })
        },
        async stop() {
            stopping = true
            clearInterval(sweep)
            const ids = new Set([...operations.keys(), ...active.keys()])
            const results = await Promise.allSettled(
                [...ids].map(id => enqueue(id, () => close(id, { save: true })))
            )
            return results.every(result => result.status === 'fulfilled')
        },
    }
}
