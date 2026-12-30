import { afterEach, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { type Server as HttpServer } from 'node:http'
import {
    connect as netConnect,
    createServer as createNetServer,
    type AddressInfo,
    type Server as NetServer,
} from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import WebSocket from 'ws'

import {
    AssistantBrowserError,
    createAssistantBrowser,
} from '../apps/api/src/modules/assistant/browser'
import { createProfileControl, describePageOrigin } from '../containers/postdot-browser/control.mjs'
import { logError, errorReasonForLog, redactForLog } from '../containers/postdot-browser/log.mjs'
import { readMemoryRatio } from '../containers/postdot-browser/memory.mjs'
import {
    applyBrowserPresentation,
    ArchiveLimitError,
    browserContextOptions,
    BrowserLimitError,
    buildBrowserPresentation,
    buildChromiumArgs,
    ChromiumSandboxError,
    CommandCancelledError,
    CommandTimeoutError,
    createPageTracker,
    createProfiles,
    maxTrackedOpenedTabs,
    isSandboxFailureMessage,
    isUnsandboxedAllowed,
    normalizeBrowserLocale,
    normalizeBrowserTimeZone,
    restoreProfileArchive,
    saveProfileArchive,
} from '../containers/postdot-browser/profiles.mjs'
import {
    createProxy,
    isAllowedConnectPort,
    isPublicUnicastIpv4,
    parseBlockedOrigins,
} from '../containers/postdot-browser/proxy.mjs'
import {
    computeStreamGeometry,
    createStreamHub,
} from '../containers/postdot-browser/screencast.mjs'
import { createBrowserServer, resolveBindHost } from '../containers/postdot-browser/server.mjs'
import {
    createManualStore,
    createProjectBrowserSessionsStore,
    createSecretCipher,
    initializeStoredSecretKey,
    resolveStoredSecretKey,
    rotateStoredSecrets,
} from '../packages/db/src/index'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../packages/db/src/testing'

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
    test('ships broad font coverage so non-Latin pages do not render as boxes', async () => {
        const dockerfile = await readFile(
            new URL('../containers/postdot-browser/Dockerfile', import.meta.url),
            'utf8'
        )
        expect(dockerfile).toContain('fonts-noto-core')
        expect(dockerfile).toContain('fonts-noto-cjk')
        expect(dockerfile).toContain('fonts-noto-color-emoji')
        // The Serif CJK faces are never the fallback Chromium picks for
        // body text; dropping them keeps the image about 45 MB smaller.
        expect(dockerfile).toContain('NotoSerifCJK')
    })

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

        const args = buildChromiumArgs('/run/chromium/profile-test')
        expect(args).not.toContain('--no-sandbox')
        expect(args).not.toContain('--disable-setuid-sandbox')
        expect(args).toContain('--proxy-server=http://127.0.0.1:3128')
        expect(args).toContain('--user-data-dir=/run/chromium/profile-test/data')

        const optOutArgs = buildChromiumArgs('/run/chromium/profile-test', {
            allowUnsandboxed: true,
        })
        expect(optOutArgs).toContain('--no-sandbox')
        expect(optOutArgs).not.toContain('--disable-setuid-sandbox')
    })

    test('launches windowed without automation telltales', () => {
        const args = buildChromiumArgs('/run/chromium/profile-test')
        // A window drawn in memory: no headless switch and no automation
        // switches. AutomationControlled stays disabled because the
        // container fingerprint check saw navigator.webdriver=true on
        // this launch path without it.
        expect(args.some(arg => arg.startsWith('--headless'))).toBe(false)
        expect(args).not.toContain('--enable-automation')
        expect(args).toContain('--disable-blink-features=AutomationControlled')
        expect(args).not.toContain('--enable-webgl')
        expect(args).not.toContain('--ignore-gpu-blocklist')
        expect(args).toContain('--window-size=1280,800')
    })

    test('leaves the real UA alone when windowed and derives one only for a Headless product', async () => {
        const presentation = buildBrowserPresentation({
            product: 'Chrome/131.0.6778.204',
            arch: 'x64',
            locale: 'fr',
            timeZone: 'Europe/Paris',
        })
        // Windowed Chromium already reports its real UA and client hints.
        expect(presentation.userAgent).toBeNull()
        expect(presentation.userAgentMetadata).toBeNull()
        expect(presentation.locale).toBe('fr-FR')
        expect(presentation.acceptLanguage).toContain('fr-FR')
        expect(presentation.timeZone).toBe('Europe/Paris')

        // A product that reports itself Headless gets a derived UA and
        // brands from the same version, so the three agree.
        const headless = buildBrowserPresentation({
            product: 'HeadlessChrome/131.0.6778.204',
            arch: 'x64',
            locale: 'fr',
            timeZone: 'Europe/Paris',
        })
        expect(headless.userAgent).toContain('Chrome/131.0.6778.204')
        expect(headless.userAgent).not.toContain('Headless')
        expect(headless.userAgentMetadata?.brands).toEqual([
            { brand: 'Chromium', version: '131' },
            { brand: 'Google Chrome', version: '131' },
            { brand: 'Not=A?Brand', version: '24' },
        ])

        expect(normalizeBrowserLocale('de')).toBe('de-DE')
        expect(normalizeBrowserLocale('es-ES')).toBe('es-ES')
        expect(normalizeBrowserLocale('xx')).toBeNull()
        expect(normalizeBrowserLocale('not a locale!!')).toBeNull()
        expect(normalizeBrowserTimeZone('Europe/Paris')).toBe('Europe/Paris')
        expect(normalizeBrowserTimeZone('Nowhere/Place')).toBeNull()

        // An unreadable version keeps the browser UA instead of inventing one.
        const unknown = buildBrowserPresentation({ product: null, locale: 'en' })
        expect(unknown.userAgent).toBeNull()
        expect(unknown.acceptLanguage).toContain('en-US')

        const sent: { method: string; params: Record<string, unknown> }[] = []
        const cdp = {
            send: async (method: string, params: Record<string, unknown> = {}) => {
                sent.push({ method, params })
                return {}
            },
        }
        // Normal presentation: no UA override at all; the language rides
        // the header on every path, locale and zone use emulation.
        await applyBrowserPresentation(cdp, presentation)
        expect(sent.map(call => call.method)).toEqual([
            'Network.enable',
            'Network.setExtraHTTPHeaders',
            'Emulation.setLocaleOverride',
            'Emulation.setTimezoneOverride',
        ])
        expect(sent[1]?.params).toEqual({
            headers: { 'Accept-Language': presentation.acceptLanguage },
        })
        expect(sent[3]?.params).toEqual({ timezoneId: 'Europe/Paris' })

        // Headless-derived presentation: UA override with brands attached.
        sent.length = 0
        await applyBrowserPresentation(cdp, headless)
        expect(sent.map(call => call.method)).toEqual([
            'Emulation.setUserAgentOverride',
            'Emulation.setLocaleOverride',
            'Emulation.setTimezoneOverride',
        ])
        const override = sent[0]?.params ?? {}
        expect(String(override.userAgent)).toContain('Chrome/131.0.6778.204')
        expect(String(override.acceptLanguage)).toContain('fr-FR')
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

    test('a popup the auto-activation policy denies stays a background tab but still drains', async () => {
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

        const tracker = await createPageTracker(context, {
            shouldAutoActivate: () => false,
        })
        const openedSeen: string[] = []
        tracker.onPopupOpened((page: { url: () => string }) => openedSeen.push(page.url()))

        const popup = Object.assign(createFakePage('https://oauth.example/authorize'), {
            opener: async () => opener,
            title: async () => 'Sign in',
        })
        createdPages.push(popup)
        contextEmitter.emit('page', popup)

        // No takeover and no jump to front, but the hub is notified and
        // the command drain still reports the tab (review).
        expect((await tracker.getPage()).url()).toBe('https://app.example/start')
        expect(popup.frontCallCount()).toBe(0)
        expect(openedSeen).toEqual(['https://oauth.example/authorize'])
        expect(await tracker.drainOpenedTabs()).toEqual([
            { url: 'https://oauth.example/authorize', title: 'Sign in' },
        ])

        // Once the policy allows, the next popup takes over again.
        tracker.setAutoActivatePolicy(() => true)
        const allowed = Object.assign(createFakePage('https://docs.example/help'), {
            opener: async () => opener,
            title: async () => 'Help',
        })
        createdPages.push(allowed)
        contextEmitter.emit('page', allowed)
        expect((await tracker.getPage()).url()).toBe('https://docs.example/help')
        expect(allowed.frontCallCount()).toBe(1)
    })

    test('reports site-opened pages once as tabs, with the URL and title they reached', async () => {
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
        // The page the browser started with is the opener, never a reported tab.
        expect(await tracker.drainOpenedTabs()).toEqual([])

        let popupUrl = 'about:blank'
        const popup = Object.assign(createFakePage('about:blank'), {
            url: () => popupUrl,
            title: async () => 'Sign in',
        })
        createdPages.push(popup)
        contextEmitter.emit('page', popup)
        // The popup still becomes the current page, as before.
        expect((await tracker.getPage()).url()).toBe('about:blank')
        popupUrl = 'https://oauth.example/authorize'

        expect(await tracker.drainOpenedTabs()).toEqual([
            { url: 'https://oauth.example/authorize', title: 'Sign in' },
        ])
        expect(await tracker.drainOpenedTabs()).toEqual([])

        // A popup that closes before the next command still reports the
        // address it was opened with.
        const shortLived = createFakePage('https://docs.example/help')
        createdPages.push(shortLived)
        contextEmitter.emit('page', shortLived)
        shortLived.simulateClose()
        expect(await tracker.drainOpenedTabs()).toEqual([
            { url: 'https://docs.example/help', title: '' },
        ])
    })

    test('only reports pages a site opened, deduped and capped per drain', async () => {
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
        const siteOpened = (url: string) => {
            const page = Object.assign(createFakePage(url), {
                opener: async () => opener,
                title: async () => '',
            })
            createdPages.push(page)
            contextEmitter.emit('page', page)
            return page
        }

        // A page with no opener is one this process created, not a popup.
        const ownPage = Object.assign(createFakePage('https://own.example/page'), {
            opener: async () => null,
            title: async () => '',
        })
        createdPages.push(ownPage)
        contextEmitter.emit('page', ownPage)

        siteOpened('https://popup.example/one')
        siteOpened('https://popup.example/two')
        siteOpened('https://popup.example/one')
        siteOpened('https://popup.example/three')
        siteOpened('https://popup.example/four')

        expect(await tracker.drainOpenedTabs()).toEqual([
            { url: 'https://popup.example/one', title: '' },
            { url: 'https://popup.example/two', title: '' },
            { url: 'https://popup.example/three', title: '' },
        ])
    })

    test('bounds the title wait when draining opened tabs', async () => {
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
        const slowTitle = Object.assign(createFakePage('https://popup.example/slow'), {
            opener: async () => opener,
            title: () =>
                new Promise<string>(resolveTitle => {
                    setTimeout(() => resolveTitle('Late title'), 60)
                }),
        })
        createdPages.push(slowTitle)
        contextEmitter.emit('page', slowTitle)

        expect(await tracker.drainOpenedTabs(10)).toEqual([
            { url: 'https://popup.example/slow', title: '' },
        ])
    })

    test('returns a self-closing popup to its opener, not the last page', async () => {
        const contextEmitter = new EventEmitter()
        const opener = Object.assign(createFakePage('https://app.example/start'), {
            opener: async () => null,
        })
        const other = Object.assign(createFakePage('https://other.example/page'), {
            opener: async () => null,
        })
        const createdPages: ReturnType<typeof createFakePage>[] = [opener, other]
        const context = Object.assign(contextEmitter, {
            pages: () => createdPages.filter(page => !page.isClosed()),
            newPage: async () => {
                const fresh = createFakePage('about:blank')
                createdPages.push(fresh)
                return fresh
            },
        })
        const changes: { url: string; reason: string }[] = []
        const tracker = await createPageTracker(context, {
            onCurrentChange: (page, _previous, reason) => {
                changes.push({ url: page.url(), reason })
            },
        })
        const popup = Object.assign(createFakePage('https://oauth.example/authorize'), {
            opener: async () => opener,
        })
        createdPages.push(popup)
        contextEmitter.emit('page', popup)
        // Let the tracker resolve the opener link.
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(tracker.isSiteOpened(popup)).toBe(true)
        expect(tracker.isSiteOpened(opener)).toBe(false)
        expect((await tracker.getPage()).url()).toBe('https://oauth.example/authorize')

        popup.simulateClose()
        expect((await tracker.getPage()).url()).toBe('https://app.example/start')
        expect(tracker.isSiteOpened(popup)).toBe(true)
        expect(changes).toEqual([
            { url: 'https://app.example/start', reason: 'attached' },
            { url: 'https://other.example/page', reason: 'attached' },
            { url: 'https://oauth.example/authorize', reason: 'opened' },
            { url: 'https://app.example/start', reason: 'closed' },
        ])
    })

    test('blocks popups beyond the live page bound instead of orphaning them', async () => {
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
        const blocked: string[] = []
        const tracker = await createPageTracker(context, {
            maxLivePages: 2,
            onPopupBlocked: page => blocked.push(page.url()),
        })
        const popup = Object.assign(createFakePage('https://popup.example/one'), {
            opener: async () => opener,
            closeCalls: 0,
            close: async function (this: { closeCalls: number }) {
                this.closeCalls++
            },
        })
        createdPages.push(popup)
        contextEmitter.emit('page', popup)
        const excess = Object.assign(createFakePage('https://popup.example/two'), {
            opener: async () => opener,
            closeCalls: 0,
            close: async function (this: { closeCalls: number }) {
                this.closeCalls++
            },
        })
        createdPages.push(excess)
        contextEmitter.emit('page', excess)

        expect(blocked).toEqual(['https://popup.example/two'])
        expect(excess.closeCalls).toBe(1)
        expect((await tracker.getPage()).url()).toBe('https://popup.example/one')
        expect(tracker.listPages().map(page => page.url())).toEqual([
            'https://app.example/start',
            'https://popup.example/one',
        ])
    })

    test('shows a live page by tab URL without navigating', async () => {
        const contextEmitter = new EventEmitter()
        const opener = createFakePage('https://app.example/start')
        const createdPages: ReturnType<typeof createFakePage>[] = [opener]
        const context = Object.assign(contextEmitter, {
            pages: () => createdPages.filter(page => !page.isClosed()),
            newPage: async () => opener,
        })
        const tracker = await createPageTracker(context)
        const popup = Object.assign(createFakePage('https://oauth.example/authorize?state=1'), {
            opener: async () => opener,
        })
        createdPages.push(popup)
        contextEmitter.emit('page', popup)
        tracker.setCurrent(opener)

        const activated = await tracker.showByUrl('https://oauth.example/authorize?state=2')
        expect(activated?.url()).toBe('https://oauth.example/authorize?state=1')
        expect((await tracker.getPage()).url()).toBe('https://oauth.example/authorize?state=1')
        expect(await tracker.showByUrl('https://missing.example/page')).toBeNull()
        expect((await tracker.getPage()).url()).toBe('https://oauth.example/authorize?state=1')
    })

    test('drain waits for a late popup event instead of snapshotting early', async () => {
        const contextEmitter = new EventEmitter()
        const opener = Object.assign(createFakePage('https://app.example/start'), {
            opener: async () => null,
        })
        const createdPages: ReturnType<typeof createFakePage>[] = [opener]
        const context = Object.assign(contextEmitter, {
            pages: () => createdPages.filter(page => !page.isClosed()),
            newPage: async () => opener,
        })
        const tracker = await createPageTracker(context)
        const first = Object.assign(createFakePage('https://popup.example/one'), {
            opener: async () => opener,
        })
        createdPages.push(first)
        contextEmitter.emit('page', first)
        const eventsBefore = tracker.openedEventCount
        const drained = tracker.drainOpenedTabs()
        await new Promise(resolve => setTimeout(resolve, 60))
        const late = Object.assign(createFakePage('https://popup.example/two'), {
            opener: async () => opener,
        })
        createdPages.push(late)
        contextEmitter.emit('page', late)
        const tabs = await drained
        expect(tracker.openedEventCount).toBe(eventsBefore + 1)
        expect(tabs.map(tab => tab.url).sort()).toEqual([
            'https://popup.example/one',
            'https://popup.example/two',
        ])
        expect(await tracker.waitForOpenedEventAfter(tracker.openedEventCount, 10)).toBe(false)
    })

    test('activatePage switches to a live popup page and falls back to navigation', async () => {
        const secret = 'x'.repeat(32)
        let navigatedTo = ''
        const openerPage = Object.assign(createFakePage('https://app.example/start'), {
            goto: async (url: string) => {
                navigatedTo = url
            },
        })
        const popupPage = createFakePage('https://popup.example/one')
        const profile = {
            pageTracker: {
                showByUrl: async (url: string) =>
                    url === popupPage.url() || url.startsWith('blob:') ? popupPage : null,
            },
            getPage: async () => openerPage,
            drainOpenedTabs: async () => [],
            isAlive: () => true,
            close: async () => {},
            save: async () => {},
            lastUsed: Date.now(),
            lastSaved: Date.now(),
            dirty: false,
            slot: 0,
        }
        const profiles = {
            run: async (
                _id: string,
                _key: Buffer,
                action: (profile: unknown, context: unknown) => Promise<unknown>
            ) => action(profile, { signal: undefined, remainingMs: undefined }),
            exists: async () => true,
            delete: async () => {},
        }
        const server = createBrowserServer({
            secret,
            profiles: profiles as never,
            control: createProfileControl(),
        })
        const port = await listen(server)
        closers.push(
            async () =>
                new Promise<void>(resolve => {
                    server.close(() => resolve())
                })
        )
        async function activate(url: string) {
            const response = await fetch(`http://127.0.0.1:${port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id: 'a'.repeat(64),
                    profileKey: 'b'.repeat(64),
                    actor: 'assistant',
                    action: 'activatePage',
                    url,
                }),
            })
            return {
                status: response.status,
                body: (await response.json()) as Record<string, unknown>,
            }
        }

        const switched = await activate('https://popup.example/one')
        expect(switched.status).toBe(200)
        expect(switched.body).toMatchObject({ activated: true, switched: true })
        expect(navigatedTo).toBe('')

        const fallback = await activate('https://records.example/tab')
        expect(fallback.status).toBe(200)
        expect(fallback.body).toMatchObject({ activated: true, switched: false })
        expect(navigatedTo).toBe('https://records.example/tab')

        // Blob tab addresses switch to their live page instead of failing
        // navigation validation.
        const blob = await activate('blob:https://app.example/12345678-1234-1234-1234-123456789012')
        expect(blob.status).toBe(200)
        expect(blob.body).toMatchObject({ activated: true, switched: true })

        // An address with no live page and no valid navigation target is a
        // 400 for this command, never a whole-browser outage.
        const invalid = await activate('javascript:alert(1)')
        expect(invalid.status).toBe(400)
        expect(String(invalid.body.error)).toContain('HTTP or HTTPS')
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

        // Idle crash: generation 2's exit hook (the second open) evicts it
        // before any new command arrives. The next command queues behind the
        // eviction on the same profile, so awaiting that command proves the
        // eviction ran, with no timing guess.
        currentAlive = false
        expect(exitHooks).toHaveLength(2)
        exitHooks[1]?.()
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

describe('postdot-browser profile lifecycle, streaming archives, cancellation, and bounds', () => {
    test('preserves the last good archive when a crash interrupts save mid-write', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-browser-atomic-'))
        closers.push(() => rm(directory, { recursive: true, force: true }))

        const dataDir = join(directory, 'data')
        const restoreDir = join(directory, 'restored')
        const tempDir = join(directory, 'temp')
        await mkdir(dataDir, { recursive: true })
        await mkdir(restoreDir, { recursive: true })
        await mkdir(tempDir, { recursive: true })

        const id = '1'.repeat(64)
        const key = Buffer.alloc(32, 7)
        const archivePath = join(directory, `${id}.aes`)

        await writeFile(join(dataDir, 'cookies.txt'), 'session=good-login')
        await saveProfileArchive({ id, key, dataDir, archivePath })

        // Simulate a crash right before atomic rename while writing updated state.
        await writeFile(join(dataDir, 'cookies.txt'), 'session=partial-crash')
        await expect(
            saveProfileArchive({
                id,
                key,
                dataDir,
                archivePath,
                atomicRename: async () => {
                    throw new Error('Simulated crash before rename')
                },
            })
        ).rejects.toThrow('Simulated crash before rename')

        // No temporary files remain and the last good archive restores cleanly.
        const files = await readdir(directory)
        expect(files.filter(name => name.endsWith('.tmp'))).toEqual([])

        const restored = await restoreProfileArchive({
            id,
            key,
            dataDir: restoreDir,
            archivePath,
            tempDir,
        })
        expect(restored).toBe(true)
        expect(await readFile(join(restoreDir, 'cookies.txt'), 'utf8')).toBe('session=good-login')
    })

    test('enforces the streaming archive size cap on save and restore without corrupting prior archives', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-browser-cap-'))
        closers.push(() => rm(directory, { recursive: true, force: true }))

        const dataDir = join(directory, 'data')
        const restoreDir = join(directory, 'restored')
        const tempDir = join(directory, 'temp')
        await mkdir(dataDir, { recursive: true })
        await mkdir(restoreDir, { recursive: true })
        await mkdir(tempDir, { recursive: true })

        const id = '2'.repeat(64)
        const key = Buffer.alloc(32, 9)
        const archivePath = join(directory, `${id}.aes`)

        // Save a small good archive first.
        await writeFile(join(dataDir, 'cookies.txt'), 'session=small')
        await saveProfileArchive({ id, key, dataDir, archivePath, maxArchiveBytes: 16 * 1024 })

        // Write incompressible data that exceeds the cap and attempt to save.
        await writeFile(join(dataDir, 'blob.bin'), randomBytes(48 * 1024))
        await expect(
            saveProfileArchive({ id, key, dataDir, archivePath, maxArchiveBytes: 8 * 1024 })
        ).rejects.toBeInstanceOf(ArchiveLimitError)

        const files = await readdir(directory)
        expect(files.filter(name => name.endsWith('.tmp'))).toEqual([])

        // Prior good archive is still intact.
        expect(
            await restoreProfileArchive({
                id,
                key,
                dataDir: restoreDir,
                archivePath,
                tempDir,
                maxArchiveBytes: 16 * 1024,
            })
        ).toBe(true)
        expect(await readFile(join(restoreDir, 'cookies.txt'), 'utf8')).toBe('session=small')

        // Restore rejects an archive larger than the configured cap before extracting.
        const largeArchivePath = join(directory, `${'3'.repeat(64)}.aes`)
        await saveProfileArchive({
            id: '3'.repeat(64),
            key,
            dataDir,
            archivePath: largeArchivePath,
            maxArchiveBytes: 128 * 1024,
        })
        await expect(
            restoreProfileArchive({
                id: '3'.repeat(64),
                key,
                dataDir: restoreDir,
                archivePath: largeArchivePath,
                tempDir,
                maxArchiveBytes: 8 * 1024,
            })
        ).rejects.toBeInstanceOf(ArchiveLimitError)
    })

    test('checkpoints profiles on release and periodically so saved logins survive a crash', async () => {
        let nowMs = 1_000_000
        let saves = 0
        const closeSaves: boolean[] = []

        const profiles = createProfiles({
            now: () => nowMs,
            checkpointIntervalMs: 30_000,
            idleMs: 300_000,
            openProfile: async (_id: string, _key: Buffer, slot: number) => {
                let alive = true
                return {
                    slot,
                    takenUntil: 0,
                    lastUsed: nowMs,
                    lastSaved: nowMs,
                    dirty: false,
                    isAlive: () => alive,
                    getPage: async () => ({}),
                    save: async () => {
                        saves++
                    },
                    close: async ({ save = true } = {}) => {
                        alive = false
                        closeSaves.push(save)
                    },
                }
            },
        })

        const id = '4'.repeat(64)
        const key = Buffer.alloc(32, 3)

        // Explicit release checkpoints immediately.
        await profiles.run(id, key, async () => ({}), { mutates: true, checkpoint: true })
        expect(saves).toBe(1)

        // Mutating command marks dirty; periodic sweep checkpoints once interval passes.
        nowMs += 5_000
        await profiles.run(id, key, async () => ({}), { mutates: true })
        expect(saves).toBe(1)

        nowMs += 30_000
        await profiles.sweepNow()
        await Promise.resolve()
        await Promise.resolve()
        expect(saves).toBe(2)

        // Even if Chromium crashes later without a clean close save, checkpoints already ran.
        await profiles.stop()
        expect(closeSaves).toEqual([true])
    })

    test('drops expired and cancelled queued commands without executing them', async () => {
        let nowMs = 5_000
        let executed: string[] = []
        const firstGate = Promise.withResolvers<void>()
        const firstStarted = Promise.withResolvers<void>()

        const profiles = createProfiles({
            now: () => nowMs,
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                takenUntil: 0,
                lastUsed: nowMs,
                isAlive: () => true,
                getPage: async () => ({}),
                close: async () => {},
            }),
        })

        const id = '5'.repeat(64)
        const key = Buffer.alloc(32, 5)

        const first = profiles.run(id, key, async () => {
            executed.push('first')
            firstStarted.resolve()
            await firstGate.promise
            return 'first-ok'
        })
        await firstStarted.promise

        // Queue a command with a deadline, then advance time past the deadline before first ends.
        const expired = profiles.run(
            id,
            key,
            async () => {
                executed.push('expired')
                return 'should-not-run'
            },
            { deadlineMs: nowMs + 1000 }
        )

        // Queue a command with an AbortController and abort it while queued.
        const controller = new AbortController()
        const aborted = profiles.run(
            id,
            key,
            async () => {
                executed.push('aborted')
                return 'should-not-run'
            },
            { signal: controller.signal }
        )

        nowMs += 2000
        controller.abort(new CommandCancelledError())
        await expect(aborted).rejects.toBeInstanceOf(CommandCancelledError)

        firstGate.resolve()
        expect(await first).toBe('first-ok')
        await expect(expired).rejects.toBeInstanceOf(CommandTimeoutError)
        expect(executed).toEqual(['first'])

        await profiles.stop()
    })

    test('bounds a wedged running action, saves the live profile first, and releases the queued command', async () => {
        let opens = 0
        const events: string[] = []
        let archivedBytes = 0
        const profiles = createProfiles({
            timeoutSaveMs: 250,
            openProfile: async (_id: string, _key: Buffer, slot: number) => {
                opens++
                let alive = true
                return {
                    slot,
                    takenUntil: 0,
                    lastUsed: Date.now(),
                    dirty: true,
                    isAlive: () => alive,
                    getPage: async () => ({}),
                    save: async () => {
                        events.push('save')
                        archivedBytes = 4096
                    },
                    close: async ({ save = true } = {}) => {
                        alive = false
                        events.push(`close:${save}`)
                    },
                }
            },
        })

        const id = '6'.repeat(64)
        const key = Buffer.alloc(32, 6)
        const startedAt = Date.now()
        // Both commands start together: the second queues behind the wedged
        // first and must be released when the timeout closes the profile.
        const first = profiles.run(
            id,
            key,
            async () => {
                // A page operation that never settles, as when Chromium wedges.
                await new Promise(() => {})
                return 'never'
            },
            { deadlineMs: Date.now() + 150 }
        )
        const second = profiles.run(id, key, async () => 'recovered')
        await expect(first).rejects.toBeInstanceOf(CommandTimeoutError)
        expect(Date.now() - startedAt).toBeLessThan(4000)
        await expect(second).resolves.toBe('recovered')
        // The live profile was saved (archived bytes recorded) before the
        // unsaved close, so a routine timeout cannot discard a sign-in.
        expect(archivedBytes).toBeGreaterThan(0)
        expect(events).toEqual(['save', 'close:false'])
        expect(opens).toBe(2)

        await profiles.stop()
    })

    test('a timed-out action on a dead profile closes without attempting to save', async () => {
        const events: string[] = []
        const profiles = createProfiles({
            timeoutSaveMs: 250,
            openProfile: async (_id: string, _key: Buffer, slot: number) => {
                let alive = true
                return {
                    slot,
                    takenUntil: 0,
                    lastUsed: Date.now(),
                    dirty: true,
                    isAlive: () => alive,
                    getPage: async () => ({}),
                    save: async () => {
                        events.push('save')
                    },
                    close: async ({ save = true } = {}) => {
                        alive = false
                        events.push(`close:${save}`)
                    },
                    kill: () => {
                        alive = false
                    },
                }
            },
        })

        const id = '7'.repeat(64)
        const key = Buffer.alloc(32, 7)
        await expect(
            profiles.run(
                id,
                key,
                async (profile: { kill(): void }) => {
                    profile.kill()
                    await new Promise(() => {})
                    return 'never'
                },
                { deadlineMs: Date.now() + 150 }
            )
        ).rejects.toBeInstanceOf(CommandTimeoutError)
        expect(events).toEqual(['close:false'])

        await profiles.stop()
    })

    test('control server drops expired commands and enforces queue, per-user, and global concurrency bounds', async () => {
        const secret = 'y'.repeat(32)
        const gate = Promise.withResolvers<void>()
        const started = Promise.withResolvers<void>()
        const executed: string[] = []

        const profiles = createProfiles({
            maxSlots: 2,
            maxSlotsPerUser: 1,
            maxQueueDepth: 2,
            maxTotalQueued: 4,
            openProfile: async (id: string, _key: Buffer, slot: number) => ({
                slot,
                takenUntil: 0,
                lastUsed: Date.now(),
                isAlive: () => true,
                getPage: async () => ({
                    screenshot: async () => {
                        executed.push(id)
                        if (id === 'a'.repeat(64)) {
                            started.resolve()
                            await gate.promise
                        }
                        return Buffer.from('jpg')
                    },
                }),
                close: async () => {},
            }),
        })
        const queuedEntered = Promise.withResolvers<void>()
        const trackedProfiles = {
            ...profiles,
            run(
                id: string,
                profileKey: Buffer,
                action: Parameters<typeof profiles.run>[2],
                options: Parameters<typeof profiles.run>[3]
            ) {
                const promise = profiles.run(id, profileKey, action, options)
                if (id === 'a'.repeat(64) && executed.includes('a'.repeat(64))) {
                    queuedEntered.resolve()
                }
                return promise
            },
        }
        const server = createBrowserServer({ secret, profiles: trackedProfiles })
        const port = await listen(server)

        const send = (body: Record<string, unknown>) =>
            fetch(`http://127.0.0.1:${port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify(body),
            })

        const userA = 'f'.repeat(64)
        const userB = 'e'.repeat(64)
        const key = 'c'.repeat(64)

        // Start command 1 on profile A (occupies slot 1 for user A, queue depth 1).
        const firstRequest = send({
            id: 'a'.repeat(64),
            profileKey: key,
            ownerId: userA,
            actor: 'studio',
            action: 'screenshot',
        })
        await started.promise

        // Per-user slot cap: user A cannot open a second distinct profile while slot 1 is active.
        const secondUserProfile = await send({
            id: 'b'.repeat(64),
            profileKey: key,
            ownerId: userA,
            actor: 'studio',
            action: 'screenshot',
        })
        expect(secondUserProfile.status).toBe(429)
        expect(((await secondUserProfile.json()) as { error: string }).error).toContain(
            'Too many active browser sessions'
        )

        // User B can open slot 2 (within global maxSlots: 2).
        const userBResponse = await send({
            id: 'd'.repeat(64),
            profileKey: key,
            ownerId: userB,
            actor: 'studio',
            action: 'screenshot',
        })
        expect(userBResponse.status).toBe(200)

        // Global maxSlots (2) reached: a third user cannot open a 3rd profile.
        const userCResponse = await send({
            id: '9'.repeat(64),
            profileKey: key,
            ownerId: '1'.repeat(64),
            actor: 'studio',
            action: 'screenshot',
        })
        expect(userCResponse.status).toBe(429)
        expect(((await userCResponse.json()) as { error: string }).error).toContain('capacity')

        // Pre-expired command (timeoutMs: 0) is rejected with 408 and never runs.
        const expiredResponse = await send({
            id: 'a'.repeat(64),
            profileKey: key,
            ownerId: userA,
            actor: 'studio',
            action: 'screenshot',
            timeoutMs: 0,
        })
        expect(expiredResponse.status).toBe(408)

        // Per-profile queue depth cap (maxQueueDepth: 2): 1 running + 1 waiting = full; 3rd -> 429.
        const queuedRequest = send({
            id: 'a'.repeat(64),
            profileKey: key,
            ownerId: userA,
            actor: 'studio',
            action: 'screenshot',
        })
        await queuedEntered.promise
        const overflowResponse = await send({
            id: 'a'.repeat(64),
            profileKey: key,
            ownerId: userA,
            actor: 'studio',
            action: 'screenshot',
        })
        expect(overflowResponse.status).toBe(429)
        expect(((await overflowResponse.json()) as { error: string }).error).toContain(
            'Too many queued commands'
        )

        gate.resolve()
        expect((await firstRequest).status).toBe(200)
        expect((await queuedRequest).status).toBe(200)
        // Expired and overflow commands never ran.
        expect(executed.filter(item => item === 'a'.repeat(64))).toHaveLength(2)

        await profiles.stop()
    })

    test('createProfiles exposes BrowserLimitError for total queue cap', async () => {
        const gate = Promise.withResolvers<void>()
        const started = Promise.withResolvers<void>()
        const profiles = createProfiles({
            maxSlots: 4,
            maxQueueDepth: 4,
            maxTotalQueued: 2,
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                takenUntil: 0,
                lastUsed: Date.now(),
                isAlive: () => true,
                getPage: async () => ({}),
                close: async () => {},
            }),
        })
        const key = Buffer.alloc(32, 1)
        const first = profiles.run('a'.repeat(64), key, async () => {
            started.resolve()
            await gate.promise
        })
        await started.promise
        const second = profiles.run('a'.repeat(64), key, async () => {})
        expect(() => profiles.run('b'.repeat(64), key, async () => {})).toThrow(BrowserLimitError)

        gate.resolve()
        await first
        await second
        await profiles.stop()
    })

    test('API browser client drops aborted commands in the real sidecar and survives secret-key rotation with a streaming .aes archive', async () => {
        const { database } = await openTestDatabase()
        closers.push(() => closeTestDatabase(database))
        const directory = await mkdtemp(join(tmpdir(), 'postdot-browser-e2e-lifecycle-'))
        closers.push(() => rm(directory, { recursive: true, force: true }))

        await database.sql
            .statement(
                `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                 values ('user-1', 'User', 'user@postdot.test', 1, 100, 100)`
            )
            .run()
        const { project } = await createManualStore(database).createProject({
            workspaceId: await seedTestWorkspace(database),
            name: 'Blog',
            subjectId: 'user-1',
            displayName: 'User',
        })
        const projectId = project.id

        const oldKey = new Uint8Array(32).fill(11)
        const newKey = new Uint8Array(32).fill(22)
        const profilesDir = join(directory, 'profiles')
        const sourceDir = join(directory, 'source')
        const restoreDir = join(directory, 'restored')
        const tempDir = join(directory, 'temp')
        await mkdir(profilesDir, { recursive: true })
        await mkdir(sourceDir, { recursive: true })
        await mkdir(restoreDir, { recursive: true })
        await mkdir(tempDir, { recursive: true })

        const secret = 'z'.repeat(32)
        const firstGate = Promise.withResolvers<void>()
        const firstStarted = Promise.withResolvers<void>()
        const queuedEntered = Promise.withResolvers<void>()
        const queuedAborted = Promise.withResolvers<void>()
        const executedActions: string[] = []

        const workerProfiles = createProfiles({
            profilesDir,
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                takenUntil: 0,
                lastUsed: Date.now(),
                isAlive: () => true,
                getPage: async () => ({
                    screenshot: async () => {
                        executedActions.push('screenshot')
                        firstStarted.resolve()
                        await firstGate.promise
                        return Buffer.from('jpg')
                    },
                    goto: async () => {
                        executedActions.push('open')
                    },
                    url: () => 'https://blog.example/',
                }),
                close: async () => {},
            }),
        })
        closers.push(async () => {
            await workerProfiles.stop()
        })
        const trackedProfiles = {
            ...workerProfiles,
            run(
                id: string,
                key: Buffer,
                action: Parameters<typeof workerProfiles.run>[2],
                options?: { signal?: AbortSignal } & Record<string, unknown>
            ) {
                const promise = workerProfiles.run(id, key, action, options)
                if (executedActions.length > 0) {
                    queuedEntered.resolve()
                    const signal = options?.signal
                    if (signal?.aborted) {
                        queuedAborted.resolve()
                    } else {
                        signal?.addEventListener('abort', () => queuedAborted.resolve(), {
                            once: true,
                        })
                    }
                }
                return promise
            },
        }
        const server = createBrowserServer({ secret, profiles: trackedProfiles })
        const port = await listen(server)

        const beforeStore = createProjectBrowserSessionsStore(
            database,
            createSecretCipher({
                keyId: 'v1',
                key: oldKey,
                domain: 'postdot.project-browser-session',
            })
        )
        const browser = createAssistantBrowser({
            origin: `http://127.0.0.1:${port}`,
            token: secret,
            sessions: beforeStore,
        })

        // Abort a queued API command: API reports 504 and sidecar drops it without executing.
        const first = browser(projectId, 'my-blog', 'studio', 'screenshot')
        await firstStarted.promise
        const abortController = new AbortController()
        const aborted = browser(
            projectId,
            'my-blog',
            'assistant',
            'open',
            { url: 'https://blog.example/' },
            { signal: abortController.signal }
        )
        await queuedEntered.promise
        abortController.abort()
        await expect(aborted).rejects.toMatchObject({ status: 504 })
        await expect(aborted).rejects.toBeInstanceOf(AssistantBrowserError)
        await queuedAborted.promise

        firstGate.resolve()
        expect(await first).toMatchObject({ taken: false })
        expect(executedActions).toEqual(['screenshot'])

        // Save a streaming .aes archive with the v1-wrapped profile key, then rotate to v2.
        const beforeKey = await beforeStore.read(projectId, 'my-blog')
        expect(beforeKey).not.toBeNull()
        await writeFile(join(sourceDir, 'cookies.txt'), 'session=rotated-ok')
        const archivePath = join(profilesDir, `${beforeKey!.archiveId}.aes`)
        await saveProfileArchive({
            id: beforeKey!.archiveId,
            key: Buffer.from(beforeKey!.profileKey, 'hex'),
            dataDir: sourceDir,
            archivePath,
        })

        const both = {
            initialKeyId: 'v1',
            keys: new Map<string, Uint8Array>([
                ['v1', oldKey],
                ['v2', newKey],
            ]),
        }
        await initializeStoredSecretKey(database, both)
        expect(await rotateStoredSecrets(database, both, 'v2')).toEqual({
            activeKeyId: 'v2',
            remaining: 0,
        })

        const rotatedKeys = await resolveStoredSecretKey(database, {
            initialKeyId: 'v2',
            keys: new Map<string, Uint8Array>([['v2', newKey]]),
        })
        const afterStore = createProjectBrowserSessionsStore(
            database,
            createSecretCipher({
                ...rotatedKeys,
                domain: 'postdot.project-browser-session',
            })
        )
        const afterKey = await afterStore.read(projectId, 'my-blog')
        expect(afterKey).toMatchObject({
            archiveId: beforeKey!.archiveId,
            profileKey: beforeKey!.profileKey,
        })
        expect(
            await restoreProfileArchive({
                id: afterKey!.archiveId,
                key: Buffer.from(afterKey!.profileKey, 'hex'),
                dataDir: restoreDir,
                archivePath,
                tempDir,
            })
        ).toBe(true)
        expect(await readFile(join(restoreDir, 'cookies.txt'), 'utf8')).toBe('session=rotated-ok')

        // The browser command refuses to delete; sign-out destroys the key
        // row and the purge deletes the archive file by id.
        const afterBrowser = createAssistantBrowser({
            origin: `http://127.0.0.1:${port}`,
            token: secret,
            sessions: afterStore,
        })
        await expect(afterBrowser(projectId, 'my-blog', 'studio', 'delete')).rejects.toMatchObject({
            code: 'BROWSER_DELETE_UNSUPPORTED',
        })
        const removed = await afterStore.deleteAndEnqueuePurge(projectId, 'my-blog', 'sign_out')
        expect(removed?.archiveId).toBe(afterKey!.archiveId)
        expect(await afterStore.read(projectId, 'my-blog')).toBeNull()
        const purgeResponse = await fetch(`http://127.0.0.1:${port}/command`, {
            method: 'POST',
            headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
            body: JSON.stringify({
                actor: 'studio',
                action: 'delete',
                id: removed!.archiveId,
                profileKey: '0'.repeat(64),
                ownerId: 'a'.repeat(64),
            }),
        })
        expect(purgeResponse.ok).toBe(true)
        await expect(stat(archivePath)).rejects.toThrow()
    })
})

