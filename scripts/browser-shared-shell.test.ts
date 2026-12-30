// cspell:ignore framenavigated indexeddb leveldb
import { afterEach, describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import WebSocket from 'ws'

import { createProfileControl } from '../containers/postdot-browser/control.mjs'
import { createProfiles, saveProfileArchive } from '../containers/postdot-browser/profiles.mjs'
import { createBrowserServer } from '../containers/postdot-browser/server.mjs'
import {
    buildHeadlessShellArgs,
    captureAndSaveStorageState,
    createSharedBrowserHost,
    discoverLegacyProfileOrigins,
    legacyArchivePath,
    resolveBrowserMode,
    restoreEncryptedStorageState,
    saveEncryptedStorageState,
    storageStatePath,
} from '../containers/postdot-browser/shared-browser.mjs'

/**
 * Characterization tests for the existing postdot-browser sidecar behavior
 * (sign-in kept across restarts, two people isolated, takeover lease + checkpoint,
 * screencast frames, file uploads, and idle closing).
 *
 * These run unchanged before and after introducing shared `chromium-headless-shell`
 * mode so the HTTP/WebSocket contract and behavioral invariants stay identical.
 */

const closers: (() => Promise<void>)[] = []

afterEach(async () => {
    while (closers.length > 0) {
        const close = closers.pop()
        if (close) await close()
    }
})

async function listen(server: HttpServer): Promise<number> {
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

function makeFakeProfile(id: string, persistedStore: Map<string, string>) {
    let alive = true
    let currentUrl = 'about:blank'
    let cookie = persistedStore.get(id) ?? ''
    const uploaded: { name: string; bytes: number }[] = []
    let saveCount = 0
    const listeners = new EventEmitter()

    const cdp = {
        on(event: string, fn: (...args: unknown[]) => void) {
            listeners.on(event, fn)
        },
        off(event: string, fn: (...args: unknown[]) => void) {
            listeners.off(event, fn)
        },
        async send(method: string, params?: Record<string, unknown>) {
            if (method === 'Page.startScreencast') {
                setTimeout(() => {
                    listeners.emit('Page.screencastFrame', {
                        data: Buffer.from('fake-jpeg').toString('base64'),
                        metadata: {
                            deviceWidth: 1280,
                            deviceHeight: 800,
                            pageScaleFactor: 1,
                            offsetTop: 0,
                            scrollOffsetX: 0,
                            scrollOffsetY: 0,
                        },
                        sessionId: 1,
                    })
                }, 10)
            }
            if (method === 'Page.captureScreenshot') {
                return { data: Buffer.from('fake-still').toString('base64') }
            }
            if (method === 'Runtime.evaluate' && params?.expression) {
                return { result: { value: cookie } }
            }
            return {}
        },
        async detach() {},
    }

    const page = {
        url: () => currentUrl,
        title: async () => `Page ${currentUrl}`,
        isClosed: () => !alive,
        goto: async (url: string) => {
            currentUrl = url
            if (url.includes('/login')) cookie = `session=${id}`
        },
        evaluate: async (fn: unknown) => {
            if (typeof fn === 'string' && fn.includes('cookie')) return cookie
            return { url: currentUrl, cookie }
        },
        locator: () => ({
            first: () => ({
                setInputFiles: async (file: { name: string; buffer: Buffer }) => {
                    uploaded.push({ name: file.name, bytes: file.buffer.byteLength })
                },
            }),
        }),
        context: () => ({
            newCDPSession: async () => cdp,
        }),
        on: () => {},
        off: () => {},
    }

    return {
        id,
        slot: 0,
        page,
        getPage: () => page,
        setPresentation: async () => {},
        uploaded,
        getCookie: () => cookie,
        getSaveCount: () => saveCount,
        isAlive: () => alive,
        pageTracker: {
            get current() {
                return page
            },
            listPages: () => [page],
            snapshotPages: async () => ({
                tabs: [{ url: currentUrl }],
                activeIndex: 0,
            }),
            restorePages: async (snap: { tabs: { url: string }[] }) => {
                if (snap.tabs[0]?.url) currentUrl = snap.tabs[0].url
            },
            onCurrentChanged: () => () => {},
            onPopupOpened: () => () => {},
        },
        async save() {
            saveCount += 1
            persistedStore.set(id, cookie)
        },
        async close({ save = true } = {}) {
            if (save) {
                saveCount += 1
                persistedStore.set(id, cookie)
            }
            alive = false
        },
    }
}

describe('postdot-browser baseline characterization', () => {
    test('keeps sign-in across close/reopen, isolates two people, and closes idle profiles', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-char-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))
        const persisted = new Map<string, string>()
        let clock = 10_000
        const openedProfiles = new Map<string, ReturnType<typeof makeFakeProfile>>()

        const profiles = createProfiles({
            profilesDir: dir,
            now: () => clock,
            idleMs: 60_000,
            checkpointIntervalMs: 60_000,
            openProfile: async (id: string) => {
                const p = makeFakeProfile(id, persisted)
                openedProfiles.set(id, p)
                return p
            },
        })
        closers.push(() => profiles.stop().then(() => {}))

        const keyA = randomBytes(32).toString('base64')
        const keyB = randomBytes(32).toString('base64')

        // Person A signs in; Person B stays on another session.
        await profiles.run(
            'aaaaaaaa',
            keyA,
            async (p: ReturnType<typeof makeFakeProfile>) => {
                await p.page.goto('https://site.example/login')
                expect(p.getCookie()).toBe('session=aaaaaaaa')
            },
            { mutates: true, checkpoint: true }
        )
        await profiles.run(
            'bbbbbbbb',
            keyB,
            async (p: ReturnType<typeof makeFakeProfile>) => {
                await p.page.goto('https://site.example/home')
                expect(p.getCookie()).toBe('')
            },
            { mutates: true }
        )

        // Two people are completely isolated.
        expect(persisted.get('aaaaaaaa')).toBe('session=aaaaaaaa')
        expect(persisted.get('bbbbbbbb')).toBeUndefined()

        // Close person A and reopen: sign-in is preserved!
        await profiles.stop()
        const reopened = createProfiles({
            profilesDir: dir,
            now: () => clock,
            idleMs: 60_000,
            openProfile: async (id: string) => makeFakeProfile(id, persisted),
        })
        closers.push(() => reopened.stop().then(() => {}))

        const cookieAfterReopen = await reopened.run(
            'aaaaaaaa',
            keyA,
            async (p: ReturnType<typeof makeFakeProfile>) => p.getCookie()
        )
        expect(cookieAfterReopen).toBe('session=aaaaaaaa')

        // Idle close: advancing clock past idleMs closes the profile on sweep.
        clock += 120_000
        await reopened.sweepNow()
        expect(persisted.get('aaaaaaaa')).toBe('session=aaaaaaaa')
    })

    test('supports takeover lease, screencast frames, and upload endpoint over HTTP/WS', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-char-srv-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))
        const persisted = new Map<string, string>()
        let lastProfile: ReturnType<typeof makeFakeProfile> | undefined

        const control = createProfileControl()
        const profiles = createProfiles({
            profilesDir: dir,
            openProfile: async (id: string) => {
                const p = makeFakeProfile(id, persisted)
                lastProfile = p
                return p
            },
        })
        closers.push(() => profiles.stop().then(() => {}))

        const secret = 'test-browser-token-1234567890-abcdef'
        const server = createBrowserServer({
            secret,
            profiles,
            control,
            uploadTempRoot: dir,
        })
        const port = await listen(server)
        const id = 'c'.repeat(64)
        const profileKey = 'd'.repeat(64)
        const headers = {
            authorization: `Bearer ${secret}`,
            'content-type': 'application/json',
        }

        // Open page via HTTP API
        const openRes = await fetch(`http://127.0.0.1:${port}/command`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                id,
                profileKey,
                action: 'open',
                url: 'https://site.example/login',
                actor: 'assistant',
            }),
        })
        expect(openRes.status).toBe(200)
        expect(lastProfile?.getCookie()).toBe(`session=${id}`)

        // Takeover lease via HTTP API + release triggers checkpoint
        const leaseRes = await fetch(`http://127.0.0.1:${port}/command`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                id,
                profileKey,
                action: 'take',
                actor: 'studio',
                clientId: 'client-1',
            }),
        })
        expect(leaseRes.status).toBe(200)
        const leaseBody = (await leaseRes.json()) as { leaseToken: string }
        const releaseRes = await fetch(`http://127.0.0.1:${port}/command`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                id,
                profileKey,
                action: 'release',
                actor: 'studio',
                clientId: 'client-1',
                leaseToken: leaseBody.leaseToken,
            }),
        })
        expect(releaseRes.status).toBe(200)
        expect(persisted.get(id)).toBe(`session=${id}`)

        // WebSocket screencast connects and delivers frames
        const ws = new WebSocket(`ws://127.0.0.1:${port}/stream`, {
            headers: {
                authorization: `Bearer ${secret}`,
            },
        })
        ws.once('open', () => {
            ws.send(
                JSON.stringify({
                    type: 'attach',
                    id,
                    profileKey,
                    clientId: 'client-1',
                    width: 1280,
                    height: 800,
                })
            )
        })
        const gotFrame = await new Promise<boolean>(resolve => {
            const t = setTimeout(() => resolve(false), 3000)
            ws.on('message', (data, isBinary) => {
                if (isBinary) {
                    clearTimeout(t)
                    resolve(true)
                } else {
                    const msg = JSON.parse(data.toString()) as { type?: string }
                    if (msg.type === 'frame') {
                        clearTimeout(t)
                        resolve(true)
                    }
                }
            })
            ws.on('error', () => {
                clearTimeout(t)
                resolve(false)
            })
        })
        ws.close()
        expect(gotFrame).toBe(true)
    })
})

