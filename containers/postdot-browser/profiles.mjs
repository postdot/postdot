// cspell:ignore nolisten
import { execFile, spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { chown, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

import { chromium } from 'playwright-core'

const tar = promisify(execFile)
const archiveLimit = 200 * 1024 * 1024
const idleMs = 5 * 60_000

export async function openProfile(id, key, uid) {
    const directory = await mkdtemp('/run/chromium/profile-')
    const archive = `/profiles/${id}.aes`
    let process
    let exit
    let browser
    const associatedData = Buffer.from(id)
    try {
        await mkdir(`${directory}/data`)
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
            await writeFile(`${directory}/restore.tar.gz`, restored)
            await tar('tar', ['-xzf', `${directory}/restore.tar.gz`, '-C', `${directory}/data`])
            await rm(`${directory}/restore.tar.gz`)
        }
        await chown(directory, uid, uid)
        await tar('chown', ['-hR', `${uid}:${uid}`, `${directory}/data`])
        const env = {
            HOME: directory,
            PATH: '/usr/bin:/bin',
        }
        process = spawn(
            '/usr/bin/xvfb-run',
            [
                '-a',
                '-n',
                String(100 + uid - 65000),
                '-s',
                '-screen 0 1366x900x24 -nolisten tcp',
                '/usr/bin/chromium',
                '--no-sandbox',
                '--no-first-run',
                '--disable-quic',
                '--disable-background-networking',
                '--proxy-server=http://127.0.0.1:3128',
                '--proxy-bypass-list=<-loopback>',
                '--remote-debugging-port=0',
                '--window-size=1280,800',
                `--user-data-dir=${directory}/data`,
                'about:blank',
            ],
            { uid, gid: uid, env, detached: true, stdio: 'ignore' }
        )
        exit = once(process, 'exit')
        // Prevent a spawn error from becoming an unhandled rejection during startup.
        exit.catch(() => {})
        let port
        for (let attempt = 0; attempt < 100; attempt++) {
            if (process.exitCode !== null || !process.pid) throw new Error('Chromium exited')
            const endpoint = await readFile(`${directory}/data/DevToolsActivePort`, 'utf8').catch(
                () => ''
            )
            port = endpoint.split('\n')[0]
            if (port) break
            await delay(50)
        }
        if (!port) throw new Error('Chromium did not start')
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
        const context = browser.contexts()[0]
        context.setDefaultTimeout(7500)
        // Keep a single visible page for Studio and the Assistant to share.
        const page = context.pages()[0] ?? (await context.newPage())
        let closed = false
        return {
            page,
            uid,
            takenUntil: 0,
            lastUsed: Date.now(),
            async close() {
                if (closed) return
                closed = true
                try {
                    const session = await browser.newBrowserCDPSession()
                    await session.send('Browser.close').catch(() => {})
                    await Promise.race([exit, delay(5000, undefined, { ref: false })])
                    if (process.exitCode === null && process.signalCode === null) {
                        globalThis.process.kill(-process.pid, 'SIGKILL')
                        await exit
                    }
                    const { stdout } = await tar(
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
                } finally {
                    await rm(directory, { recursive: true, force: true })
                }
            },
        }
    } catch (error) {
        if (process?.pid && process.exitCode === null && process.signalCode === null) {
            globalThis.process.kill(-process.pid, 'SIGKILL')
            await exit.catch(() => {})
        }
        await rm(directory, { recursive: true, force: true })
        throw error
    }
}

export function createProfiles() {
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
    async function close(id) {
        const profile = active.get(id)
        if (!profile) return
        active.delete(id)
        try {
            await profile.close()
        } finally {
            allocated.delete(profile.uid)
        }
    }
    const sweep = setInterval(() => {
        for (const [id, profile] of active) {
            if (operations.has(id) || Date.now() - profile.lastUsed < idleMs) continue
            void enqueue(id, () => close(id)).catch(() => {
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
                new Set([...operations.keys(), ...active.keys()]).size >= 4 &&
                !active.has(id)
            )
                throw new Error('Browser worker is full')
            return enqueue(id, async () => {
                let profile = active.get(id)
                if (!profile) {
                    const uid = [65000, 65001, 65002, 65003].find(
                        candidate => !allocated.has(candidate)
                    )
                    if (uid === undefined) throw new Error('Browser worker is full')
                    allocated.add(uid)
                    try {
                        profile = await openProfile(id, key, uid)
                    } catch (error) {
                        allocated.delete(uid)
                        throw error
                    }
                    active.set(id, profile)
                }
                try {
                    return await action(profile)
                } finally {
                    profile.lastUsed = Date.now()
                }
            })
        },
        async stop() {
            stopping = true
            clearInterval(sweep)
            const ids = new Set([...operations.keys(), ...active.keys()])
            const results = await Promise.allSettled(
                [...ids].map(id => enqueue(id, () => close(id)))
            )
            return results.every(result => result.status === 'fulfilled')
        },
    }
}