describe('postdot-browser exclusive takeover, conversation lock, and origin bar', () => {
    test('assistant actions need no lease but respect a human lease, studio actions require one', () => {
        const control = createProfileControl({ now: () => 1_000_000 })
        // The old activation path drove the sidecar as studio without a
        // lease and always failed NOT_TAKEN. The assistant actor is the
        // lease-free internal path tab activation now uses.
        expect(() => control.assertStudioAction('profile-1')).toThrow(/Take control/)
        expect(() => control.assertAssistantAction('profile-1', {})).not.toThrow()

        const { leaseToken } = control.take('profile-1', { clientId: 'tab-1' })
        expect(() => control.assertAssistantAction('profile-1', {})).toThrow(/Studio has control/)
        expect(() =>
            control.assertStudioAction('profile-1', { clientId: 'tab-1', leaseToken })
        ).not.toThrow()
    })

    test('enforces single-tab exclusive lease, blocks steal/release from another tab, suppresses assistant screenshots, and removes 60s auto-return', async () => {
        const secret = 'e'.repeat(40)
        const id = '1'.repeat(64)
        const key = '2'.repeat(64)
        let clock = 1_000_000
        let currentUrl = 'https://blog.example/admin'
        const clicks: { x: number; y: number }[] = []

        const control = createProfileControl({
            now: () => clock,
            leaseTimeoutMs: 600_000,
        })
        const profiles = createProfiles({
            now: () => clock,
            isProtected: (profileId: string) => control.hasActiveLease(profileId),
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: clock,
                isAlive: () => true,
                getPage: async () => ({
                    url: () => currentUrl,
                    goto: async (target: string) => {
                        currentUrl = target
                    },
                    screenshot: async () => Buffer.from('jpg'),
                    mouse: {
                        click: async (x: number, y: number) => {
                            clicks.push({ x, y })
                        },
                    },
                    keyboard: {
                        press: async () => {},
                        insertText: async () => {},
                    },
                }),
                close: async () => {},
            }),
        })
        const server = createBrowserServer({
            secret,
            profiles,
            now: () => clock,
            control,
        })
        const port = await listen(server)

        const send = (body: Record<string, unknown>) =>
            fetch(`http://127.0.0.1:${port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ id, profileKey: key, ...body }),
            })

        // Tab A acquires exclusive lease.
        const takeA = await send({ actor: 'studio', action: 'take', clientId: 'tab-a' })
        expect(takeA.status).toBe(200)
        const takeABody = (await takeA.json()) as {
            leaseToken: string
            taken: boolean
            origin: string
            security: string
            control: { state: string; ownedByCaller: boolean; leaseTimeoutMs: number }
        }
        expect(takeABody.leaseToken).toMatch(/^[a-f0-9]{48}$/)
        expect(takeABody.taken).toBe(true)
        expect(takeABody.origin).toBe('https://blog.example')
        expect(takeABody.security).toBe('https')
        expect(takeABody.control).toMatchObject({
            state: 'taken',
            ownedByCaller: true,
            leaseTimeoutMs: 600_000,
        })

        // Tab B cannot steal, release, heartbeat, or send inputs.
        for (const action of ['take', 'release', 'heartbeat', 'click', 'press', 'type']) {
            const extra =
                action === 'click'
                    ? { x: 10, y: 10 }
                    : action === 'press'
                      ? { key: 'a' }
                      : action === 'type'
                        ? { text: 'hi' }
                        : {}
            const steal = await send({ actor: 'studio', action, clientId: 'tab-b', ...extra })
            expect(steal.status).toBe(409)
            expect(await steal.json()).toMatchObject({ code: 'LEASE_HELD_BY_OTHER' })
        }
        expect(clicks).toHaveLength(0)

        // Tab B can still watch read-only screenshots and sees it does not own control.
        const watchB = await send({ actor: 'studio', action: 'screenshot', clientId: 'tab-b' })
        expect(watchB.status).toBe(200)
        expect(await watchB.json()).toMatchObject({
            taken: false,
            origin: 'https://blog.example',
            security: 'https',
            control: { state: 'taken', ownedByCaller: false },
        })

        // Assistant is completely blocked (including screenshots) while taken.
        for (const action of ['open', 'screenshot']) {
            const assistantAttempt = await send({
                actor: 'assistant',
                action,
                conversationId: 'conv-1',
                ...(action === 'open' ? { url: 'https://blog.example/post' } : {}),
            })
            expect(assistantAttempt.status).toBe(409)
            expect(await assistantAttempt.json()).toMatchObject({ code: 'BROWSER_TAKEN' })
        }

        // Advance past the old 60 s timeout: lease stays active (no silent auto-return).
        clock += 65_000
        const stillBlocked = await send({
            actor: 'assistant',
            action: 'screenshot',
            conversationId: 'conv-1',
        })
        expect(stillBlocked.status).toBe(409)
        expect(await stillBlocked.json()).toMatchObject({ code: 'BROWSER_TAKEN' })

        // Tab A heartbeats and extends its lease cleanly.
        const beatA = await send({
            actor: 'studio',
            action: 'heartbeat',
            clientId: 'tab-a',
            leaseToken: takeABody.leaseToken,
        })
        expect(beatA.status).toBe(200)
        expect(await beatA.json()).toMatchObject({
            taken: true,
            control: { state: 'taken', ownedByCaller: true, leaseExpiresAt: clock + 600_000 },
        })

        // Tab A explicitly releases control -> Assistant regains access.
        const releaseA = await send({
            actor: 'studio',
            action: 'release',
            clientId: 'tab-a',
            leaseToken: takeABody.leaseToken,
        })
        expect(releaseA.status).toBe(200)
        expect(await releaseA.json()).toMatchObject({
            taken: false,
            control: { state: 'assistant', ownedByCaller: false },
        })

        const assistantAfterRelease = await send({
            actor: 'assistant',
            action: 'screenshot',
            conversationId: 'conv-1',
        })
        expect(assistantAfterRelease.status).toBe(200)
    })

    test('transitions an abandoned lease into paused state instead of resuming the assistant blindly', async () => {
        const secret = 'f'.repeat(40)
        const id = '3'.repeat(64)
        const key = '4'.repeat(64)
        let clock = 2_000_000

        const control = createProfileControl({
            now: () => clock,
            leaseTimeoutMs: 600_000,
        })
        const profiles = createProfiles({
            now: () => clock,
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: clock,
                isAlive: () => true,
                getPage: async () => ({
                    url: () => 'https://blog.example/login',
                    screenshot: async () => Buffer.from('jpg'),
                }),
                close: async () => {},
            }),
        })
        const server = createBrowserServer({
            secret,
            profiles,
            now: () => clock,
            control,
        })
        const port = await listen(server)

        const send = (body: Record<string, unknown>) =>
            fetch(`http://127.0.0.1:${port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ id, profileKey: key, ...body }),
            })

        const take = await send({ actor: 'studio', action: 'take', clientId: 'abandoned-tab' })
        expect(take.status).toBe(200)

        // Tab closes without heartbeat; advance clock past the generous timeout.
        clock += 600_000

        // Assistant must NOT resume blindly; it sees BROWSER_PAUSED.
        const assistantAttempt = await send({
            actor: 'assistant',
            action: 'screenshot',
            conversationId: 'conv-1',
        })
        expect(assistantAttempt.status).toBe(409)
        expect(await assistantAttempt.json()).toMatchObject({ code: 'BROWSER_PAUSED' })

        // Studio sees paused state with reason.
        const frame = await send({ actor: 'studio', action: 'screenshot', clientId: 'new-tab' })
        expect(frame.status).toBe(200)
        expect(await frame.json()).toMatchObject({
            taken: false,
            control: {
                state: 'paused',
                pauseReason: 'lease_expired',
                ownedByCaller: false,
            },
        })

        // Explicit resume returns control to the assistant.
        const resume = await send({ actor: 'studio', action: 'resume', clientId: 'new-tab' })
        expect(resume.status).toBe(200)
        expect(await resume.json()).toMatchObject({
            taken: false,
            control: { state: 'assistant', pauseReason: null },
        })

        const assistantResumed = await send({
            actor: 'assistant',
            action: 'screenshot',
            conversationId: 'conv-1',
        })
        expect(assistantResumed.status).toBe(200)
    })

    test('prevents interleaving across conversations with per-profile conversation lock', async () => {
        const secret = 'g'.repeat(40)
        const id = '5'.repeat(64)
        const key = '6'.repeat(64)
        const clock = 3_000_000
        let currentUrl = 'https://blog.example/'

        const control = createProfileControl({ now: () => clock })
        const profiles = createProfiles({
            now: () => clock,
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: clock,
                isAlive: () => true,
                getPage: async () => ({
                    url: () => currentUrl,
                    goto: async (target: string) => {
                        currentUrl = target
                    },
                    screenshot: async () => Buffer.from('jpg'),
                }),
                close: async () => {},
            }),
        })
        const server = createBrowserServer({ secret, profiles, now: () => clock, control })
        const port = await listen(server)

        const send = (body: Record<string, unknown>) =>
            fetch(`http://127.0.0.1:${port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ id, profileKey: key, ...body }),
            })

        // Conversation A acquires the profile lock.
        const openA = await send({
            actor: 'assistant',
            action: 'open',
            conversationId: 'conv-a',
            url: 'https://blog.example/draft',
        })
        expect(openA.status).toBe(200)

        // Conversation B cannot interleave on the same profile.
        const openB = await send({
            actor: 'assistant',
            action: 'open',
            conversationId: 'conv-b',
            url: 'https://other.example/',
        })
        expect(openB.status).toBe(409)
        expect(await openB.json()).toMatchObject({ code: 'CONVERSATION_BUSY' })

        // Conversation B cannot unlock Conversation A's lock.
        const wrongUnlock = await send({
            actor: 'assistant',
            action: 'unlock',
            conversationId: 'conv-b',
        })
        expect(wrongUnlock.status).toBe(200)
        expect(await wrongUnlock.json()).toEqual({ unlocked: false })

        // Studio viewing from Conversation B sees busyInOtherConversation: true.
        const studioInB = await send({
            actor: 'studio',
            action: 'screenshot',
            clientId: 'tab-1',
            conversationId: 'conv-b',
        })
        expect(studioInB.status).toBe(200)
        expect(await studioInB.json()).toMatchObject({
            control: { state: 'assistant', busy: true, busyInOtherConversation: true },
        })

        // Conversation A continues and then unlocks.
        const shotA = await send({
            actor: 'assistant',
            action: 'screenshot',
            conversationId: 'conv-a',
        })
        expect(shotA.status).toBe(200)

        const unlockA = await send({
            actor: 'assistant',
            action: 'unlock',
            conversationId: 'conv-a',
        })
        expect(unlockA.status).toBe(200)
        expect(await unlockA.json()).toEqual({ unlocked: true })

        // Now Conversation B can use the profile.
        const openBAfter = await send({
            actor: 'assistant',
            action: 'open',
            conversationId: 'conv-b',
            url: 'https://other.example/',
        })
        expect(openBAfter.status).toBe(200)
    })

    test('reports authoritative origin and security state and rejects stale clicks after cross-origin navigation', async () => {
        expect(describePageOrigin('https://ghost.example/admin')).toEqual({
            url: 'https://ghost.example/admin',
            origin: 'https://ghost.example',
            security: 'https',
        })
        expect(describePageOrigin('http://plain.example:8080/login')).toEqual({
            url: 'http://plain.example:8080/login',
            origin: 'http://plain.example:8080',
            security: 'http',
        })
        expect(describePageOrigin('about:blank')).toEqual({
            url: 'about:blank',
            origin: 'about:blank',
            security: 'other',
        })

        const secret = 'h'.repeat(40)
        const id = '7'.repeat(64)
        const key = '8'.repeat(64)
        let currentUrl = 'https://ghost.example/admin'
        const clicks: { x: number; y: number }[] = []

        const control = createProfileControl()
        const profiles = createProfiles({
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: Date.now(),
                isAlive: () => true,
                getPage: async () => ({
                    url: () => currentUrl,
                    screenshot: async () => Buffer.from('jpg'),
                    mouse: {
                        click: async (x: number, y: number) => {
                            clicks.push({ x, y })
                        },
                    },
                }),
                close: async () => {},
            }),
        })
        const server = createBrowserServer({ secret, profiles, control })
        const port = await listen(server)

        const send = (body: Record<string, unknown>) =>
            fetch(`http://127.0.0.1:${port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ id, profileKey: key, ...body }),
            })

        const take = (await (
            await send({ actor: 'studio', action: 'take', clientId: 'tab-origin' })
        ).json()) as { leaseToken: string }

        // Click matching current origin lands.
        const matchingClick = await send({
            actor: 'studio',
            action: 'click',
            clientId: 'tab-origin',
            leaseToken: take.leaseToken,
            x: 100,
            y: 200,
            expectedOrigin: 'https://ghost.example',
        })
        expect(matchingClick.status).toBe(200)
        expect(clicks).toEqual([{ x: 100, y: 200 }])

        // Page redirects to an unencrypted HTTP origin.
        currentUrl = 'http://phish.example/login'
        const staleClick = await send({
            actor: 'studio',
            action: 'click',
            clientId: 'tab-origin',
            leaseToken: take.leaseToken,
            x: 120,
            y: 220,
            expectedOrigin: 'https://ghost.example',
        })
        expect(staleClick.status).toBe(409)
        expect(await staleClick.json()).toMatchObject({ code: 'STALE_CLICK' })
        expect(clicks).toHaveLength(1)

        // Screenshot reports the real HTTP origin and insecure state.
        const frame = await send({
            actor: 'studio',
            action: 'screenshot',
            clientId: 'tab-origin',
            leaseToken: take.leaseToken,
        })
        expect(frame.status).toBe(200)
        expect(await frame.json()).toMatchObject({
            url: 'http://phish.example/login',
            origin: 'http://phish.example',
            security: 'http',
        })
    })

    test('protects an actively leased profile from idle eviction until released', async () => {
        let clock = 4_000_000
        let closed = 0
        const closedDone = Promise.withResolvers<void>()
        const id = '9'.repeat(64)
        const key = Buffer.alloc(32, 9)

        const control = createProfileControl({ now: () => clock, leaseTimeoutMs: 600_000 })
        const profiles = createProfiles({
            now: () => clock,
            idleMs: 60_000,
            isProtected: (profileId: string) => control.hasActiveLease(profileId),
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: clock,
                isAlive: () => true,
                getPage: async () => ({ url: () => 'https://blog.example' }),
                close: async () => {
                    closed++
                    closedDone.resolve()
                },
            }),
        })

        await profiles.run(id, key, async () => 'ok')
        const { leaseToken } = control.take(id, { clientId: 'tab-a' })

        // Advance past idleMs while lease is still active: profile must stay open.
        clock += 120_000
        await profiles.sweepNow()
        await profiles.run(id, key, async () => 'still-open')
        expect(closed).toBe(0)

        // Release lease and advance past idleMs again: idle profile is now evicted.
        control.release(id, { clientId: 'tab-a', leaseToken })
        clock += 120_000
        await profiles.sweepNow()
        await closedDone.promise
        expect(closed).toBe(1)
    })
})

