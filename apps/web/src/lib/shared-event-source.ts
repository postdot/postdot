import { randomId } from '@/lib/random-id'

import type { ProjectRealtimeEventSourceLike } from './project-realtime'

/**
 * One live connection per stream for all the open tabs of a person.
 *
 * Browsers allow six connections per site over HTTP/1.1, and a live stream holds one for
 * as long as it is open. With two streams per tab, the third tab stopped loading data and
 * the fourth did not open. Here one tab, the leader, holds the stream and passes every
 * event on; when it goes, another one takes over. A new tab connects at once, so it misses
 * nothing, and lets go within milliseconds if a leader answers.
 *
 * Tabs agree over a BroadcastChannel alone. Web Locks would settle it more simply, but
 * they do not exist on a plain HTTP address, which is where the limit applies.
 */
type Message =
    | { readonly kind: 'who'; readonly from: string }
    | { readonly kind: 'lead'; readonly from: string; readonly open: boolean }
    | {
          readonly kind: 'event'
          readonly from: string
          readonly type: string
          readonly data: string
      }
    | { readonly kind: 'bye'; readonly from: string }

export interface SharedEventSourceTiming {
    /** How long a leader has to answer before a tab takes its place. */
    readonly answer: number
    /** How often a tab checks that its leader is still there. */
    readonly check: number
}

const TIMING: SharedEventSourceTiming = { answer: 150, check: 15_000 }

type Listener = (event: MessageEvent<string>) => void

export class SharedEventSource implements ProjectRealtimeEventSourceLike {
    private readonly id = randomId()
    private readonly channel: BroadcastChannel
    private readonly listeners = new Map<string, Set<Listener>>()
    private readonly checking: ReturnType<typeof setInterval>
    private source: ProjectRealtimeEventSourceLike | null = null
    /** Connected, but still ready to give way to a leader that was there first. */
    private tentative = false
    private leader: string | null = null
    private open = false
    private election: ReturnType<typeof setTimeout> | undefined
    private closed = false

    constructor(
        name: string,
        private readonly connect: () => ProjectRealtimeEventSourceLike,
        private readonly timing = TIMING
    ) {
        this.channel = new BroadcastChannel(name)
        this.channel.onmessage = (event: MessageEvent<Message>) => this.receive(event.data)
        this.checking = setInterval(() => this.look(), timing.check)
        if (typeof window !== 'undefined') {
            window.addEventListener('pagehide', this.leave)
            window.addEventListener('pageshow', this.look)
            // A leader in the background may have been frozen: ask as soon as it matters.
            document.addEventListener('visibilitychange', this.look)
        }
        this.connectNow()
        this.look()
    }

    addEventListener(type: string, listener: Listener): void {
        const known = this.listeners.get(type)
        if (known) {
            known.add(listener)
            return
        }
        this.listeners.set(type, new Set([listener]))
        if (this.source) this.relay(this.source, type)
    }

    close(): void {
        if (this.closed) return
        this.leave()
        this.closed = true
        clearInterval(this.checking)
        if (typeof window !== 'undefined') {
            window.removeEventListener('pagehide', this.leave)
            window.removeEventListener('pageshow', this.look)
            document.removeEventListener('visibilitychange', this.look)
        }
        this.channel.close()
        this.listeners.clear()
    }

    /** Asks who leads, and takes the lead when nobody answers. */
    private readonly look = () => {
        if (this.closed || this.election !== undefined) return
        if (this.source !== null && !this.tentative) return
        this.send({ kind: 'who', from: this.id })
        // Tabs left alone at the same moment should not all wake up together.
        const patience = this.timing.answer * (1 + Math.random())
        this.election = setTimeout(() => {
            this.election = undefined
            this.lead()
        }, patience)
    }

    private readonly leave = () => {
        clearTimeout(this.election)
        this.election = undefined
        if (this.source === null) return
        const led = !this.tentative
        this.stop()
        if (led) this.send({ kind: 'bye', from: this.id })
        this.setOpen(false)
    }

    private lead() {
        if (this.source === null) {
            // Events may have been missed since the last leader: say so before reconnecting.
            this.setOpen(false)
            this.connectNow()
        }
        this.tentative = false
        this.leader = this.id
        this.send({ kind: 'lead', from: this.id, open: this.open })
    }

    private connectNow() {
        const source = this.connect()
        this.source = source
        this.tentative = true
        const changed = (open: boolean) => () => {
            if (this.source !== source) return
            // Refused before it ever opened: whoever listens may want to try again.
            if (!open && !this.open) this.emit('error', '')
            this.setOpen(open)
            if (!this.tentative) this.send({ kind: 'lead', from: this.id, open })
        }
        source.addEventListener('open', changed(true))
        source.addEventListener('error', changed(false))
        for (const type of this.listeners.keys()) this.relay(source, type)
    }

    private relay(source: ProjectRealtimeEventSourceLike, type: string) {
        if (type === 'open' || type === 'error' || type === 'joined') return
        source.addEventListener(type, event => {
            if (this.source !== source) return
            if (!this.tentative) this.send({ kind: 'event', from: this.id, type, data: event.data })
            this.emit(type, event.data)
        })
    }

    private receive(message: Message) {
        if (this.closed) return
        if (message.kind === 'who') {
            if (this.source && !this.tentative)
                this.send({ kind: 'lead', from: this.id, open: this.open })
        } else if (message.kind === 'lead') {
            // Two tabs can take the lead together, or one can wake up believing it still
            // has it. The smaller name keeps it, so both reach the same answer.
            const joining = this.tentative
            if (this.source !== null) {
                if (!joining && this.id < message.from) {
                    this.send({ kind: 'lead', from: this.id, open: this.open })
                    return
                }
                this.stop()
            }
            clearTimeout(this.election)
            this.election = undefined
            if (!joining && this.leader !== message.from) this.setOpen(false)
            this.leader = message.from
            this.setOpen(message.open)
            // The leader's stream started before this tab: its replay of recent events is not ours.
            if (joining) this.emit('joined', '')
        } else if (message.kind === 'event') {
            if (message.from === this.leader) this.emit(message.type, message.data)
        } else if (message.from === this.leader) {
            this.leader = null
            this.setOpen(false)
            this.look()
        }
    }

    private stop() {
        this.source?.close()
        this.source = null
        this.tentative = false
        this.leader = null
    }

    private setOpen(open: boolean) {
        if (this.open === open) return
        this.open = open
        this.emit(open ? 'open' : 'error', '')
    }

    private emit(type: string, data: string) {
        for (const listener of this.listeners.get(type) ?? [])
            listener({ data } as MessageEvent<string>)
    }

    private send(message: Message) {
        if (!this.closed) this.channel.postMessage(message)
    }
}

let owner: string | null = null

/**
 * Names the person whose tabs may share a stream. Another account signed in from the same
 * browser gets its own, so it never hears the events of the first.
 */
export function shareEventsFor(userId: string) {
    owner = userId
}

export function openEventSource(
    url: string,
    init: { readonly withCredentials: boolean; readonly channelKey?: string }
): ProjectRealtimeEventSourceLike {
    const connect = () => new EventSource(url, { withCredentials: init.withCredentials })
    return owner === null || typeof BroadcastChannel === 'undefined'
        ? connect()
        : new SharedEventSource(`postdot-events ${owner} ${init.channelKey ?? url}`, connect)
}
