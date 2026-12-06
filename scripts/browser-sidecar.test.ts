import { afterEach, describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { type Server as HttpServer } from 'node:http'
import {
    connect as netConnect,
    createServer as createNetServer,
    type AddressInfo,
    type Server as NetServer,
} from 'node:net'

import {
    buildChromiumArgs,
    ChromiumSandboxError,
    createPageTracker,
    createProfiles,
    isSandboxFailureMessage,
    isUnsandboxedAllowed,
} from '../containers/postdot-browser/profiles.mjs'
import {
    createProxy,
    isAllowedConnectPort,
    isPublicUnicastIpv4,
    parseBlockedOrigins,
} from '../containers/postdot-browser/proxy.mjs'
import { createBrowserServer, resolveBindHost } from '../containers/postdot-browser/server.mjs'

const closers: (() => Promise<void>)[] = []

afterEach(async () => {
    while (closers.length > 0) {
        const close = closers.pop()
        if (close) await close()
    }
})

async function listen(server: HttpServer | NetServer): Promise<number> {
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
            server.off('error', reject)
            resolve()
        })
    })
    closers.push(
        () =>
            new Promise<void>(resolve => {
                server.close(() => resolve())
            })
    )
    return (server.address() as AddressInfo).port
}

function sendConnect(proxyPort: number, target: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const socket = netConnect(proxyPort, '127.0.0.1', () => {
            socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`)
        })
        let buffer = ''
        socket.on('data', chunk => {
            buffer += chunk.toString('utf8')
            if (buffer.includes('\r\n\r\n')) {
                socket.destroy()
                resolve(buffer.split('\r\n')[0] ?? '')
            }
        })
        socket.on('end', () => resolve(buffer.split('\r\n')[0] ?? ''))
        socket.on('error', reject)
    })
}

function sendProxiedGet(proxyPort: number, url: string): Promise<number> {
    return new Promise((resolve, reject) => {
        const socket = netConnect(proxyPort, '127.0.0.1', () => {
            const parsed = new URL(url)
            socket.write(`GET ${url} HTTP/1.1\r\nHost: ${parsed.host}\r\nConnection: close\r\n\r\n`)
        })
        let buffer = ''
        socket.on('data', chunk => {
            buffer += chunk.toString('utf8')
            const end = buffer.indexOf('\r\n')
            if (end !== -1) {
                const statusLine = buffer.slice(0, end)
                const code = Number(statusLine.split(' ')[1])
                socket.destroy()
                resolve(code)
            }
        })
        socket.on('error', reject)
    })
}

describe('postdot-browser proxy hardening', () => {
    test('allows CONNECT only on ports 80 and 443', async () => {
        expect(isAllowedConnectPort(80)).toBe(true)
        expect(isAllowedConnectPort(443)).toBe(true)
        for (const port of [22, 25, 53, 81, 3000, 3128, 6379, 8080, 8443]) {
            expect(isAllowedConnectPort(port)).toBe(false)
        }

        const upstream = createNetServer(socket => {
            socket.end()
        })
        const upstreamPort = await listen(upstream)
        const proxy = createProxy({
            lookup: async () => [{ address: '93.184.216.34', family: 4 }],
            connect: (_options: unknown, callback: () => void) =>
                netConnect({ host: '127.0.0.1', port: upstreamPort }, callback),
            blockedOrigins: '',
        })
        const proxyPort = await listen(proxy)

        expect(await sendConnect(proxyPort, 'example.com:443')).toBe(
            'HTTP/1.1 200 Connection Established'
        )
        expect(await sendConnect(proxyPort, 'example.com:80')).toBe(
            'HTTP/1.1 200 Connection Established'
        )
        for (const port of [22, 25, 3000, 8080, 6379]) {
            expect(await sendConnect(proxyPort, `example.com:${port}`)).toBe(
                'HTTP/1.1 403 Forbidden'
            )
        }
    })

    test('blocks private ranges, cloud metadata, and configured installation origins', async () => {
        expect(isPublicUnicastIpv4('93.184.216.34')).toBe(true)
        for (const blocked of [
            '127.0.0.1',
            '10.0.0.1',
            '100.64.0.1',
            '168.63.129.16',
            '169.254.169.254',
            '172.16.0.1',
            '192.168.1.1',
            '::1',
            '::ffff:127.0.0.1',
            '::ffff:168.63.129.16',
        ]) {
            expect(isPublicUnicastIpv4(blocked)).toBe(false)
        }

        const hosts = parseBlockedOrigins(
            'https://Postdot.Example.com, http://studio.example.com:8443/'
        )
        expect(hosts.has('postdot.example.com')).toBe(true)
        expect(hosts.has('studio.example.com')).toBe(true)

        const upstream = createNetServer(socket => {
            socket.end()
        })
        const upstreamPort = await listen(upstream)
        const dnsTable: Record<string, { address: string; family: number }[]> = {
            'postdot.example.com': [{ address: '93.184.216.10', family: 4 }],
            'alias-to-postdot.example': [{ address: '93.184.216.10', family: 4 }],
            'public.example': [{ address: '93.184.216.34', family: 4 }],
            'metadata.example': [{ address: '169.254.169.254', family: 4 }],
            'loopback.example': [{ address: '127.0.0.1', family: 4 }],
        }
        const proxy = createProxy({
            lookup: async (hostname: string) => dnsTable[hostname] ?? [],
            connect: (_options: unknown, callback: () => void) =>
                netConnect({ host: '127.0.0.1', port: upstreamPort }, callback),
            blockedOrigins: 'https://postdot.example.com,https://studio.example.com',
        })
        const proxyPort = await listen(proxy)

        expect(await sendConnect(proxyPort, 'public.example:443')).toBe(
            'HTTP/1.1 200 Connection Established'
        )
        expect(await sendConnect(proxyPort, 'postdot.example.com:443')).toBe(
            'HTTP/1.1 403 Forbidden'
        )
        expect(await sendConnect(proxyPort, 'POSTDOT.EXAMPLE.COM.:443')).toBe(
            'HTTP/1.1 403 Forbidden'
        )
        expect(await sendConnect(proxyPort, 'studio.example.com:80')).toBe('HTTP/1.1 403 Forbidden')
        expect(await sendConnect(proxyPort, 'alias-to-postdot.example:443')).toBe(
            'HTTP/1.1 403 Forbidden'
        )
        expect(await sendConnect(proxyPort, 'metadata.example:443')).toBe('HTTP/1.1 403 Forbidden')
        expect(await sendConnect(proxyPort, 'loopback.example:443')).toBe('HTTP/1.1 403 Forbidden')
        expect(await sendProxiedGet(proxyPort, 'http://postdot.example.com/api/health')).toBe(403)
        expect(await sendProxiedGet(proxyPort, 'http://metadata.example/latest/meta-data/')).toBe(
            403
        )
    })
})

describe('postdot-browser control server and launch flags', () => {
    test('binds only to the control interface or loopback, never all interfaces', () => {
        const host = resolveBindHost({
            controlInterface: 'control0',
            interfaces: {
                control0: [
                    {
                        address: '172.24.0.3',
                        netmask: '255.255.0.0',
                        family: 'IPv4',
                        mac: '00:00:00:00:00:00',
                        internal: false,
                        cidr: '172.24.0.3/16',
                    },
                ],
                eth0: [
                    {
                        address: '172.25.0.3',
                        netmask: '255.255.0.0',
                        family: 'IPv4',
                        mac: '00:00:00:00:00:00',
                        internal: false,
                        cidr: '172.25.0.3/16',
                    },
                ],
            },
        })
        expect(host).toBe('172.24.0.3')

        expect(() =>
            resolveBindHost({
                controlInterface: 'control0',
                interfaces: {},
            })
        ).toThrow()

        expect(() => resolveBindHost({ controlInterface: '', bindHost: '0.0.0.0' })).toThrow()
        expect(() => resolveBindHost({ controlInterface: '', bindHost: '::' })).toThrow()
        expect(resolveBindHost({ controlInterface: '', bindHost: undefined })).toBe('127.0.0.1')
    })

    test('builds Chromium arguments without --no-sandbox unless explicitly opted in', () => {
        expect(isUnsandboxedAllowed({})).toBe(false)
        expect(isUnsandboxedAllowed({ POSTDOT_BROWSER_ALLOW_UNSANDBOXED: 'false' })).toBe(false)
        expect(isUnsandboxedAllowed({ POSTDOT_BROWSER_ALLOW_UNSANDBOXED: '1' })).toBe(false)
        expect(isUnsandboxedAllowed({ POSTDOT_BROWSER_ALLOW_UNSANDBOXED: 'yes' })).toBe(false)
        expect(isUnsandboxedAllowed({ POSTDOT_BROWSER_ALLOW_UNSANDBOXED: 'true' })).toBe(true)

        const args = buildChromiumArgs('/run/chromium/profile-test', 2)
        expect(args).not.toContain('--no-sandbox')
        expect(args).not.toContain('--disable-setuid-sandbox')
        expect(args).toContain('/usr/bin/chromium')
        expect(args).toContain('--proxy-server=http://127.0.0.1:3128')
        expect(args).toContain('--user-data-dir=/run/chromium/profile-test/data')
        expect(args).toContain('102')

        const optOutArgs = buildChromiumArgs('/run/chromium/profile-test', 2, {
            allowUnsandboxed: true,
        })
        expect(optOutArgs).toContain('--no-sandbox')
        expect(optOutArgs).not.toContain('--disable-setuid-sandbox')
    })

    test('detects Chromium sandbox launch errors and reports actionable 503 status', async () => {
        expect(
            isSandboxFailureMessage(
                'Failed to move to new namespace: PID namespaces supported, Network namespace supported, but failed: errno = Operation not permitted'
            )
        ).toBe(true)
        expect(isSandboxFailureMessage('No usable sandbox! Update your kernel')).toBe(true)
        expect(isSandboxFailureMessage('DevTools listening on ws://127.0.0.1:9222')).toBe(false)

        const secret = 'y'.repeat(32)
        const profiles = createProfiles({
            openProfile: async () => {
                throw new ChromiumSandboxError('Chromium sandbox failed to start')
            },
        })
        const server = createBrowserServer({ secret, profiles })
        const port = await listen(server)

        const response = await fetch(`http://127.0.0.1:${port}/command`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${secret}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                id: 'd'.repeat(64),
                profileKey: 'e'.repeat(64),
                actor: 'studio',
                action: 'screenshot',
            }),
        })
        expect(response.status).toBe(503)
        expect(await response.json()).toEqual({
            error: 'Browser sandbox could not start; check postdot-browser logs',
        })
        await profiles.stop()
    })
})

