/**
 * Generated fallback avatars, loaded on demand. The authenticated shell shows initials
 * first and swaps in the generated image once this module arrives, so Dicebear and its
 * style data stay out of the shell closure.
 *
 * Two costs are avoided here. The generated image is stored per seed, so a person's avatar
 * is generated once per browser rather than once per page load, and the 30 KiB style chunk
 * is not fetched again on later routes. Generation also waits for an idle frame: initials
 * are already on screen, and avatar work must not compete with the route's first paint.
 */
const cache = new Map<string, Promise<string>>()

const storagePrefix = 'postdot:dicebear:v1:'
/** Enough identities for a project's people list without unbounded storage growth. */
const storageLimit = 40

function storageKey(seed: string): string {
    return `${storagePrefix}${seed}`
}

function readStoredImage(seed: string): string | undefined {
    try {
        const stored = localStorage.getItem(storageKey(seed))
        return stored === null || stored === '' ? undefined : stored
    } catch {
        // Private mode or a blocked storage partition: generate as before.
        return undefined
    }
}

function storeImage(seed: string, image: string) {
    try {
        const keys = Object.keys(localStorage).filter(key => key.startsWith(storagePrefix))
        for (const key of keys.slice(Math.max(0, keys.length - storageLimit + 1))) {
            localStorage.removeItem(key)
        }
        localStorage.setItem(storageKey(seed), image)
    } catch {
        // Storage full or unavailable: the in-memory cache still serves this page.
    }
}

function whenIdle(run: () => void) {
    const idle = (
        globalThis as {
            requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => void
        }
    ).requestIdleCallback
    if (idle !== undefined) {
        idle(run, { timeout: 2_000 })
        return
    }
    setTimeout(run, 200)
}

export function createDiceBearImage(seed: string): Promise<string> {
    const cached = cache.get(seed)
    if (cached !== undefined) return cached

    const stored = readStoredImage(seed)
    if (stored !== undefined) {
        const resolved = Promise.resolve(stored)
        cache.set(seed, resolved)
        return resolved
    }

    const created = new Promise<string>((resolve, reject) => {
        whenIdle(() => {
            void (async () => {
                const { Avatar, Style } = await import('@dicebear/core')
                const { default: lorelei } = await import('@dicebear/styles/lorelei.json')

                const image = new Avatar(new Style(lorelei), {
                    backgroundColor: ['b6e3f4', 'c0aede', 'ffd5dc', 'ffdfbf', 'd1f4dc'],
                    borderRadius: 22,
                    seed,
                    size: 128,
                }).toDataUri()
                storeImage(seed, image)
                resolve(image)
            })().catch(reject)
        })
    })
    cache.set(seed, created)

    return created
}