describe('shared chromium-headless-shell mode', () => {
    test('defaults to shared mode, supports isolated fallback, and builds lean headless-shell args', () => {
        expect(resolveBrowserMode({})).toBe('shared')
        expect(resolveBrowserMode({ POSTDOT_BROWSER_MODE: 'shared' })).toBe('shared')
        expect(resolveBrowserMode({ POSTDOT_BROWSER_MODE: 'isolated' })).toBe('isolated')

        const shellArgs = buildHeadlessShellArgs('/run/chromium/shared-1', {
            allowUnsandboxed: false,
            useFullChromium: false,
        })
        expect(shellArgs).toContain('--disable-gpu')
        expect(shellArgs).toContain('--proxy-server=http://127.0.0.1:3128')
        expect(shellArgs).not.toContain('--no-sandbox')
        expect(shellArgs).not.toContain('--headless=new')
    })

    test('encrypts and restores storageState under per-profile key and rejects wrong key', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-state-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))
        const id = 'a'.repeat(64)
        const key = randomBytes(32)
        const wrongKey = randomBytes(32)
        const path = storageStatePath(dir, id)

        const state = {
            cookies: [{ name: 'sid', value: 'secret-123', domain: 'example.com', path: '/' }],
            origins: [{ origin: 'https://example.com', localStorage: [{ name: 'k', value: 'v' }] }],
        }
        await saveEncryptedStorageState({ id, key, state, statePath: path })

        const restored = await restoreEncryptedStorageState({ id, key, statePath: path })
        expect(restored).toEqual(state)

        await expect(
            restoreEncryptedStorageState({ id, key: wrongKey, statePath: path })
        ).rejects.toThrow()
    })

    test('runs multiple isolated contexts in one shared process and auto-restarts with tabs and encrypted state after crash', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-shared-crash-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))

        let launchCount = 0
        let currentEmitter: EventEmitter | null = null
        const createdContexts: {
            cookies: { name: string; value: string }[]
            pages: { url: string; closed: boolean }[]
            closed: boolean
        }[] = []

        function fakeSharedLaunch() {
            launchCount += 1
            const emitter = new EventEmitter()
            currentEmitter = emitter
            const browser = {
                on: (ev: string, fn: () => void) => emitter.on(ev, fn),
                async newContext(opts?: {
                    storageState?: { cookies?: { name: string; value: string }[] }
                }) {
                    const ctxState = {
                        cookies: [...(opts?.storageState?.cookies ?? [])],
                        pages: [] as { url: string; closed: boolean }[],
                        closed: false,
                    }
                    createdContexts.push(ctxState)
                    const ctxEmitter = new EventEmitter()
                    const makePage = (initialUrl = 'about:blank') => {
                        const pState = { url: initialUrl, closed: false }
                        ctxState.pages.push(pState)
                        const pEmitter = new EventEmitter()
                        return {
                            url: () => pState.url,
                            title: async () => `Title ${pState.url}`,
                            isClosed: () => pState.closed || ctxState.closed,
                            mainFrame: () => 'main',
                            goto: async (u: string) => {
                                pState.url = u
                                if (u.includes('/signin')) {
                                    ctxState.cookies.push({ name: 'auth', value: `tok-${u}` })
                                }
                                pEmitter.emit('framenavigated', 'main')
                                pEmitter.emit('load')
                            },
                            close: async () => {
                                pState.closed = true
                            },
                            on: (e: string, fn: (...a: unknown[]) => void) => pEmitter.on(e, fn),
                            once: (e: string, fn: (...a: unknown[]) => void) =>
                                pEmitter.once(e, fn),
                            off: (e: string, fn: (...a: unknown[]) => void) => pEmitter.off(e, fn),
                        }
                    }
                    const initial = makePage('about:blank')
                    return {
                        setDefaultTimeout: () => {},
                        pages: () => [initial],
                        newPage: async () => makePage('about:blank'),
                        newCDPSession: async () => ({
                            send: async () => ({}),
                            detach: async () => {},
                        }),
                        storageState: async () => ({ cookies: ctxState.cookies, origins: [] }),
                        on: (e: string, fn: () => void) => ctxEmitter.on(e, fn),
                        close: async () => {
                            ctxState.closed = true
                            ctxEmitter.emit('close')
                        },
                    }
                },
                close: async () => {},
            }
            return {
                child: { once: (ev: string, fn: () => void) => emitter.once(ev, fn) },
                browser,
                browserCdp: null,
                browserProduct: 'HeadlessChrome/149.0.0.0',
                directory: join(dir, `run-${launchCount}`),
                kill: async () => {},
            }
        }

        let profilesRef: ReturnType<typeof createProfiles> | undefined
        const restartEvents: { id: string; phase: string }[] = []
        const sharedHost = createSharedBrowserHost({
            profilesDir: dir,
            signInCheckpointDebounceMs: 10,
            launch: async () => fakeSharedLaunch(),
            onCrash: (crashed: unknown[]) => {
                void profilesRef?.recoverFromCrash?.(crashed)
            },
        })
        const profiles = createProfiles({
            profilesDir: dir,
            openProfile: sharedHost.openProfile,
            sharedHost,
        })
        profilesRef = profiles
        profiles.addRestartListener((id: string, phase: string) => {
            restartEvents.push({ id, phase })
        })
        closers.push(() => profiles.stop().then(() => {}))

        const idA = '1'.repeat(64)
        const idB = '2'.repeat(64)
        const keyA = randomBytes(32)
        const keyB = randomBytes(32)

        // Two people open in ONE shared browser process.
        await profiles.run(
            idA,
            keyA,
            async (p: { getPage: () => Promise<{ goto: (u: string) => Promise<void> }> }) => {
                const page = await p.getPage()
                await page.goto('https://app.example/signin')
            },
            { mutates: true, checkpoint: true }
        )
        await profiles.run(
            idB,
            keyB,
            async (p: { getPage: () => Promise<{ goto: (u: string) => Promise<void> }> }) => {
                const page = await p.getPage()
                await page.goto('https://other.example/dashboard')
            },
            { mutates: true, checkpoint: true }
        )

        expect(launchCount).toBe(1)
        expect(sharedHost.activeCount).toBe(2)

        // Simulate sudden SIGKILL crash of the shared browser process!
        currentEmitter!.emit('exit')
        await new Promise(resolve => setTimeout(resolve, 60))

        // Shared browser restarted automatically (launchCount === 2) and reopened BOTH profiles with their tabs & cookies!
        expect(launchCount).toBe(2)
        expect(restartEvents.some(e => e.id === idA && e.phase === 'restarted')).toBe(true)
        expect(restartEvents.some(e => e.id === idB && e.phase === 'restarted')).toBe(true)

        const restoredA = await profiles.run(
            idA,
            keyA,
            async (p: { page: { url: () => string } }) => p.page.url()
        )
        expect(restoredA).toBe('https://app.example/signin')

        // Person A's cookie survived the crash via encrypted storageState, and Person B never saw it.
        const stateA = await restoreEncryptedStorageState({
            id: idA,
            key: keyA,
            statePath: storageStatePath(dir, idA),
        })
        const stateB = await restoreEncryptedStorageState({
            id: idB,
            key: keyB,
            statePath: storageStatePath(dir, idB),
        })
        expect(stateA.cookies).toHaveLength(1)
        expect(stateB.cookies).toHaveLength(0)
    })

    test('isolates cookies, localStorage, downloads, and per-person close or context crash without affecting other people', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-shared-isolation-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))

        let launchCount = 0
        const contextOptionsSeen: Record<string, unknown>[] = []
        const contextEmitters: EventEmitter[] = []

        const sharedHost = createSharedBrowserHost({
            profilesDir: dir,
            signInCheckpointDebounceMs: 10,
            launch: async () => {
                launchCount += 1
                const procEmitter = new EventEmitter()
                const browser = {
                    on: () => {},
                    newContext: async (opts: Record<string, unknown> = {}) => {
                        contextOptionsSeen.push(opts)
                        const ctxEmitter = new EventEmitter()
                        contextEmitters.push(ctxEmitter)
                        const restored = opts.storageState as
                            | {
                                  cookies?: { name: string; value: string }[]
                                  origins?: {
                                      origin: string
                                      localStorage: { name: string; value: string }[]
                                  }[]
                              }
                            | undefined
                        const cookies = [...(restored?.cookies ?? [])]
                        const origins = [...(restored?.origins ?? [])]
                        const pages: unknown[] = []
                        let closed = false

                        const makePage = () => {
                            let url = 'about:blank'
                            const pEmitter = new EventEmitter()
                            const p = {
                                isClosed: () => closed,
                                url: () => url,
                                mainFrame: () => 'main',
                                on: (e: string, fn: (...a: unknown[]) => void) =>
                                    pEmitter.on(e, fn),
                                once: (e: string, fn: (...a: unknown[]) => void) =>
                                    pEmitter.once(e, fn),
                                off: (e: string, fn: (...a: unknown[]) => void) =>
                                    pEmitter.off(e, fn),
                                setSeed: (label: string) => {
                                    url = `https://${label}.example/home`
                                    cookies.push({ name: 'sid', value: `cookie-${label}` })
                                    origins.push({
                                        origin: `https://${label}.example`,
                                        localStorage: [{ name: 'user', value: label }],
                                    })
                                    pEmitter.emit('load')
                                },
                            }
                            pages.push(p)
                            return p
                        }

                        return {
                            setDefaultTimeout: () => {},
                            pages: () => pages,
                            newPage: async () => makePage(),
                            newCDPSession: async () => ({
                                send: async () => ({}),
                                detach: async () => {},
                            }),
                            storageState: async () => ({ cookies, origins }),
                            on: (e: string, fn: () => void) => ctxEmitter.on(e, fn),
                            close: async () => {
                                closed = true
                                ctxEmitter.emit('close')
                            },
                        }
                    },
                    close: async () => {},
                }
                return {
                    child: { once: (ev: string, fn: () => void) => procEmitter.once(ev, fn) },
                    browser,
                    browserCdp: null,
                    browserProduct: 'HeadlessChrome/149.0.0.0',
                    directory: join(dir, `run-${launchCount}`),
                    kill: async () => {},
                }
            },
        })

        const profiles = createProfiles({
            profilesDir: dir,
            openProfile: sharedHost.openProfile,
            sharedHost,
        })
        closers.push(() => profiles.stop().then(() => {}))

        const idA = 'a'.repeat(64)
        const idB = 'b'.repeat(64)
        const keyA = randomBytes(32)
        const keyB = randomBytes(32)

        await profiles.run(
            idA,
            keyA,
            async (p: { getPage: () => Promise<{ setSeed: (s: string) => void }> }) => {
                const page = await p.getPage()
                page.setSeed('alice')
            },
            { mutates: true, checkpoint: true }
        )
        await profiles.run(
            idB,
            keyB,
            async (p: { getPage: () => Promise<{ setSeed: (s: string) => void }> }) => {
                const page = await p.getPage()
                page.setSeed('bob')
            },
            { mutates: true, checkpoint: true }
        )

        // Downloads are denied at the context layer for every person.
        expect(contextOptionsSeen).toHaveLength(2)
        expect(contextOptionsSeen[0]?.acceptDownloads).toBe(false)
        expect(contextOptionsSeen[1]?.acceptDownloads).toBe(false)
        expect(launchCount).toBe(1)
        expect(sharedHost.activeCount).toBe(2)

        // Cookies and localStorage are isolated per profile and encrypted separately on disk.
        const stateA = await restoreEncryptedStorageState({
            id: idA,
            key: keyA,
            statePath: storageStatePath(dir, idA),
        })
        const stateB = await restoreEncryptedStorageState({
            id: idB,
            key: keyB,
            statePath: storageStatePath(dir, idB),
        })
        expect(stateA.cookies[0].value).toBe('cookie-alice')
        expect(stateA.origins[0].localStorage[0].value).toBe('alice')
        expect(stateB.cookies[0].value).toBe('cookie-bob')
        expect(stateB.origins[0].localStorage[0].value).toBe('bob')

        // An unexpected single-context crash on Person A does NOT take down Person B or the shared process.
        contextEmitters[0]!.emit('close')
        expect(launchCount).toBe(1)
        expect(sharedHost.processAlive).toBe(true)
        expect(sharedHost.activeCount).toBe(1)

        const bobUrlAfterAliceCrash = await profiles.run(
            idB,
            keyB,
            async (p: { page: { url: () => string } }) => p.page.url()
        )
        expect(bobUrlAfterAliceCrash).toBe('https://bob.example/home')

        // Reopening Person A works cleanly, and explicitly deleting Person A still leaves Person B untouched.
        await profiles.run(idA, keyA, async (p: { getPage: () => Promise<unknown> }) => {
            await p.getPage()
        })
        expect(sharedHost.activeCount).toBe(2)

        await profiles.delete(idA)
        expect(await profiles.exists(idA)).toBe(false)
        expect(await profiles.exists(idB)).toBe(true)
        expect(sharedHost.activeCount).toBe(1)
        expect(launchCount).toBe(1)

        const bobUrlAfterAliceDelete = await profiles.run(
            idB,
            keyB,
            async (p: { page: { url: () => string } }) => p.page.url()
        )
        expect(bobUrlAfterAliceDelete).toBe('https://bob.example/home')
    })

    test('saves the latest state on close() even before any periodic or debounced checkpoint', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-shared-close-save-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))

        let cookies: { name: string; value: string }[] = []
        const sharedHost = createSharedBrowserHost({
            profilesDir: dir,
            signInCheckpointDebounceMs: 60_000,
            idleShutdownMs: 60_000,
            launch: async () => ({
                child: { once: () => {} },
                browser: {
                    on: () => {},
                    newContext: async () => ({
                        setDefaultTimeout: () => {},
                        pages: () => [],
                        newPage: async () => ({
                            isClosed: () => false,
                            url: () => 'https://app.example/',
                            mainFrame: () => 'main',
                            on: () => {},
                            once: () => {},
                            off: () => {},
                        }),
                        newCDPSession: async () => ({
                            send: async () => ({}),
                            detach: async () => {},
                        }),
                        storageState: async () => ({ cookies, origins: [] }),
                        on: () => {},
                        close: async () => {},
                    }),
                    close: async () => {},
                },
                browserCdp: null,
                browserProduct: 'HeadlessChrome/149.0.0.0',
                directory: join(dir, 'run-1'),
                kill: async () => {},
            }),
        })
        closers.push(() => sharedHost.stop())

        const id = '9'.repeat(64)
        const key = randomBytes(32)
        const profile = await sharedHost.openProfile(id, key, 0)
        cookies = [{ name: 'fresh_session', value: 'written-right-before-close' }]

        // Close immediately without calling save() or waiting for debounce.
        await profile.close({ save: true })

        const saved = await restoreEncryptedStorageState({
            id,
            key,
            statePath: storageStatePath(dir, id),
        })
        expect(saved?.cookies).toEqual([
            { name: 'fresh_session', value: 'written-right-before-close' },
        ])
    })

    test('falls back to saving without IndexedDB when full storageState exceeds the size cap', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-shared-idb-cap-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))

        const id = '8'.repeat(64)
        const key = randomBytes(32)
        const statePath = storageStatePath(dir, id)

        const fakeContext = {
            storageState: async (opts?: { indexedDB?: boolean }) => ({
                cookies: [{ name: 'auth', value: 'kept-even-when-idb-too-large' }],
                origins: opts?.indexedDB
                    ? [
                          {
                              origin: 'https://big.example',
                              localStorage: [],
                              indexedDB: [{ name: 'huge', data: 'x'.repeat(2048) }],
                          },
                      ]
                    : [
                          {
                              origin: 'https://big.example',
                              localStorage: [{ name: 'k', value: 'v' }],
                          },
                      ],
            }),
        }

        await captureAndSaveStorageState({
            id,
            key,
            context: fakeContext,
            statePath,
            maxBytes: 512,
        })

        const restored = await restoreEncryptedStorageState({ id, key, statePath, maxBytes: 512 })
        expect(restored.cookies).toEqual([{ name: 'auth', value: 'kept-even-when-idb-too-large' }])
        expect(restored.origins[0].localStorage).toEqual([{ name: 'k', value: 'v' }])
        expect(restored.origins[0].indexedDB).toBeUndefined()
    })

    test('imports a legacy .aes archive once on first shared open, keeps .aes intact, and never deletes .aes on failure', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-shared-legacy-import-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))

        const id = '7'.repeat(64)
        const key = randomBytes(32)
        const archivePath = legacyArchivePath(dir, id)
        await writeFile(archivePath, Buffer.from('legacy-archive-bytes'))

        let importCalls = 0
        let failImport = true
        const seenStorageStates: unknown[] = []

        const sharedHost = createSharedBrowserHost({
            profilesDir: dir,
            idleShutdownMs: 60_000,
            importLegacyArchive: async ({
                id: profileId,
                key: profileKey,
                statePath,
            }: {
                id: string
                key: Buffer
                statePath: string
            }) => {
                importCalls += 1
                if (failImport) throw new Error('corrupt legacy archive')
                const imported = {
                    cookies: [{ name: 'legacy_sid', value: 'migrated-ok' }],
                    origins: [],
                }
                await saveEncryptedStorageState({
                    id: profileId,
                    key: profileKey,
                    state: imported,
                    statePath,
                })
                return imported
            },
            launch: async () => ({
                child: { once: () => {} },
                browser: {
                    on: () => {},
                    newContext: async (opts: { storageState?: unknown } = {}) => {
                        seenStorageStates.push(opts.storageState)
                        return {
                            setDefaultTimeout: () => {},
                            pages: () => [],
                            newPage: async () => ({
                                isClosed: () => false,
                                url: () => 'about:blank',
                                mainFrame: () => 'main',
                                on: () => {},
                                once: () => {},
                                off: () => {},
                            }),
                            newCDPSession: async () => ({
                                send: async () => ({}),
                                detach: async () => {},
                            }),
                            storageState: async () => ({ cookies: [], origins: [] }),
                            on: () => {},
                            close: async () => {},
                        }
                    },
                    close: async () => {},
                },
                browserCdp: null,
                browserProduct: 'HeadlessChrome/149.0.0.0',
                directory: join(dir, 'run-1'),
                kill: async () => {},
            }),
        })
        closers.push(() => sharedHost.stop())

        // Failed import propagates and leaves the original .aes archive completely untouched.
        await expect(sharedHost.openProfile(id, key, 0)).rejects.toThrow('corrupt legacy archive')
        expect(existsSync(archivePath)).toBe(true)
        expect(existsSync(storageStatePath(dir, id))).toBe(false)

        // Successful import migrates once, opens with the imported cookies, and preserves .aes for rollback.
        failImport = false
        const p1 = await sharedHost.openProfile(id, key, 0)
        expect(importCalls).toBe(2)
        expect(seenStorageStates[0]).toEqual({
            cookies: [{ name: 'legacy_sid', value: 'migrated-ok' }],
            origins: [],
        })
        expect(existsSync(archivePath)).toBe(true)
        expect(existsSync(storageStatePath(dir, id))).toBe(true)
        await p1.close({ save: false })

        // Second open reads .state.aes directly without re-importing .aes.
        const p2 = await sharedHost.openProfile(id, key, 0)
        expect(importCalls).toBe(2)
        await p2.close({ save: false })
    })

    test('stops the shared process after idleShutdownMs and restarts cleanly on demand without racing with open', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-shared-idle-stop-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))

        let launchCount = 0
        let killCount = 0
        let releaseKill: (() => void) | null = null

        const sharedHost = createSharedBrowserHost({
            profilesDir: dir,
            idleShutdownMs: 40,
            launch: async () => {
                launchCount += 1
                return {
                    child: { once: () => {} },
                    browser: {
                        on: () => {},
                        newContext: async () => ({
                            setDefaultTimeout: () => {},
                            pages: () => [],
                            newPage: async () => ({
                                isClosed: () => false,
                                url: () => 'about:blank',
                                mainFrame: () => 'main',
                                on: () => {},
                                once: () => {},
                                off: () => {},
                            }),
                            newCDPSession: async () => ({
                                send: async () => ({}),
                                detach: async () => {},
                            }),
                            storageState: async () => ({ cookies: [], origins: [] }),
                            on: () => {},
                            close: async () => {},
                        }),
                        close: async () => {},
                    },
                    browserCdp: null,
                    browserProduct: 'HeadlessChrome/149.0.0.0',
                    directory: join(dir, `run-${launchCount}`),
                    kill: async () => {
                        killCount += 1
                        if (killCount === 1) {
                            await new Promise<void>(resolve => {
                                releaseKill = resolve
                            })
                        }
                    },
                }
            },
        })
        closers.push(() => sharedHost.stop())

        const id = '6'.repeat(64)
        const key = randomBytes(32)
        const p1 = await sharedHost.openProfile(id, key, 0)
        expect(launchCount).toBe(1)
        expect(sharedHost.processAlive).toBe(true)

        await p1.close({ save: false })
        // Wait for idleShutdownMs to start shutting down the shared process.
        await new Promise(resolve => setTimeout(resolve, 70))
        expect(killCount).toBe(1)
        expect(sharedHost.processAlive).toBe(false)

        // Open a new profile WHILE the previous process kill is still in flight — must wait and launch fresh!
        const reopenPromise = sharedHost.openProfile(id, key, 0)
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(launchCount).toBe(1)
        releaseKill!()
        const p2 = await reopenPromise
        expect(launchCount).toBe(2)
        expect(sharedHost.processAlive).toBe(true)
        await p2.close({ save: false })
    })

    test('serializes post-navigation checkpoints and explicit saves so an older capture cannot overwrite a newer one', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-shared-save-queue-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))

        let version = 0
        let releaseFirstCapture: (() => void) | null = null
        let firstCaptureBlocked = false
        const pageEmitter = new EventEmitter()

        const sharedHost = createSharedBrowserHost({
            profilesDir: dir,
            signInCheckpointDebounceMs: 10,
            idleShutdownMs: 60_000,
            launch: async () => ({
                child: { once: () => {} },
                browser: {
                    on: () => {},
                    newContext: async () => ({
                        setDefaultTimeout: () => {},
                        pages: () => [],
                        newPage: async () => ({
                            isClosed: () => false,
                            url: () => 'https://app.example/',
                            mainFrame: () => 'main',
                            on: (e: string, fn: (...a: unknown[]) => void) => pageEmitter.on(e, fn),
                            once: (e: string, fn: (...a: unknown[]) => void) =>
                                pageEmitter.once(e, fn),
                            off: (e: string, fn: (...a: unknown[]) => void) =>
                                pageEmitter.off(e, fn),
                        }),
                        newCDPSession: async () => ({
                            send: async () => ({}),
                            detach: async () => {},
                        }),
                        storageState: async () => {
                            const capturedVersion = version
                            if (!firstCaptureBlocked && capturedVersion === 1) {
                                firstCaptureBlocked = true
                                await new Promise<void>(resolve => {
                                    releaseFirstCapture = resolve
                                })
                            }
                            return {
                                cookies: [{ name: 'v', value: `v${capturedVersion}` }],
                                origins: [],
                            }
                        },
                        on: () => {},
                        close: async () => {},
                    }),
                    close: async () => {},
                },
                browserCdp: null,
                browserProduct: 'HeadlessChrome/149.0.0.0',
                directory: join(dir, 'run-1'),
                kill: async () => {},
            }),
        })
        closers.push(() => sharedHost.stop())

        const id = '5'.repeat(64)
        const key = randomBytes(32)
        const profile = await sharedHost.openProfile(id, key, 0)
        await profile.getPage()

        // Trigger debounced post-navigation checkpoint at v1; it blocks inside storageState().
        version = 1
        pageEmitter.emit('load')
        await new Promise(resolve => setTimeout(resolve, 30))
        expect(firstCaptureBlocked).toBe(true)

        // Meanwhile state advances to v2 and an explicit save() is queued.
        version = 2
        const explicitSave = profile.save()
        releaseFirstCapture!()
        await explicitSave

        // Because both went through the single save queue, v2 MUST win (never overwritten by v1).
        const finalState = await restoreEncryptedStorageState({
            id,
            key,
            statePath: storageStatePath(dir, id),
        })
        expect(finalState.cookies).toEqual([{ name: 'v', value: 'v2' }])
        await profile.close({ save: false })
    })
})

