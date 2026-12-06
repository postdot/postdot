const CLI_PACKAGE_PREFIX = '@postdot/cli@'

export type RegistryFetch = (input: string | URL, init?: RequestInit) => Promise<Response>

export type CliPackageSource =
    | { readonly kind: 'registry'; readonly spec: string; readonly version: string }
    | {
          readonly kind: 'local-tarball'
          readonly version: string
          readonly reason: 'source-run' | 'pending-npm-release'
      }

export interface ResolveCliPackageSourceOptions {
    readonly released: boolean
    readonly packageSpec: string
    readonly manifestVersion: string
    readonly isVersionPublished: (name: string, version: string) => Promise<boolean>
}

export async function isNpmVersionPublished(
    name: string,
    version: string,
    fetchImplementation: RegistryFetch = fetch
): Promise<boolean> {
    const response = await fetchImplementation(
        `https://registry.npmjs.org/${encodeURIComponent(name)}`,
        {
            headers: { Accept: 'application/vnd.npm.install-v1+json' },
            signal: AbortSignal.timeout(30_000),
        }
    )
    if (response.status === 404) return false
    if (!response.ok) {
        throw new Error(`Registry lookup for ${name}@${version} failed (HTTP ${response.status})`)
    }
    const metadata = (await response.json()) as { versions?: Record<string, unknown> }
    return Object.prototype.hasOwnProperty.call(metadata.versions ?? {}, version)
}

/**
 * Chooses whether CLI qualification installs from npm or packs the local workspace tarball.
 *
 * On a release pull request (and during the merge push before npm publication finishes),
 * `release:pins` already names the manifest version in `integrations/cli/package.json`.
 * Falling back to the local tarball only when that exact manifest version is not on npm yet
 * keeps `--released` checks green without masking missing historical or misspelled versions.
 */
export async function resolveCliPackageSource({
    released,
    packageSpec,
    manifestVersion,
    isVersionPublished,
}: ResolveCliPackageSourceOptions): Promise<CliPackageSource> {
    if (!released) {
        return { kind: 'local-tarball', version: manifestVersion, reason: 'source-run' }
    }
    if (!packageSpec.startsWith(CLI_PACKAGE_PREFIX)) {
        throw new Error(`Unsupported CLI package specification: ${packageSpec}`)
    }
    const version = packageSpec.slice(CLI_PACKAGE_PREFIX.length)
    if (version !== manifestVersion) {
        return { kind: 'registry', spec: packageSpec, version }
    }
    const published = await isVersionPublished('@postdot/cli', version)
    if (published) {
        return { kind: 'registry', spec: packageSpec, version }
    }
    return { kind: 'local-tarball', version, reason: 'pending-npm-release' }
}