describe('postdot-browser lifetime bounds', () => {
    test('recycles only at a quiet gap, saving the archive so sign-ins survive reopen', async () => {
        let clock = 1_000_000
        const id = '7'.repeat(64)
        const key = Buffer.alloc(32, 7)
        let opens = 0
        const jar: { archive: { cookie: string } | null } = { archive: null }
        const closes: ({ save?: boolean } | undefined)[] = []
        const profiles = createProfiles({
            now: () => clock,
            idleMs: 3_600_000,
            maxAgeMs: 60_000,
            recycleQuietMs: 30_000,
            openProfile: async (_id: string, _key: Buffer, slot: number) => {
                opens++
                const cookieAtOpen = jar.archive?.cookie ?? ''
                return {
                    slot,
                    lastUsed: clock,
                    isAlive: () => true,
                    getPage: async () => ({
                        url: () => 'https://blog.example',
                        cookie: cookieAtOpen,
                    }),
                    close: async (options?: { save?: boolean }) => {
                        closes.push(options)
                        if (options?.save) jar.archive = { cookie: 'session=abc' }
                    },
                }
            },
        })

        await profiles.run(id, key, async () => 'open')
        expect(opens).toBe(1)

        // Past the age bound but still active (a command just ran):
        // no restart may land inside the active task.
        clock += 70_000
        await profiles.run(id, key, async () => 'used-again')
        await profiles.sweepNow()
        await profiles.run(id, key, async () => 'still-open')
        expect(opens).toBe(1)

        // Two quiet minutes pass with no command: the sweep recycles,
        // saving first, and the reopened profile carries the sign-in.
        clock += 31_000
        await profiles.sweepNow()
        const cookie = await profiles.run(
            id,
            key,
            async (profile: { getPage: () => Promise<{ cookie: string }> }) => {
                const page = await profile.getPage()
                return page.cookie
            }
        )
        expect(opens).toBe(2)
        expect(closes[0]?.save).toBe(true)
        expect(jar.archive).toEqual({ cookie: 'session=abc' })
        expect(cookie).toBe('session=abc')
        expect(profiles.consumeRestarted(id)).toBe(true)
        expect(profiles.consumeRestarted(id)).toBe(false)
        await profiles.stop()
    })

    test('does not recycle a protected profile until protection ends', async () => {
        let clock = 2_000_000
        const id = '8'.repeat(64)
        const key = Buffer.alloc(32, 8)
        let watched = true
        let opens = 0
        const profiles = createProfiles({
            now: () => clock,
            idleMs: 3_600_000,
            maxAgeMs: 60_000,
            recycleQuietMs: 30_000,
            openProfile: async (_id: string, _key: Buffer, slot: number) => {
                opens++
                return {
                    slot,
                    lastUsed: clock,
                    isAlive: () => true,
                    getPage: async () => ({ url: () => 'https://blog.example' }),
                    close: async () => {},
                }
            },
        })
        profiles.addProtectionCheck(() => watched)

        await profiles.run(id, key, async () => 'ok')
        clock += 120_000
        await profiles.sweepNow()
        await profiles.run(id, key, async () => 'still-open')
        expect(opens).toBe(1)

        watched = false
        clock += 31_000
        await profiles.sweepNow()
        await profiles.run(id, key, async () => 'restarted')
        expect(opens).toBe(2)
        await profiles.stop()
    })

    test('rechecks protection inside the queued restart task', async () => {
        let clock = 3_000_000
        const id = '9'.repeat(64)
        const key = Buffer.alloc(32, 9)
        let opens = 0
        const control = createProfileControl({ now: () => clock, leaseTimeoutMs: 600_000 })
        const profiles = createProfiles({
            now: () => clock,
            idleMs: 3_600_000,
            maxAgeMs: 60_000,
            recycleQuietMs: 30_000,
            isProtected: (profileId: string) => control.hasActiveLease(profileId),
            openProfile: async (_id: string, _key: Buffer, slot: number) => {
                opens++
                return {
                    slot,
                    lastUsed: clock,
                    isAlive: () => true,
                    getPage: async () => ({ url: () => 'https://blog.example' }),
                    close: async () => {},
                }
            },
        })

        await profiles.run(id, key, async () => 'ok')
        clock += 120_000
        await profiles.sweepNow()
        // The lease lands after the scan enqueued the restart but
        // before its task runs: the recheck must stop the restart.
        control.take(id, { clientId: 'tab-a' })
        await profiles.run(id, key, async () => 'still-open')
        expect(opens).toBe(1)
        await profiles.stop()
    })

    test('a paused profile is protected from recycling until resumed', async () => {
        let clock = 4_000_000
        const id = '6'.repeat(64)
        const key = Buffer.alloc(32, 6)
        let opens = 0
        const control = createProfileControl({ now: () => clock, leaseTimeoutMs: 10_000 })
        const profiles = createProfiles({
            now: () => clock,
            idleMs: 3_600_000,
            maxAgeMs: 60_000,
            recycleQuietMs: 30_000,
            isProtected: (profileId: string) =>
                control.hasActiveLease(profileId) ||
                control.describe(profileId, {}).state === 'paused',
            openProfile: async (_id: string, _key: Buffer, slot: number) => {
                opens++
                return {
                    slot,
                    lastUsed: clock,
                    isAlive: () => true,
                    getPage: async () => ({ url: () => 'https://blog.example' }),
                    close: async () => {},
                }
            },
        })

        await profiles.run(id, key, async () => 'ok')
        control.take(id, { clientId: 'tab-a' })
        // The lease lapses into paused; aged and quiet must not recycle.
        clock += 120_000
        await profiles.sweepNow()
        await profiles.run(id, key, async () => 'still-open')
        expect(opens).toBe(1)

        control.resume(id, { clientId: 'tab-a' })
        clock += 31_000
        await profiles.sweepNow()
        await profiles.run(id, key, async () => 'restarted')
        expect(opens).toBe(2)
        await profiles.stop()
    })

    test('restores the current tab after a restart and opens the others when shown', async () => {
        function makeTrackedPage(initialUrl: string, titleText: string) {
            const emitter = new EventEmitter()
            const state = { url: initialUrl, closed: false }
            return Object.assign(emitter, {
                url: () => state.url,
                title: async () => titleText,
                isClosed: () => state.closed,
                bringToFront: async () => {},
                goto: async (url: string) => {
                    state.url = url
                },
                close: async () => {
                    state.closed = true
                    emitter.emit('close')
                },
                opener: async () => null,
            })
        }

        const start = makeTrackedPage('https://app.example/start', 'Start')
        const first = makeTrackedPage('https://app.example/first', 'First')
        const second = makeTrackedPage('https://app.example/second', 'Second')
        const sourcePages = [start, first, second]
        const sourceContext = Object.assign(new EventEmitter(), {
            pages: () => sourcePages,
            newPage: async () => makeTrackedPage('about:blank', ''),
        })
        const source = await createPageTracker(sourceContext)
        const snapshot = await source.snapshotPages()
        expect(snapshot).toEqual({
            tabs: [
                { url: 'https://app.example/start', title: 'Start' },
                { url: 'https://app.example/first', title: 'First' },
                { url: 'https://app.example/second', title: 'Second' },
            ],
            activeIndex: 2,
        })

        const restoredPages: ReturnType<typeof makeTrackedPage>[] = []
        const targetContext = Object.assign(new EventEmitter(), {
            pages: () => restoredPages.filter(page => !page.isClosed()),
            newPage: async () => {
                const page = makeTrackedPage('about:blank', '')
                restoredPages.push(page)
                return page
            },
        })
        const target = await createPageTracker(targetContext)
        await target.restorePages(snapshot)

        const openUrls = () => target.listPages().map(page => page.url())
        expect(openUrls()).toEqual(['https://app.example/second'])
        expect(target.current?.url()).toBe('https://app.example/second')
        expect((await target.showByUrl('https://app.example/first'))?.url()).toBe(
            'https://app.example/first'
        )
        expect(target.current?.url()).toBe('https://app.example/first')
        // A tab nobody opened again is still a tab for the next restart.
        expect((await target.snapshotPages()).tabs.map(tab => tab.url)).toContain(
            'https://app.example/start'
        )
    })

    test('closes tabs out of sight, but none that would lose something', async () => {
        const idle = { linked: false, busy: false, storage: null, scroll: [0, 0] }
        const states: Record<string, object | Error> = {
            'https://app.example/current': idle,
            'https://app.example/idle': idle,
            'https://app.example/typing': { ...idle, busy: true },
            'https://app.example/stuck': new Error('no answer'),
            'https://login.example/popup': { ...idle, linked: true },
            'https://app.example/waiting-for-popup': idle,
        }
        const pages = new Map<string, ReturnType<typeof makePage>>()
        function makePage(url: string) {
            const state = { closed: false }
            const emitter = new EventEmitter()
            return Object.assign(emitter, {
                url: () => url,
                title: async () => 'Title',
                isClosed: () => state.closed,
                bringToFront: async () => {},
                opener: async (): Promise<unknown> =>
                    url.includes('popup') && url.includes('login')
                        ? pages.get('https://app.example/waiting-for-popup')
                        : null,
                frames: () => [
                    {
                        evaluate: async () => {
                            const answer = states[url]
                            if (answer instanceof Error) throw answer
                            return answer
                        },
                    },
                ],
                close: async () => {
                    state.closed = true
                    emitter.emit('close')
                },
            })
        }
        for (const url of Object.keys(states)) pages.set(url, makePage(url))
        const context = Object.assign(new EventEmitter(), {
            pages: () => [...pages.values()],
            newPage: async () => makePage('about:blank'),
        })
        const tracker = await createPageTracker(context)
        tracker.setCurrent(pages.get('https://app.example/current'))

        expect(await tracker.sleepIdlePages({ idleMs: 1000, now: 0 })).toBe(0)
        expect(await tracker.sleepIdlePages({ idleMs: 1000, now: 999 })).toBe(0)
        expect(await tracker.sleepIdlePages({ idleMs: 1000, now: 1000 })).toBe(1)
        expect(tracker.listPages().map(page => page.url())).toEqual(
            Object.keys(states).filter(url => url !== 'https://app.example/idle')
        )
        expect((await tracker.snapshotPages()).tabs).toHaveLength(6)
    })

    function memoryBoundProfiles(readings: number[]) {
        let nowMs = 1_000_000
        const closed: string[] = []
        const restored: string[] = []
        const profiles = createProfiles({
            now: () => nowMs,
            memoryRatio: async () => readings.shift() ?? 0,
            openProfile: async (id: string) => ({
                isAlive: () => true,
                save: async () => {},
                close: async ({ save }: { save: boolean }) => {
                    closed.push(`${id[0]}:${save}`)
                },
                pageTracker: {
                    snapshotPages: async () => ({ tabs: [], activeIndex: -1 }),
                    restorePages: async () => {
                        restored.push(id[0] ?? '')
                    },
                },
            }),
        } as never)
        return {
            closed,
            restored,
            signOut: (letter: string) => profiles.delete(letter.repeat(64)),
            advance: (ms: number) => {
                nowMs += ms
            },
            open: (letter: string) =>
                profiles.run(letter.repeat(64), Buffer.alloc(32, 1), async () => letter),
            stop: () => profiles.stop(),
        }
    }

    test('short of memory, saves and closes an unused browser to let one more in', async () => {
        const pool = memoryBoundProfiles([0.9, 0.5])
        await pool.open('a')
        pool.advance(60_000)
        expect(await pool.open('b')).toBe('b')
        expect(pool.closed).toEqual(['a:true'])
        // Whoever was using it finds the same tabs when they come back.
        await pool.open('a')
        expect(pool.restored).toEqual(['a'])
        await pool.stop()
    })

    test('signing out forgets the tabs of a browser closed for lack of memory', async () => {
        const pool = memoryBoundProfiles([0.9, 0.5])
        await pool.open('a')
        pool.advance(60_000)
        await pool.open('b')
        await pool.signOut('a')
        await pool.open('a')
        expect(pool.restored).toEqual([])
        await pool.stop()
    })

    test('short of memory with every browser in use, refuses one more and keeps the others', async () => {
        const pool = memoryBoundProfiles([0.9, 0.9])
        await pool.open('a')
        pool.advance(5_000)
        await expect(pool.open('b')).rejects.toMatchObject({ status: 429, code: 'WORKER_FULL' })
        expect(pool.closed).toEqual([])
        expect(await pool.open('a')).toBe('a')
        await pool.stop()
    })

    test('reads how full the container is, leaving out cache the kernel can drop', async () => {
        const root = await mkdtemp(join(tmpdir(), 'postdot-cgroup-'))
        try {
            expect(await readMemoryRatio(root)).toBeNull()
            await writeFile(join(root, 'memory.current'), '900\n')
            await writeFile(join(root, 'memory.stat'), 'anon 500\ninactive_file 100\n')
            await writeFile(join(root, 'memory.max'), 'max\n')
            expect(await readMemoryRatio(root)).toBeNull()
            await writeFile(join(root, 'memory.max'), '1000\n')
            expect(await readMemoryRatio(root)).toBe(0.8)
        } finally {
            await rm(root, { recursive: true, force: true })
        }
    })

    test('bounds pending popup records, dropping the oldest', async () => {
        const contextEmitter = new EventEmitter()
        const openerEmitter = new EventEmitter()
        const opener = Object.assign(openerEmitter, {
            url: () => 'https://app.example/start',
            isClosed: () => false,
            bringToFront: async () => {},
            opener: async () => null,
        })
        function makePopup(index: number) {
            const emitter = new EventEmitter()
            let closed = false
            return Object.assign(emitter, {
                url: () => `https://popup.example/p${index}`,
                title: async () => `Popup ${index}`,
                isClosed: () => closed,
                bringToFront: async () => {},
                opener: async () => opener,
                simulateClose() {
                    closed = true
                    emitter.emit('close')
                },
            })
        }
        type FakePopup = ReturnType<typeof makePopup>
        const createdPages: (typeof opener | FakePopup)[] = [opener]
        const context = Object.assign(contextEmitter, {
            pages: () => createdPages.filter(page => !page.isClosed()),
            newPage: async () => opener,
        })
        const tracker = await createPageTracker(context)

        // Panel-only use never drains: without the bound every popup
        // would stay retained. Each popup closes itself, so the live
        // page bound does not hide the accumulation.
        const total = maxTrackedOpenedTabs + 36
        for (let index = 1; index <= total; index++) {
            const popup = makePopup(index)
            createdPages.push(popup)
            contextEmitter.emit('page', popup)
            popup.simulateClose()
        }

        const drained = await tracker.drainOpenedTabs()
        expect(drained).toHaveLength(3)
        expect(drained[0]?.url).toBe(`https://popup.example/p${total - maxTrackedOpenedTabs + 1}`)
    })

    test('still reports a closed popup as site-opened while its page is referenced', async () => {
        const contextEmitter = new EventEmitter()
        const openerEmitter = new EventEmitter()
        const opener = Object.assign(openerEmitter, {
            url: () => 'https://app.example/start',
            isClosed: () => false,
            bringToFront: async () => {},
            opener: async () => null,
        })
        const popupEmitter = new EventEmitter()
        let popupClosed = false
        const popup = Object.assign(popupEmitter, {
            url: () => 'https://oauth.example/authorize',
            isClosed: () => popupClosed,
            bringToFront: async () => {},
            opener: async () => opener,
        })
        const createdPages = [opener, popup]
        const context = Object.assign(contextEmitter, {
            pages: () => createdPages.filter(page => !page.isClosed()),
            newPage: async () => opener,
        })
        const tracker = await createPageTracker(context)
        contextEmitter.emit('page', popup)
        popupClosed = true
        popupEmitter.emit('close')
        // Flush the opener-link microtask recorded at attach time.
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(tracker.isSiteOpened(popup)).toBe(true)
        expect(await tracker.openerOf(popup)).toBe(opener)
    })

    test('evicts idle control states past the cap but never a leased one', () => {
        const control = createProfileControl({ maxStates: 3, now: () => 1_000_000 })
        control.resize('a'.repeat(64))
        control.assertAssistantAction('b'.repeat(64), {})
        control.assertAssistantAction('c'.repeat(64), {})
        control.take('b'.repeat(64), { clientId: 'tab-a' })

        // Creating a fourth state evicts the oldest idle one ('a'),
        // whose epoch resets; the leased state survives.
        control.assertAssistantAction('d'.repeat(64), {})
        expect(control.describe('a'.repeat(64), {}).epoch).toBe(0)
        expect(control.describe('b'.repeat(64), {}).state).toBe('taken')

        // The next admission evicts 'c', still sparing the lease.
        control.assertAssistantAction('e'.repeat(64), {})
        expect(control.describe('c'.repeat(64), {}).epoch).toBe(0)
        expect(control.describe('b'.repeat(64), {}).state).toBe('taken')
    })

    test('eviction reconciles lapsed locks and spares paused states', () => {
        let clock = 0
        const control = createProfileControl({
            now: () => clock,
            maxStates: 3,
            leaseTimeoutMs: 1_000,
            conversationLockTimeoutMs: 1_000,
        })
        const a = 'a'.repeat(64)
        const b = 'b'.repeat(64)
        const c = 'c'.repeat(64)
        const d = 'd'.repeat(64)
        const e = 'e'.repeat(64)
        control.assertAssistantAction(a, { conversationId: 'conv-1' })
        control.take(b, { clientId: 'tab-a' })
        control.resize(c)

        // Both the lock (a) and the lease (b) lapse. Admitting d must
        // reconcile a first: its lock is gone, so a is the idle one
        // evicted, even though b is older in lease terms.
        clock = 5_000
        control.assertAssistantAction(d, {})
        expect(control.describe(c, {}).epoch).toBe(1)
        expect(control.describe(b, {}).state).toBe('paused')

        // Admitting e skips the paused b (protected) and evicts c.
        control.assertAssistantAction(e, {})
        expect(control.describe(c, {}).epoch).toBe(0)
        expect(control.describe(b, {}).state).toBe('paused')
    })
})