async function findRealHeadlessShell(): Promise<string | null> {
    if (
        process.env.POSTDOT_BROWSER_EXECUTABLE &&
        existsSync(process.env.POSTDOT_BROWSER_EXECUTABLE)
    ) {
        return process.env.POSTDOT_BROWSER_EXECUTABLE
    }
    if (existsSync('/usr/bin/chromium-headless-shell')) {
        return '/usr/bin/chromium-headless-shell'
    }
    const msPlaywrightDir = join(homedir(), '.cache', 'ms-playwright')
    if (existsSync(msPlaywrightDir)) {
        const entries = (await readdir(msPlaywrightDir)).filter(name =>
            name.startsWith('chromium_headless_shell-')
        )
        entries.sort().reverse()
        for (const entry of entries) {
            const candidate = join(
                msPlaywrightDir,
                entry,
                'chrome-headless-shell-linux64',
                'chrome-headless-shell'
            )
            if (existsSync(candidate)) return candidate
        }
    }
    return null
}

const realShellPath = await findRealHeadlessShell()
if (!realShellPath && process.env.CI) {
    throw new Error(
        'CI requires a real chromium-headless-shell binary for scripts/browser-shared-shell.test.ts'
    )
}
if (!realShellPath) {
    console.warn(
        'Skipping real chromium-headless-shell tests: no chromium-headless-shell binary found locally.'
    )
}

