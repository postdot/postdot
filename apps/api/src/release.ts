import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export interface ReleaseInfo {
    readonly version: string | null
    readonly revision: string | null
}

const RELEASE_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/
const EDGE_VERSION_PATTERN = /^edge-[a-f0-9]{7,40}$/
const REVISION_PATTERN = /^[a-f0-9]{40}$/

function isValidBuildVersion(version: unknown): version is string {
    return (
        typeof version === 'string' &&
        (RELEASE_VERSION_PATTERN.test(version) || EDGE_VERSION_PATTERN.test(version))
    )
}

// Packaged beside the entrypoint; runtime environment variables cannot change
// identity. The bundled server reads `./release.json` beside its module. The
// compiled binary's module URL is virtual, so it falls back to the
// file beside the executable, where the production image packages it.
export function readReleaseInfo(filename?: URL): ReleaseInfo {
    const candidates =
        filename !== undefined
            ? [filename]
            : [
                  new URL('./release.json', import.meta.url),
                  pathToFileURL(join(dirname(process.execPath), 'release.json')),
              ]
    const packaged = candidates.find(candidate => existsSync(candidate))
    if (packaged === undefined) return { version: null, revision: null }
    const value: unknown = JSON.parse(readFileSync(packaged, 'utf8'))
    if (!value || typeof value !== 'object') throw new Error('Invalid packaged release metadata')
    const { version, revision } = value as Record<string, unknown>
    if (
        !(version === null || isValidBuildVersion(version)) ||
        !(revision === null || (typeof revision === 'string' && REVISION_PATTERN.test(revision)))
    ) {
        throw new Error('Invalid packaged release metadata')
    }
    return { version, revision }
}

export function printReleaseVersion(args: readonly string[]): boolean {
    if (args[0] !== '--version' && args[0] !== '-v') return false
    if (args.length > 2 || (args.length === 2 && args[1] !== '--json'))
        throw new Error('Use --version [--json]')
    const info = readReleaseInfo()
    console.log(
        args[1] === '--json'
            ? JSON.stringify(info)
            : `Postdot ${info.version ?? 'unversioned'} (${info.revision ?? 'unknown revision'})`
    )
    return true
}
