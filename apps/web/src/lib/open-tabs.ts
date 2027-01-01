import { randomId } from '@/lib/random-id'

/**
 * Over plain HTTP a browser allows six connections to one address, all its tabs together: a
 * read that never answers may only be waiting for its turn. Every tab answers when one counts.
 */
type Roll = { readonly kind: 'who' | 'here'; readonly from: string }

const others = new Set<string>()
let held: { readonly id: string; readonly channel: BroadcastChannel } | null = null

/** This tab can be counted from now on, whatever its page shows. */
export function joinOpenTabs() {
    if (held !== null || typeof BroadcastChannel === 'undefined') return
    if (window.location.protocol !== 'http:') return
    const id = randomId()
    const channel = new BroadcastChannel('postdot-tabs')
    channel.onmessage = ({ data }: MessageEvent<Roll>) => {
        if (data.kind === 'who') channel.postMessage({ kind: 'here', from: id } satisfies Roll)
        else others.add(data.from)
    }
    held = { id, channel }
}

/** How many tabs of this browser are on Postdot, this one included; one over HTTPS. */
export async function countTabs(): Promise<number> {
    if (held === null) return 1
    others.clear()
    held.channel.postMessage({ kind: 'who', from: held.id } satisfies Roll)
    await new Promise(resolve => setTimeout(resolve, 500))
    return others.size + 1
}