describe('postdot-browser streaming uploads, submit policy, and download denial', () => {
    test('streams POST /upload to disk, passes file path to setInputFiles, cleans up temp files, and enforces domain and origin limits', async () => {
        const secret = 'f'.repeat(40)
        const id = 'a'.repeat(64)
        const key = 'b'.repeat(64)
        let currentUrl = 'https://blog.example.com/editor'
        const uploaded = { path: null as string | null, content: null as string | null }
        const submittedSelectors: string[] = []

        const profiles = createProfiles({
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: Date.now(),
                isAlive: () => true,
                getPage: async () => ({
                    url: () => currentUrl,
                    locator: (selector: string) => {
                        const locator = {
                            setInputFiles: async (filePath: string) => {
                                uploaded.path = filePath
                                uploaded.content = await readFile(filePath, 'utf8')
                            },
                            click: async () => {
                                submittedSelectors.push(selector)
                            },
                        }
                        return { ...locator, first: () => locator }
                    },
                }),
                close: async () => {},
            }),
        })
        const server = createBrowserServer({ secret, profiles })
        const port = await listen(server)

        // Streaming upload succeeds on an allowed domain and cleans up the temp file afterward.
        const uploadMeta = encodeURIComponent(
            JSON.stringify({
                id,
                profileKey: key,
                actor: 'assistant',
                conversationId: 'conv-upload',
                selector: 'input[type=file]',
                fileName: 'photo.txt',
                mimeType: 'text/plain',
                allowedDomains: ['blog.example.com'],
            })
        )
        const okUpload = await fetch(`http://127.0.0.1:${port}/upload`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${secret}`,
                'content-type': 'text/plain',
                'x-postdot-browser-meta': uploadMeta,
            },
            body: 'streamed-file-payload',
        })
        expect(okUpload.status).toBe(200)
        const okBody = (await okUpload.json()) as {
            uploaded: boolean
            fileName: string
            bytes: number
            origin: string
        }
        expect(okBody.uploaded).toBe(true)
        expect(okBody.fileName).toBe('photo.txt')
        expect(okBody.bytes).toBe('streamed-file-payload'.length)
        expect(okBody.origin).toBe('https://blog.example.com')
        expect(uploaded.content).toBe('streamed-file-payload')
        expect(uploaded.path).not.toBeNull()
        // Temp upload directory is removed after the request completes.
        await expect(stat(uploaded.path!)).rejects.toThrow()

        // Disallowed domain is rejected on /upload with 403 DOMAIN_NOT_ALLOWED.
        currentUrl = 'https://other.example.net/form'
        const blockedUpload = await fetch(`http://127.0.0.1:${port}/upload`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${secret}`,
                'content-type': 'text/plain',
                'x-postdot-browser-meta': uploadMeta,
            },
            body: 'should-not-upload',
        })
        expect(blockedUpload.status).toBe(403)
        expect(await blockedUpload.json()).toMatchObject({ code: 'DOMAIN_NOT_ALLOWED' })

        // submit rejects expectedOrigin mismatch with 409 ORIGIN_CHANGED.
        const originMismatch = await fetch(`http://127.0.0.1:${port}/command`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${secret}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                id,
                profileKey: key,
                actor: 'assistant',
                action: 'submit',
                conversationId: 'conv-upload',
                selector: 'button[type=submit]',
                expectedOrigin: 'https://blog.example.com',
            }),
        })
        expect(originMismatch.status).toBe(409)
        expect(await originMismatch.json()).toMatchObject({ code: 'ORIGIN_CHANGED' })
        expect(submittedSelectors).toHaveLength(0)

        // submit succeeds when origin and allowedDomains match.
        currentUrl = 'https://blog.example.com/editor'
        const okSubmit = await fetch(`http://127.0.0.1:${port}/command`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${secret}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                id,
                profileKey: key,
                actor: 'assistant',
                action: 'submit',
                conversationId: 'conv-upload',
                selector: 'button[type=submit]',
                expectedOrigin: 'https://blog.example.com',
                allowedDomains: ['blog.example.com'],
            }),
        })
        expect(okSubmit.status).toBe(200)
        expect(await okSubmit.json()).toMatchObject({ submitted: true })
        expect(submittedSelectors).toEqual(['button[type=submit]'])
    })

    test('runs a retried command once per idempotency key', async () => {
        const secret = 'i'.repeat(40)
        const id = 'a'.repeat(64)
        const key = 'b'.repeat(64)
        const clicks: string[] = []

        const profiles = createProfiles({
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: Date.now(),
                isAlive: () => true,
                getPage: async () => ({
                    url: () => 'https://blog.example.com/editor',
                    locator: (selector: string) => {
                        const locator = {
                            click: async () => {
                                clicks.push(selector)
                            },
                        }
                        return { ...locator, first: () => locator }
                    },
                }),
                close: async () => {},
            }),
        })
        const server = createBrowserServer({ secret, profiles })
        const port = await listen(server)

        const command = (idempotencyKey: string, profileId: string = id) =>
            fetch(`http://127.0.0.1:${port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id: profileId,
                    profileKey: key,
                    actor: 'assistant',
                    action: 'click',
                    conversationId: 'conv-idempotent',
                    selector: 'button[type=submit]',
                    idempotencyKey,
                }),
            })

        const first = await command('retry-key-1')
        expect(first.status).toBe(200)
        // A retry with the same key returns the first outcome, not a second click.
        const retry = await command('retry-key-1')
        expect(retry.status).toBe(200)
        expect(await retry.json()).toEqual(await first.json())
        expect(clicks).toEqual(['button[type=submit]'])

        // A new key is a new command.
        const fresh = await command('retry-key-2')
        expect(fresh.status).toBe(200)
        expect(clicks).toHaveLength(2)

        // The cache is per profile: the same key on another profile runs.
        const otherProfile = await command('retry-key-1', 'c'.repeat(64))
        expect(otherProfile.status).toBe(200)
        expect(clicks).toHaveLength(3)
        await profiles.stop()
    })

    test('reports whether a click or Enter would submit, by control kind', async () => {
        const secret = 'p'.repeat(40)
        const id = 'a'.repeat(64)
        const key = 'b'.repeat(64)

        // Minimal element fakes: the real probe function runs against them,
        // the same way Playwright runs it in the page.
        const fakeElement = (spec: {
            tagName: string
            type?: string
            form?: object | null
            label?: string
        }) => {
            const element = {
                nodeType: 1,
                tagName: spec.tagName,
                form: spec.form === undefined ? {} : spec.form,
                innerText: spec.label ?? '',
                textContent: spec.label ?? '',
                getAttribute: (name: string) =>
                    name === 'type'
                        ? (spec.type ?? null)
                        : name === 'value'
                          ? (spec.label ?? null)
                          : null,
                closest: () => element,
            }
            return element
        }
        const submitButton = fakeElement({ tagName: 'BUTTON', type: 'submit', label: 'Publish' })
        const textInput = fakeElement({ tagName: 'INPUT', type: 'text' })
        const textarea = fakeElement({ tagName: 'TEXTAREA' })
        const locatedSelectors: string[] = []
        let activeElement: unknown = textInput

        const profiles = createProfiles({
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: Date.now(),
                isAlive: () => true,
                getPage: async () => ({
                    url: () => 'https://blog.example.com/editor',
                    locator: (selector: string) => {
                        const locator = {
                            evaluate: async (
                                fn: (target: unknown, arg: unknown) => unknown,
                                arg: unknown
                            ) => {
                                locatedSelectors.push(selector)
                                return fn(
                                    selector === 'button[type=submit]' ? submitButton : textInput,
                                    arg
                                )
                            },
                            evaluateAll: async (
                                fn: (target: unknown, arg: unknown) => unknown,
                                arg: unknown
                            ) => {
                                locatedSelectors.push(selector)
                                return fn(
                                    selector === '#nowhere'
                                        ? []
                                        : [
                                              selector === 'button[type=submit]'
                                                  ? submitButton
                                                  : textInput,
                                          ],
                                    arg
                                )
                            },
                        }
                        return { ...locator, first: () => locator }
                    },
                    evaluate: async (fn: (target: unknown) => unknown, arg: unknown) => {
                        ;(globalThis as { document?: unknown }).document = {
                            activeElement,
                            body: { tagName: 'BODY' },
                        }
                        try {
                            return fn(arg)
                        } finally {
                            delete (globalThis as { document?: unknown }).document
                        }
                    },
                }),
                close: async () => {},
            }),
        })
        const server = createBrowserServer({ secret, profiles })
        const port = await listen(server)

        const probe = async (input: Record<string, unknown>) => {
            const response = await fetch(`http://127.0.0.1:${port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id,
                    profileKey: key,
                    actor: 'assistant',
                    action: 'probeSubmit',
                    conversationId: 'conv-probe',
                    ...input,
                }),
            })
            expect(response.status).toBe(200)
            return (await response.json()) as { wouldSubmit: boolean }
        }

        // A click on a submit button parks; a click into a text field never does.
        expect(await probe({ selector: 'button[type=submit]' })).toMatchObject({
            wouldSubmit: true,
            targetKind: 'submit-button',
            targetLabel: 'Publish',
        })
        expect(await probe({ selector: '#title' })).toMatchObject({ wouldSubmit: false })
        // A selector that matches nothing is told apart from a control that sends nothing.
        expect(await probe({ selector: '#nowhere' })).toMatchObject({ missing: true })
        // Enter in the focused text field submits; in a textarea only the
        // Ctrl+Enter post shortcut does.
        activeElement = textInput
        expect(await probe({ key: 'Enter' })).toMatchObject({
            wouldSubmit: true,
            targetKind: 'enter-in-form',
        })
        activeElement = textarea
        expect(await probe({ key: 'Enter' })).toMatchObject({ wouldSubmit: false })
        expect(await probe({ key: 'Control+Enter' })).toMatchObject({
            wouldSubmit: true,
            targetKind: 'post-shortcut',
        })
        expect(locatedSelectors).toEqual(['button[type=submit]', '#title', '#nowhere'])
        await profiles.stop()
    })

    test('probe and click resolve a multi-match selector to its first element', async () => {
        const secret = 'p'.repeat(40)
        const id = 'a'.repeat(64)
        const key = 'b'.repeat(64)

        // Playwright locators are strict: evaluating or clicking a locator
        // that resolves to several elements throws. Result links on search
        // pages commonly match more than one element (title link, thumbnail
        // link), so probe/click must resolve the first match instead of
        // failing the check (which parks every such click as unchecked).
        const anchor = {
            nodeType: 1,
            tagName: 'A',
            form: undefined,
            innerText: 'Ada Lovelace',
            textContent: 'Ada Lovelace',
            getAttribute: (name: string) =>
                name === 'href' ? '/wiki/Ada_Lovelace' : name === 'type' ? null : null,
            closest: () => anchor,
        }
        const submitButton = {
            nodeType: 1,
            tagName: 'BUTTON',
            form: {},
            innerText: 'Publish',
            textContent: 'Publish',
            getAttribute: (name: string) => (name === 'type' ? 'submit' : null),
            closest: () => submitButton,
        }
        let matches: unknown[] = [anchor, anchor]
        const strictError = () => {
            throw new Error('strict mode violation: locator resolved to 2 elements')
        }
        const makeLocator = (strict: boolean) => ({
            first: () => makeLocator(false),
            evaluate: async (fn: (target: unknown, arg: unknown) => unknown, arg: unknown) => {
                if (strict) strictError()
                return fn(anchor, arg)
            },
            // evaluateAll is not strict: it hands every match to the probe.
            evaluateAll: async (fn: (target: unknown, arg: unknown) => unknown, arg: unknown) =>
                fn(matches, arg),
            click: async () => {
                if (strict) strictError()
            },
        })

        const profiles = createProfiles({
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: Date.now(),
                isAlive: () => true,
                getPage: async () => ({
                    url: () => 'https://blog.example.com/search?q=ada',
                    locator: () => makeLocator(true),
                    evaluate: async () => {
                        throw new Error('unexpected page evaluate')
                    },
                    mouse: { click: async () => {} },
                }),
                close: async () => {},
            }),
        })
        const server = createBrowserServer({ secret, profiles })
        const port = await listen(server)

        const command = async (action: string, input: Record<string, unknown>) => {
            const response = await fetch(`http://127.0.0.1:${port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id,
                    profileKey: key,
                    actor: 'assistant',
                    action,
                    conversationId: 'conv-probe',
                    ...input,
                }),
            })
            return response
        }

        try {
            const probeResponse = await command('probeSubmit', {
                selector: 'a.result-title',
            })
            expect(probeResponse.status).toBe(200)
            await expect(probeResponse.json()).resolves.toMatchObject({ wouldSubmit: false })

            // Safety: probe and click are separate commands, so a later
            // submit match must park even when the first match is a link
            // the click itself would land on.
            matches = [anchor, submitButton]
            const ambiguousResponse = await command('probeSubmit', {
                selector: 'a.result-title',
            })
            expect(ambiguousResponse.status).toBe(200)
            await expect(ambiguousResponse.json()).resolves.toMatchObject({
                wouldSubmit: true,
                targetKind: 'submit-button',
                targetLabel: 'Publish',
                ambiguous: true,
            })

            expect((await command('click', { selector: 'a.result-title' })).status).toBe(200)
            expect((await command('submit', { selector: 'a.result-title' })).status).toBe(200)
        } finally {
            await profiles.stop()
        }
    })

    test('click tolerates a target-closed error only when the click closed its own page', async () => {
        const secret = 'p'.repeat(40)
        const id = 'a'.repeat(64)
        const key = 'b'.repeat(64)

        // A click whose handler closes its own page can land while the driver
        // still reports target-closed. Tolerate exactly that shape (page was
        // open, is closed now, profile alive); every other failure propagates.
        let pageClosed = false
        let alive = true
        let closeOnClick = false
        let clickError: Error | null = null
        const targetClosed = () => new Error('Target page, context or browser has been closed')
        const failingClick = async () => {
            if (closeOnClick) pageClosed = true
            if (clickError) throw clickError
        }
        const profiles = createProfiles({
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: Date.now(),
                isAlive: () => alive,
                getPage: async () => ({
                    url: () => 'https://blog.example.com/post',
                    isClosed: () => pageClosed,
                    locator: () => ({ first: () => ({ click: failingClick }) }),
                    mouse: { click: failingClick },
                    evaluate: async () => {
                        throw new Error('unexpected page evaluate')
                    },
                }),
                close: async () => {
                    alive = false
                },
            }),
        })
        const server = createBrowserServer({ secret, profiles })
        const port = await listen(server)

        const command = async (action: string) => {
            const response = await fetch(`http://127.0.0.1:${port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id,
                    profileKey: key,
                    actor: 'assistant',
                    action,
                    conversationId: 'conv-close',
                    selector: '#close-popup',
                }),
            })
            return {
                status: response.status,
                body: (await response.json()) as Record<string, unknown>,
            }
        }
        const reset = () => {
            pageClosed = false
            alive = true
            closeOnClick = false
            clickError = null
        }

        try {
            // Landed click that closed its own page: tolerated.
            reset()
            clickError = targetClosed()
            closeOnClick = true
            expect((await command('click')).status).toBe(200)

            // Target-closed while the page is still open: a real failure.
            reset()
            clickError = targetClosed()
            expect((await command('click')).status).toBe(422)

            // Timeout (not target-closed) even though the page closed: failure.
            reset()
            clickError = new Error('locator.click: Timeout 7500ms exceeded.')
            closeOnClick = true
            expect((await command('click')).status).toBe(422)

            // Page already closed before the click: never tolerated.
            reset()
            pageClosed = true
            clickError = targetClosed()
            expect((await command('click')).status).toBe(422)

            // Crash during the click: still unavailable, never a success.
            reset()
            clickError = targetClosed()
            closeOnClick = true
            alive = false
            expect((await command('click')).status).toBe(503)

            // Submit never reports success for a page that is gone: it surfaces
            // the distinct pageClosed outcome instead of tolerating.
            reset()
            clickError = targetClosed()
            closeOnClick = true
            const submit = await command('submit')
            expect(submit.status).toBe(200)
            expect(submit.body).toMatchObject({ submitted: false, pageClosed: true })
        } finally {
            await profiles.stop()
        }
    })

    test('sets acceptDownloads: false and cancels download events on tracked pages', async () => {
        expect(browserContextOptions).toEqual({ acceptDownloads: false })

        let downloadHandler: ((download: { cancel: () => Promise<void> }) => void) | undefined
        const fakePage = {
            isClosed: () => false,
            bringToFront: async () => {},
            once: () => {},
            on: (event: string, handler: (download: { cancel: () => Promise<void> }) => void) => {
                if (event === 'download') downloadHandler = handler
            },
        }
        const fakeContext = {
            pages: () => [fakePage],
            on: () => {},
            newPage: async () => fakePage,
        }
        await createPageTracker(fakeContext)
        expect(downloadHandler).toBeDefined()

        let cancelled = false
        downloadHandler!({
            cancel: async () => {
                cancelled = true
            },
        })
        expect(cancelled).toBe(true)
    })
})

