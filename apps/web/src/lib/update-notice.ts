/**
 * The update notice compares the release this server found with the version this Studio runs.
 * The request itself belongs to the server: Studio's content policy allows no origin but its
 * own, so a check from the page would be refused before it left the browser (ADR-108).
 */

export interface ReleaseVersion {
    readonly major: number
    readonly minor: number
    readonly patch: number
}

const stableVersionPattern = /^(\d+)\.(\d+)\.(\d+)$/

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
