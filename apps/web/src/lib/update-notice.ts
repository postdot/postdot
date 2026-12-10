/**
 * The browser-side update check. It runs only in an administrator's browser, asks GitHub's public
 * Releases API for the latest stable release once a day, and sends no credential and no identifier.
 * Air-gapped installations simply stay silent (ADR-108).
 */

export const releasesEndpoint = 'https://api.github.com/repos/postdot/postdot/releases/latest'

export const updateCheckStorageKey = 'postdot-update-check'

export interface ReleaseVersion {
    readonly major: number
    readonly minor: number
    readonly patch: number
}

export interface LatestRelease {
    readonly version: string
    readonly notesUrl: string
    readonly summary: string
}

export interface UpdateCheckStorage {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
}

interface CachedUpdateCheck {
    readonly checkedOn: string
    readonly release: LatestRelease | null
}

/** The day's cached answer: a release, an empty answer from a failed attempt, or no answer yet. */
type CacheLookup =
    | { readonly hit: false }
    | { readonly hit: true; readonly release: LatestRelease | null }

const stableVersionPattern = /^(\d+)\.(\d+)\.(\d+)$/
const tagPattern = /^v?(\d+\.\d+\.\d+)(-[0-9A-Za-z.-]+)?$/

/** A release version, or null for anything that is not a stable `major.minor.patch`. */
export function parseStableVersion(value: string | null | undefined): ReleaseVersion | null {
    if (typeof value !== 'string') return null
    const match = stableVersionPattern.exec(value.trim())
    if (!match) return null
    return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
}

function compareVersions(candidate: ReleaseVersion, running: ReleaseVersion): number {
    return (
        candidate.major - running.major ||
        candidate.minor - running.minor ||
        candidate.patch - running.patch
    )
}

/** Whether `candidate` is a later stable release than `running`. */
export function isNewerVersion(candidate: string, running: string): boolean {
    const next = parseStableVersion(candidate)
    const current = parseStableVersion(running)
    if (next === null || current === null) return false
    return compareVersions(next, current) > 0
}

/** The calendar day of a timestamp in UTC, used to check at most once per day. */
export function checkDay(now: number): string {
    return new Date(now).toISOString().slice(0, 10)
}

/**
 * Two lines at most, from the release body: Markdown noise removed, then the first two sentences
 * kept so the notice stays calm and a changelog cannot overflow it.
 */