describe('postdot-browser screencast stream', () => {
    const streamToken = 'screencast-test-token-32-characters!'
    const sessionId = 'a'.repeat(64)
    const sessionKey = 'b'.repeat(64)

    class FakeCdp extends EventEmitter {
        sent: { method: string; params: Record<string, unknown> }[] = []
        ackedSessionIds: number[] = []
        historyEntries = [
            { id: 11, url: 'https://example.com/first' },
            { id: 12, url: 'https://example.com/second' },
            { id: 13, url: 'https://example.com/third' },
        ]
        currentIndex = 2
        frameTreeId: string | undefined
        onNavigate: ((url: string) => void) | undefined
        navigateErrorText: string | undefined
        captureGate: Promise<void> | null = null
        releaseCapture: (() => void) | null = null
        historyGate: Promise<void> | null = null
        releaseHistory: (() => void) | null = null
        wheelGate: Promise<void> | null = null
        releaseWheel: (() => void) | null = null

        async send(method: string, params: Record<string, unknown> = {}) {
            this.sent.push({ method, params })
            if (method === 'Page.screencastFrameAck') {
                this.ackedSessionIds.push(Number(params.sessionId))
                return {}
            }
            if (method === 'Page.getFrameTree') {
                return { frameTree: { frame: { id: this.frameTreeId ?? 'main-1' } } }
            }
            if (method === 'Page.getNavigationHistory') {
                const snapshot = {
                    entries: this.historyEntries,
                    currentIndex: this.currentIndex,
                }
                if (this.historyGate) {
                    const gate = this.historyGate
                    this.historyGate = null
                    await gate
                }
                return snapshot
            }
            if (method === 'Page.navigateToHistoryEntry') {
                const index = this.historyEntries.findIndex(entry => entry.id === params.entryId)
                if (index !== -1) this.currentIndex = index
                return {}
            }
            if (method === 'Page.navigate') {
                this.onNavigate?.(String(params.url))
                return this.navigateErrorText
                    ? { frameId: 'frame-1', errorText: this.navigateErrorText }
                    : { frameId: 'frame-1' }
            }
            if (
                method === 'Input.dispatchMouseEvent' &&
                params.type === 'mouseWheel' &&
                this.wheelGate
            ) {
                await this.wheelGate
            }
            if (method === 'Page.captureScreenshot') {
                if (this.captureGate) {
                    const gate = this.captureGate
                    this.captureGate = null
                    await gate
                }
                return { data: Buffer.from('still-jpeg-bytes').toString('base64') }
            }
            return {}
        }

        detach() {}

        emitFrame(cdpSessionId: number, jpegText: string, width = 1280, height = 800) {
            this.emit('Page.screencastFrame', {
                data: Buffer.from(jpegText).toString('base64'),
                sessionId: cdpSessionId,
                metadata: { deviceWidth: width, deviceHeight: height },
            })
        }

        calls(method: string) {
            return this.sent.filter(call => call.method === method)
        }
    }

    interface StreamClient {
        socket: WebSocket
        texts: Record<string, unknown>[]
        frames: { seq: number; bytes: Buffer }[]
        send: (message: Record<string, unknown>) => void
        close: () => void
    }

    async function waitForCondition(check: () => boolean, label: string, timeoutMs = 4_000) {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
            if (check()) return
            await new Promise(resolve => setTimeout(resolve, 5))
        }
        throw new Error(`Timed out waiting for ${label}`)
    }

    async function startStreamFixture(
        streamOptions: {
            ackTimeoutMs?: number
            settleMs?: number
            wheelSliceMs?: number
            wheelSendTimeoutMs?: number
            now?: () => number
        } = {}
    ) {
        const fakeCdp = new FakeCdp()
        const fixtureState = {
            titleText: '',
            titleReads: 0,
            clickStarted: 0,
            clickGate: null as Promise<void> | null,
            releaseClick: null as (() => void) | null,
            callOrder: [] as string[],
            evaluateError: false,
            typing: null as string | null,
        }
        let currentUrl = 'https://example.com/start'
        const page = Object.assign(new EventEmitter(), {
            url: () => currentUrl,
            title: async () => {
                fixtureState.titleReads++
                return fixtureState.titleText
            },
            isClosed: () => false,
            goto: async (url: string) => {
                currentUrl = url
            },
            screenshot: async () => {
                fixtureState.callOrder.push('screenshot')
                return Buffer.from('fallback-jpeg')
            },
            viewportSize: () => ({ width: 1440, height: 900 }),
            evaluate: async (fn: unknown) => {
                if (typeof fn === 'function' && String(fn).includes('innerWidth')) {
                    fixtureState.callOrder.push('evaluate')
                    if (fixtureState.evaluateError) throw new Error('page is busy')
                    return { width: 1440, height: 900 }
                }
                if (typeof fn === 'function' && fn.name === 'describeTypingField') {
                    return fixtureState.typing
                }
                return null
            },
            mouse: {
                click: async () => {
                    fixtureState.clickStarted++
                    if (fixtureState.clickGate) await fixtureState.clickGate
                },
                wheel: async () => {},
            },
            keyboard: { press: async () => {}, insertText: async () => {} },
            context: () => ({ newCDPSession: async () => fakeCdp }),
        })
        fakeCdp.onNavigate = url => {
            currentUrl = url
        }
        const control = createProfileControl()
        const profiles = createProfiles({
            openProfile: async (_id: string, _key: Buffer, slot: number) => ({
                slot,
                lastUsed: Date.now(),
                isAlive: () => true,
                getPage: async () => page,
                close: async () => {},
            }),
        })
        // The 30 fps delivery gate reads the hub clock. Without an
        // explicit clock the fixture advances its own clock on every
        // emitted frame so sequential frames are not all gated away.
        let fixtureNow = Date.now()
        const emitFrame = fakeCdp.emitFrame.bind(fakeCdp)
        fakeCdp.emitFrame = (...args: Parameters<typeof emitFrame>) => {
            if (!streamOptions.now) fixtureNow += 40
            return emitFrame(...args)
        }
        const server = createBrowserServer({
            secret: streamToken,
            profiles,
            control,
            stream: {
                openCdpSession: async () => fakeCdp,
                now: () => fixtureNow,
                ...streamOptions,
            },
        })
        const port = await listen(server)
        const clients: WebSocket[] = []

        async function connectClient(token = streamToken): Promise<StreamClient> {
            const socket = new WebSocket(`ws://127.0.0.1:${port}/stream`, {
                headers: { authorization: `Bearer ${token}` },
            })
            clients.push(socket)
            const client: StreamClient = {
                socket,
                texts: [],
                frames: [],
                send: message => socket.send(JSON.stringify(message)),
                close: () => socket.close(),
            }
            socket.on('message', (data: Buffer, isBinary: boolean) => {
                if (isBinary) {
                    client.frames.push({ seq: data.readUInt32LE(0), bytes: data.subarray(4) })
                } else {
                    client.texts.push(JSON.parse(data.toString()) as Record<string, unknown>)
                }
            })
            await new Promise<void>((resolve, reject) => {
                socket.once('open', resolve)
                socket.once('error', reject)
            })
            return client
        }

        async function attach(client: StreamClient) {
            client.send({ type: 'attach', id: sessionId, profileKey: sessionKey })
            await waitForCondition(
                () => client.texts.some(text => text.type === 'state'),
                'stream state'
            )
        }

        return {
            fakeCdp,
            control,
            port,
            fixtureState,
            setPageUrl(url: string) {
                currentUrl = url
            },
            blockClicks() {
                fixtureState.clickGate = new Promise<void>(resolve => {
                    fixtureState.releaseClick = resolve
                })
            },
            blockWheel() {
                fakeCdp.wheelGate = new Promise<void>(resolve => {
                    fakeCdp.releaseWheel = resolve
                })
            },
            releaseWheel() {
                fakeCdp.releaseWheel?.()
                fakeCdp.wheelGate = null
                fakeCdp.releaseWheel = null
            },
            releaseClicks() {
                fixtureState.releaseClick?.()
                fixtureState.clickGate = null
                fixtureState.releaseClick = null
            },
            connectClient,
            attach,
            async close() {
                for (const client of clients) client.terminate()
                await profiles.stop()
            },
        }
    }

    function lastState(client: StreamClient) {
        const states = client.texts.filter(text => text.type === 'state')
        return states[states.length - 1] as
            | (Record<string, unknown> & { control?: { epoch?: number } })
            | undefined
    }

    test('derives viewport and capture size from the panel, clamped on desktop and following the screen on mobile', () => {
        expect(computeStreamGeometry({ width: 1440, height: 900, dpr: 1 })).toMatchObject({
            viewportWidth: 1440,
            viewportHeight: 900,
            captureWidth: 1440,
            captureHeight: 900,
        })
        // A narrow desktop pane still follows the pane (clamped), it does
        // not jump to the fixed phone viewport.
        expect(computeStreamGeometry({ width: 640, height: 500, dpr: 1 })).toMatchObject({
            viewportWidth: 800,
            viewportHeight: 600,
            captureWidth: 800,
            captureHeight: 600,
        })
        expect(computeStreamGeometry({ width: 900, height: 700, dpr: 2 })).toMatchObject({
            viewportWidth: 900,
            viewportHeight: 700,
            captureWidth: Math.round(900 * (1200 / 700)),
            captureHeight: 1200,
        })
        // On the phone surface the viewport is the pane CSS size, like a
        // real mobile browser, so pages render their mobile layout.
        expect(
            computeStreamGeometry({ width: 420, height: 320, dpr: 1, mobile: true })
        ).toMatchObject({
            viewportWidth: 420,
            viewportHeight: 320,
            captureWidth: 420,
            captureHeight: 320,
            mobile: true,
        })
        expect(computeStreamGeometry({ width: 3000, height: 2000, dpr: 1 })).toMatchObject({
            viewportWidth: 1600,
            viewportHeight: 1000,
            captureWidth: 1600,
            captureHeight: 1000,
        })
        expect(() => computeStreamGeometry({ width: 0, height: 100 })).toThrow()
        // Capture is viewport times the server scale, capped, so device
        // pixels never exceed the 1600 px frame cap and are never upscaled
        // beyond the viewport the page actually rendered at.
        const retina = computeStreamGeometry({ width: 1440, height: 900, dpr: 2 })
        expect(retina.deviceScaleFactor).toBeCloseTo(1600 / 1440, 6)
        expect(retina.captureWidth).toBe(1600)
        expect(retina.captureWidth).toBe(
            Math.round(retina.viewportWidth * retina.deviceScaleFactor)
        )
        const phoneRetina = computeStreamGeometry({ width: 420, height: 320, dpr: 2, mobile: true })
        expect(phoneRetina.deviceScaleFactor).toBeCloseTo(2, 6)
        expect(phoneRetina.captureWidth).toBe(840)
        expect(phoneRetina.captureHeight).toBe(640)
        expect(computeStreamGeometry({ width: 1440, height: 300, dpr: 1 })).toMatchObject({
            viewportHeight: 600,
        })
        expect(computeStreamGeometry({ width: 1440, height: 2000, dpr: 1 })).toMatchObject({
            viewportHeight: 1000,
        })
    })

    test('starts the screencast and holds the CDP ack until the viewer acks', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            const starts = fixture.fakeCdp.calls('Page.startScreencast')
            expect(starts).toHaveLength(1)
            expect(starts[0]?.params).toMatchObject({
                format: 'jpeg',
                quality: 62,
                maxWidth: 1280,
                maxHeight: 800,
                everyNthFrame: 1,
                maxFramesInFlight: 1,
            })
            expect(lastState(client)?.control).toMatchObject({ epoch: 0, state: 'assistant' })

            fixture.fakeCdp.emitFrame(7, 'frame-one')
            await waitForCondition(() => client.frames.length === 1, 'first frame')
            expect(client.frames[0]?.seq).toBe(1)
            expect(client.frames[0]?.bytes.toString()).toBe('frame-one')
            expect(fixture.fakeCdp.ackedSessionIds).toEqual([])

            client.send({ type: 'ack', seq: 1 })
            await waitForCondition(
                () => fixture.fakeCdp.ackedSessionIds.includes(7),
                'CDP ack after viewer ack'
            )
        } finally {
            await fixture.close()
        }
    })

    test('recovers when the viewer acknowledgement is lost', async () => {
        const fixture = await startStreamFixture({ ackTimeoutMs: 120, settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            fixture.fakeCdp.emitFrame(3, 'lost-ack-frame')
            await waitForCondition(() => client.frames.length === 1, 'frame before loss')
            // Never ack seq 1: the hub must ack Chromium anyway and continue.
            await waitForCondition(
                () => fixture.fakeCdp.ackedSessionIds.includes(3),
                'timeout CDP ack'
            )
            fixture.fakeCdp.emitFrame(4, 'next-frame')
            await waitForCondition(() => client.frames.length === 2, 'frame after recovery')
            expect(client.frames[1]?.bytes.toString()).toBe('next-frame')
            client.send({ type: 'ack', seq: 2 })
            await waitForCondition(
                () => fixture.fakeCdp.ackedSessionIds.includes(4),
                'CDP ack for next frame'
            )
        } finally {
            await fixture.close()
        }
    })

    test('replays the last frame to a new viewer before any new frame', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const first = await fixture.connectClient()
            await fixture.attach(first)
            fixture.fakeCdp.emitFrame(5, 'replay-me')
            await waitForCondition(() => first.frames.length === 1, 'first viewer frame')
            first.send({ type: 'ack', seq: 1 })
            await waitForCondition(
                () => fixture.fakeCdp.ackedSessionIds.includes(5),
                'ack of replayed frame source'
            )

            const second = await fixture.connectClient()
            await fixture.attach(second)
            await waitForCondition(() => second.frames.length === 1, 'replayed frame')
            expect(second.frames[0]?.seq).toBe(1)
            expect(second.frames[0]?.bytes.toString()).toBe('replay-me')
            expect(fixture.fakeCdp.calls('Page.startScreencast')).toHaveLength(1)
        } finally {
            await fixture.close()
        }
    })
    test('resize restarts capture at the panel size, applies the viewport and bumps the epoch', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            expect(lastState(client)?.control).toMatchObject({ epoch: 0 })

            client.send({ type: 'resize', width: 420, height: 320, dpr: 1, mobile: true })
            await waitForCondition(
                () => (lastState(client)?.capture as { width?: number } | undefined)?.width === 420,
                'small capture state'
            )
            expect(lastState(client)).toMatchObject({
                viewport: { width: 420, height: 320 },
                capture: { width: 420, height: 320 },
                control: { epoch: 1 },
            })
            const mobileOverrides = fixture.fakeCdp.calls('Emulation.setDeviceMetricsOverride')
            expect(mobileOverrides[mobileOverrides.length - 1]?.params).toMatchObject({
                width: 420,
                height: 320,
                mobile: true,
            })
            expect(fixture.fakeCdp.calls('Emulation.setTouchEmulationEnabled')).toHaveLength(1)
            const startsAfterSmall = fixture.fakeCdp.calls('Page.startScreencast')
            expect(startsAfterSmall[startsAfterSmall.length - 1]?.params).toMatchObject({
                maxWidth: 420,
                maxHeight: 320,
            })

            client.send({ type: 'resize', width: 1440, height: 900, dpr: 1 })
            await waitForCondition(
                () =>
                    (lastState(client)?.capture as { width?: number } | undefined)?.width === 1440,
                'desktop capture state'
            )
            expect(lastState(client)).toMatchObject({
                viewport: { width: 1440, height: 900 },
                capture: { width: 1440, height: 900 },
                control: { epoch: 2 },
            })
            const overrides = fixture.fakeCdp.calls('Emulation.setDeviceMetricsOverride')
            expect(overrides[overrides.length - 1]?.params).toMatchObject({
                width: 1440,
                height: 900,
                deviceScaleFactor: 1,
            })
        } finally {
            await fixture.close()
        }
    })

    test('resize forces a repaint at the new metrics before restarting capture', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)

            client.send({ type: 'resize', width: 1440, height: 900, dpr: 1 })
            await waitForCondition(
                () =>
                    (lastState(client)?.capture as { width?: number } | undefined)?.width === 1440,
                'desktop capture state'
            )

            // After a metrics change the compositor surface still holds the
            // old viewport layout until repainted; restarting screencast
            // immediately can ship frames with blank regions offset from
            // the layout (seen live as content squeezed into a bottom
            // strip right after takeover resizes the pane). A discarded
            // capture forces the repaint at the new size first.
            const sent = fixture.fakeCdp.sent
            const overrideAt = sent
                .map((call, index) => ({ call, index }))
                .filter(({ call }) => call.method === 'Emulation.setDeviceMetricsOverride')
                .at(-1)?.index
            const startAt = sent
                .map((call, index) => ({ call, index }))
                .filter(({ call }) => call.method === 'Page.startScreencast')
                .at(-1)?.index
            expect(overrideAt).toBeDefined()
            expect(startAt).toBeDefined()
            const repaintBetween = sent.some(
                (call, index) =>
                    index > overrideAt! &&
                    index < startAt! &&
                    call.method === 'Page.captureScreenshot'
            )
            expect(repaintBetween).toBe(true)
        } finally {
            await fixture.close()
        }
    })

    test('a slower earlier resize does not overwrite a newer geometry', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)

            // Hold the first metrics override in flight, then let a second
            // resize apply. When the first apply resumes it must not
            // restore its stale geometry over the newer one.
            let releaseFirst: (() => void) | undefined
            const firstGate = new Promise<void>(resolve => {
                releaseFirst = resolve
            })
            let gated = false
            const originalSend = fixture.fakeCdp.send.bind(fixture.fakeCdp)
            fixture.fakeCdp.send = async (method: string, params: Record<string, unknown> = {}) => {
                if (method === 'Emulation.setDeviceMetricsOverride' && !gated) {
                    gated = true
                    await firstGate
                }
                return originalSend(method, params)
            }

            client.send({ type: 'resize', width: 800, height: 600, dpr: 1 })
            await waitForCondition(() => gated, 'first override in flight')
            client.send({ type: 'resize', width: 1000, height: 700, dpr: 1 })
            // Let the second resize queue behind the gated first apply
            // (coalesce + minimum interval), then release the gate so both
            // applies run to completion in order.
            await new Promise(resolve => setTimeout(resolve, 700))
            releaseFirst!()
            await waitForCondition(
                () =>
                    (lastState(client)?.capture as { width?: number } | undefined)?.width === 1000,
                'second geometry applied'
            )
            await new Promise(resolve => setTimeout(resolve, 400))

            expect(lastState(client)).toMatchObject({
                viewport: { width: 1000, height: 700 },
                capture: { width: 1000, height: 700 },
            })
            const overrides = fixture.fakeCdp.calls('Emulation.setDeviceMetricsOverride')
            expect(overrides[overrides.length - 1]?.params).toMatchObject({ width: 1000 })
        } finally {
            await fixture.close()
        }
    })

    test('forwards pointer, wheel, key and text input only from the lease holder', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)

            client.send({
                type: 'pointer',
                event: 'mousePressed',
                x: 10,
                y: 20,
                button: 'left',
                clientId: 'tab-a',
            })
            await waitForCondition(
                () => client.texts.some(text => text.code === 'NOT_TAKEN'),
                'not taken error'
            )
            expect(fixture.fakeCdp.calls('Input.dispatchMouseEvent')).toHaveLength(0)

            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )

            client.send({
                type: 'pointer',
                event: 'mousePressed',
                x: 10,
                y: 20,
                button: 'left',
                clickCount: 1,
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(
                () =>
                    fixture.fakeCdp
                        .calls('Input.dispatchMouseEvent')
                        .some(call => call.params.type === 'mousePressed'),
                'pointer forwarded'
            )
            expect(fixture.fakeCdp.calls('Input.dispatchMouseEvent')[0]?.params).toMatchObject({
                type: 'mousePressed',
                x: 10,
                y: 20,
                button: 'left',
            })

            client.send({
                type: 'wheel',
                deltaX: 0,
                deltaY: 240,
                x: 5,
                y: 5,
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(
                () =>
                    fixture.fakeCdp
                        .calls('Input.dispatchMouseEvent')
                        .some(call => call.params.type === 'mouseWheel'),
                'wheel forwarded'
            )

            client.send({
                type: 'key',
                phase: 'down',
                key: 'a',
                code: 'KeyA',
                text: 'a',
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(
                () =>
                    fixture.fakeCdp
                        .calls('Input.dispatchKeyEvent')
                        .some(call => call.params.type === 'char' && call.params.text === 'a'),
                'char forwarded'
            )
            client.send({
                type: 'key',
                phase: 'up',
                key: 'a',
                code: 'KeyA',
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(
                () =>
                    fixture.fakeCdp
                        .calls('Input.dispatchKeyEvent')
                        .some(call => call.params.type === 'keyUp' && call.params.key === 'a'),
                'key up forwarded'
            )

            client.send({
                type: 'insert-text',
                text: 'hello stream',
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(
                () =>
                    fixture.fakeCdp
                        .calls('Input.insertText')
                        .some(call => call.params.text === 'hello stream'),
                'insert text forwarded'
            )

            client.send({
                type: 'pointer',
                event: 'mouseMoved',
                x: 1,
                y: 1,
                clientId: 'tab-a',
                leaseToken: 'b'.repeat(48),
            })
            await waitForCondition(
                () => client.texts.some(text => text.code === 'LEASE_HELD_BY_OTHER'),
                'wrong token error'
            )
        } finally {
            await fixture.close()
        }
    })

    test('tells a phone, and only a phone, that the page waits for text', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () => client.texts.some(text => typeof text.leaseToken === 'string'),
                'lease token'
            )
            const lease = {
                clientId: 'tab-a',
                leaseToken: String(client.texts.find(text => text.leaseToken)?.leaseToken),
            }
            const tap = () => {
                for (const event of ['mousePressed', 'mouseReleased'])
                    client.send({ type: 'pointer', event, x: 10, y: 10, button: 'left', ...lease })
            }
            const presses = () =>
                fixture.fakeCdp
                    .calls('Input.dispatchMouseEvent')
                    .filter(call => call.params.type === 'mouseReleased').length
            fixture.fixtureState.typing = 'password'
            tap()
            await waitForCondition(() => presses() === 1, 'tap on a computer')
            await new Promise(resolve => setTimeout(resolve, 50))
            expect(lastState(client)).not.toHaveProperty('typing')

            client.send({ type: 'resize', width: 420, height: 600, dpr: 1, mobile: true, ...lease })
            await waitForCondition(
                () => lastState(client)?.typing === null,
                'phone surface without a field'
            )
            tap()
            await waitForCondition(() => lastState(client)?.typing === 'password', 'password field')
            fixture.fixtureState.typing = 'a page’s own words'
            tap()
            await waitForCondition(() => lastState(client)?.typing === null, 'unknown field')
        } finally {
            await fixture.close()
        }
    })

    test('animates one wheel step into timed slices that total the delta', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000, wheelSliceMs: 5 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )
            const wheelSlices = () =>
                fixture.fakeCdp
                    .calls('Input.dispatchMouseEvent')
                    .filter(call => call.params.type === 'mouseWheel')
            const totalDelta = () =>
                wheelSlices().reduce((sum, call) => sum + Number(call.params.deltaY ?? 0), 0)

            client.send({
                type: 'wheel',
                deltaX: 0,
                deltaY: 600,
                x: 400,
                y: 400,
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(() => totalDelta() >= 600, 'wheel slices total the delta')
            const slices = wheelSlices()
            expect(slices.length).toBeGreaterThan(1)
            expect(slices.every(call => Math.abs(Number(call.params.deltaY)) <= 200)).toBe(true)
            expect(totalDelta()).toBe(600)
            expect(slices.every(call => call.params.x === 400 && call.params.y === 400)).toBe(true)
        } finally {
            await fixture.close()
        }
    })

    test('stops wheel slices when the lease changes mid-drain', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000, wheelSliceMs: 30 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )
            const wheelSlices = () =>
                fixture.fakeCdp
                    .calls('Input.dispatchMouseEvent')
                    .filter(call => call.params.type === 'mouseWheel')
            client.send({
                type: 'wheel',
                deltaX: 0,
                deltaY: 600,
                x: 400,
                y: 400,
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(() => wheelSlices().length >= 1, 'first wheel slice')
            client.send({ type: 'release', clientId: 'tab-a', leaseToken })
            await new Promise(resolve => setTimeout(resolve, 300))
            expect(wheelSlices().length).toBe(1)
        } finally {
            await fixture.close()
        }
    })

    test('caps wheel backlog so a drag cannot scroll for seconds after input stops', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000, wheelSliceMs: 5 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )
            const wheelSlices = () =>
                fixture.fakeCdp
                    .calls('Input.dispatchMouseEvent')
                    .filter(call => call.params.type === 'mouseWheel')
            const totalDelta = () =>
                wheelSlices().reduce((sum, call) => sum + Number(call.params.deltaY ?? 0), 0)
            client.send({
                type: 'wheel',
                deltaX: 0,
                deltaY: 1900,
                x: 400,
                y: 400,
                clientId: 'tab-a',
                leaseToken,
            })
            // First slice plus at most two backlog slices reach the page;
            // the excess is dropped instead of draining for seconds.
            await waitForCondition(() => totalDelta() >= 600, 'capped wheel drain')
            await new Promise(resolve => setTimeout(resolve, 200))
            expect(totalDelta()).toBe(600)
            expect(wheelSlices().length).toBe(3)
        } finally {
            await fixture.close()
        }
    })

    test('drops wheel remainder on direction reversal and coalesces rapid wheels', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000, wheelSliceMs: 40 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )
            const wheelSlices = () =>
                fixture.fakeCdp
                    .calls('Input.dispatchMouseEvent')
                    .filter(call => call.params.type === 'mouseWheel')
            const sendWheel = (deltaY: number) =>
                client.send({
                    type: 'wheel',
                    deltaX: 0,
                    deltaY,
                    x: 400,
                    y: 400,
                    clientId: 'tab-a',
                    leaseToken,
                })
            sendWheel(600)
            await waitForCondition(() => wheelSlices().length >= 1, 'first slice')
            sendWheel(-600)
            await waitForCondition(
                () =>
                    wheelSlices().reduce((sum, call) => sum + Number(call.params.deltaY ?? 0), 0) <=
                    -400,
                'reversed drain'
            )
            const slices = wheelSlices()
            expect(Number(slices[0]?.params.deltaY)).toBe(200)
            expect(slices.slice(1).every(call => Number(call.params.deltaY) <= 0)).toBe(true)
            expect(
                slices.slice(1).reduce((sum, call) => sum + Number(call.params.deltaY ?? 0), 0)
            ).toBe(-600)
        } finally {
            await fixture.close()
        }
    })

    test('times out a hung wheel dispatch and drops the remainder', async () => {
        const fixture = await startStreamFixture({
            settleMs: 60_000,
            wheelSliceMs: 5,
            wheelSendTimeoutMs: 40,
        })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )
            fixture.blockWheel()
            client.send({
                type: 'wheel',
                deltaX: 0,
                deltaY: 600,
                x: 400,
                y: 400,
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(
                () => client.texts.some(text => text.type === 'error'),
                'wheel timeout error'
            )
            fixture.releaseWheel()
            await new Promise(resolve => setTimeout(resolve, 200))
            const slices = fixture.fakeCdp
                .calls('Input.dispatchMouseEvent')
                .filter(call => call.params.type === 'mouseWheel')
            expect(slices).toHaveLength(1)
        } finally {
            fixture.releaseWheel()
            await fixture.close()
        }
    })

    test('history, reload, stop and navigate go through CDP', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )
            const act = (message: Record<string, unknown>) =>
                client.send({ ...message, clientId: 'tab-a', leaseToken })

            act({ type: 'history', direction: 'back' })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Page.navigateToHistoryEntry').length === 1,
                'back entry'
            )
            expect(fixture.fakeCdp.calls('Page.navigateToHistoryEntry')[0]?.params).toMatchObject({
                entryId: 12,
            })
            act({ type: 'history', direction: 'forward' })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Page.navigateToHistoryEntry').length === 2,
                'forward entry'
            )
            expect(fixture.fakeCdp.calls('Page.navigateToHistoryEntry')[1]?.params).toMatchObject({
                entryId: 13,
            })

            act({ type: 'history', direction: 'back' })
            act({ type: 'history', direction: 'back' })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Page.navigateToHistoryEntry').length === 4,
                'back to the first entry'
            )
            act({ type: 'history', direction: 'back' })
            await waitForCondition(
                () => client.texts.some(text => text.code === 'NO_HISTORY'),
                'no history error'
            )

            act({ type: 'reload' })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Page.reload').length === 1,
                'reload'
            )
            act({ type: 'stop' })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Page.stopLoading').length === 1,
                'stop loading'
            )
            act({ type: 'navigate', url: 'https://example.com/next' })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Page.navigate').length === 1,
                'navigate'
            )
            expect(fixture.fakeCdp.calls('Page.navigate')[0]?.params).toMatchObject({
                url: 'https://example.com/next',
            })
            act({ type: 'navigate', url: 'ftp://example.com/file' })
            await waitForCondition(
                () => client.texts.some(text => text.code === 'INVALID_INPUT'),
                'invalid navigate error'
            )
        } finally {
            await fixture.close()
        }
    })

    test('enables the Page domain on attach and ignores provisional titles at DOMContentLoaded', async () => {
        const fixture = await startStreamFixture()
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            // Without Page.enable, Chromium never delivers the load events
            // this test emits; the hub must enable the domain at attach.
            expect(fixture.fakeCdp.calls('Page.enable')).toHaveLength(1)

            const refreshAtDomContentLoaded = async (label: string) => {
                const reads = fixture.fixtureState.titleReads
                fixture.fakeCdp.emit('Page.domContentEventFired', {})
                await waitForCondition(() => fixture.fixtureState.titleReads > reads, label)
            }
            const setTitle = (value: string) => {
                fixture.fixtureState.titleText = value
            }

            setTitle('Loading https://example.com/next')
            await refreshAtDomContentLoaded('provisional Loading title read')
            expect(lastState(client)?.title).not.toBe('Loading https://example.com/next')

            // Some pages briefly report the bare URL as their title.
            setTitle('https://example.com/start')
            await refreshAtDomContentLoaded('bare URL title read')
            expect(lastState(client)?.title).not.toBe('https://example.com/start')

            setTitle('Example Domain')
            fixture.fakeCdp.emit('Page.domContentEventFired', {})
            await waitForCondition(
                () => lastState(client)?.title === 'Example Domain',
                'real title after DOMContentLoaded'
            )
        } finally {
            await fixture.close()
        }
    })

    test('does not report a superseded navigation as failed, but reports real failures', async () => {
        const fixture = await startStreamFixture()
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )
            const act = (message: Record<string, unknown>) =>
                client.send({ ...message, clientId: 'tab-a', leaseToken })

            fixture.fakeCdp.navigateErrorText = 'net::ERR_ABORTED'
            act({ type: 'navigate', url: 'https://example.com/next' })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Page.navigate').length === 1,
                'aborted navigate'
            )
            await new Promise(resolve => setTimeout(resolve, 300))
            expect(client.texts.some(text => text.code === 'NAVIGATION_FAILED')).toBe(false)

            // Clearing to about:blank through a superseded navigation is
            // likewise not a failure; a newer load is already under way.
            act({ type: 'navigate', url: 'about:blank' })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Page.navigate').length === 2,
                'aborted blank navigate'
            )
            await new Promise(resolve => setTimeout(resolve, 300))
            expect(client.texts.some(text => text.code === 'NAVIGATION_FAILED')).toBe(false)

            fixture.fakeCdp.navigateErrorText = 'net::ERR_NAME_NOT_RESOLVED'
            act({ type: 'navigate', url: 'https://example.com/missing' })
            await waitForCondition(
                () => client.texts.some(text => text.code === 'NAVIGATION_FAILED'),
                'real navigation failure'
            )
        } finally {
            await fixture.close()
        }
    })

    test('sends virtual key codes for paging keys and ends loading at DOMContentLoaded', async () => {
        const fixture = await startStreamFixture()
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )
            client.send({
                type: 'key',
                phase: 'down',
                key: 'PageDown',
                code: 'PageDown',
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(
                () =>
                    fixture.fakeCdp
                        .calls('Input.dispatchKeyEvent')
                        .some(
                            call => call.params.type === 'keyDown' && call.params.key === 'PageDown'
                        ),
                'PageDown forwarded'
            )
            const pageDown = fixture.fakeCdp
                .calls('Input.dispatchKeyEvent')
                .find(call => call.params.type === 'keyDown' && call.params.key === 'PageDown')
            expect(pageDown?.params.windowsVirtualKeyCode).toBe(34)
            expect(pageDown?.params.nativeVirtualKeyCode).toBe(34)

            client.send({
                type: 'key',
                phase: 'down',
                key: 'ArrowDown',
                code: 'ArrowDown',
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(
                () =>
                    fixture.fakeCdp
                        .calls('Input.dispatchKeyEvent')
                        .some(
                            call =>
                                call.params.type === 'keyDown' && call.params.key === 'ArrowDown'
                        ),
                'ArrowDown forwarded'
            )
            const arrowDown = fixture.fakeCdp
                .calls('Input.dispatchKeyEvent')
                .find(call => call.params.type === 'keyDown' && call.params.key === 'ArrowDown')
            expect(arrowDown?.params.windowsVirtualKeyCode).toBe(40)

            fixture.fakeCdp.emit('Page.domContentEventFired', {})
            await waitForCondition(
                () => lastState(client)?.loading === false,
                'loading cleared at DOMContentLoaded'
            )
        } finally {
            await fixture.close()
        }
    })

    test('derives virtual key codes from the typed character, suppresses chorded text, and submits on Enter', async () => {
        const fixture = await startStreamFixture()
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )
            const keyDowns = () =>
                fixture.fakeCdp
                    .calls('Input.dispatchKeyEvent')
                    .filter(call => call.params.type === 'keyDown')
            const chars = () =>
                fixture.fakeCdp
                    .calls('Input.dispatchKeyEvent')
                    .filter(call => call.params.type === 'char')
            const press = (message: Record<string, unknown>) =>
                client.send({
                    type: 'key',
                    phase: 'down',
                    clientId: 'tab-a',
                    leaseToken,
                    ...message,
                })

            // A printable key produces exactly one char event, and its
            // virtual code comes from the character even when the
            // physical code names a different key (layout mismatch).
            press({ key: 'a', code: 'KeyQ', text: 'a' })
            await waitForCondition(() => chars().length === 1, 'printable char forwarded')
            expect(chars()[0]?.params).toMatchObject({ key: 'a', text: 'a' })
            expect(keyDowns().at(-1)?.params.windowsVirtualKeyCode).toBe(65)

            // Numpad digits keep their numpad virtual codes.
            press({ key: '5', code: 'Numpad5' })
            await waitForCondition(
                () => keyDowns().some(call => call.params.code === 'Numpad5'),
                'Numpad5 forwarded'
            )
            expect(keyDowns().at(-1)?.params.windowsVirtualKeyCode).toBe(101)

            // A Ctrl-modified key is a shortcut: keyDown only, no char.
            press({ key: 'a', code: 'KeyA', text: 'a', modifiers: 2 })
            await waitForCondition(
                () => keyDowns().filter(call => call.params.modifiers === 2).length === 1,
                'Ctrl chord forwarded'
            )
            await new Promise(resolve => setTimeout(resolve, 250))
            expect(chars()).toHaveLength(1)

            // A person's Enter sends the carriage-return char Chromium
            // needs to submit a form, with the Enter virtual code.
            press({ key: 'Enter', code: 'Enter' })
            await waitForCondition(
                () => chars().some(call => call.params.text === '\r'),
                'Enter char forwarded'
            )
            expect(chars().at(-1)?.params).toMatchObject({
                key: 'Enter',
                text: '\r',
                windowsVirtualKeyCode: 13,
            })
            expect(keyDowns().at(-1)?.params.windowsVirtualKeyCode).toBe(13)
        } finally {
            await fixture.close()
        }
    })

    test('pushes navigation state for frames and SPA changes without a command', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            fixture.fakeCdp.currentIndex = 0
            await fixture.attach(client)
            await new Promise(resolve => setTimeout(resolve, 200))
            // Main-frame navigation: url, loading and history availability
            // are pushed immediately, with no stream command in between.
            // History depth grows with this navigation (index 0 to 1), so
            // canBack only becomes true through the meta read.
            fixture.fakeCdp.currentIndex = 1
            fixture.setPageUrl('https://example.com/spa-a')
            fixture.fakeCdp.emit('Page.frameNavigated', {
                frame: { id: 'main-1', url: 'https://example.com/spa-a' },
            })
            await waitForCondition(
                () =>
                    lastState(client)?.url === 'https://example.com/spa-a' &&
                    lastState(client)?.loading === true &&
                    lastState(client)?.canBack === true,
                'frame navigation state'
            )
            // The first pushed state already carries the refreshed history
            // depth, so Back does not flicker on late meta.
            const firstFrameState = client.texts.find(
                text => text.type === 'state' && text.url === 'https://example.com/spa-a'
            )
            expect(firstFrameState?.canBack).toBe(true)

            // SPA pushState inside the main frame pushes the new url at
            // once (history grew, so back stays available).
            fixture.fakeCdp.historyEntries.push({ id: 13, url: 'https://example.com/spa-b' })
            fixture.fakeCdp.currentIndex = 3
            fixture.setPageUrl('https://example.com/spa-b')
            fixture.fakeCdp.emit('Page.navigatedWithinDocument', {
                frameId: 'main-1',
                url: 'https://example.com/spa-b',
            })
            await waitForCondition(
                () => lastState(client)?.url === 'https://example.com/spa-b',
                'SPA navigation state'
            )

            // A document change inside an iframe must not move the address bar.
            fixture.fakeCdp.emit('Page.navigatedWithinDocument', {
                frameId: 'sub-1',
                url: 'https://sub.example/frame',
            })
            await new Promise(resolve => setTimeout(resolve, 200))
            expect(lastState(client)?.url).toBe('https://example.com/spa-b')
        } finally {
            await fixture.close()
        }
    })

    test('coalesces a navigation flood into at most a few pushes and meta reads', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            fixture.setPageUrl('https://example.com/flood-0')
            fixture.fakeCdp.emit('Page.frameNavigated', {
                frame: { id: 'main-1', url: 'https://example.com/flood-0' },
            })
            await waitForCondition(
                () => lastState(client)?.url === 'https://example.com/flood-0',
                'flood origin state'
            )
            await new Promise(resolve => setTimeout(resolve, 150))
            const readsAtStart = fixture.fakeCdp.calls('Page.getNavigationHistory').length
            fixture.setPageUrl('https://example.com/flood-30')
            for (let i = 1; i <= 30; i++) {
                fixture.fakeCdp.emit('Page.navigatedWithinDocument', {
                    frameId: 'main-1',
                    url: `https://example.com/flood-${i}`,
                })
            }
            await waitForCondition(
                () => lastState(client)?.url === 'https://example.com/flood-30',
                'final flood state'
            )
            await new Promise(resolve => setTimeout(resolve, 300))
            const floodStates = client.texts.filter(
                text =>
                    text.type === 'state' &&
                    typeof text.url === 'string' &&
                    text.url.includes('/flood-') &&
                    !text.url.endsWith('/flood-0')
            )
            expect(floodStates.length).toBeLessThanOrEqual(3)
            const reads = fixture.fakeCdp.calls('Page.getNavigationHistory').length - readsAtStart
            expect(reads).toBeLessThanOrEqual(3)
        } finally {
            await fixture.close()
        }
    })

    test('waits for the queued meta follow-up before pushing a navigated state', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            fixture.fakeCdp.currentIndex = 0
            await fixture.attach(client)
            await new Promise(resolve => setTimeout(resolve, 200))
            expect(lastState(client)?.canBack).toBe(false)

            // Hold the next history read (its snapshot is taken now);
            // navigate while that refresh is in flight.
            fixture.fakeCdp.historyGate = new Promise<void>(resolve => {
                fixture.fakeCdp.releaseHistory = resolve
            })
            fixture.setPageUrl('https://example.com/hold-a')
            fixture.fakeCdp.emit('Page.frameNavigated', {
                frame: { id: 'main-1', url: 'https://example.com/hold-a' },
            })
            // Let the debounce fire so the first flush is blocked inside
            // the held metadata refresh.
            await new Promise(resolve => setTimeout(resolve, 250))
            // History grows, then a second navigation lands mid-flight.
            fixture.fakeCdp.currentIndex = 1
            fixture.setPageUrl('https://example.com/hold-b')
            fixture.fakeCdp.emit('Page.navigatedWithinDocument', {
                frameId: 'main-1',
                url: 'https://example.com/hold-b',
            })
            await new Promise(resolve => setTimeout(resolve, 250))
            fixture.fakeCdp.releaseHistory?.()
            fixture.fakeCdp.releaseHistory = null

            await waitForCondition(
                () =>
                    lastState(client)?.url === 'https://example.com/hold-b' &&
                    lastState(client)?.canBack === true,
                'hold-b state with refreshed history'
            )
            const firstHoldB = client.texts.find(
                text => text.type === 'state' && text.url === 'https://example.com/hold-b'
            )
            expect(firstHoldB?.canBack).toBe(true)
        } finally {
            await fixture.close()
        }
    })

    test('keeps the last address for blank and data navigation and ignores iframe frame commits', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            fixture.setPageUrl('https://example.com/spa-b')
            fixture.fakeCdp.emit('Page.frameNavigated', {
                frame: { id: 'main-1', url: 'https://example.com/spa-b' },
            })
            await waitForCondition(
                () => lastState(client)?.url === 'https://example.com/spa-b',
                'spa-b state'
            )
            fixture.setPageUrl('about:blank')
            fixture.fakeCdp.emit('Page.navigatedWithinDocument', {
                frameId: 'main-1',
                url: 'about:blank',
            })
            await new Promise(resolve => setTimeout(resolve, 400))
            expect(lastState(client)?.url).toBe('https://example.com/spa-b')

            fixture.fakeCdp.emit('Page.frameNavigated', {
                frame: { id: 'sub-9', parentId: 'main-1', url: 'https://sub.example/ignored' },
            })
            await new Promise(resolve => setTimeout(resolve, 300))
            expect(lastState(client)?.url).toBe('https://example.com/spa-b')

            fixture.setPageUrl('data:text/html,<h1>hi</h1>')
            fixture.fakeCdp.emit('Page.frameNavigated', {
                frame: { id: 'main-1', url: 'data:text/html,<h1>hi</h1>' },
            })
            await new Promise(resolve => setTimeout(resolve, 400))
            expect(lastState(client)?.url).toBe('https://example.com/spa-b')
        } finally {
            await fixture.close()
        }
    })

    test('uses the frame tree root id for within-document navigation', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            fixture.fakeCdp.frameTreeId = 'main-tree'
            const client = await fixture.connectClient()
            await fixture.attach(client)
            fixture.setPageUrl('https://example.com/tree-a')
            fixture.fakeCdp.emit('Page.navigatedWithinDocument', {
                frameId: 'main-tree',
                url: 'https://example.com/tree-a',
            })
            await waitForCondition(
                () => lastState(client)?.url === 'https://example.com/tree-a',
                'tree-a state'
            )
            fixture.setPageUrl('https://example.com/tree-b')
            fixture.fakeCdp.emit('Page.navigatedWithinDocument', {
                frameId: 'other-frame',
                url: 'https://example.com/tree-b',
            })
            await new Promise(resolve => setTimeout(resolve, 400))
            expect(lastState(client)?.url).toBe('https://example.com/tree-a')
        } finally {
            await fixture.close()
        }
    })

    test('sends one crisp still after the screencast settles', async () => {
        const fixture = await startStreamFixture({
            ackTimeoutMs: 5_000,
            settleMs: 40,
        })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            fixture.fakeCdp.emitFrame(9, 'moving-frame')
            await waitForCondition(() => client.frames.length === 1, 'moving frame')
            client.send({ type: 'ack', seq: 1 })
            await waitForCondition(
                () => fixture.fakeCdp.ackedSessionIds.includes(9),
                'moving frame ack'
            )
            await waitForCondition(
                () => client.texts.some(text => text.type === 'frame' && text.kind === 'still'),
                'still frame meta'
            )
            await waitForCondition(() => client.frames.length === 2, 'still frame bytes')
            expect(client.frames[1]?.bytes.toString()).toBe('still-jpeg-bytes')
            expect(fixture.fakeCdp.calls('Page.captureScreenshot')[0]?.params).toMatchObject({
                format: 'jpeg',
                quality: 90,
            })
            await new Promise(resolve => setTimeout(resolve, 200))
            expect(fixture.fakeCdp.calls('Page.captureScreenshot')).toHaveLength(1)

            // The compositor repaints after a capture: a transitional frame, then the original
            // again. The viewer keeps the still, and no other one is taken.
            fixture.fakeCdp.emitFrame(10, 'echo-frame')
            fixture.fakeCdp.emitFrame(12, 'moving-frame')
            await waitForCondition(() => fixture.fakeCdp.ackedSessionIds.includes(12), 'echo acks')
            await new Promise(resolve => setTimeout(resolve, 200))
            expect(client.frames).toHaveLength(2)
            expect(fixture.fakeCdp.calls('Page.captureScreenshot')).toHaveLength(1)

            // A real change of a page at rest comes as another still.
            fixture.fakeCdp.emitFrame(11, 'genuine-frame')
            await waitForCondition(() => client.frames.length === 3, 'second still')
            expect(client.frames[2]?.bytes.toString()).toBe('still-jpeg-bytes')
        } finally {
            await fixture.close()
        }
    })

    test('stale epoch commands fail, the still frame endpoint works, and command history works', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'resize', width: 500, height: 400, dpr: 1 })
            await waitForCondition(
                () => lastState(client)?.control?.epoch === 1,
                'epoch after resize'
            )
            const command = (action: string, extra: Record<string, unknown> = {}) =>
                fetch(`http://127.0.0.1:${fixture.port}/command`, {
                    method: 'POST',
                    headers: {
                        authorization: `Bearer ${streamToken}`,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({
                        id: sessionId,
                        profileKey: sessionKey,
                        ...extra,
                        action,
                    }),
                })

            const stale = await command('click', {
                actor: 'assistant',
                x: 1,
                y: 1,
                expectedEpoch: 0,
            })
            expect(stale.status).toBe(409)
            expect(await stale.json()).toMatchObject({ code: 'STALE_CONTROL' })

            const fresh = await command('click', {
                actor: 'assistant',
                x: 1,
                y: 1,
                expectedEpoch: 1,
            })
            expect(fresh.status).toBe(200)

            const frameResponse = await fetch(`http://127.0.0.1:${fixture.port}/frame`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${streamToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id: sessionId,
                    profileKey: sessionKey,
                    actor: 'studio',
                }),
            })
            expect(frameResponse.status).toBe(200)
            const frameBody = (await frameResponse.json()) as { image?: string }
            expect(Buffer.from(frameBody.image ?? '', 'base64').toString()).toBe('fallback-jpeg')

            // The still-frame panel needs the emulated viewport size to
            // letterbox the image and map clicks back to page points.
            const shotResponse = await command('screenshot', { actor: 'studio' })
            expect(shotResponse.status).toBe(200)
            const shotBody = (await shotResponse.json()) as {
                image?: string
                viewport?: { width: number; height: number }
            }
            expect(Buffer.from(shotBody.image ?? '', 'base64').toString()).toBe('fallback-jpeg')
            expect(shotBody.viewport).toEqual({ width: 1440, height: 900 })

            const badBack = await command('back', { actor: 'studio', clientId: 'tab-a' })
            // Studio control was never taken, so the studio back is refused
            // by the lease check before history runs.
            expect(badBack.status).toBe(409)
            expect(await badBack.json()).toMatchObject({ code: 'NOT_TAKEN' })
        } finally {
            await fixture.close()
        }
    })

    test('measures the viewport before capturing a still frame', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const response = await fetch(`http://127.0.0.1:${fixture.port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${streamToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id: sessionId,
                    profileKey: sessionKey,
                    actor: 'studio',
                    action: 'screenshot',
                }),
            })
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                viewport?: { width: number; height: number }
            }
            expect(body.viewport).toEqual({ width: 1440, height: 900 })
            const order = fixture.fixtureState.callOrder
            expect(order.indexOf('evaluate')).toBeLessThan(order.indexOf('screenshot'))
        } finally {
            await fixture.close()
        }
    })

    test('omits the viewport when measuring fails instead of reporting the context size', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            fixture.fixtureState.evaluateError = true
            const response = await fetch(`http://127.0.0.1:${fixture.port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${streamToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id: sessionId,
                    profileKey: sessionKey,
                    actor: 'studio',
                    action: 'screenshot',
                }),
            })
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                viewport?: { width: number; height: number }
            }
            // The context viewportSize (1440x900) is not the emulated
            // viewport the frame shows; no viewport beats a wrong one.
            expect(body.viewport).toBeUndefined()
        } finally {
            await fixture.close()
        }
    })

    test('redacts queries and credentials from free-form log text', () => {
        expect(redactForLog('failed at https://example.com/path/page?token=abc123#frag now')).toBe(
            'failed at https://example.com now'
        )
        expect(redactForLog('Authorization: Bearer [REDACTED]')).toBe(
            'Authorization: Bearer [redacted]'
        )
        expect(redactForLog('leaseToken=abc123&other=1')).toContain('leaseToken=[redacted]')
        expect(redactForLog('{"token":"abc123","ok":1}')).toContain('"token":"[redacted]"')
        expect(redactForLog('token: abc123 other')).toContain('token: [redacted]')
        expect(redactForLog('Cookie: session=abc123; other=1')).not.toContain('abc123')
        expect(redactForLog('Set-Cookie: id=abc123; Path=/')).not.toContain('abc123')
        expect(redactForLog('x'.repeat(400)).length).toBeLessThanOrEqual(303)
    })

    test('strips element text, aka clauses and emails from error reasons', () => {
        const message = [
            'locator.click: Timeout 30000ms exceeded.',
            'Call log:',
            "  - waiting for getByRole('button', { name: 'alice@example.com' })",
            '  - locator resolved to <button>Sign in</button> aka "alice@example.com"',
            '  - text: "alice@example.com"',
        ].join('\n')
        const reason = errorReasonForLog(message)
        expect(reason).toContain('Timeout')
        expect(reason).not.toContain('alice@example.com')
        expect(reason).not.toContain('aka "alice')
        expect(reason.length).toBeLessThanOrEqual(303)
    })

    test('redacts secrets recursively in log fields', () => {
        const errors: string[] = []
        const originalError = console.error
        console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '))
        try {
            logError('test.event', {
                session: 'abcd1234',
                meta: {
                    token: 'hidden-token-value',
                    nested: {
                        list: [
                            'Bearer abcdef',
                            'see https://example.com/reset/token/path?token=abc123',
                        ],
                    },
                },
            })
        } finally {
            console.error = originalError
        }
        const joined = errors.join('\n')
        expect(joined).not.toContain('hidden-token-value')
        expect(joined).not.toContain('abcdef')
        expect(joined).not.toContain('/reset/token/path')
        expect(joined).not.toContain('abc123')
        expect(joined).toContain('https://example.com')
    })

    test('emits structured session, lease and command logs without secrets', async () => {
        const infoLines: string[] = []
        const errorLines: string[] = []
        const originalInfo = console.info
        const originalError = console.error
        console.info = (...args: unknown[]) => infoLines.push(args.map(String).join(' '))
        console.error = (...args: unknown[]) => errorLines.push(args.map(String).join(' '))
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () => client.texts.some(text => typeof text.leaseToken === 'string'),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => typeof text.leaseToken === 'string')?.leaseToken
            )
            const shot = await fetch(`http://127.0.0.1:${fixture.port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${streamToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id: sessionId,
                    profileKey: sessionKey,
                    actor: 'studio',
                    action: 'screenshot',
                }),
            })
            expect(shot.status).toBe(200)
            await shot.json()
            client.send({ type: 'bogus' })
            await waitForCondition(
                () => errorLines.some(line => line.includes('browser.stream.error')),
                'stream error log'
            )
            const events = infoLines.flatMap(line => {
                try {
                    return [JSON.parse(line) as Record<string, unknown>]
                } catch {
                    return []
                }
            })
            expect(events.some(event => event.event === 'browser.stream.attached')).toBe(true)
            expect(
                events.some(event => event.event === 'browser.lease' && event.outcome === 'taken')
            ).toBe(true)
            // Successful screenshots are not logged per command.
            expect(
                events.some(
                    event => event.event === 'browser.command' && event.action === 'screenshot'
                )
            ).toBe(false)
            // Errors go to stderr only; info events never land there.
            expect(events.some(event => event.event === 'browser.stream.error')).toBe(false)
            expect(errorLines.some(line => line.includes('browser.stream.error'))).toBe(true)
            expect(infoLines.some(line => line.includes('browser.stream.error'))).toBe(false)
            const joined = [...infoLines, ...errorLines].join('\n')
            expect(joined).not.toContain(streamToken)
            expect(joined).not.toContain(sessionKey)
            expect(joined).not.toContain(leaseToken)
            expect(joined).not.toContain('fallback-jpeg')
        } finally {
            console.info = originalInfo
            console.error = originalError
            await fixture.close()
        }
    })

    test('rate-limits repeated stream error logs', async () => {
        const errorLines: string[] = []
        const originalError = console.error
        console.error = (...args: unknown[]) => errorLines.push(args.map(String).join(' '))
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            for (let i = 0; i < 8; i++) client.send({ type: 'bogus' })
            await waitForCondition(
                () => errorLines.some(line => line.includes('browser.stream.error')),
                'first stream error log'
            )
            await new Promise(resolve => setTimeout(resolve, 300))
            const streamErrors = errorLines.filter(line => line.includes('browser.stream.error'))
            expect(streamErrors.length).toBe(1)
        } finally {
            console.error = originalError
            await fixture.close()
        }
    })

    test('moving quality defaults to the spec value 62', () => {
        expect(computeStreamGeometry({ width: 1440, height: 900, dpr: 1 }).quality).toBe(62)
        expect(
            computeStreamGeometry({ width: 420, height: 320, dpr: 1, mobile: true }).quality
        ).toBe(62)
        expect(
            computeStreamGeometry({ width: 1440, height: 900, dpr: 1, quality: 48 }).quality
        ).toBe(48)
    })

    test('adapts moving quality down when frames arrive slowly for a sustained stretch', async () => {
        let clock = 1_000_000
        const fixture = await startStreamFixture({ settleMs: 60_000, now: () => clock })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'resize', width: 1440, height: 900, dpr: 1, quality: 54 })
            await waitForCondition(
                () =>
                    (lastState(client)?.capture as { quality?: number } | undefined)?.quality ===
                    54,
                'resize quality state'
            )
            const startsBefore = fixture.fakeCdp.calls('Page.startScreencast').length
            for (let seq = 1; seq <= 22; seq++) {
                fixture.fakeCdp.emitFrame(seq, `slow-${seq}`, 1440, 900)
                const index = client.frames.length - 1
                const frame = client.frames[index]
                clock += 200
                if (frame) client.send({ type: 'ack', seq: frame.seq })
            }
            await waitForCondition(
                () =>
                    fixture.fakeCdp.calls('Page.startScreencast').length > startsBefore &&
                    fixture.fakeCdp.calls('Page.startScreencast').at(-1)?.params.quality === 44,
                'adaptive quality restart'
            )
        } finally {
            await fixture.close()
        }
    })

    test('caps moving frame delivery at 30 fps by arrival time', async () => {
        let clock = 1_000_000
        const fixture = await startStreamFixture({ settleMs: 60_000, now: () => clock })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            fixture.fakeCdp.emitFrame(1, 'gate-one', 1280, 800)
            await waitForCondition(() => client.frames.length === 1, 'first frame delivered')
            const first = client.frames[0]
            if (first) client.send({ type: 'ack', seq: first.seq })
            clock += 10
            fixture.fakeCdp.emitFrame(2, 'gate-two', 1280, 800)
            clock += 30
            fixture.fakeCdp.emitFrame(3, 'gate-three', 1280, 800)
            await waitForCondition(() => client.frames.length === 2, 'third frame delivered')
            expect(client.frames.map(frame => frame.bytes.toString())).toEqual([
                'gate-one',
                'gate-three',
            ])
        } finally {
            await fixture.close()
        }
    })

    test('delays a watched click only while a visible panel watches', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            const epoch = (lastState(client)?.control as { epoch?: number } | undefined)?.epoch ?? 0
            async function timedClick() {
                const startedAt = Date.now()
                const response = await fetch(`http://127.0.0.1:${fixture.port}/command`, {
                    method: 'POST',
                    headers: {
                        authorization: `Bearer ${streamToken}`,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({
                        id: sessionId,
                        profileKey: sessionKey,
                        actor: 'assistant',
                        action: 'click',
                        x: 120,
                        y: 240,
                        conversationId: 'conversation-1',
                        expectedEpoch: epoch,
                    }),
                })
                expect(response.status).toBe(200)
                return Date.now() - startedAt
            }
            // No visibility report yet: the panel is not known visible, so
            // the Assistant does not wait for a pointer nobody can see.
            expect(await timedClick()).toBeLessThan(180)
            client.send({ type: 'visibility', visible: true })
            await new Promise(resolve => setTimeout(resolve, 50))
            expect(await timedClick()).toBeGreaterThanOrEqual(200)
        } finally {
            await fixture.close()
        }
    })

    test('reports assistant clicks to stream watchers with the target point only', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            const epoch = (lastState(client)?.control as { epoch?: number } | undefined)?.epoch ?? 0
            const response = await fetch(`http://127.0.0.1:${fixture.port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${streamToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id: sessionId,
                    profileKey: sessionKey,
                    actor: 'assistant',
                    action: 'click',
                    x: 120,
                    y: 240,
                    conversationId: 'conversation-1',
                    expectedEpoch: epoch,
                }),
            })
            expect(response.status).toBe(200)
            await waitForCondition(
                () => client.texts.some(text => text.type === 'action'),
                'action event'
            )
            const action = client.texts.find(text => text.type === 'action') as Record<
                string,
                unknown
            >
            expect(action).toMatchObject({
                action: 'click',
                point: { x: 120, y: 240 },
                conversationId: 'conversation-1',
            })
            expect(JSON.stringify(action)).not.toContain('slow-')
        } finally {
            await fixture.close()
        }
    })

    test('refuses a stream upgrade with the wrong token', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const failure = await new Promise<string>(resolve => {
                const socket = new WebSocket(`ws://127.0.0.1:${fixture.port}/stream`, {
                    headers: { authorization: 'Bearer wrong-token-that-is-long-enough-32ch' },
                })
                socket.once('open', () => resolve('opened'))
                socket.once('error', error => resolve(error.message))
            })
            expect(failure).toContain('401')
        } finally {
            await fixture.close()
        }
    })
    test('resize follows the lease, bumps the epoch only on change and coalesces bursts', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    client.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease token'
            )
            const leaseToken = String(
                client.texts.find(text => text.type === 'control')?.leaseToken
            )
            const epochNow = () => lastState(client)?.control?.epoch ?? -1

            client.send({
                type: 'resize',
                width: 800,
                height: 600,
                clientId: 'tab-b',
            })
            // A watcher tab's resize is ignored silently: its pane size
            // must never surface as an error in that person's panel.
            await new Promise(resolve => setTimeout(resolve, 400))
            expect(client.texts.some(text => text.code === 'LEASE_HELD_BY_OTHER')).toBe(false)
            expect((lastState(client)?.capture as { width?: number } | undefined)?.width).not.toBe(
                800
            )

            const startsAtLease = fixture.fakeCdp.calls('Page.startScreencast').length
            client.send({
                type: 'resize',
                width: 800,
                height: 600,
                clientId: 'tab-a',
                leaseToken,
            })
            await waitForCondition(
                () => (lastState(client)?.capture as { width?: number } | undefined)?.width === 800,
                'holder resize applied'
            )
            const epochAfterResize = epochNow()
            const startsAfterResize = fixture.fakeCdp.calls('Page.startScreencast').length
            expect(startsAfterResize).toBe(startsAtLease + 1)

            client.send({
                type: 'resize',
                width: 800,
                height: 600,
                clientId: 'tab-a',
                leaseToken,
            })
            await new Promise(resolve => setTimeout(resolve, 800))
            expect(epochNow()).toBe(epochAfterResize)
            expect(fixture.fakeCdp.calls('Page.startScreencast')).toHaveLength(startsAfterResize)

            for (const width of [900, 910, 920, 930, 940]) {
                client.send({
                    type: 'resize',
                    width,
                    height: 700,
                    clientId: 'tab-a',
                    leaseToken,
                })
            }
            await waitForCondition(
                () => (lastState(client)?.capture as { width?: number } | undefined)?.width === 940,
                'burst resize applied once at the last size'
            )
            expect(epochNow()).toBe(epochAfterResize + 1)
            expect(fixture.fakeCdp.calls('Page.startScreencast')).toHaveLength(
                startsAfterResize + 1
            )
        } finally {
            await fixture.close()
        }
    })

    test('caps frame and still device pixels at 1600 for a dpr 2 panel', async () => {
        const fixture = await startStreamFixture({ ackTimeoutMs: 5_000, settleMs: 40 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            client.send({ type: 'resize', width: 1440, height: 900, dpr: 2 })
            await waitForCondition(
                () =>
                    (lastState(client)?.capture as { width?: number } | undefined)?.width === 1600,
                'dpr capped capture'
            )
            expect(lastState(client)).toMatchObject({
                viewport: { width: 1440, height: 900 },
            })
            const overrides = fixture.fakeCdp.calls('Emulation.setDeviceMetricsOverride')
            const scale = Number(overrides[overrides.length - 1]?.params.deviceScaleFactor)
            expect(scale).toBeCloseTo(1600 / 1440, 6)
            const starts = fixture.fakeCdp.calls('Page.startScreencast')
            expect(starts[starts.length - 1]?.params).toMatchObject({ maxWidth: 1600 })

            fixture.fakeCdp.emitFrame(1, 'retina-frame', 1600, 1000)
            await waitForCondition(() => client.frames.length === 1, 'retina frame')
            client.send({ type: 'ack', seq: 1 })
            await waitForCondition(
                () => fixture.fakeCdp.ackedSessionIds.includes(1),
                'retina frame ack'
            )
            await waitForCondition(
                () => client.texts.some(text => text.type === 'frame' && text.kind === 'still'),
                'retina still'
            )
            const stillMeta = client.texts.find(
                text => text.type === 'frame' && text.kind === 'still'
            ) as { width?: number } | undefined
            expect(stillMeta?.width).toBeLessThanOrEqual(1600)
            // The resize repaint (quality 50) precedes the still (quality
            // 90); index the still by quality instead of position.
            const captures = fixture.fakeCdp.calls('Page.captureScreenshot')
            const repaint = captures.find(call => call.params.quality === 50)
            expect(repaint?.params).toMatchObject({
                captureBeyondViewport: false,
                clip: { width: 1440, height: 900 },
            })
            // A clip would displace the still of a scrolled page, and show in the stream.
            const capture = captures.find(call => call.params.quality === 90)
            expect(capture?.params.clip).toBeUndefined()
        } finally {
            await fixture.close()
        }
    })

    test('a replaced attach socket closing late does not tear down the new session', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const first = await fixture.connectClient()
            await fixture.attach(first)
            fixture.fakeCdp.emitFrame(1, 'frame-one')
            await waitForCondition(() => first.frames.length === 1, 'first frame')
            first.send({ type: 'ack', seq: 1 })
            await waitForCondition(() => fixture.fakeCdp.ackedSessionIds.includes(1), 'first ack')

            const second = await fixture.connectClient()
            await fixture.attach(second)
            await waitForCondition(() => second.frames.length === 1, 'replayed frame')
            first.socket.close()
            await new Promise(resolve => setTimeout(resolve, 150))

            fixture.fakeCdp.emitFrame(2, 'frame-two')
            await waitForCondition(
                () => second.frames.length === 2,
                'frame after the replaced socket closed'
            )
            expect(second.frames[1]?.bytes.toString()).toBe('frame-two')
            second.send({ type: 'ack', seq: 2 })
            await waitForCondition(
                () => fixture.fakeCdp.ackedSessionIds.includes(2),
                'second ack on the live session'
            )
        } finally {
            await fixture.close()
        }
    })

    test('teardown clears the lease so the next attach can take control', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const first = await fixture.connectClient()
            await fixture.attach(first)
            first.send({ type: 'take', clientId: 'tab-a' })
            await waitForCondition(
                () =>
                    first.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease taken'
            )
            first.socket.terminate()
            await new Promise(resolve => setTimeout(resolve, 150))

            const second = await fixture.connectClient()
            await fixture.attach(second)
            second.send({ type: 'take', clientId: 'tab-b' })
            await waitForCondition(
                () =>
                    second.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease retaken after teardown'
            )
            expect(second.texts.some(text => text.code === 'LEASE_HELD_BY_OTHER')).toBe(false)
        } finally {
            await fixture.close()
        }
    })

    test('a phone held upright gets the pixels its screen can show', () => {
        const phone = computeStreamGeometry({ width: 411, height: 718, dpr: 2.625, mobile: true })
        expect([phone.captureWidth, phone.captureHeight]).toEqual([822, 1436])
        const tall = computeStreamGeometry({ width: 500, height: 1100, dpr: 3, mobile: true })
        expect(tall.captureHeight).toBeLessThanOrEqual(1600)
    })

    test('a caret that blinks does not bring back the coarse picture, then costs nothing', async () => {
        const fixture = await startStreamFixture({ ackTimeoutMs: 5_000, settleMs: 40 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            let sessionId = 0
            const blink = async (picture: string) => {
                fixture.fakeCdp.emitFrame(++sessionId, picture)
                await new Promise(resolve => setTimeout(resolve, 120))
            }
            await blink('caret-on')
            client.send({ type: 'ack', seq: 1 })
            await waitForCondition(() => client.frames.length === 2, 'first still')
            await blink('repaint')
            await blink('caret-on')
            for (let index = 0; index < 6; index += 1) {
                await blink('caret-off')
                await blink('caret-on')
            }
            const kinds = client.texts.filter(text => text.type === 'frame').map(text => text.kind)
            expect(kinds[0]).toBe('screencast')
            expect(kinds.slice(1).every(kind => kind === 'still')).toBe(true)
            const shown = client.frames.length
            await blink('caret-off')
            await blink('caret-on')
            expect(client.frames).toHaveLength(shown)
        } finally {
            await fixture.close()
        }
    })

    test('a page that starts moving goes back to the stream at once', async () => {
        const fixture = await startStreamFixture({ ackTimeoutMs: 5_000, settleMs: 40 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            fixture.fakeCdp.emitFrame(1, 'at-rest')
            client.send({ type: 'ack', seq: 1 })
            await waitForCondition(() => client.frames.length === 2, 'still')
            fixture.fakeCdp.emitFrame(2, 'at-rest')
            for (let step = 3; step < 12; step += 1) fixture.fakeCdp.emitFrame(step, `move-${step}`)
            await waitForCondition(
                () => client.frames.some(frame => frame.bytes.toString().startsWith('move-')),
                'moving frame'
            )
        } finally {
            await fixture.close()
        }
    })

    test('drops a still whose capture raced new frames and captures a fresh one', async () => {
        const fixture = await startStreamFixture({ ackTimeoutMs: 5_000, settleMs: 40 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            fixture.fakeCdp.emitFrame(1, 'before-still')
            await waitForCondition(() => client.frames.length === 1, 'first frame')
            client.send({ type: 'ack', seq: 1 })
            await waitForCondition(() => fixture.fakeCdp.ackedSessionIds.includes(1), 'first ack')
            // Hold the next capture open while another frame arrives.
            fixture.fakeCdp.captureGate = new Promise<void>(resolve => {
                fixture.fakeCdp.releaseCapture = resolve
            })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Page.captureScreenshot').length === 1,
                'capture started'
            )
            fixture.fakeCdp.emitFrame(2, 'moved-during-capture')
            await waitForCondition(() => client.frames.length === 2, 'racing frame')
            client.send({ type: 'ack', seq: 2 })
            await waitForCondition(() => fixture.fakeCdp.ackedSessionIds.includes(2), 'racing ack')
            const release = fixture.fakeCdp.releaseCapture
            fixture.fakeCdp.releaseCapture = null
            release?.()
            await waitForCondition(
                () => fixture.fakeCdp.calls('Page.captureScreenshot').length === 2,
                'fresh capture after the stale drop'
            )
            await waitForCondition(() => client.frames.length === 3, 'fresh still')
            expect(client.frames[1]?.bytes.toString()).toBe('moved-during-capture')
            expect(client.frames[2]?.bytes.toString()).toBe('still-jpeg-bytes')
        } finally {
            await fixture.close()
        }
    })

    test('takeover aborts an in-flight agent click', async () => {
        const fixture = await startStreamFixture({ settleMs: 60_000 })
        try {
            const client = await fixture.connectClient()
            await fixture.attach(client)
            fixture.blockClicks()
            const clickPromise = fetch(`http://127.0.0.1:${fixture.port}/command`, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${streamToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    id: sessionId,
                    profileKey: sessionKey,
                    actor: 'assistant',
                    action: 'click',
                    x: 5,
                    y: 5,
                }),
            })
            await waitForCondition(() => fixture.fixtureState.clickStarted === 1, 'click started')
            client.send({ type: 'take', clientId: 'tab-a' })
            const response = await clickPromise
            expect(response.status).toBe(499)
            expect(await response.json()).toMatchObject({ code: 'COMMAND_CANCELLED' })
            fixture.releaseClicks()
        } finally {
            await fixture.close()
        }
    })

    test('switches the screencast to a popup, announces it, and returns to the opener on close', async () => {
        class PageCdp extends EventEmitter {
            sent: { method: string; params: Record<string, unknown> }[] = []
            async send(method: string, params: Record<string, unknown> = {}) {
                this.sent.push({ method, params })
                return {}
            }
            detach() {}
            calls(method: string) {
                return this.sent.filter(call => call.method === method)
            }
        }
        function fakeHubPage(initialUrl: string, titleText: string) {
            const emitter = new EventEmitter()
            const state = { url: initialUrl, closed: false }
            const page = Object.assign(emitter, {
                url: () => state.url,
                title: async () => titleText,
                isClosed: () => state.closed,
                bringToFront: async () => {},
                simulateClose() {
                    state.closed = true
                    emitter.emit('close')
                },
            })
            return { page, state }
        }
        type HubFakePage = ReturnType<typeof fakeHubPage>['page'] & {
            opener: () => Promise<unknown>
        }
        const openerFake = fakeHubPage('https://app.example/start', 'Start')
        const openerPage: HubFakePage = Object.assign(openerFake.page, {
            opener: async (): Promise<unknown> => null,
        })
        const popupFake = fakeHubPage('about:blank', 'Sign in')
        const popupPage: HubFakePage = Object.assign(popupFake.page, {
            opener: async (): Promise<unknown> => openerPage,
        })
        const contextEmitter = new EventEmitter()
        const createdPages: HubFakePage[] = [openerPage]
        const context = Object.assign(contextEmitter, {
            pages: () => createdPages.filter(page => !page.isClosed()),
            newPage: async () => openerPage,
        })
        const tracker = await createPageTracker(context)
        const sessionsByPage = new Map<unknown, PageCdp[]>()
        const control = createProfileControl()
        const profile = {
            pageTracker: tracker,
            presentation: buildBrowserPresentation({
                product: 'Chrome/131.0.6778.204',
                locale: 'fr',
                timeZone: 'Europe/Paris',
            }),
            getPage: () => tracker.getPage(),
            lastUsed: Date.now(),
            isAlive: () => true,
            close: async () => {},
            save: async () => {},
            slot: 0,
        }
        const hub = createStreamHub({
            profiles: {
                run: async (
                    _id: string,
                    _key: Buffer,
                    action: (profileArg: typeof profile) => Promise<unknown>
                ) => action(profile),
            },
            control,
            openCdpSession: async (page: unknown) => {
                const cdp = new PageCdp()
                sessionsByPage.set(page, [...(sessionsByPage.get(page) ?? []), cdp])
                return cdp
            },
        })
        const socket = {
            readyState: 1,
            texts: [] as Record<string, unknown>[],
            send(data: string) {
                this.texts.push(JSON.parse(data) as Record<string, unknown>)
            },
            close() {
                this.readyState = 3
            },
        }
        await hub.handleMessage(
            socket as never,
            JSON.stringify({
                type: 'attach',
                id: 'a'.repeat(64),
                profileKey: 'b'.repeat(64),
                locale: 'de',
                timeZone: 'UTC',
            })
        )
        const openerCdp = sessionsByPage.get(openerPage)?.at(-1)
        // Windowed product: no UA override at all; the attach locale wins
        // over the profile default on both the header and emulation paths.
        expect(openerCdp?.calls('Emulation.setUserAgentOverride')).toHaveLength(0)
        const headerParams = openerCdp?.calls('Network.setExtraHTTPHeaders')[0]?.params ?? {}
        expect(JSON.stringify(headerParams)).toContain('de-DE')
        expect(openerCdp?.calls('Emulation.setLocaleOverride')[0]?.params).toEqual({
            locale: 'de-DE',
        })
        expect(openerCdp?.calls('Emulation.setTimezoneOverride')[0]?.params).toEqual({
            timezoneId: 'UTC',
        })
        // The shared profile object itself carries the merged values, so
        // command-path pages presenting later see the same presentation.
        expect(profile.presentation.locale).toBe('de-DE')
        expect(profile.presentation.timeZone).toBe('UTC')
        expect(openerCdp?.calls('Page.startScreencast')).toHaveLength(1)

        // A popup may take over only right after holder input (the click
        // on "Sign in"): take control and press once before it opens.
        await hub.handleMessage(
            socket as never,
            JSON.stringify({ type: 'take', clientId: 'tab-a' })
        )
        const leaseToken = String(socket.texts.find(text => text.type === 'control')?.leaseToken)
        await hub.handleMessage(
            socket as never,
            JSON.stringify({
                type: 'pointer',
                event: 'mousePressed',
                x: 10,
                y: 20,
                button: 'left',
                clickCount: 1,
                clientId: 'tab-a',
                leaseToken,
            })
        )
        await waitForCondition(
            () =>
                (
                    sessionsByPage.get(openerPage)?.at(-1)?.calls('Input.dispatchMouseEvent') ?? []
                ).some(call => call.params.type === 'mousePressed'),
            'holder pointer forwarded'
        )

        createdPages.push(popupPage)
        contextEmitter.emit('page', popupPage)
        await waitForCondition(
            () =>
                (sessionsByPage.get(popupPage)?.at(-1)?.calls('Page.startScreencast').length ??
                    0) === 1,
            'popup screencast'
        )
        const popupCdp = sessionsByPage.get(popupPage)?.at(-1)
        expect(popupCdp?.calls('Page.enable')).toHaveLength(1)

        const longAuthorizeUrl = `https://oauth.example/authorize?next=${'a'.repeat(2100)}`
        popupFake.state.url = longAuthorizeUrl
        popupCdp?.emit('Page.loadEventFired')
        await waitForCondition(
            () => socket.texts.some(text => text.type === 'popup' && text.phase === 'opened'),
            'popup announcement'
        )
        const opened = socket.texts.find(text => text.type === 'popup' && text.phase === 'opened')
        expect(opened).toMatchObject({
            title: 'Sign in',
            openerUrl: 'https://app.example/start',
        })
        // Announced addresses carry the drain's 2048 bound.
        expect(String(opened?.url)).toHaveLength(2048)
        expect(String(opened?.url).startsWith('https://oauth.example/authorize?next=')).toBe(true)

        popupFake.page.simulateClose()
        await waitForCondition(
            () => (sessionsByPage.get(openerPage)?.length ?? 0) >= 2,
            'opener screencast'
        )
        await waitForCondition(
            () => socket.texts.some(text => text.type === 'popup' && text.phase === 'closed'),
            'popup closed announcement'
        )
        const closedAnnouncement = socket.texts.find(
            text => text.type === 'popup' && text.phase === 'closed'
        )
        expect(closedAnnouncement).toMatchObject({
            openerUrl: 'https://app.example/start',
        })
        expect(String(closedAnnouncement?.url)).toHaveLength(2048)
        const latestState = [...socket.texts].reverse().find(text => text.type === 'state')
        expect(latestState?.url).toBe('https://app.example/start')

        // A frame arriving on the switched-away session is acked there and
        // never delivered as the current page's frame.
        const framesBefore = socket.texts.filter(text => text.type === 'frame').length
        popupCdp?.emit('Page.screencastFrame', {
            sessionId: 'stale-1',
            data: Buffer.from('stale').toString('base64'),
        })
        expect(popupCdp?.calls('Page.screencastFrameAck')).toHaveLength(1)
        expect(socket.texts.filter(text => text.type === 'frame')).toHaveLength(framesBefore)

        // A presentation change from a non-holder is gated like resize.
        control.release('a'.repeat(64), { clientId: 'tab-a', leaseToken })
        const taken = control.take('a'.repeat(64), { clientId: 'other-tab' })
        const openerCdpNow = sessionsByPage.get(openerPage)?.at(-1)
        const localeCallsBefore = openerCdpNow?.calls('Emulation.setLocaleOverride').length ?? 0
        await hub.handleMessage(
            socket as never,
            JSON.stringify({ type: 'presentation', locale: 'fr' })
        )
        expect(
            socket.texts.some(text => text.type === 'error' && text.code === 'LEASE_HELD_BY_OTHER')
        ).toBe(true)
        expect(openerCdpNow?.calls('Emulation.setLocaleOverride')).toHaveLength(localeCallsBefore)
        control.release('a'.repeat(64), {
            clientId: 'other-tab',
            leaseToken: taken.leaseToken,
        })
        hub.closeAll()
    })

    test('announces a popup with no recent holder input as a background tab without switching', async () => {
        class PageCdp extends EventEmitter {
            sent: { method: string; params: Record<string, unknown> }[] = []
            async send(method: string, params: Record<string, unknown> = {}) {
                this.sent.push({ method, params })
                return {}
            }
            detach() {}
            calls(method: string) {
                return this.sent.filter(call => call.method === method)
            }
        }
        function fakeHubPage(initialUrl: string, titleText: string) {
            const emitter = new EventEmitter()
            const state = { url: initialUrl, closed: false }
            const page = Object.assign(emitter, {
                url: () => state.url,
                title: async () => titleText,
                isClosed: () => state.closed,
                bringToFront: async () => {},
                simulateClose() {
                    state.closed = true
                    emitter.emit('close')
                },
            })
            return { page, state }
        }
        type HubFakePage = ReturnType<typeof fakeHubPage>['page'] & {
            opener: () => Promise<unknown>
        }
        const openerFake = fakeHubPage('https://app.example/start', 'Start')
        const openerPage: HubFakePage = Object.assign(openerFake.page, {
            opener: async (): Promise<unknown> => null,
        })
        const backgroundFake = fakeHubPage('https://oauth.example/authorize', 'Sign in')
        const backgroundPage: HubFakePage = Object.assign(backgroundFake.page, {
            opener: async (): Promise<unknown> => openerPage,
        })
        const foregroundFake = fakeHubPage('https://docs.example/help', 'Help')
        const foregroundPage: HubFakePage = Object.assign(foregroundFake.page, {
            opener: async (): Promise<unknown> => openerPage,
        })
        const contextEmitter = new EventEmitter()
        const createdPages: HubFakePage[] = [openerPage]
        const context = Object.assign(contextEmitter, {
            pages: () => createdPages.filter(page => !page.isClosed()),
            newPage: async () => openerPage,
        })
        const tracker = await createPageTracker(context)
        const sessionsByPage = new Map<unknown, PageCdp[]>()
        const control = createProfileControl()
        const profile = {
            pageTracker: tracker,
            presentation: buildBrowserPresentation({
                product: 'Chrome/131.0.6778.204',
                locale: 'en',
                timeZone: 'UTC',
            }),
            getPage: () => tracker.getPage(),
            lastUsed: Date.now(),
            isAlive: () => true,
            close: async () => {},
            save: async () => {},
            slot: 0,
        }
        const hub = createStreamHub({
            profiles: {
                run: async (
                    _id: string,
                    _key: Buffer,
                    action: (profileArg: typeof profile) => Promise<unknown>
                ) => action(profile),
            },
            control,
            openCdpSession: async (page: unknown) => {
                const cdp = new PageCdp()
                sessionsByPage.set(page, [...(sessionsByPage.get(page) ?? []), cdp])
                return cdp
            },
        })
        const socket = {
            readyState: 1,
            texts: [] as Record<string, unknown>[],
            send(data: string) {
                this.texts.push(JSON.parse(data) as Record<string, unknown>)
            },
            close() {
                this.readyState = 3
            },
        }
        await hub.handleMessage(
            socket as never,
            JSON.stringify({
                type: 'attach',
                id: 'a'.repeat(64),
                profileKey: 'b'.repeat(64),
            })
        )

        // No holder input yet: the popup lands in the background, the
        // screencast stays on the opener, and the strip announcement
        // carries the background flag (review).
        createdPages.push(backgroundPage)
        contextEmitter.emit('page', backgroundPage)
        await waitForCondition(
            () => socket.texts.some(text => text.type === 'popup' && text.phase === 'opened'),
            'background popup announcement'
        )
        const backgroundAnnouncement = socket.texts.find(
            text => text.type === 'popup' && text.phase === 'opened'
        )
        expect(backgroundAnnouncement).toMatchObject({
            url: 'https://oauth.example/authorize',
            title: 'Sign in',
            background: true,
            openerUrl: 'https://app.example/start',
        })
        expect((await tracker.getPage()).url()).toBe('https://app.example/start')
        expect(sessionsByPage.get(backgroundPage)).toBeUndefined()

        // Holder input (the click that opens the next window) lets the
        // following popup take over the stream.
        await hub.handleMessage(
            socket as never,
            JSON.stringify({ type: 'take', clientId: 'tab-a' })
        )
        const leaseToken = String(socket.texts.find(text => text.type === 'control')?.leaseToken)
        await hub.handleMessage(
            socket as never,
            JSON.stringify({
                type: 'pointer',
                event: 'mousePressed',
                x: 10,
                y: 20,
                button: 'left',
                clickCount: 1,
                clientId: 'tab-a',
                leaseToken,
            })
        )
        await waitForCondition(
            () =>
                (
                    sessionsByPage.get(openerPage)?.at(-1)?.calls('Input.dispatchMouseEvent') ?? []
                ).some(call => call.params.type === 'mousePressed'),
            'holder pointer forwarded'
        )

        createdPages.push(foregroundPage)
        contextEmitter.emit('page', foregroundPage)
        await waitForCondition(
            () =>
                (sessionsByPage.get(foregroundPage)?.at(-1)?.calls('Page.startScreencast').length ??
                    0) === 1,
            'foreground popup screencast'
        )
        await waitForCondition(
            () =>
                socket.texts.some(
                    text =>
                        text.type === 'popup' &&
                        text.phase === 'opened' &&
                        text.url === 'https://docs.example/help'
                ),
            'foreground popup announcement'
        )
        const foregroundAnnouncement = socket.texts.find(
            text => text.type === 'popup' && text.url === 'https://docs.example/help'
        )
        expect(foregroundAnnouncement?.background).toBeUndefined()
        hub.closeAll()
    })

    test('the default lease lasts 120 seconds and a heartbeat extends it', () => {
        let nowMs = 0
        const profileControl = createProfileControl({ now: () => nowMs })
        const id = 'e'.repeat(64)
        const taken = profileControl.take(id, { clientId: 'tab-a' })
        nowMs = 100_000
        profileControl.heartbeat(id, { clientId: 'tab-a', leaseToken: taken.leaseToken })
        nowMs = 219_000
        expect(profileControl.describe(id, { clientId: 'tab-a' })).toMatchObject({
            state: 'taken',
            ownedByCaller: true,
        })
        nowMs = 221_000
        expect(profileControl.describe(id, {})).toMatchObject({ state: 'paused' })
    })
})

