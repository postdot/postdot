import { afterEach, expect, test } from 'bun:test'

import type { BrowserTabSet } from '@postdot/core/assistant-browser'

import { MobileApiError, type sharedJson } from './api'
import {
    browserPhase,
    createBrowserView,
    type BrowserFrame,
    type BrowserSocket,
} from './assistant-browser'

type Sent = Record<string, unknown>

class FakeSocket implements BrowserSocket {
    readyState = 0
    onopen: (() => void) | null = null
    onmessage: ((event: { data?: unknown }) => void) | null = null
    onerror: (() => void) | null = null
    onclose: (() => void) | null = null
    readonly sent: Sent[] = []
    constructor(
        readonly url: string,
        readonly headers: Record<string, string>
    ) {}
    send(data: string) {
        this.sent.push(JSON.parse(data) as Sent)
    }
    close() {
        this.readyState = 3
    }
    open() {
        this.readyState = 1
        this.onopen?.()
    }
    tell(message: Sent) {
        this.onmessage?.({ data: JSON.stringify(message) })
    }
    drop() {
        this.readyState = 3
        this.onclose?.()
    }
    of(type: string) {
        return this.sent.filter(message => message.type === type)
    }
}

const free = { state: 'assistant', ownedByCaller: false }
const taken = { state: 'taken', ownedByCaller: false }
const page = (url: string, control: Sent = free) => ({
    type: 'state',
    url,
    title: '',
    loading: false,
    control,
    viewport: { width: 400, height: 800 },
})
const HOME = 'https://a.example/'
const tabsAt = (...urls: string[]): BrowserTabSet => ({
    activeOrdinal: urls.length === 0 ? null : 1,
    tabs: urls.map((url, index) => ({ ordinal: index + 1, url, title: '' })),
})

let stop: (() => void) | undefined
afterEach(() => stop?.())
const soon = () => new Promise(resolve => setTimeout(resolve, 5))

async function start(
    options: {
        readonly tabs?: BrowserTabSet
        readonly conversationId?: string
        readonly session?: string
        readonly answer?: (path: string, init: { method: string; body?: unknown }) => unknown
    } = {}
) {
    const sockets: FakeSocket[] = []
    const asked: { path: string; method: string; body: unknown }[] = []
    const frames: BrowserFrame[] = []
    const request = (async (_connection, path, init) => {
        asked.push({ path, method: init.method, body: init.body })
        return options.answer?.(path, init) ?? options.tabs ?? tabsAt(HOME)
    }) as typeof sharedJson
    const view = createBrowserView({
        connection: {
            serverUrl: 'https://postdot.example',
            credentials: { kind: 'cookie', cookie: 'session=1' },
        },
        projectId: 'p1',
        conversationId: options.conversationId ?? null,
        session: options.session,
        locale: 'fr',
        onFrame: frame => frames.push(frame),
        openSocket: (url, headers) => {
            const socket = new FakeSocket(url, headers)
            sockets.push(socket)
            return socket
        },
        request,
    })
    stop = view.stop
    view.start()
    await soon()
    const socket = () => sockets[sockets.length - 1]!
    /** The server gives control to whoever asked. */
    const give = async () => {
        socket().tell({ type: 'control', leaseToken: 'lease', control: { ...taken } })
        await soon()
    }
    return { view, socket, sockets, asked, frames, give }
}

test('opens the stream of the project as the person who is signed in', async () => {
    const { view, socket, frames } = await start()
    expect(socket().url).toBe(
        'wss://postdot.example/api/projects/p1/browser/stream?profile=default&locale=fr'
    )
    expect(socket().headers).toEqual({
        cookie: 'session=1',
        origin: 'https://postdot.example',
    })
    view.resize(360, 640, 3)
    socket().open()
    expect(socket().of('resize')).toMatchObject([{ width: 360, height: 640, mobile: true }])
    socket().tell(page(HOME))
    expect(browserPhase(view.snapshot(), false)).toBe('live-agent')

    socket().onmessage?.({ data: Uint8Array.of(7, 0, 0, 0, 0xff, 0xd8).buffer })
    expect(socket().of('ack')).toEqual([{ type: 'ack', seq: 7 }])
    expect(frames).toEqual([Uint8Array.of(0xff, 0xd8)])
    expect((frames[0] as Uint8Array).buffer.byteLength).toBe(2)
})

test('a touch takes control first, then clicks where the finger was', async () => {
    const { view, socket, give } = await start()
    socket().open()
    socket().tell(page(HOME))
    view.tap(0.5, 0.25)
    expect(socket().sent.map(({ type }) => type)).toEqual(['visibility', 'take'])
    await give()
    expect(view.snapshot().owned).toBe(true)
    expect(socket().of('pointer')).toMatchObject([
        { event: 'mousePressed', x: 200, y: 200 },
        { event: 'mouseReleased', x: 200, y: 200 },
    ])
})

