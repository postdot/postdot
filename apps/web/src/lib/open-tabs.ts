import { randomId } from '@/lib/random-id'

/**
 * Over plain HTTP a browser allows six connections to one address, all its tabs together: a
 * read that never answers may only be waiting for its turn. Every tab answers when one counts.
 */
type Roll = { readonly kind: 'who' | 'here'; readonly from: string }

const id = randomId()
const tabs =
    typeof BroadcastChannel === 'undefined' ||
    typeof window === 'undefined' ||
    window.location.protocol !== 'http:'
        ? null
        : new BroadcastChannel('postdot-tabs')
const others = new Set<string>()
if (tabs !== null)
    tabs.onmessage = ({ data }: MessageEvent<Roll>) => {
        if (data.kind === 'who') tabs.postMessage({ kind: 'here', from: id } satisfies Roll)
        else others.add(data.from)
    }

/** How many tabs of this browser are on Postdot, this one included; one over HTTPS. */
export async function countTabs(): Promise<number> {
    if (tabs === null) return 1
    others.clear()
    tabs.postMessage({ kind: 'who', from: id } satisfies Roll)
    await new Promise(resolve => setTimeout(resolve, 500))
    return others.size + 1
}
