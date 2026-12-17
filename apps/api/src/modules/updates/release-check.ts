import type { InstallationUpdateSettingsStore } from '@postdot/db'

/**
 * The server asks GitHub's public Releases API, never a browser: Studio's content policy
 * allows no other origin, and one answer serves every administrator in the installation.
 * The request carries no credential and no identifier beyond a generic product name.
 */
export const latestReleaseUrl = 'https://api.github.com/repos/postdot/postdot/releases/latest'

/** Half a day between two upstream requests, however many people open Studio. */
export const updateCheckTtlMs = 12 * 60 * 60 * 1000

/** An unreachable GitHub gives up instead of holding the request open. */
const requestTimeoutMs = 10_000

export interface LatestRelease {
    readonly version: string
    readonly notesUrl: string
    readonly summary: string
}

/** Only the part of `fetch` a check uses, so a test supplies a plain function. */
export type ReleaseFetcher = (input: string, init?: RequestInit) => Promise<Response>

export interface UpdateStatusReader {
    /** The newest stable release, or null when the check is off, offline or unusable. */
    latest(): Promise<LatestRelease | null>
}

export interface UpdateStatusReaderOptions {
    readonly settings: InstallationUpdateSettingsStore
    readonly fetcher?: ReleaseFetcher
    readonly now?: () => number
    readonly ttlMs?: number
}

interface CachedCheck {
    readonly checkedAt: number
    readonly release: LatestRelease | null
}

interface ReleaseVersion {
    readonly major: number
    readonly minor: number
    readonly patch: number
}

const stableVersionPattern = /^(\d+)\.(\d+)\.(\d+)$/
const tagPattern = /^v?(\d+\.\d+\.\d+)(-[0-9A-Za-z.-]+)?$/

/** A release version, or null for anything that is not a stable `major.minor.patch`. */
export function parseStableVersion(value: string | null | undefined): ReleaseVersion | null {
    if (typeof value !== 'string') return null
    const match = stableVersionPattern.exec(value.trim())
    if (!match) return null
    return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
}

/**
 * Two lines at most, from the release body: Markdown noise removed, then the first two
 * sentences kept so the notice stays calm and a changelog cannot overflow it.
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

/** Releases are tagged with the leading `v`, so the rebuilt url is the one that opens. */
function releaseNotesUrl(version: string) {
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

/**
 * The one place the installation asks GitHub for a release. An administrator turning the
 * check off stops the request at once; a failed or unusable answer is remembered for the
 * same half day as a real one, so an installation without access to GitHub asks once and
 * then stays quiet instead of retrying on every page load.
 */
export function createUpdateStatusReader(options: UpdateStatusReaderOptions): UpdateStatusReader {
    const fetcher = options.fetcher ?? ((input, init) => fetch(input, init))
    const now = options.now ?? Date.now
    const ttlMs = options.ttlMs ?? updateCheckTtlMs
    let cached: CachedCheck | null = null
    let pending: Promise<LatestRelease | null> | null = null

    async function check(): Promise<LatestRelease | null> {
        try {
            const response = await fetcher(latestReleaseUrl, {
                headers: { accept: 'application/vnd.github+json', 'user-agent': 'Postdot' },
                signal: AbortSignal.timeout(requestTimeoutMs),
            })
            if (!response.ok) return null
            return readRelease(await response.json())
        } catch {
            // Offline, blocked or answering nonsense: the notice simply stays away.
            return null
        }
    }

    return {
        async latest(): Promise<LatestRelease | null> {
            const settings = await options.settings.read()
            if (!settings.checkForUpdates) return null
            if (cached !== null && now() - cached.checkedAt < ttlMs) return cached.release
            // Concurrent readers share one request: every open Studio tab asks the same moment.
            if (pending !== null) return pending
            pending = (async () => {
                const release = await check()
                cached = { checkedAt: now(), release }
                pending = null
                return release
            })()
            return pending
        },
    }
}