test('a touch never takes the browser from an Assistant at work, the button does', async () => {
    const { view, socket, give } = await start()
    socket().open()
    socket().tell(page(HOME))
    socket().tell({ type: 'action', action: 'click', point: { x: 1, y: 1 } })
    view.tap(0.5, 0.5)
    view.scroll(0.5, 0.5, 0, 0.1)
    await soon()
    expect(socket().of('take')).toHaveLength(0)
    view.take()
    await give()
    expect(view.snapshot()).toMatchObject({ owned: true, pausedAssistant: true })
})

test('writes in the page what the keyboard wrote, and only while in control', async () => {
    const { view, socket, give } = await start()
    socket().open()
    socket().tell(page(HOME))
    view.type({ erase: 0, write: 'lost' })
    view.take()
    await give()
    view.type({ erase: 1, write: 'hello' })
    view.type({ erase: 0, write: 'a' })
    view.press('Enter')
    expect(socket().of('insert-text')).toEqual([{ type: 'insert-text', text: 'hello' }])
    expect(
        socket()
            .of('key')
            .map(({ key, phase, text }) => [key, phase, text])
    ).toEqual([
        ['Backspace', 'down', undefined],
        ['Backspace', 'up', undefined],
        ['a', 'down', 'a'],
        ['a', 'up', undefined],
        ['Enter', 'down', undefined],
        ['Enter', 'up', undefined],
    ])
})

test('takes control back after a line that dropped, unless somebody else has it', async () => {
    for (const [control, takes] of [
        [free, 1],
        [taken, 0],
    ] as const) {
        const { view, socket, sockets, give } = await start()
        socket().open()
        socket().tell(page(HOME))
        view.take()
        await give()
        socket().drop()
        expect(view.snapshot().owned).toBe(false)
        expect(browserPhase(view.snapshot(), false)).toBe('reconnecting')
        view.reconnect()
        socket().open()
        socket().tell(page(HOME, control))
        expect(sockets).toHaveLength(2)
        expect(socket().of('take')).toHaveLength(takes)
        view.stop()
    }
})

test('opens the tab the person left, without touching a page that is already there', async () => {
    const elsewhere = await start({ tabs: tabsAt('https://b.example/post') })
    elsewhere.socket().open()
    elsewhere.socket().tell(page('about:blank'))
    await elsewhere.give()
    expect(elsewhere.socket().of('navigate')).toEqual([
        { type: 'navigate', url: 'https://b.example/post' },
    ])
    elsewhere.view.stop()

    const there = await start({ tabs: tabsAt('https://b.example/post') })
    there.socket().open()
    there.socket().tell(page('https://b.example/post#comments'))
    await soon()
    expect(there.socket().of('take')).toHaveLength(0)
})

test('a browser that started again goes back to the tab, which keeps its address', async () => {
    const { view, socket, asked, give } = await start()
    socket().open()
    socket().tell(page(HOME))
    socket().drop()
    view.reconnect()
    socket().open()
    socket().tell(page('about:blank'))
    await give()
    expect(socket().of('navigate')).toEqual([{ type: 'navigate', url: HOME }])
    await new Promise(resolve => setTimeout(resolve, 1_000))
    expect(asked.filter(({ method }) => method === 'PATCH')).toEqual([])
})

test('a page the server already opened is not loaded a second time', async () => {
    const tabs = tabsAt(HOME, 'https://b.example/')
    const { view, socket } = await start({
        tabs,
        answer: path =>
            path.endsWith('/activate')
                ? { ...tabs, activeOrdinal: 2, materialization: 'navigated' }
                : undefined,
    })
    socket().open()
    socket().tell(page(HOME))
    await view.activate(tabs.tabs[1]!)
    expect(view.snapshot().tabs?.activeOrdinal).toBe(2)
    expect(socket().of('navigate')).toHaveLength(0)
})

test('a page opened behind waits as a tab that was not seen', async () => {
    const popup = { ordinal: 2, url: 'https://b.example/', title: '' }
    const { view, socket, asked } = await start({
        conversationId: 'c1',
        answer: (_path, { method }) => (method === 'POST' ? { tab: popup } : undefined),
    })
    socket().open()
    socket().tell(page(HOME))
    for (let time = 0; time < 2; time += 1)
        socket().tell({ type: 'popup', phase: 'opened', url: popup.url, background: true })
    await soon()
    const made = asked.filter(({ method }) => method === 'POST')
    expect(made).toEqual([
        {
            path: '/api/assistant/conversations/c1/browser/tabs',
            method: 'POST',
            body: { url: popup.url, projectId: 'p1', source: 'popup', activate: false },
        },
    ])
    expect([...view.snapshot().unseen]).toEqual([2])
})

