import { afterEach, expect, test } from 'bun:test'

import { SharedEventSource } from './shared-event-source'

const timing = { answer: 15, check: 60 }
const settle = (ms = 80) => Bun.sleep(ms)

/** A server that remembers which connections are open. */
function server() {
    const live = new Set<Connection>()
    let opened = 0
    class Connection {
        private readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>()
        constructor() {
            opened += 1
            live.add(this)
            queueMicrotask(() => this.emit('open'))
        }
        addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
            this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
        }
        emit(type: string, data = '') {
            for (const listener of this.listeners.get(type) ?? [])
                listener({ data } as MessageEvent<string>)
        }
        close() {
            live.delete(this)
        }
    }
    return {
        connect: () => new Connection(),
        live,
        opened: () => opened,
        push: (data: string) => {
            for (const connection of live) connection.emit('update', data)
        },
    }
}

const tabs: SharedEventSource[] = []
afterEach(() => {
    for (const tab of tabs.splice(0)) tab.close()
})

function openTab(name: string, connect: ReturnType<typeof server>['connect']) {
    const source = new SharedEventSource(name, connect, timing)
    tabs.push(source)
    const log: string[] = []
    source.addEventListener('open', () => log.push('open'))
    source.addEventListener('error', () => log.push('error'))
    source.addEventListener('update', event => log.push(event.data))
    return { source, log }
}

test('any number of tabs hold one connection and hear every event once', async () => {
    const api = server()
    const name = crypto.randomUUID()
    const open = Array.from({ length: 5 }, () => openTab(name, api.connect))
    await settle()
    expect(api.live.size).toBe(1)
    api.push('hello')
    await settle(20)
    for (const { log } of open) {
        expect(log.filter(entry => entry === 'hello')).toHaveLength(1)
        expect(log.filter(entry => entry !== 'hello').at(-1)).toBe('open')
    }
})

test('a new tab is connected at once and joining disturbs nobody', async () => {
    const api = server()
    const name = crypto.randomUUID()
    const first = openTab(name, api.connect)
    expect(api.live.size).toBe(1)
    await settle()
    const second = openTab(name, api.connect)
    await settle()
    expect(api.live.size).toBe(1)
    expect([first.log, second.log]).toEqual([['open'], ['open']])
})

test('a tab that joins says so, because the replay went to the tab already connected', async () => {
    const api = server()
    const name = crypto.randomUUID()
    const joined: string[] = []
    const first = openTab(name, api.connect)
    first.source.addEventListener('joined', () => joined.push('first'))
    await settle()
    const second = openTab(name, api.connect)
    second.source.addEventListener('joined', () => joined.push('second'))
    await settle()
    expect(joined).toEqual(['second'])
})

test('another tab takes over when the one connected closes, and tells its page to refresh', async () => {
    const api = server()
    const name = crypto.randomUUID()
    const first = openTab(name, api.connect)
    await settle()
    const others = [openTab(name, api.connect), openTab(name, api.connect)]
    await settle()
    expect(api.live.size).toBe(1)

    first.source.close()
    await settle()
    expect(api.live.size).toBe(1)
    api.push('after')
    await settle(20)
    // Disconnected then connected is what makes a page read again what it may have missed.
    // Two tabs stepping up together may do it twice; the event still arrives once.
    for (const { log } of others) {
        expect(log.slice(0, 2)).toEqual(['open', 'error'])
        expect(log.slice(-2)).toEqual(['open', 'after'])
        expect(log.filter(entry => entry === 'after')).toHaveLength(1)
    }
})

test('a leader that vanished without a word is replaced', async () => {
    const api = server()
    const name = crypto.randomUUID()
    const frozen = new BroadcastChannel(name)
    const tab = openTab(name, api.connect)
    // It answers once, then never again.
    frozen.postMessage({ kind: 'lead', from: 'frozen', open: true })
    await settle(10)
    expect(api.live.size).toBe(0)
    await settle(160)
    frozen.close()
    expect(api.live.size).toBe(1)
    expect(tab.log.at(-1)).toBe('open')
})

test('two people in the same browser never share a stream', async () => {
    const api = server()
    const ana = openTab(`ana ${crypto.randomUUID()}`, api.connect)
    const ben = openTab(`ben ${crypto.randomUUID()}`, api.connect)
    await settle()
    expect(api.live.size).toBe(2)
    const [forAna] = api.live
    forAna!.emit('update', 'for one')
    await settle(20)
    expect([...ana.log, ...ben.log].filter(entry => entry === 'for one')).toHaveLength(1)
})

test('a refused connection is told to the tab that asked for it', async () => {
    const api = server()
    const { log } = openTab(crypto.randomUUID(), () => {
        const connection = api.connect()
        // The server answers 503 instead of opening the stream.
        connection.emit = type => {
            if (type === 'open') Object.getPrototypeOf(connection).emit.call(connection, 'error')
        }
        return connection
    })
    await settle()
    expect(log).toContain('error')
    expect(log).not.toContain('open')
})