describe('postdot-browser stream session lifecycle bounds', () => {
    async function waitForLifecycle(check: () => boolean, label: string) {
        const deadline = Date.now() + 4_000
        while (Date.now() < deadline) {
            if (check()) return
            await new Promise(resolve => setTimeout(resolve, 5))
        }
        throw new Error(`Timed out waiting for ${label}`)
    }

    class LifecycleCdp extends EventEmitter {
        sent: string[] = []
        acked: number[] = []
        detachCalls = 0
        failEnable = false

        async send(method: string, params: Record<string, unknown> = {}) {
            this.sent.push(method)
            if (method === 'Page.enable' && this.failEnable) {
                throw new Error('target closed')
            }
            if (method === 'Page.screencastFrameAck') {
                this.acked.push(Number(params.sessionId))
            }
            if (method === 'Page.getFrameTree') {
                return { frameTree: { frame: { id: 'main-1' } } }
            }
            if (method === 'Page.getNavigationHistory') {
                return { entries: [], currentIndex: 0 }
            }
            if (method === 'Page.captureScreenshot') {
                return { data: Buffer.from('still').toString('base64') }
            }
            return {}
        }

        detach() {
            this.detachCalls++
        }

        emitFrame(cdpSessionId: number) {
            this.emit('Page.screencastFrame', {
                data: Buffer.from('frame-bytes').toString('base64'),
                sessionId: cdpSessionId,
                metadata: { deviceWidth: 1280, deviceHeight: 800 },
            })
        }
    }

    function makeLifecyclePage(url: string) {
        const emitter = new EventEmitter()
        let closed = false
        return Object.assign(emitter, {
            url: () => url,
            title: async () => 'Title',
            isClosed: () => closed,
            bringToFront: async () => {},
            evaluate: async () => null,
            opener: async () => null,
            simulateClose() {
                closed = true
                emitter.emit('close')
            },
        })
    }

    function makeLifecycleSocket() {
        return {
            readyState: 1,
            bufferedAmount: 0,
            texts: [] as Record<string, unknown>[],
            binaries: [] as Buffer[],
            send(data: unknown) {
                if (Buffer.isBuffer(data)) {
                    this.binaries.push(data)
                } else {
                    this.texts.push(JSON.parse(String(data)) as Record<string, unknown>)
                }
            },
            close() {
                this.readyState = 3
            },
        }
    }

    function lifecycleProfiles(profile: Record<string, unknown>) {
        return {
            run: async (
                _id: string,
                _key: Buffer,
                action: (profileArg: typeof profile) => Promise<unknown>
            ) => action(profile),
        }
    }

    test('removes page close listeners on detach so dead sessions are not retained', async () => {
        const page = makeLifecyclePage('https://app.example/start')
        const cdp = new LifecycleCdp()
        const profile = {
            getPage: async () => page,
            lastUsed: Date.now(),
            isAlive: () => true,
            close: async () => {},
            save: async () => {},
            slot: 0,
        }
        const hub = createStreamHub({
            profiles: lifecycleProfiles(profile),
            control: createProfileControl(),
            openCdpSession: async () => cdp,
        })
        const attach = JSON.stringify({
            type: 'attach',
            id: 'a'.repeat(64),
            profileKey: 'b'.repeat(64),
        })

        const first = makeLifecycleSocket()
        await hub.handleMessage(first as never, attach)
        expect(page.listenerCount('close')).toBe(1)
        hub.detachSocket(first as never)
        expect(page.listenerCount('close')).toBe(0)

        const second = makeLifecycleSocket()
        await hub.handleMessage(second as never, attach)
        expect(page.listenerCount('close')).toBe(1)
        hub.detachSocket(second as never)
        expect(page.listenerCount('close')).toBe(0)
        hub.closeAll()
    })

    test('drops frames for a stalled consumer instead of buffering them without bound', async () => {
        let nowMs = 1_000_000
        const page = makeLifecyclePage('https://app.example/live')
        const cdp = new LifecycleCdp()
        const profile = {
            getPage: async () => page,
            lastUsed: Date.now(),
            isAlive: () => true,
            close: async () => {},
            save: async () => {},
            slot: 0,
        }
        const hub = createStreamHub({
            profiles: lifecycleProfiles(profile),
            control: createProfileControl(),
            openCdpSession: async () => cdp,
            now: () => nowMs,
            maxSocketBufferedBytes: 10,
        })
        const socket = makeLifecycleSocket()
        await hub.handleMessage(
            socket as never,
            JSON.stringify({
                type: 'attach',
                id: 'a'.repeat(64),
                profileKey: 'b'.repeat(64),
            })
        )

        socket.bufferedAmount = 11
        cdp.emitFrame(41)
        expect(socket.binaries).toHaveLength(0)
        expect(cdp.acked).toContain(41)

        socket.bufferedAmount = 0
        nowMs += 100
        cdp.emitFrame(42)
        expect(socket.binaries).toHaveLength(1)
        hub.closeAll()
    })

    test('sends a fresh still after the consumer buffer drains', async () => {
        let nowMs = 1_000_000
        const page = makeLifecyclePage('https://app.example/live')
        const cdp = new LifecycleCdp()
        const profile: Record<string, unknown> = {
            getPage: async () => page,
            lastUsed: Date.now(),
            isAlive: () => true,
            close: async () => {},
            save: async () => {},
            slot: 0,
        }
        const hub = createStreamHub({
            profiles: lifecycleProfiles(profile),
            control: createProfileControl(),
            openCdpSession: async () => cdp,
            now: () => nowMs,
            maxSocketBufferedBytes: 10,
            settleMs: 20,
            ackTimeoutMs: 30,
        })
        const socket = makeLifecycleSocket()
        await hub.handleMessage(
            socket as never,
            JSON.stringify({
                type: 'attach',
                id: 'a'.repeat(64),
                profileKey: 'b'.repeat(64),
            })
        )

        // While stalled, both the screencast frame and the settled
        // still are dropped (and acked), and neither latches.
        socket.bufferedAmount = 999
        cdp.emitFrame(41)
        expect(socket.binaries).toHaveLength(0)
        expect(cdp.acked).toContain(41)
        expect(profile.lastActivityAt).toBe(nowMs)
        await waitForLifecycle(
            () => cdp.sent.filter(method => method === 'Page.captureScreenshot').length >= 1,
            'dropped still attempt'
        )

        // After the buffer drains, the next frame lands and a fresh
        // still is delivered instead of the latch suppressing it.
        socket.bufferedAmount = 0
        nowMs += 100
        cdp.emitFrame(42)
        expect(socket.binaries).toHaveLength(1)
        await waitForLifecycle(
            () => socket.texts.some(text => text.type === 'frame' && text.kind === 'still'),
            'still after drain'
        )
        hub.closeAll()
    })

    test('rebinds a watched session across a profile restart with a notice', async () => {
        const page1 = makeLifecyclePage('https://app.example/start')
        const page2 = makeLifecyclePage('https://app.example/start')
        const cdp1 = new LifecycleCdp()
        const cdp2 = new LifecycleCdp()
        const profile1 = {
            getPage: async () => page1,
            lastUsed: Date.now(),
            isAlive: () => true,
            close: async () => {},
            save: async () => {},
            slot: 0,
        }
        const profile2 = {
            getPage: async () => page2,
            lastUsed: Date.now(),
            isAlive: () => true,
            close: async () => {},
            save: async () => {},
            slot: 0,
        }
        let restartListener:
            | ((id: string, phase: string, profile: unknown) => Promise<void>)
            | null = null
        const profiles = {
            run: async (
                _id: string,
                _key: Buffer,
                action: (profileArg: typeof profile1) => Promise<unknown>
            ) => action(profile1),
            addRestartListener: (
                listener: (id: string, phase: string, profile: unknown) => Promise<void>
            ) => {
                restartListener = listener
            },
        }
        const hub = createStreamHub({
            profiles,
            control: createProfileControl(),
            openCdpSession: async (page: unknown) => (page === page2 ? cdp2 : cdp1),
        })
        const socket = makeLifecycleSocket()
        const id = 'a'.repeat(64)
        await hub.handleMessage(
            socket as never,
            JSON.stringify({ type: 'attach', id, profileKey: 'b'.repeat(64) })
        )
        expect(cdp1.sent.filter(method => method === 'Page.startScreencast')).toHaveLength(1)
        expect(restartListener).toBeTypeOf('function')

        // The restart closes Chromium under the session: its
        // disconnect must not tear the session down.
        await restartListener!(id, 'closing', profile1)
        cdp1.emit('disconnected')
        expect(hub.hasSession(id)).toBe(true)

        await restartListener!(id, 'restarted', profile2)
        expect(cdp2.sent.filter(method => method === 'Page.startScreencast')).toHaveLength(1)
        expect(
            socket.texts.some(text => text.type === 'notice' && text.code === 'BROWSER_RESTARTED')
        ).toBe(true)

        cdp2.emitFrame(1)
        expect(socket.binaries.length).toBeGreaterThanOrEqual(1)
        hub.closeAll()
    })

    test('detaches a CDP session whose bind fails during a page switch', async () => {
        const opener = makeLifecyclePage('https://app.example/start')
        const popup = makeLifecyclePage('https://oauth.example/authorize')
        Object.assign(popup, { opener: async () => opener })
        const contextEmitter = new EventEmitter()
        const createdPages = [opener]
        const context = Object.assign(contextEmitter, {
            pages: () => createdPages.filter(page => !page.isClosed()),
            newPage: async () => opener,
        })
        const tracker = await createPageTracker(context)
        const openerCdp = new LifecycleCdp()
        const popupCdp = new LifecycleCdp()
        popupCdp.failEnable = true
        const profile = {
            pageTracker: tracker,
            getPage: async () => opener,
            lastUsed: Date.now(),
            isAlive: () => true,
            close: async () => {},
            save: async () => {},
            slot: 0,
        }
        const hub = createStreamHub({
            profiles: lifecycleProfiles(profile),
            control: createProfileControl(),
            openCdpSession: async (page: unknown) => (page === popup ? popupCdp : openerCdp),
        })
        const socket = makeLifecycleSocket()
        await hub.handleMessage(
            socket as never,
            JSON.stringify({
                type: 'attach',
                id: 'a'.repeat(64),
                profileKey: 'b'.repeat(64),
            })
        )

        // Popup takeover needs recent holder input (the hub policy):
        // take control and press once, like a click on "Sign in".
        await hub.handleMessage(
            socket as never,
            JSON.stringify({ type: 'take', clientId: 'tab-a' })
        )
        const leaseToken = String(socket.texts.find(text => text.type === 'control')?.leaseToken)
        await hub.handleMessage(
            socket as never,
            JSON.stringify({
                type: 'pointer',
                event: 'mousePressed',
                x: 10,
                y: 20,
                button: 'left',
                clickCount: 1,
                clientId: 'tab-a',
                leaseToken,
            })
        )

        createdPages.push(popup)
        contextEmitter.emit('page', popup)
        await waitForLifecycle(
            () => openerCdp.sent.filter(method => method === 'Page.startScreencast').length >= 2,
            'fallback bind after failed popup bind'
        )
        expect(popupCdp.detachCalls).toBe(1)
        hub.closeAll()
    })
})