test('waits its turn on a full server, and leaves the queue when asked', async () => {
    const { view, socket, sockets, asked } = await start()
    socket().open()
    socket().tell({ type: 'queue', state: 'queued', position: 2, ticket: 't1' })
    expect(browserPhase(view.snapshot(), false)).toBe('queued')
    await view.cancelStart()
    expect(browserPhase(view.snapshot(), false)).toBe('queue-cancelled')
    expect(asked.at(-1)).toMatchObject({ body: { ticket: 't1' } })
    view.setVisible(true)
    expect(sockets).toHaveLength(1)
    view.reconnect()
    expect(sockets).toHaveLength(2)
})

test('says why nothing is shown, and stops asking', async () => {
    for (const [status, phase] of [
        [403, 'labs-off'],
        [404, 'access-lost'],
    ] as const) {
        const { view, socket } = await start({
            answer: () => {
                throw new MobileApiError(status, 'refused', '')
            },
        })
        expect(browserPhase(view.snapshot(), false)).toBe(phase)
        expect(socket().readyState).toBe(3)
    }
})

test('signing out forgets the page and does not start the browser again', async () => {
    const { view, socket, sockets, asked } = await start()
    socket().open()
    socket().tell(page(HOME))
    await view.signOut()
    expect(asked.at(-1)).toEqual({
        path: '/api/projects/p1/browser/sessions/default/clear',
        method: 'POST',
        body: { confirm: true },
    })
    socket().drop()
    expect(browserPhase(view.snapshot(), false)).toBe('signed-out')
    expect(view.snapshot().live).toBeNull()
    expect(sockets).toHaveLength(1)
})

test('shows one picture a second where the live view cannot pass', async () => {
    const { view, socket, asked, frames } = await start({
        answer: (path, { body }) =>
            path === '/api/assistant/browser'
                ? {
                      image: 'anBlZw==',
                      url: HOME,
                      control: { state: 'taken', ownedByCaller: true },
                      ...((body as Sent).action === 'take' ? { leaseToken: 'still' } : {}),
                  }
                : undefined,
    })
    // The server answers, but does not reach the page behind it.
    socket().open()
    socket().drop()
    // The first drop is tried again on its own, after a second.
    await new Promise(resolve => setTimeout(resolve, 1_050))
    socket().drop()
    await soon()
    expect(view.snapshot().still).toBe(true)
    expect(frames).toEqual(['anBlZw=='])
    view.take()
    await soon()
    expect(view.snapshot().owned).toBe(true)
    view.type({ erase: 0, write: 'hi' })
    await soon()
    expect(asked.at(-1)?.body).toMatchObject({ action: 'type', text: 'hi', leaseToken: 'still' })
    for (let step = 0; step < 10; step += 1) view.scroll(0.5, 0.5, 0, 0.1)
    await soon()
    const scrolls = asked.map(({ body }) => body as Sent).filter(body => body?.action === 'scroll')
    expect(scrolls.map(({ delta }) => delta)).toEqual([800])
    view.setVisible(true)
    socket().open()
    expect(view.snapshot().still).toBe(true)
    socket().tell(page(HOME))
    expect(view.snapshot()).toMatchObject({ still: false, connected: true })
})

test('releases a still-mode lease and retakes over the live stream when it returns', async () => {
    const { view, socket, asked, give } = await start({
        answer: (path, { body }) =>
            path === '/api/assistant/browser'
                ? {
                      image: 'anBlZw==',
                      url: HOME,
                      control: { state: 'taken', ownedByCaller: true },
                      ...((body as Sent).action === 'take' ? { leaseToken: 'still' } : {}),
                  }
                : undefined,
    })
    socket().open()
    socket().drop()
    await new Promise(resolve => setTimeout(resolve, 1_050))
    socket().drop()
    await soon()
    view.take()
    await soon()
    expect(view.snapshot()).toMatchObject({ still: true, owned: true })

    // The live stream recovers while the server still holds this phone's still-mode lease.
    view.setVisible(true)
    socket().open()
    socket().tell(page(HOME, taken))
    await soon()
    const releases = asked
        .map(({ body }) => body as Sent)
        .filter(body => body?.action === 'release')
    expect(releases).toEqual([expect.objectContaining({ action: 'release', leaseToken: 'still' })])
    expect(socket().of('take')).toHaveLength(1)
    await give()
    expect(view.snapshot()).toMatchObject({ still: false, owned: true })
})

test('the browser of a bot is its own session, and asks nothing of the tabs of the project', async () => {
    const { view, socket, asked } = await start({ session: 'bot-1' })
    expect(socket().url).toContain('/stream?profile=bot-1&')
    socket().open()
    socket().tell(page(HOME))
    await soon()
    expect(asked).toEqual([])
    expect(view.snapshot().tabs?.tabs).toHaveLength(1)
})
