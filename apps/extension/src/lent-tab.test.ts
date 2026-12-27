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
let left: string[]
/** Closes every panel: what the worker knows of them outlives a test. */
let closing: (() => void)[] = []
let openPanel: (windowId: number) => void
let focusWindow: (windowId: number) => void
/** The tab in front in each window. */
let windowTabs: Record<number, object[]>
/** The address of the tab in use. */
let shown: string
let permission: () => Promise<boolean>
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
    permission = async () => true
    shown = 'https://forum.example/'
    left = []
    windowTabs = {}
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
                contains: () => permission(),
                getAll: async () => ({ origins: ['https://forum.example/*'] }),
                remove: async ({ origins }: { origins: string[] }) => void left.push(...origins),
                onAdded: { addListener: () => undefined },
                onRemoved: { addListener: () => undefined },
            },
            windows: {
                onFocusChanged: {
                    addListener: (listener: (windowId: number) => void) => {
                        focusWindow = listener
                    },
                },
            },
            runtime: {
                id: 'extension',
                onConnect: {
                    addListener: (listener: (line: object) => void) => {
                        openPanel = windowId =>
                            listener({
                                name: `panel:${windowId}`,
                                sender: { id: 'extension' },
                                onMessage: { addListener: () => undefined },
                                onDisconnect: {
                                    addListener: (close: () => void) => void closing.push(close),
                                },
                            })
                    },
                },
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
                    status: 'complete',
                    active: true,
                    windowId: 1,
                    url: shown,
                }),
                query: async ({ windowId }: { windowId: number }) => windowTabs[windowId] ?? [],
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
                    remove: async (keys: string | string[]) => {
                        const changes: Record<string, chrome.storage.StorageChange> = {}
                        for (const key of [keys].flat()) {
                            changes[key] = { oldValue: stored[key], newValue: undefined }
                            delete stored[key]
                        }
                        for (const listener of changeListeners.slice()) listener(changes, 'local')
                    },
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

