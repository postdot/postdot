import { afterEach, beforeEach, expect, test } from 'bun:test'

import { connectionKey, lentTabKey, type Connection } from './connection'
import { followBrowser, resumeWorking, stopWorking, takeBack, type LentTab } from './lent-tab'
import { closedBySettings, defaultSettings } from './settings'

const origin = 'https://postdot.example.com'
const realFetch = globalThis.fetch

interface ChangeListener {
    (changes: Record<string, chrome.storage.StorageChange>, area: string): void
}

let stored: Record<string, unknown>
let sessionStored: Record<string, unknown>
let changeListeners: ChangeListener[]
let tabUpdates: { tabId: number; url?: string }[]
let badgeTexts: { tabId: number; text: string }[]
let fetchCalls: { url: string; method: string }[]
let nextHandler: (url: string, init: RequestInit) => Response | Promise<Response>
let executeScriptHandler: (options: {
    target: { tabId: number }
    func?: (...args: unknown[]) => unknown
    files?: string[]
    args?: unknown[]
}) => Promise<[{ result: unknown }]>

beforeEach(() => {
    stored = {
        [connectionKey]: {
            origin,
            studio: origin,
            clientId: 'client',
            registrationToken: 'registration',
            accessToken: 'access',
            refreshToken: 'refresh',
            expiresAt: Date.now() + 3_600_000,
        } satisfies Connection,
    }
    sessionStored = {}
    changeListeners = []
    tabUpdates = []
    badgeTexts = []
    fetchCalls = []
    nextHandler = () => Response.json({ order: null, working: false })
    executeScriptHandler = async () => [{ result: true }]

    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
        fetchCalls.push({ url, method: init.method ?? 'GET' })
        return nextHandler(url, init)
    }) as unknown as typeof fetch

    let queue: Promise<unknown> = Promise.resolve()
    Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: {
            request: (_name: string, run: () => Promise<unknown>) => {
                const turn = queue.then(run)
                queue = turn.catch(() => undefined)
                return turn
            },
        },
    })

    Object.assign(globalThis, {
        chrome: {
            permissions: {
                contains: async () => true,
                onAdded: { addListener: () => undefined },
                onRemoved: { addListener: () => undefined },
            },
            runtime: {
                id: 'extension',
                onConnect: { addListener: () => undefined },
                getURL: () => 'chrome-extension://extension/',
            },
            i18n: {
                getMessage: (name: string) => name,
            },
            action: {
                setBadgeText: async (details: { tabId: number; text: string }) => {
                    badgeTexts.push(details)
                },
                setBadgeBackgroundColor: async () => undefined,
            },
            scripting: {
                executeScript: (options: Parameters<typeof executeScriptHandler>[0]) =>
                    executeScriptHandler(options),
            },
            tabs: {
                get: async () => ({
                    status: 'loading',
                    active: true,
                    windowId: 1,
                    url: 'https://forum.example/',
                }),
                query: async () => [],
                onActivated: { addListener: () => undefined },
                onCreated: { addListener: () => undefined },
                update: async (tabId: number, props: { url?: string }) => {
                    tabUpdates.push({ tabId, url: props.url })
                    return {}
                },
                onRemoved: { addListener: () => undefined },
                onUpdated: { addListener: () => undefined },
            },
            storage: {
                onChanged: {
                    addListener: (listener: ChangeListener) => {
                        changeListeners.push(listener)
                    },
                    removeListener: (listener: ChangeListener) => {
                        changeListeners = changeListeners.filter(item => item !== listener)
                    },
                },
                local: {
                    get: async (key: string) => ({ [key]: stored[key] }),
                    set: async (values: object) => void Object.assign(stored, values),
                    remove: async (key: string) => void delete stored[key],
                },
                session: {
                    get: async (keys: string | null) =>
                        keys === null ? { ...sessionStored } : { [keys]: sessionStored[keys] },
                    set: async (values: Record<string, unknown>) => {
                        const changes: Record<string, chrome.storage.StorageChange> = {}
                        for (const [key, value] of Object.entries(values)) {
                            changes[key] = { oldValue: sessionStored[key], newValue: value }
                            sessionStored[key] = value
                        }
                        for (const listener of changeListeners.slice()) listener(changes, 'session')
                    },
                    remove: async (keys: string | string[]) => {
                        const changes: Record<string, chrome.storage.StorageChange> = {}
                        for (const key of Array.isArray(keys) ? keys : [keys]) {
                            changes[key] = { oldValue: sessionStored[key], newValue: undefined }
                            delete sessionStored[key]
                        }
                        for (const listener of changeListeners.slice()) listener(changes, 'session')
                    },
                },
            },
        },
    })
})