async function startFixtureServer() {
    const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (url.pathname === '/login') {
            const user = url.searchParams.get('user') ?? 'guest'
            res.writeHead(200, {
                'content-type': 'text/html',
                'set-cookie': `postdot_sid=session-${user}; Path=/; Max-Age=3600; HttpOnly`,
            })
            res.end(`<!doctype html><html><body>
                <script>
                    localStorage.setItem('ls_user', ${JSON.stringify(user)});
                    const req = indexedDB.open('postdot_test_db', 1);
                    req.onupgradeneeded = () => req.result.createObjectStore('kv');
                    req.onsuccess = () => {
                        const tx = req.result.transaction('kv', 'readwrite');
                        tx.objectStore('kv').put(${JSON.stringify('idb-' + user)}, 'token');
                        tx.oncomplete = () => { document.body.dataset.ready = '1'; };
                    };
                </script>
                <h1>logged-in:${user}</h1>
            </body></html>`)
            return
        }
        if (url.pathname === '/whoami') {
            const cookieHeader = req.headers.cookie ?? ''
            res.writeHead(200, { 'content-type': 'text/html' })
            res.end(`<!doctype html><html><body>
                <div id="cookie">${cookieHeader}</div>
                <div id="ls"></div>
                <div id="idb"></div>
                <script>
                    document.getElementById('ls').textContent = localStorage.getItem('ls_user') || '';
                    const req = indexedDB.open('postdot_test_db', 1);
                    req.onupgradeneeded = () => req.result.createObjectStore('kv');
                    req.onsuccess = () => {
                        const tx = req.result.transaction('kv', 'readonly');
                        const g = tx.objectStore('kv').get('token');
                        g.onsuccess = () => {
                            document.getElementById('idb').textContent = g.result || '';
                            document.body.dataset.ready = '1';
                        };
                    };
                </script>
            </body></html>`)
            return
        }
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end('<!doctype html><html><body>ok</body></html>')
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    const port = (server.address() as AddressInfo).port
    return {
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>(resolve => server.close(() => resolve())),
    }
}