afterEach(async () => {
    for (const close of closing.splice(0)) close()
    await stopWorking()
    await Bun.sleep(120)
    globalThis.fetch = realFetch
    Reflect.deleteProperty(globalThis, 'caches')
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
    expect(closed(`${origin.replace(/(:\d+)?$/, '.$1')}/dashboard`)).toBe('postdot')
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

/** Gives the worker one order, then nothing more. */
function giveOnce(order: object) {
    const reports: { refusal?: string; answer?: object }[] = []
    let given = false
    nextHandler = async (url, init) => {
        if (!url.endsWith('/next')) return Response.json({ ended: true })
        const { report } = JSON.parse(String(init.body)) as { report?: { refusal?: string } }
        if (report !== undefined) reports.push(report)
        if (given) {
            await Bun.sleep(5)
            return Response.json({ order: null, working: true })
        }
        given = true
        return Response.json({ order: { id: 'ord', ...order }, working: true })
    }
    return reports
}

test('Stop also cancels an action that is waiting', async () => {
    sessionStored[lentTabKey] = working
    giveOnce({ action: 'open', url: 'https://forum.example/next' })
    const asked = Promise.withResolvers<void>()
    const answered = Promise.withResolvers<boolean>()
    permission = () => {
        asked.resolve()
        return answered.promise
    }
    followBrowser()
    await asked.promise
    await stopWorking()
    answered.resolve(true)
    await Bun.sleep(30)
    expect(tabUpdates).toEqual([])
})

test('Stop also cancels a gesture that is waiting', async () => {
    const sent: string[] = []
    const attached = Promise.withResolvers<void>()
    const asked = Promise.withResolvers<void>()
    Object.assign(globalThis.chrome, {
        debugger: {
            attach: () => {
                asked.resolve()
                return attached.promise
            },
            detach: async () => void sent.push('detach'),
            sendCommand: async (_tab: object, method: string) => void sent.push(method),
            onDetach: { addListener: () => undefined },
        },
    })
    sessionStored[lentTabKey] = working
    giveOnce({ action: 'click', ref: 'e1' })
    const scripts: unknown[] = []
    executeScriptHandler = async ({ args }) => {
        if (args !== undefined) scripts.push(args[0])
        return [{ result: true }]
    }
    followBrowser()
    await asked.promise
    await stopWorking()
    attached.resolve()
    await Bun.sleep(30)
    expect(sent).toEqual(['detach'])
    expect(scripts.filter(given => typeof given === 'object')).toEqual([])
})

test('an action applies only to the page it was decided for', async () => {
    sessionStored[lentTabKey] = working
    const scripts: unknown[] = []
    executeScriptHandler = async ({ args }) => {
        if (args !== undefined) scripts.push(args[0])
        return [{ result: true }]
    }
    const decided = { tab: 42, url: 'https://forum.example/before', document: 'one' }
    const reports = giveOnce({ action: 'type', ref: 'e1', text: 'Hello', page: decided })
    followBrowser()
    while (reports.length === 0) await Bun.sleep(5)
    expect(reports).toEqual([{ orderId: 'ord', refusal: 'moved' }] as never)
    expect(scripts.filter(given => typeof given === 'object')).toEqual([])
    await stopWorking()
    await Bun.sleep(20)
})

const front = (id: number, windowId: number, host: string) => ({
    [windowId]: [{ id, windowId, active: true, url: `https://${host}/`, title: host }],
})

const until = async (happened: () => boolean) => {
    for (let tries = 0; !happened() && tries < 400; tries++) await Bun.sleep(5)
    expect(happened()).toBe(true)
}
const loan = () => sessionStored[lentTabKey] as LentTab | undefined

test('keeps to its page when the person changes window as the work starts', async () => {
    sessionStored[lentTabKey] = { ...working, working: false }
    windowTabs = { ...front(42, 1, 'forum.example'), ...front(77, 2, 'news.example') }
    let serverWorks = false
    const told: string[] = []
    const starts = Promise.withResolvers<void>()
    nextHandler = async (url, init) => {
        if (url.endsWith('/page')) {
            told.push(String(init.body))
            return Response.json({ shown: !serverWorks })
        }
        if (!url.endsWith('/next')) return Response.json({ ended: true })
        await starts.promise
        await Bun.sleep(5)
        return Response.json({ order: null, working: serverWorks })
    }
    followBrowser()
    openPanel(1)
    openPanel(2)
    serverWorks = true
    // The other window is in front, but the server already has the Assistant at work.
    await until(() => told.length > 0)
    expect(loan()).toMatchObject({ tabId: 42, windowId: 1 })
    starts.resolve()
    await until(() => loan()?.working === true)
    expect(loan()).toMatchObject({ tabId: 42, windowId: 1 })
    await stopWorking()
})

test('follows the person to the window they use, without a press in its panel', async () => {
    sessionStored[lentTabKey] = { ...working, tabId: 77, windowId: 2, working: false }
    windowTabs = { ...front(42, 1, 'forum.example'), ...front(77, 2, 'news.example') }
    nextHandler = async url => {
        await Bun.sleep(5)
        return Response.json(
            url.endsWith('/page') ? { shown: true } : { order: null, working: false }
        )
    }
    followBrowser()
    openPanel(1)
    openPanel(2)
    await Bun.sleep(150)
    expect(loan()).toMatchObject({ tabId: 77, windowId: 2 })
    focusWindow(1)
    await until(() => loan()?.windowId === 1)
    expect(loan()).toMatchObject({ tabId: 42 })
    // A window without a panel changes nothing.
    focusWindow(9)
    await Bun.sleep(150)
    expect(loan()).toMatchObject({ tabId: 42 })
    await stopWorking()
})

test('comes back by itself after a long time without network, and says so meanwhile', async () => {
    sessionStored[lentTabKey] = { ...working, working: false }
    windowTabs = front(42, 1, 'forum.example')
    const realTimeout = globalThis.setTimeout
    const waits: number[] = []
    // An hour without network, in no time.
    globalThis.setTimeout = ((work: () => void, ms = 0) => {
        waits.push(ms)
        return realTimeout(work, Math.min(ms, 1))
    }) as typeof setTimeout
    try {
        let tries = 0
        let online = false
        nextHandler = async () => {
            if (!online) {
                tries += 1
                throw new TypeError('Failed to fetch')
            }
            await new Promise(resolve => realTimeout(resolve, 5))
            return Response.json({ order: null, working: false })
        }
        followBrowser()
        openPanel(1)
        while (tries < 60) await new Promise(resolve => realTimeout(resolve, 2))
        expect(sessionStored.problem).toBe('offline')
        expect(Math.max(...waits)).toBe(60_000)
        online = true
        for (let at = 0; sessionStored.problem !== undefined && at < 200; at++)
            await new Promise(resolve => realTimeout(resolve, 5))
        expect(sessionStored.problem).toBeUndefined()
        expect(loan()?.id).toBe('loan-1')
        await stopWorking()
        await new Promise(resolve => realTimeout(resolve, 20))
    } finally {
        globalThis.setTimeout = realTimeout
    }
})

test('leaves nothing behind when the access is taken away elsewhere', async () => {
    sessionStored[lentTabKey] = working
    const forgotten: string[] = []
    Object.assign(globalThis, {
        caches: { delete: async (name: string) => void forgotten.push(name) },
    })
    const hidden: string[] = []
    executeScriptHandler = async ({ func }) => {
        if (String(func).includes('hide()')) hidden.push(left.length === 0 ? 'in time' : 'too late')
        return [{ result: true }]
    }
    nextHandler = url =>
        url.endsWith('/oauth/token')
            ? Response.json({ error: 'invalid_grant' }, { status: 400 })
            : new Response('', { status: 401 })
    followBrowser()
    await until(() => left.length > 0)
    expect(left).toEqual(['https://forum.example/*'])
    expect(forgotten).toEqual(['pictures'])
    // The frame goes first: afterwards the page is out of reach.
    expect(hidden).toEqual(['in time'])
    expect(badgeTexts.at(-1)).toEqual({ tabId: 42, text: '' })
    expect(sessionStored).toEqual({})
})

test('a level chosen while an action waits applies to that action', async () => {
    sessionStored[lentTabKey] = working
    giveOnce({ action: 'click', ref: 'e1' })
    const asked = Promise.withResolvers<void>()
    const answered = Promise.withResolvers<boolean>()
    permission = () => {
        asked.resolve()
        return answered.promise
    }
    const levels: unknown[] = []
    executeScriptHandler = async ({ args }) => {
        const order = args?.[0] as { autonomy?: string } | undefined
        if (order?.autonomy !== undefined) levels.push(order.autonomy)
        return [{ result: true }]
    }
    followBrowser()
    await asked.promise
    stored.settings = { autonomy: 'each' }
    answered.resolve(true)
    await until(() => levels.length > 0)
    expect(levels[0]).toBe('each')
    await stopWorking()
    await Bun.sleep(20)
})

test('the page already in front is not loaded again', async () => {
    sessionStored[lentTabKey] = working
    executeScriptHandler = async () => [
        { result: { answer: { url: 'https://forum.example/', title: 'Forum' } } },
    ]
    const reports = giveOnce({ action: 'open', url: 'https://forum.example' })
    followBrowser()
    await until(() => reports.length > 0)
    expect(reports[0]?.answer).toMatchObject({
        seen: expect.stringContaining('already open'),
    })
    expect(tabUpdates).toEqual([])
})

test('a document the browser keeps to itself is named at once', async () => {
    for (const [address, refusal] of [
        ['https://forum.example/invoice.pdf', 'pdf'],
        ['https://forum.example/document/7', 'unreadable'],
    ] as const) {
        sessionStored[lentTabKey] = { ...working, id: refusal, address }
        shown = address
        executeScriptHandler = async () => {
            throw new Error('Missing host permission for the tab')
        }
        const reports = giveOnce({ action: 'read' })
        followBrowser()
        await until(() => reports.length > 0)
        expect(reports[0]).toEqual({ orderId: 'ord', refusal } as never)
        await stopWorking()
        await Bun.sleep(60)
    }
})
