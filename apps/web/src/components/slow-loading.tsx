import { useEffect, useState } from 'react'

import { randomId } from '@/lib/random-id'
import * as m from '@/paraglide/messages.js'

/**
 * Tabs of this browser, counted over a BroadcastChannel of their own. Over
 * plain HTTP a browser allows six connections to one address, and tabs queue
 * behind them: a read that never answers may only be waiting for a slot.
 */
interface PresenceMessage {
    readonly kind: 'here' | 'who'
    readonly from: string
}

interface Presence {
    readonly id: string
    readonly channel: BroadcastChannel
    readonly seen: Map<string, number>
}

let presence: Presence | null | undefined

function ensurePresence(): Presence | null {
    if (presence !== undefined) return presence
    if (typeof BroadcastChannel === 'undefined') {
        presence = null
        return null
    }
    const id = randomId()
    const channel = new BroadcastChannel('postdot-tabs')
    const seen = new Map<string, number>()
    channel.onmessage = (event: MessageEvent<PresenceMessage>) => {
        const message = event.data
        if (message === null || typeof message !== 'object' || message.from === id) return
        seen.set(message.from, Date.now())
        if (message.kind === 'who') channel.postMessage({ kind: 'here', from: id })
    }
    channel.postMessage({ kind: 'here', from: id })
    setInterval(() => channel.postMessage({ kind: 'here', from: id }), 4_000)
    presence = { id, channel, seen }
    return presence
}

async function countTabs(): Promise<number> {
    const held = ensurePresence()
    if (held === null) return 1
    held.channel.postMessage({ kind: 'who', from: held.id })
    await new Promise(resolve => setTimeout(resolve, 300))
    const at = Date.now()
    for (const [id, seenAt] of held.seen) if (at - seenAt > 12_000) held.seen.delete(id)
    return held.seen.size + 1
}

/**
 * What to say while a read has had no answer: nothing for the first seconds,
 * then that it is taking longer than usual, and, over plain HTTP with many
 * tabs open, that some should be closed.
 */
export function useSlowLoadingText(delayMs = 8_000): string | null {
    const [slow, setSlow] = useState(false)
    const [tabs, setTabs] = useState(0)
    useEffect(() => {
        const timer = setTimeout(() => setSlow(true), delayMs)
        return () => clearTimeout(timer)
    }, [delayMs])
    useEffect(() => {
        if (!slow || typeof window === 'undefined' || window.location.protocol !== 'http:') return
        let live = true
        void countTabs().then(count => {
            if (live) setTabs(count)
        })
        return () => {
            live = false
        }
    }, [slow])
    if (!slow) return null
    const many = tabs >= 4 ? ` ${m.loading_many_tabs_message({ count: tabs })}` : ''
    return `${m.loading_slow_message()}${many}`
}

/** A loading line that finds its words when the answer is long coming. */
export function SlowLoading({ className }: { readonly className?: string }) {
    const slow = useSlowLoadingText()
    return (
        <p role="status" className={className ?? 'text-sm text-muted-foreground'}>
            {slow ?? m.common_loading()}
        </p>
    )
}
