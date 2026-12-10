/** The oldest server release this CLI is qualified against (see the CLI reference). */
export const minimumServerVersion = '0.2.0'

export interface ServerVersionComparison {
    readonly status: 'pass' | 'warn' | 'fail'
    readonly detail: string
}

interface Release {
    readonly major: number
    readonly minor: number
    readonly patch: number
    readonly prerelease: string | null
}

const releasePattern = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

function parseRelease(value: string): Release | null {
    const match = releasePattern.exec(value.trim())
    if (!match) return null
    const [, major, minor, patch, prerelease] = match
    return {
        major: Number(major),
        minor: Number(minor),
        patch: Number(patch),
        prerelease: prerelease ?? null,
    }
}

function requiredRelease(value: string) {
    const release = parseRelease(value)
    if (!release) throw new Error(`minimumServerVersion must be a release version: ${value}`)
    return release
}

const minimumSupported = requiredRelease(minimumServerVersion)

function compareRelease(left: Release, right: Release) {
    return left.major - right.major || left.minor - right.minor || left.patch - right.patch
}

/**
 * Judge a server release against the floor above. A server that reports no
 * version, or a prerelease, is a warning because there is nothing to compare or
 * the release is not a qualified one.
 */
export function compareServerVersion(serverVersion: string | null): ServerVersionComparison {
    const supported = `CLI supports ${minimumServerVersion} and later`
    if (serverVersion === null)
        return {
            status: 'warn',
            detail: `server reports no version (source or edge build); ${supported}`,
        }
    const release = parseRelease(serverVersion)
    if (!release)
        return {
            status: 'warn',
            detail: `server version ${serverVersion} is not a release; ${supported}`,
        }
    if (compareRelease(release, minimumSupported) < 0)
        return {
            status: 'fail',
            detail: `server ${serverVersion} is older than the ${minimumServerVersion} minimum`,
        }
    if (release.prerelease !== null)
        return { status: 'warn', detail: `server ${serverVersion} is a prerelease; ${supported}` }
    return { status: 'pass', detail: `server ${serverVersion}, ${supported}` }
}