afterEach(() => {
    globalThis.fetch = realFetch
    Reflect.deleteProperty(globalThis, 'chrome')
})

const working: LentTab = {
    id: 'loan-1',
    windowId: 1,
    tabId: 42,
    origin: 'https://forum.example',
    address: 'https://forum.example/',
    title: 'Forum',
    tabs: [42],
    working: true,
}

test('works everywhere but where the person said no, or never decided', () => {
    const own = { origin, studio: 'https://studio.example.com' }
    const closed = (address: string, change: object = {}) =>
        closedBySettings(address, { ...defaultSettings, ...change }, own)
    expect(closed('https://forum.example/')).toBeNull()
    expect(closed('about:config')).toBe('nothing')
    expect(closed(`${origin}/dashboard`)).toBe('postdot')
    expect(closed('https://studio.example.com:8443/')).toBe('postdot')
    expect(closed('https://x.com/home')).toBe('network')
    expect(closed('https://x.com/home', { networks: ['x'] })).toBeNull()
    expect(closed('https://www.linkedin.com/', { networks: ['x'] })).toBe('network')
    expect(closed('https://forum.example/', { sites: [] })).toBe('site')
    expect(closed('https://forum.example/a', { sites: ['https://forum.example'] })).toBeNull()
})

test('Stop holds until the person resumes', async () => {
    sessionStored[lentTabKey] = working
    await stopWorking()
    expect(sessionStored).toEqual({ paused: true })
    await resumeWorking()
    expect(sessionStored).toEqual({})
})

test('pressing Stop during an in-flight action stops navigation and cleans up immediately', async () => {
    const tab = { ...working, id: 'loan-stop-1' }
    sessionStored[lentTabKey] = tab

    let delivered = false
    nextHandler = url => {
        if (url.endsWith('/next') && !delivered) {
            delivered = true
            return Response.json({
                order: { id: 'ord-1', action: 'click', ref: 'e1' },
                working: true,
            })
        }
        return Response.json({ ended: true })
    }

    let releaseAction!: (value: [{ result: unknown }]) => void
    const actionStarted = new Promise<void>(resolve => {
        executeScriptHandler = async options => {
            const firstArg = options.args?.[0] as { action?: string } | undefined
            if (firstArg?.action === 'click') {
                resolve()
                return new Promise(done => {
                    releaseAction = done
                })
            }
            return [{ result: true }]
        }
    })

    followBrowser()
    await actionStarted

    // The person presses Stop while the open order is in flight.
    await takeBack(tab.id)
    // Cleanup (badge cleared + server DELETE) must not wait for a stuck action.
    await Bun.sleep(20)
    expect(badgeTexts.at(-1)).toEqual({ tabId: 42, text: '' })
    expect(fetchCalls.some(call => call.method === 'DELETE' && call.url.includes(tab.id))).toBe(
        true
    )

    // Even if the in-flight page script resolves afterwards, it must not navigate the tab.
    releaseAction([{ result: { open: 'https://forum.example/next' } }])
    await Bun.sleep(20)
    expect(tabUpdates).toEqual([])
})