describe('postdot-browser crash recovery and popup tracking', () => {
    function createFakePage(url: string) {
        const emitter = new EventEmitter()
        let closed = false
        let frontCalls = 0
        return Object.assign(emitter, {
            url: () => url,
            isClosed: () => closed,
            bringToFront: async () => {
                frontCalls++
            },
            frontCallCount: () => frontCalls,
            simulateClose() {
                closed = true
                emitter.emit('close')
            },
        })
    }

    test('tracks popups and restores focus to opener when popup closes', async () => {
        const contextEmitter = new EventEmitter()
        const opener = createFakePage('https://app.example/start')
        const createdPages: ReturnType<typeof createFakePage>[] = [opener]
        const context = Object.assign(contextEmitter, {
            pages: () => createdPages.filter(page => !page.isClosed()),
            newPage: async () => {
                const fresh = createFakePage('about:blank')
                createdPages.push(fresh)
                return fresh
            },
        })

        const tracker = await createPageTracker(context)
        expect((await tracker.getPage()).url()).toBe('https://app.example/start')

        const popup = createFakePage('https://oauth.example/authorize')
        createdPages.push(popup)
        contextEmitter.emit('page', popup)

        expect((await tracker.getPage()).url()).toBe('https://oauth.example/authorize')
        expect(popup.frontCallCount()).toBe(1)

        popup.simulateClose()
        expect((await tracker.getPage()).url()).toBe('https://app.example/start')
        expect(opener.frontCallCount()).toBeGreaterThanOrEqual(2)

        opener.simulateClose()
        expect((await tracker.getPage()).url()).toBe('about:blank')
    })

    test('evicts crashed profiles immediately and recovers on next command', async () => {
        let nowMs = 1_000
        let openCount = 0
        const closeSaves: boolean[] = []
        const exitHooks: (() => void)[] = []
        let currentAlive = true

        const profiles = createProfiles({
            now: () => nowMs,
            openProfile: async (
                _id: string,
                _key: Buffer,
                slot: number,
                hooks: { onExit?: () => void }
            ) => {
                openCount++
                currentAlive = true
                if (hooks.onExit) exitHooks.push(hooks.onExit)
                const page = createFakePage(`https://session-${openCount}.example/`)
                let alive = true
                return {
                    get page() {
                        return page
                    },
                    getPage: async () => page,
                    slot,
                    takenUntil: 0,
                    lastUsed: nowMs,
                    isAlive: () => alive && currentAlive,
                    kill() {
                        alive = false
                    },
                    close: async ({ save = true } = {}) => {
                        alive = false
                        closeSaves.push(save)
                    },
                }
            },
        })

        const id = 'a'.repeat(64)
        const key = Buffer.alloc(32, 1)

        interface FakeProfile {
            getPage(): Promise<{ url(): string }>
            kill(): void
        }

        // First command succeeds and opens generation 1.
        const firstUrl = await profiles.run(id, key, async (profile: FakeProfile) =>
            (await profile.getPage()).url()
        )
        expect(firstUrl).toBe('https://session-1.example/')
        expect(openCount).toBe(1)

        // Mid-command crash: profile dies, command rejects, profile is evicted with save: false.
        nowMs += 5_000
        await expect(
            profiles.run(id, key, async (profile: FakeProfile) => {
                profile.kill()
                throw new Error('Target closed')
            })
        ).rejects.toThrow('Target closed')
        expect(closeSaves).toEqual([false])

        // Next command transparently opens generation 2 instead of staying wedged.
        const secondUrl = await profiles.run(id, key, async (profile: FakeProfile) =>
            (await profile.getPage()).url()
        )
        expect(secondUrl).toBe('https://session-2.example/')
        expect(openCount).toBe(2)

        // Idle crash: onExit evicts generation 2 before any new command arrives.
        currentAlive = false
        exitHooks.at(-1)?.()
        // Wait a microtask turn for queued eviction.
        await Promise.resolve()
        const thirdUrl = await profiles.run(id, key, async (profile: FakeProfile) =>
            (await profile.getPage()).url()
        )
        expect(thirdUrl).toBe('https://session-3.example/')
        expect(openCount).toBe(3)
        expect(closeSaves).toEqual([false, false])

        // Clean shutdown saves the live profile.
        const stopped = await profiles.stop()
        expect(stopped).toBe(true)
        expect(closeSaves).toEqual([false, false, true])
    })

    test('control server returns 503 when Chromium crashes during an action', async () => {
        const secret = 'x'.repeat(32)
        const profiles = createProfiles({
            openProfile: async (_id: string, _key: Buffer, slot: number) => {
                let alive = true
                return {
                    slot,
                    takenUntil: 0,
                    lastUsed: Date.now(),
                    isAlive: () => alive,
                    getPage: async () => ({
                        screenshot: async () => {
                            alive = false
                            throw new Error('Browser closed')
                        },
                    }),
                    close: async () => {
                        alive = false
                    },
                }
            },
        })
        const server = createBrowserServer({ secret, profiles })
        const port = await listen(server)

        const response = await fetch(`http://127.0.0.1:${port}/command`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${secret}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                id: 'b'.repeat(64),
                profileKey: 'c'.repeat(64),
                actor: 'studio',
                action: 'screenshot',
            }),
        })
        expect(response.status).toBe(503)
        await profiles.stop()
    })
})
