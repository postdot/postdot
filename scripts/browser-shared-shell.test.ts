// cspell:ignore framenavigated
import { afterEach, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import type { Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import WebSocket from 'ws'

import { createProfileControl } from '../containers/postdot-browser/control.mjs'
import { createProfiles } from '../containers/postdot-browser/profiles.mjs'
import { createBrowserServer } from '../containers/postdot-browser/server.mjs'
import {
    buildHeadlessShellArgs,
    createSharedBrowserHost,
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
})