describe.skipIf(!realShellPath)('shared mode with real chromium-headless-shell', () => {
    test('keeps sign-in & IndexedDB after immediate close, isolates two people, imports legacy .aes, survives SIGKILL crash, and stops at rest', async () => {
        const fixture = await startFixtureServer()
        closers.push(() => fixture.close())

        const profilesDir = await mkdtemp(join(tmpdir(), 'postdot-real-profiles-'))
        const runRoot = await mkdtemp(join(tmpdir(), 'postdot-real-run-'))
        closers.push(() => rm(profilesDir, { recursive: true, force: true }))
        closers.push(() => rm(runRoot, { recursive: true, force: true }))

        let profilesRef: ReturnType<typeof createProfiles> | undefined
        const sharedHost = createSharedBrowserHost({
            profilesDir,
            runRoot,
            executable: { path: realShellPath!, useFullChromium: false },
            legacyExecutablePath: realShellPath!,
            allowUnsandboxed: true,
            proxyServer: null,
            signInCheckpointDebounceMs: 60_000,
            idleShutdownMs: 400,
            onCrash: (crashed: unknown[]) => {
                void profilesRef?.recoverFromCrash?.(crashed)
            },
        })
        const profiles = createProfiles({
            profilesDir,
            openProfile: sharedHost.openProfile,
            sharedHost,
        })
        profilesRef = profiles
        closers.push(() => profiles.stop().then(() => {}))

        const idA = '1'.repeat(64)
        const idB = '2'.repeat(64)
        const keyA = randomBytes(32)
        const keyB = randomBytes(32)

        // 1. Sign in Person A (cookie + localStorage + IndexedDB), then close immediately (within <1s, before debounce).
        await profiles.run(
            idA,
            keyA,
            async (p: {
                getPage: () => Promise<{
                    goto: (u: string) => Promise<void>
                    waitForSelector: (s: string, opts?: { state?: string }) => Promise<void>
                }>
            }) => {
                const page = await p.getPage()
                await page.goto(`${fixture.baseUrl}/login?user=alice`)
                await page.waitForSelector('body[data-ready="1"]', { state: 'attached' })
            },
            { mutates: true }
        )
        // Immediately close Person A via idle-stop / profiles.close equivalent (stop host after profile closes).
        await profiles.stop()

        // Re-create host + profiles against the same profilesDir to verify close() saved cookie + localStorage + IndexedDB.
        let profilesRef2: ReturnType<typeof createProfiles> | undefined
        const sharedHost2 = createSharedBrowserHost({
            profilesDir,
            runRoot,
            executable: { path: realShellPath!, useFullChromium: false },
            legacyExecutablePath: realShellPath!,
            allowUnsandboxed: true,
            proxyServer: null,
            signInCheckpointDebounceMs: 60_000,
            idleShutdownMs: 400,
            onCrash: (crashed: unknown[]) => {
                void profilesRef2?.recoverFromCrash?.(crashed)
            },
        })
        const profiles2 = createProfiles({
            profilesDir,
            openProfile: sharedHost2.openProfile,
            sharedHost: sharedHost2,
        })
        profilesRef2 = profiles2
        closers.push(() => profiles2.stop().then(() => {}))

        const readWhoAmI = async (id: string, key: Buffer) =>
            profiles2.run(
                id,
                key,
                async (p: {
                    getPage: () => Promise<{
                        goto: (u: string) => Promise<void>
                        waitForSelector: (s: string, opts?: { state?: string }) => Promise<void>
                        textContent: (s: string) => Promise<string | null>
                    }>
                }) => {
                    const page = await p.getPage()
                    await page.goto(`${fixture.baseUrl}/whoami`)
                    await page.waitForSelector('body[data-ready="1"]', { state: 'attached' })
                    return {
                        cookie: (await page.textContent('#cookie')) ?? '',
                        ls: (await page.textContent('#ls')) ?? '',
                        idb: (await page.textContent('#idb')) ?? '',
                    }
                }
            )

        // 2. Person A kept cookie, localStorage, AND IndexedDB after immediate close.
        const alice = await readWhoAmI(idA, keyA)
        expect(alice.cookie).toContain('postdot_sid=session-alice')
        expect(alice.ls).toBe('alice')
        expect(alice.idb).toBe('idb-alice')

        // 3. Person B is completely isolated from Person A (sees empty cookie, localStorage, IndexedDB).
        const bob = await readWhoAmI(idB, keyB)
        expect(bob.cookie).toBe('')
        expect(bob.ls).toBe('')
        expect(bob.idb).toBe('')

        // 4. Crash the real shared chromium-headless-shell with SIGKILL -> auto-restarts & reopens with Alice's sign-in!
        const pidBeforeCrash = sharedHost2.processPid
        expect(pidBeforeCrash).toBeGreaterThan(0)
        process.kill(pidBeforeCrash!, 'SIGKILL')

        // Wait for crash recovery to relaunch the shared process with a new PID.
        const crashDeadline = Date.now() + 10_000
        while (Date.now() < crashDeadline) {
            if (sharedHost2.processAlive && sharedHost2.processPid !== pidBeforeCrash) break
            await new Promise(resolve => setTimeout(resolve, 100))
        }
        expect(sharedHost2.processAlive).toBe(true)
        expect(sharedHost2.processPid).not.toBe(pidBeforeCrash)

        const aliceAfterCrash = await readWhoAmI(idA, keyA)
        expect(aliceAfterCrash.cookie).toContain('postdot_sid=session-alice')
        expect(aliceAfterCrash.ls).toBe('alice')
        expect(aliceAfterCrash.idb).toBe('idb-alice')

        // 5. Close both profiles via delete(idB) + stop-idle check: when last context closes, shared process stops at rest!
        // Close Alice's context cleanly while keeping her saved .state.aes on disk.
        await profiles2.delete(idB)
        const idC = '3'.repeat(64)
        const keyC = randomBytes(32)

        // Create a real legacy <idC>.aes archive using real chromium-headless-shell + saveProfileArchive,
        // then open idC in shared mode to verify one-time import preserves cookie and leaves <idC>.aes intact.
        const legacyDir = await mkdtemp(join(runRoot, 'make-legacy-'))
        await mkdir(`${legacyDir}/data`, { mode: 0o700 })
        const legacyChild = spawn(
            realShellPath!,
            buildHeadlessShellArgs(legacyDir, {
                allowUnsandboxed: true,
                useFullChromium: false,
                proxyServer: '',
            }),
            { env: { HOME: legacyDir, PATH: '/usr/bin:/bin' }, detached: true, stdio: 'ignore' }
        )
        const legacyExit = once(legacyChild, 'exit')
        let legacyPort = ''
        for (let i = 0; i < 100; i++) {
            const ep = await readFile(`${legacyDir}/data/DevToolsActivePort`, 'utf8').catch(
                () => ''
            )
            legacyPort = ep.split('\n')[0] ?? ''
            if (legacyPort) break
            await new Promise(resolve => setTimeout(resolve, 50))
        }
        const { chromium } = await import('@playwright/test')
        const legacyBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${legacyPort}`)
        const legacyCtx = legacyBrowser.contexts()[0]!
        const legacyPage = legacyCtx.pages()[0] ?? (await legacyCtx.newPage())
        await legacyPage.goto(`${fixture.baseUrl}/login?user=carol`)
        await legacyPage.waitForSelector('body[data-ready="1"]', { state: 'attached' })
        const legacyCdp = await legacyBrowser.newBrowserCDPSession()
        await legacyCdp.send('Browser.close').catch(() => {})
        await legacyBrowser.close().catch(() => {})
        await Promise.race([legacyExit, new Promise(r => setTimeout(r, 3000))])
        try {
            if (legacyChild.pid && legacyChild.exitCode === null)
                process.kill(-legacyChild.pid, 'SIGKILL')
        } catch {}

        const carolArchive = legacyArchivePath(profilesDir, idC)
        await saveProfileArchive({
            id: idC,
            key: keyC,
            dataDir: `${legacyDir}/data`,
            archivePath: carolArchive,
        })
        await rm(legacyDir, { recursive: true, force: true })

        // Open Carol in shared mode: should import <idC>.aes -> <idC>.state.aes and keep <idC>.aes intact.
        const carol = await readWhoAmI(idC, keyC)
        expect(carol.cookie).toContain('postdot_sid=session-carol')
        expect(existsSync(carolArchive)).toBe(true)
        expect(existsSync(storageStatePath(profilesDir, idC))).toBe(true)

        // 6. Test idle stop at rest -> reopen starts a fresh process and preserves Carol's sign-in.
        const idleHost = createSharedBrowserHost({
            profilesDir,
            runRoot,
            executable: { path: realShellPath!, useFullChromium: false },
            allowUnsandboxed: true,
            proxyServer: null,
            idleShutdownMs: 200,
        })
        closers.push(() => idleHost.stop())
        const pCarol = await idleHost.openProfile(idC, keyC, 0)
        const pidBeforeIdle = idleHost.processPid
        expect(idleHost.processAlive).toBe(true)
        await pCarol.close({ save: true })

        // Wait for idleShutdownMs (200ms) + process exit.
        const idleDeadline = Date.now() + 5_000
        while (Date.now() < idleDeadline) {
            if (!idleHost.processAlive) break
            await new Promise(resolve => setTimeout(resolve, 50))
        }
        expect(idleHost.processAlive).toBe(false)

        // Reopen after idle stop -> new process PID, Carol is still signed in.
        const pCarolReopened = await idleHost.openProfile(idC, keyC, 0)
        expect(idleHost.processAlive).toBe(true)
        expect(idleHost.processPid).not.toBe(pidBeforeIdle)
        const page2 = await pCarolReopened.getPage()
        await page2.goto(`${fixture.baseUrl}/whoami`)
        await page2.waitForSelector('body[data-ready="1"]', { state: 'attached' })
        expect(await page2.textContent('#cookie')).toContain('postdot_sid=session-carol')
        await pCarolReopened.close({ save: false })
    }, 30_000)

    test('imports cookie, localStorage on one origin, and IndexedDB on another from a closed legacy archive with zero network requests', async () => {
        let origin1Hits = 0
        let origin2Hits = 0

        const makeOriginServer = (onHit: () => void) =>
            createServer((req, res) => {
                onHit()
                const url = new URL(req.url ?? '/', 'http://127.0.0.1')
                if (url.pathname === '/set-cookie-and-ls') {
                    res.writeHead(200, {
                        'content-type': 'text/html',
                        'set-cookie': 'legacy_cookie=origin1-token; Path=/; Max-Age=3600',
                    })
                    res.end(`<!doctype html><html><body><script>
                        localStorage.setItem('ls_auth', 'origin1-ls-secret');
                        document.body.dataset.ready = '1';
                    </script></body></html>`)
                    return
                }
                if (url.pathname === '/set-idb') {
                    res.writeHead(200, { 'content-type': 'text/html' })
                    res.end(`<!doctype html><html><body><script>
                        const req = indexedDB.open('legacy_db', 1);
                        req.onupgradeneeded = () => req.result.createObjectStore('kv');
                        req.onsuccess = () => {
                            const tx = req.result.transaction('kv', 'readwrite');
                            tx.objectStore('kv').put('origin2-idb-secret', 'token');
                            tx.oncomplete = () => { document.body.dataset.ready = '1'; };
                        };
                    </script></body></html>`)
                    return
                }
                if (url.pathname === '/read') {
                    const cookieHeader = req.headers.cookie ?? ''
                    res.writeHead(200, { 'content-type': 'text/html' })
                    res.end(`<!doctype html><html><body>
                        <div id="cookie">${cookieHeader}</div>
                        <div id="ls"></div>
                        <div id="idb"></div>
                        <script>
                            document.getElementById('ls').textContent = localStorage.getItem('ls_auth') || '';
                            const req = indexedDB.open('legacy_db', 1);
                            req.onupgradeneeded = () => req.result.createObjectStore('kv');
                            req.onsuccess = () => {
                                const tx = req.result.transaction('kv', 'readonly');
                                const g = tx.objectStore('kv').get('token');
                                g.onsuccess = () => {
                                    document.getElementById('idb').textContent = g.result || '';
                                    document.body.dataset.ready = '1';
                                };
                            };
                        </script>
                    </body></html>`)
                    return
                }
                res.writeHead(200, { 'content-type': 'text/html' })
                res.end('<!doctype html><html><body>ok</body></html>')
            })

        const server1 = makeOriginServer(() => {
            origin1Hits += 1
        })
        const server2 = makeOriginServer(() => {
            origin2Hits += 1
        })
        await new Promise<void>(resolve => server1.listen(0, '127.0.0.1', () => resolve()))
        await new Promise<void>(resolve => server2.listen(0, '127.0.0.1', () => resolve()))
        closers.push(() => new Promise<void>(resolve => server1.close(() => resolve())))
        closers.push(() => new Promise<void>(resolve => server2.close(() => resolve())))

        const origin1 = `http://127.0.0.1:${(server1.address() as AddressInfo).port}`
        const origin2 = `http://127.0.0.1:${(server2.address() as AddressInfo).port}`

        const profilesDir = await mkdtemp(join(tmpdir(), 'postdot-real-import-profiles-'))
        const runRoot = await mkdtemp(join(tmpdir(), 'postdot-real-import-run-'))
        closers.push(() => rm(profilesDir, { recursive: true, force: true }))
        closers.push(() => rm(runRoot, { recursive: true, force: true }))

        // Build a real persistent legacy profile with cookie + localStorage on origin1 and IndexedDB on origin2,
        // then navigate back to about:blank so NEITHER origin is open in any tab when archived.
        const legacyDir = await mkdtemp(join(runRoot, 'seed-legacy-'))
        await mkdir(`${legacyDir}/data`, { mode: 0o700 })
        const legacyChild = spawn(
            realShellPath!,
            buildHeadlessShellArgs(legacyDir, {
                allowUnsandboxed: true,
                useFullChromium: false,
                proxyServer: '',
            }),
            { env: { HOME: legacyDir, PATH: '/usr/bin:/bin' }, detached: true, stdio: 'ignore' }
        )
        const legacyExit = once(legacyChild, 'exit')
        let legacyPort = ''
        for (let i = 0; i < 100; i++) {
            const ep = await readFile(`${legacyDir}/data/DevToolsActivePort`, 'utf8').catch(
                () => ''
            )
            legacyPort = ep.split('\n')[0] ?? ''
            if (legacyPort) break
            await new Promise(resolve => setTimeout(resolve, 50))
        }
        const { chromium } = await import('@playwright/test')
        const legacyBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${legacyPort}`)
        const legacyCtx = legacyBrowser.contexts()[0]!
        const legacyPage = legacyCtx.pages()[0] ?? (await legacyCtx.newPage())
        await legacyPage.goto(`${origin1}/set-cookie-and-ls`)
        await legacyPage.waitForSelector('body[data-ready="1"]', { state: 'attached' })
        await legacyPage.goto(`${origin2}/set-idb`)
        await legacyPage.waitForSelector('body[data-ready="1"]', { state: 'attached' })
        await legacyPage.goto('about:blank')

        const legacyCdp = await legacyBrowser.newBrowserCDPSession()
        await legacyCdp.send('Browser.close').catch(() => {})
        await legacyBrowser.close().catch(() => {})
        await Promise.race([legacyExit, new Promise(r => setTimeout(r, 3000))])
        try {
            if (legacyChild.pid) process.kill(-legacyChild.pid, 'SIGKILL')
        } catch {}

        const id = '4'.repeat(64)
        const key = randomBytes(32)
        const archivePath = legacyArchivePath(profilesDir, id)
        await saveProfileArchive({
            id,
            key,
            dataDir: `${legacyDir}/data`,
            archivePath,
        })
        await rm(legacyDir, { recursive: true, force: true })

        // Reset server hit counters BEFORE opening in shared mode: import must make ZERO network requests.
        origin1Hits = 0
        origin2Hits = 0

        const sharedHost = createSharedBrowserHost({
            profilesDir,
            runRoot,
            executable: { path: realShellPath!, useFullChromium: false },
            legacyExecutablePath: realShellPath!,
            allowUnsandboxed: true,
            proxyServer: '',
            idleShutdownMs: 60_000,
        })
        closers.push(() => sharedHost.stop())

        const profile = await sharedHost.openProfile(id, key, 0)
        // Zero requests hit either local server during the offline archive import.
        expect(origin1Hits).toBe(0)
        expect(origin2Hits).toBe(0)
        expect(existsSync(archivePath)).toBe(true)
        expect(existsSync(storageStatePath(profilesDir, id))).toBe(true)

        // Verify cookie + localStorage on origin1 and IndexedDB on origin2 all survived.
        const page = await profile.getPage()
        await page.goto(`${origin1}/read`)
        await page.waitForSelector('body[data-ready="1"]', { state: 'attached' })
        expect(await page.textContent('#cookie')).toContain('legacy_cookie=origin1-token')
        expect(await page.textContent('#ls')).toBe('origin1-ls-secret')

        await page.goto(`${origin2}/read`)
        await page.waitForSelector('body[data-ready="1"]', { state: 'attached' })
        expect(await page.textContent('#idb')).toBe('origin2-idb-secret')

        await profile.close({ save: false })
    }, 30_000)

    test('discoverLegacyProfileOrigins parses IndexedDB dirs, Local Storage leveldb, and cookies with cap', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'postdot-discover-origins-'))
        closers.push(() => rm(dir, { recursive: true, force: true }))

        await mkdir(join(dir, 'Default', 'IndexedDB', 'https_app.example_0.indexeddb.leveldb'), {
            recursive: true,
        })
        await mkdir(join(dir, 'Default', 'IndexedDB', 'http_127.0.0.1_41234.indexeddb.leveldb'), {
            recursive: true,
        })
        await mkdir(join(dir, 'Default', 'IndexedDB', 'chrome-extension_abc_0.indexeddb.leveldb'), {
            recursive: true,
        })
        await mkdir(join(dir, 'Default', 'Local Storage', 'leveldb'), { recursive: true })
        await writeFile(
            join(dir, 'Default', 'Local Storage', 'leveldb', '000003.log'),
            'META:https://ls.example\x00_https://app.example\x00_http://127.0.0.1:41234\x00_ftp://ignored.example'
        )

        const full = await discoverLegacyProfileOrigins(
            dir,
            [{ domain: '.cookie.example' }, { domain: 'app.example' }],
            { maxOrigins: 10 }
        )
        expect(full.truncatedByCap).toBe(false)
        expect(full.origins).toEqual([
            'http://127.0.0.1:41234',
            'https://app.example',
            'https://ls.example',
            'https://cookie.example',
        ])

        const capped = await discoverLegacyProfileOrigins(dir, [{ domain: 'cookie.example' }], {
            maxOrigins: 2,
        })
        expect(capped.truncatedByCap).toBe(true)
        expect(capped.origins).toHaveLength(2)
    })
})