export function summarizeReleaseBody(body: string | null | undefined): string {
    if (typeof body !== 'string') return ''
    const plain = body
        .replace(/\r\n?/gu, '\n')
        .replace(/```[\s\S]*?```/gu, ' ')
        .replace(/<!--[\s\S]*?-->/gu, ' ')
        .replace(/^#{1,6}\s*/gmu, '')
        .replace(/^[-*+]\s+/gmu, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
        .replace(/<\/?[a-z][^>]*>/giu, ' ')
        .replace(/[*_`~]/gu, '')
        .replace(/[—–]/gu, '-')
        .replace(/\s+/gu, ' ')
        .trim()
    if (plain === '') return ''
    const sentences = plain.match(/[^.!?]+[.!?]+/gu) ?? [plain]
    const summary = sentences.slice(0, 2).join(' ').replace(/\s+/gu, ' ').trim()
    if (summary.length <= 220) return summary
    const clipped = summary.slice(0, 220)
    const lastSpace = clipped.lastIndexOf(' ')
    return `${(lastSpace > 120 ? clipped.slice(0, lastSpace) : clipped).trim()}…`
}

interface GitHubRelease {
    readonly tag_name?: unknown
    readonly html_url?: unknown
    readonly body?: unknown
    readonly prerelease?: unknown
    readonly draft?: unknown
}

/** The release page for a version this module has validated, never a url from storage. */
function releaseNotesUrl(version: string) {
    // Releases are tagged with the leading `v`, so the rebuilt url is the one that opens.
    return `https://github.com/postdot/postdot/releases/tag/v${version}`
}

/** Reads one Releases API answer, ignoring prereleases, drafts and edge tags. */
export function readRelease(payload: unknown): LatestRelease | null {
    if (typeof payload !== 'object' || payload === null) return null
    const release = payload as GitHubRelease
    if (release.prerelease === true || release.draft === true) return null
    if (typeof release.tag_name !== 'string') return null
    const match = tagPattern.exec(release.tag_name.trim())
    if (!match || match[2] !== undefined) return null
    const version = match[1] ?? ''
    if (parseStableVersion(version) === null) return null
    const notesUrl =
        typeof release.html_url === 'string' && release.html_url.startsWith('https://')
            ? release.html_url
            : releaseNotesUrl(version)
    return {
        version,
        notesUrl,
        summary: summarizeReleaseBody(typeof release.body === 'string' ? release.body : ''),
    }
}

/** A stored release rebuilt from its validated version, or null when the shape is not usable. */
function readCachedRelease(value: unknown): LatestRelease | null {
    if (typeof value !== 'object' || value === null) return null
    const release = value as Partial<LatestRelease>
    const version = typeof release.version === 'string' ? release.version.trim() : ''
    if (parseStableVersion(version) === null) return null
    return {
        version,
        notesUrl: releaseNotesUrl(version),
        summary: summarizeReleaseBody(release.summary),
    }
}

function readCache(storage: UpdateCheckStorage, now: number): CacheLookup {
    const raw = storage.getItem(updateCheckStorageKey)
    if (raw === null) return { hit: false }
    try {
        const cached = JSON.parse(raw) as Partial<CachedUpdateCheck>
        if (cached.checkedOn !== checkDay(now)) return { hit: false }
        // A stored null is the day's answer from a failed or empty attempt, not a reason to ask
        // again: one request per browser per day, offline installation or not.
        if (cached.release === null || cached.release === undefined) {
            return { hit: true, release: null }
        }
        const release = readCachedRelease(cached.release)
        return release === null ? { hit: false } : { hit: true, release }
    } catch {
        return { hit: false }
    }
}

function writeCache(storage: UpdateCheckStorage, now: number, release: LatestRelease | null) {
    try {
        const cached: CachedUpdateCheck = { checkedOn: checkDay(now), release }
        storage.setItem(updateCheckStorageKey, JSON.stringify(cached))
    } catch {
        // A browser with storage disabled still gets the notice; it just checks again later.
    }
}

/** Only the part of `fetch` the check uses, so a test supplies a plain function. */
export type ReleaseFetcher = (input: string, init?: RequestInit) => Promise<Response>

export interface FetchLatestReleaseOptions {
    readonly fetcher?: ReleaseFetcher
    readonly now?: number
    readonly storage?: UpdateCheckStorage | null
}

/**
 * The latest stable release, or null when the answer is not usable. One request per browser per
 * day: the day's answer is kept whether it carried a release or not, so an offline or air-gapped
 * installation stops asking until tomorrow and the caller shows nothing either way.
 */
export async function fetchLatestRelease(
    options: FetchLatestReleaseOptions = {}
): Promise<LatestRelease | null> {
    const fetcher = options.fetcher ?? fetch
    const now = options.now ?? Date.now()
    // An explicit `null` means this caller has no storage; only an omitted one uses the browser's.
    const storage = 'storage' in options ? (options.storage ?? null) : defaultStorage()
    if (storage !== null) {
        const cached = readCache(storage, now)
        if (cached.hit) return cached.release
    }
    let release: LatestRelease | null = null
    try {
        const response = await fetcher(releasesEndpoint, {
            headers: { accept: 'application/vnd.github+json' },
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
        })
        if (response.ok) release = readRelease(await response.json())
    } catch {
        release = null
    }
    if (storage !== null) writeCache(storage, now, release)
    return release
}

function defaultStorage(): UpdateCheckStorage | null {
    try {
        if (typeof window === 'undefined') return null
        const storage = window.localStorage as UpdateCheckStorage | undefined
        if (storage === undefined || typeof storage.getItem !== 'function') return null
        return storage
    } catch {
        return null
    }
}
