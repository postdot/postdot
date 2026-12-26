/** What was brought in from a page. All of it was written by that page: text to show, no more. */
export interface PageCapture {
    readonly kind: 'page'
    readonly id: string
    readonly tabId: number
    readonly title: string
    readonly address: string
    readonly selection: string
    /** The picture the page shows when it is shared. */
    readonly picture: string
}

export interface PictureCapture {
    readonly kind: 'picture'
    readonly id: string
    readonly tabId: number
    readonly frameId: number
    readonly source: string
}

/** The browser keeps extensions out of its own pages and of its store. */
export interface ClosedCapture {
    readonly kind: 'closed'
    readonly id: string
}

export type Capture = PageCapture | PictureCapture | ClosedCapture

/** Where the worker leaves a capture for the panel of the same window. */
export const captureKey = (windowId: number) => `capture:${windowId}`

/**
 * Runs inside the page, so it can use nothing declared outside of it.
 */
export function readPage() {
    const meta = (name: string) =>
        document
            .querySelector(`meta[property="${name}"], meta[name="${name}"]`)
            ?.getAttribute('content') ?? ''
    const absolute = (value: string) => {
        try {
            return value === '' ? '' : new URL(value, document.baseURI).href
        } catch {
            return ''
        }
    }
    return {
        title: meta('og:title') || document.title,
        address: location.href,
        canonical: absolute(
            document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? ''
        ),
        selection: getSelection()?.toString() ?? '',
        picture: absolute(meta('og:image')),
    }
}

const longestTitle = 500
const longestSelection = 20_000
const longestAddress = 2_048

function text(value: unknown, longest: number): string {
    if (typeof value !== 'string') return ''
    return value
        .replaceAll('\r\n', '\n')
        .replace(/[\p{Cc}\p{Co}\p{Cs}]/gu, character => (/[\n\t]/.test(character) ? character : ''))
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, longest)
        .replace(/\p{Cs}$/u, '')
}

/** An `http(s)` address, or nothing: a page may put anything where an address is expected. */
export function webAddress(value: unknown): string {
    if (typeof value !== 'string' || value.length > longestAddress) return ''
    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : ''
    } catch {
        return ''
    }
}

/** The address to share: the one the page declares for itself on its own site, without trackers. */
function sharedAddress(address: string, canonical: string): string {
    if (address === '') return ''
    const current = new URL(address)
    const declared = canonical === '' ? null : new URL(canonical)
    // A site that declares its home page everywhere would lose the page being read.
    const url =
        declared !== null &&
        declared.host === current.host &&
        (declared.pathname !== '/' || current.pathname === '/')
            ? declared
            : current
    for (const name of Array.from(url.searchParams.keys()))
        if (/^(utm_\w+|fbclid|gclid|mc_eid|igshid)$/.test(name)) url.searchParams.delete(name)
    return url.href
}

/** Makes a capture of what `readPage` returned, trusting none of it. */
export function pageCapture(
    raw: unknown,
    origin: { readonly id: string; readonly tabId: number; readonly selection?: string }
): PageCapture {
    const page = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
    return {
        kind: 'page',
        id: origin.id,
        tabId: origin.tabId,
        title: text(page.title, longestTitle).replaceAll('\n', ' '),
        address: sharedAddress(webAddress(page.address), webAddress(page.canonical)),
        // The menu flattens a selection to one line: it only serves when the page gave nothing.
        selection:
            text(page.selection, longestSelection) || text(origin.selection, longestSelection),
        picture: webAddress(page.picture),
    }
}

/** What a capture reads like in a post. */
export function captureText(capture: PageCapture): string {
    return [capture.selection || capture.title, capture.address].filter(Boolean).join('\n\n')
}
