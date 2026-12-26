import type { PostdotMediaUploadPolicy } from '@/lib/postdot-media-upload'
import type { MediaSelection } from '@/lib/target-media'

/** The page that receives a share. `public/incoming-share-worker.js` and the manifest name the same path. */
export const sharePath = '/dashboard/share'
const shareCache = 'postdot-share'
/** Time to sign in, or to come back after lunch; then the files leave this device. */
export const shareLifetime = 24 * 60 * 60 * 1000

/** What another app shared: words, files, or both. */
export interface IncomingShare {
    readonly sharedAt: number
    readonly text: string
    readonly files: readonly File[]
    /** Files the device had no room to keep. */
    readonly missed: number
}

/**
 * A page shared by a browser comes as its title and its address apart, and some apps repeat one
 * inside the other: each is said once, the title first.
 */
export function sharedWords({
    title = '',
    text = '',
    url = '',
}: {
    readonly title?: string
    readonly text?: string
    readonly url?: string
}): string {
    const words = text.trim()
    const address = url.trim()
    const body = [words, words.includes(address) ? '' : address].filter(Boolean).join('\n')
    const name = title.trim()
    return [body.includes(name) ? '' : name, body].filter(Boolean).join('\n')
}

/** Reads the form the browser posted, as the worker kept it. */
export async function parseShare(response: Response, now: number): Promise<IncomingShare | null> {
    const sharedAt = Number(response.headers.get('postdot-shared-at') ?? Number.NaN)
    if (!Number.isFinite(sharedAt) || now - sharedAt > shareLifetime) return null
    const form = await response.formData()
    const field = (name: string) => {
        const value = form.get(name)
        return typeof value === 'string' ? value : ''
    }
    const text = sharedWords({ title: field('title'), text: field('text'), url: field('url') })
    // A share without files can still carry one empty, unnamed part.
    const files = form
        .getAll('files')
        .filter((value): value is File => value instanceof File && value.size > 0)
    const missed = Number(response.headers.get('postdot-files-missed') ?? 0)
    return text === '' && files.length === 0 && missed === 0
        ? null
        : { sharedAt, text, files, missed }
}

/** What the browser extension handed over: it never went through the worker. */
let held: IncomingShare | null = null
const heldListeners = new Set<() => void>()

export function holdIncomingShare(share: IncomingShare): void {
    held = share
    for (const listener of heldListeners) listener()
}

/** For the page of a share that is already open when another one comes. */
export function onIncomingShare(listener: () => void): () => void {
    heldListeners.add(listener)
    return () => heldListeners.delete(listener)
}

/** The share waiting on this device, or null when none came, it is too old or already used. */
export async function readIncomingShare(now = Date.now()): Promise<IncomingShare | null> {
    if (held !== null) return held
    // Absent over plain HTTP, where a browser never offers Studio as a place to share to.
    if (typeof caches === 'undefined') return null
    try {
        const cache = await caches.open(shareCache)
        const kept = await cache.match(sharePath)
        if (kept === undefined) return null
        const share = await parseShare(kept, now)
        if (share === null) await cache.delete(sharePath)
        return share
    } catch {
        return null
    }
}

/** Forgets a share once it has become something else. A newer one stays. */
export async function discardIncomingShare(sharedAt: number): Promise<void> {
    if (held?.sharedAt === sharedAt) held = null
    if (typeof caches === 'undefined') return
    try {
        const cache = await caches.open(shareCache)
        const kept = await cache.match(sharePath)
        if (kept?.headers.get('postdot-shared-at') === String(sharedAt))
            await cache.delete(sharePath)
    } catch {
        /* It leaves by itself when it is too old. */
    }
}

/** Why the project's media library would refuse a file, known before sending it. */
export function sharedFileProblem(
    file: { readonly type: string; readonly size: number },
    policy: PostdotMediaUploadPolicy
): 'type' | 'size' | null {
    const type = file.type.split(';', 1)[0]!.trim().toLowerCase()
    if (!policy.allowedContentTypes.includes(type)) return 'type'
    return policy.maxFileSize !== null && file.size > policy.maxFileSize ? 'size' : null
}

/**
 * What is shared joins what was being written, and replaces none of it. In a composer that only
 * holds the signature it added itself, the words go above it.
 */
export function withSharedText(current: string, shared: string, signature = ''): string {
    if (shared === '') return current
    if (current.trim() === '') return shared
    if (current === signature) return `${shared}\n\n${signature}`
    return `${current.trimEnd()}\n\n${shared}`
}

/** What the composer about to open starts from. */
export interface ComposerSeed {
    readonly projectId: string
    readonly sharedAt: number
    readonly text: string
    readonly media: readonly MediaSelection[]
}

let seed: ComposerSeed | null = null
const seedListeners = new Set<() => void>()

export function seedComposer(next: ComposerSeed): void {
    seed = next
    for (const listener of seedListeners) listener()
}

/** For a composer that is already open when something is put in it. */
export function onComposerSeed(listener: () => void): () => void {
    seedListeners.add(listener)
    return () => seedListeners.delete(listener)
}

export const waitingComposerSeed = (): ComposerSeed | null => seed

export function takeComposerSeed(projectId: string): ComposerSeed | null {
    if (seed?.projectId !== projectId) return null
    const taken = seed
    seed = null
    return taken
}
