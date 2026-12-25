/**
 * Every place that names the current release, and how to read and rewrite it.
 *
 * `releases.mdx` is the source of truth: its newest section with a manifest digest is the
 * latest published release. A section whose digest is `pending` is being prepared and is
 * ignored until `bun run release:pins` fills it in after publication.
 */

export const RELEASES_FILE = 'apps/docs/content/docs/(self-hosting)/(deployment)/releases.mdx'

export type PinKind = 'tag' | 'digest' | 'source'

export interface PinRule {
    file: string
    kind: PinKind
    /** The first capture group holds the pinned value. */
    pattern: RegExp
}

export interface ReleaseSection {
    version: string
    /** `null` while the release is being prepared (`Manifest digest: pending`). */
    digest: string | null
    source: string | null
    cli: string | null
    /** Publication date as written, such as `December 5, 2026`; `null` while pending. */
    released: string | null
    body: string
}

export type PublishedRelease = Record<PinKind, string> & { version: string }

/** Pins that name a package published to npm; they follow the package manifest. */
export interface PackagePin {
    file: string
    /** The npm package name; its version comes from {@link PACKAGE_MANIFESTS}. */
    name: string
    pattern: RegExp
}

/** npm packages this repository publishes, and the manifest that holds each version. */
export const PACKAGE_MANIFESTS: readonly { name: string; manifest: string }[] = [
    { name: '@postdot/cli', manifest: 'integrations/cli/package.json' },
    { name: '@postdot/n8n-nodes-postdot', manifest: 'integrations/n8n/package.json' },
]

const IMAGE_TAG = /ghcr\.io\/postdot\/postdot:([^\s`"'\\]+)/g
const IMAGE_DIGEST = /ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})/g
const SOURCE_TREE = /github\.com\/postdot\/postdot\/(?:tree|blob)\/([0-9a-f]{40})/g
const WORKFLOW_PREVIOUS_IMAGE =
    /^\s*previous_image:\n(?:\s+(?:description|required|type):.*\n)*\s+default:\s*ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})\s*$/gm
const SKILL_FILES = 'skills/*/SKILL.md'
const DEPLOYMENT = 'apps/docs/content/docs/(self-hosting)/(deployment)'
const INSTALLER = 'apps/docs/public/install.sh'
const SELF_HOST_INSTALL = 'skills/postdot-self-host/references/installation.md'

export const PIN_RULES: readonly PinRule[] = [
    {
        file: 'compose.env.example',
        kind: 'tag',
        pattern: /^#?\s*POSTDOT_IMAGE=ghcr\.io\/postdot\/postdot:([^\s]+)$/gm,
    },
    {
        file: 'skills/postdot-self-host/assets/compose.env.example',
        kind: 'tag',
        pattern: /^#?\s*POSTDOT_IMAGE=ghcr\.io\/postdot\/postdot:([^\s]+)$/gm,
    },
    {
        file: 'skills/postdot-self-host/scripts/prepare.py',
        kind: 'digest',
        pattern: /^IMAGE = "ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})"$/gm,
    },
    {
        file: 'scripts/agent-skills-smoke.py',
        kind: 'digest',
        pattern: /^IMAGE = "ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})"$/gm,
    },
    {
        file: 'scripts/agent-skills.test.ts',
        kind: 'digest',
        pattern: /'POSTDOT_IMAGE=ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})'/g,
    },
    { file: SELF_HOST_INSTALL, kind: 'tag', pattern: /^# Install Postdot ([^\s]+)$/gm },
    { file: SELF_HOST_INSTALL, kind: 'tag', pattern: IMAGE_TAG },
    { file: SELF_HOST_INSTALL, kind: 'digest', pattern: IMAGE_DIGEST },
    {
        file: SELF_HOST_INSTALL,
        kind: 'source',
        pattern: /^`([0-9a-f]{40})` in `postdot\/postdot`/gm,
    },
    { file: SELF_HOST_INSTALL, kind: 'source', pattern: SOURCE_TREE },
    {
        file: SKILL_FILES,
        kind: 'tag',
        pattern: /^\s*application-version:\s*["']?([^"'\s]+)["']?\s*$/gm,
    },
    {
        file: SKILL_FILES,
        kind: 'tag',
        pattern: /^\s*source-compatibility:\s*["']?([^"'\s]+)["']?\s*$/gm,
    },
    {
        file: 'skills/postdot/references/api.md',
        kind: 'tag',
        pattern: /^# API access for Postdot ([^\s]+)$/gm,
    },
    {
        file: `${DEPLOYMENT}/installation.mdx`,
        kind: 'tag',
        pattern: /The current release is\s+`([^`]+)`/g,
    },
    { file: `${DEPLOYMENT}/installation.mdx`, kind: 'tag', pattern: IMAGE_TAG },
    { file: `${DEPLOYMENT}/installation.mdx`, kind: 'digest', pattern: IMAGE_DIGEST },
    { file: `${DEPLOYMENT}/installation.mdx`, kind: 'source', pattern: SOURCE_TREE },
    {
        file: `${DEPLOYMENT}/installation.mdx`,
        kind: 'source',
        pattern: /^POSTDOT_SOURCE=([0-9a-f]{40})$/gm,
    },
    {
        file: `${DEPLOYMENT}/installation.mdx`,
        kind: 'source',
        pattern: /^git checkout ([0-9a-f]{40})$/gm,
    },
    { file: INSTALLER, kind: 'tag', pattern: /^VERSION=(.+)$/gm },
    { file: INSTALLER, kind: 'tag', pattern: /^IMAGE=ghcr\.io\/postdot\/postdot:([^@\s]+)@/gm },
    { file: INSTALLER, kind: 'digest', pattern: /^IMAGE=.*@(sha256:[0-9a-f]{64})$/gm },
    { file: INSTALLER, kind: 'source', pattern: /^POSTDOT_SOURCE=([0-9a-f]{40})$/gm },
    { file: `${DEPLOYMENT}/docker-swarm.mdx`, kind: 'tag', pattern: IMAGE_TAG },
    { file: `${DEPLOYMENT}/docker-swarm.mdx`, kind: 'digest', pattern: IMAGE_DIGEST },
    { file: `${DEPLOYMENT}/kubernetes.mdx`, kind: 'tag', pattern: IMAGE_TAG },
    { file: `${DEPLOYMENT}/kubernetes.mdx`, kind: 'digest', pattern: IMAGE_DIGEST },
    { file: `${DEPLOYMENT}/reverse-proxy.mdx`, kind: 'tag', pattern: IMAGE_TAG },
    { file: `${DEPLOYMENT}/reverse-proxy.mdx`, kind: 'digest', pattern: IMAGE_DIGEST },
    {
        file: 'apps/docs/content/docs/(developers)/(clients)/cli-reference.mdx',
        kind: 'tag',
        pattern: /released with\s+Postdot server `([^`]+)`/g,
    },
    {
        file: '.github/workflows/container-release.yml',
        kind: 'digest',
        pattern: WORKFLOW_PREVIOUS_IMAGE,
    },
    {
        file: '.github/workflows/container-candidate.yml',
        kind: 'digest',
        pattern: WORKFLOW_PREVIOUS_IMAGE,
    },
    {
        file: '.github/workflows/n8n.yml',
        kind: 'digest',
        pattern: /--released --image ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})$/gm,
    },
    {
        file: 'scripts/production-container-upgrade.py',
        kind: 'digest',
        pattern: /^PREVIOUS = "ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})"$/gm,
    },
    {
        file: 'scripts/qualify-public-cli.ts',
        kind: 'digest',
        pattern: /image: \{[^}]*?default:\s*'ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})'/g,
    },
]

/**
 * The guides and the CLI qualification name the version each manifest holds, which is the
 * version the release publishes. `release:pins` rewrites them from the package manifests in
 * `integrations/`, so they match the package the same commit publishes.
 */
export const PACKAGE_PINS: readonly PackagePin[] = [
    {
        file: 'apps/docs/content/docs/(developers)/(clients)/cli-reference.mdx',
        name: '@postdot/cli',
        pattern: /latest published package is `@postdot\/cli@([^`]+)`/g,
    },
    {
        file: 'apps/docs/content/docs/(developers)/(clients)/n8n.mdx',
        name: '@postdot/n8n-nodes-postdot',
        pattern: /current package for self-hosted n8n is `([^`]+)`/g,
    },
    {
        file: 'scripts/qualify-public-cli.ts',
        name: '@postdot/cli',
        pattern: /package: \{ type: 'string', default: '@postdot\/cli@([^']+)' \}/g,
    },
]

/** Where the repository states which Bun runtime it runs; the lockfile is not one of them. */
export interface BunPinRule {
    file: string
    /** The first capture group holds the version. */
    pattern: RegExp
}

export const BUN_PIN_RULES: readonly BunPinRule[] = [
    { file: 'package.json', pattern: /"packageManager":\s*"bun@([^"]+)"/ },
    { file: 'package.json', pattern: /"bun":\s*">=([^"]+)"/ },
    { file: 'apps/*/package.json', pattern: /"bun":\s*">=([^"]+)"/ },
    { file: 'packages/*/package.json', pattern: /"bun":\s*">=([^"]+)"/ },
    { file: 'services/*/package.json', pattern: /"bun":\s*">=([^"]+)"/ },
    { file: 'Dockerfile', pattern: /^FROM\s+oven\/bun(?::([^\s@]+?)(?:-slim)?)?(?=[\s@]|$)/gm },
    {
        file: 'apps/docs/content/docs/(developers)/(architecture)/contributing.mdx',
        pattern: /need Bun ([0-9][0-9.]*) or newer/,
    },
]

/**
 * Compares every Bun pin to the `packageManager` version in the root manifest. A rule that
 * matches no file or no pin is a mismatch: a removed pin must not pass silently.
 */
export function findBunPinMismatches(
    readFile: (file: string) => string | undefined,
    listFiles: (pattern: string) => string[],
    rules: readonly BunPinRule[] = BUN_PIN_RULES
): { expected: string | undefined; checked: number; mismatches: string[] } {
    const expected = /"packageManager":\s*"bun@([^"]+)"/.exec(readFile('package.json') ?? '')?.[1]
    if (expected === undefined) {
        return {
            expected: undefined,
            checked: 0,
            mismatches: ['package.json: no "packageManager": "bun@<version>" pin'],
        }
    }
    const mismatches: string[] = []
    let checked = 0
    for (const rule of rules) {
        const files = listFiles(rule.file)
        if (files.length === 0) {
            mismatches.push(`${rule.file}: matched no files`)
            continue
        }
        for (const file of files) {
            const content = readFile(file)
            if (content === undefined) {
                mismatches.push(`${file}: missing`)
                continue
            }
            const pattern = new RegExp(
                rule.pattern.source,
                rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`
            )
            const matches = [...content.matchAll(pattern)]
            if (matches.length === 0) mismatches.push(`${file}: no Bun pin matched ${rule.pattern}`)
            for (const match of matches) {
                const version = match[1] ?? ''
                checked += 1
                if (version !== expected) {
                    const line = lineNumberAt(content, match.index ?? 0)
                    mismatches.push(
                        `${file}:${line}: found Bun "${version}", expected "${expected}"`
                    )
                }
            }
        }
    }
    return { expected, checked, mismatches }
}

const VERSION_HEADING = /^## (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s*$/gm

export function parseReleaseSections(content: string): ReleaseSection[] {
    const headings = [...content.matchAll(VERSION_HEADING)]
    return headings.map(heading => {
        const start = (heading.index ?? 0) + heading[0].length
        const next = content.slice(start).search(/\n## /)
        const body = next === -1 ? content.slice(start) : content.slice(start, start + next)
        return {
            version: heading[1] ?? '',
            digest: /Manifest digest:\s*`(sha256:[0-9a-f]{64})`/.exec(body)?.[1] ?? null,
            source: /\[Matching source\]\([^)]*\/tree\/([0-9a-f]{40})\)/.exec(body)?.[1] ?? null,
            cli: /`@postdot\/cli`\s+`([^`]+)`/.exec(body)?.[1] ?? null,
            released: /^- Released: (?!pending)(.+)$/m.exec(body)?.[1]?.trim() ?? null,
            body,
        }
    })
}

export function latestPublishedRelease(content: string): PublishedRelease {
    const section = parseReleaseSections(content).find(candidate => candidate.digest !== null)
    if (!section?.digest) throw new Error(`${RELEASES_FILE}: no published release section`)
    if (!section.source) {
        throw new Error(`${RELEASES_FILE}: ${section.version} has no "Matching source" link`)
    }
    return {
        version: section.version,
        tag: section.version,
        digest: section.digest,
        source: section.source,
    }
}

export function resolveRuleFiles(file: string, root: string): string[] {
    if (!file.includes('*')) return [file]
    return [...new Bun.Glob(file).scanSync({ cwd: root })].sort()
}

function lineNumberAt(content: string, index: number): number {
    return content.slice(0, index).split('\n').length
}

/** Lists every pin that does not name the expected release, as `file:line: message`. */
export function findPinMismatches(
    expected: Record<string, string>,
    readFile: (file: string) => string | undefined,
    listFiles: (pattern: string) => string[],
    rules: readonly { file: string; pattern: RegExp; kind?: string; name?: string }[] = PIN_RULES
): string[] {
    const mismatches: string[] = []
    for (const rule of rules) {
        const key = rule.kind ?? rule.name ?? ''
        const want = expected[key] ?? ''
        const files = listFiles(rule.file)
        if (files.length === 0) {
            mismatches.push(`${rule.file}: matched no files (expected ${key} "${want}")`)
            continue
        }
        for (const file of files) {
            const content = readFile(file)
            if (content === undefined) {
                mismatches.push(`${file}: missing (expected ${key} "${want}")`)
                continue
            }
            const matches = [
                ...content.matchAll(new RegExp(rule.pattern.source, rule.pattern.flags)),
            ]
            if (matches.length === 0) {
                mismatches.push(`${file}: no ${key} pin matched ${rule.pattern}`)
                continue
            }
            for (const match of matches) {
                if (match[1] !== want) {
                    const line = lineNumberAt(content, match.index ?? 0)
                    mismatches.push(
                        `${file}:${line}: found ${key} "${match[1] ?? ''}", expected "${want}"`
                    )
                }
            }
        }
    }
    return mismatches
}

/** Rewrites the first capture group of every match of `pattern` to `value`. */
export function replacePin(content: string, pattern: RegExp, value: string): string {
    return content.replace(new RegExp(pattern.source, pattern.flags), (match, ...rest) => {
        const captured = rest[0] as string | undefined
        if (captured === undefined) return match
        const offset = match.indexOf(captured)
        return `${match.slice(0, offset)}${value}${match.slice(offset + captured.length)}`
    })
}

/** Reads the version each published package declares; a manifest without one is absent. */
export function readPackageVersions(
    readFile: (file: string) => string | undefined
): Record<string, string> {
    const versions: Record<string, string> = {}
    for (const { name, manifest } of PACKAGE_MANIFESTS) {
        const version = /"version":\s*"([^"]+)"/.exec(readFile(manifest) ?? '')?.[1]
        if (version !== undefined) versions[name] = version
    }
    return versions
}

/**
 * Lists every package pin that does not name its manifest version, and every package with
 * no version to name.
 */
export function findPackagePinMismatches(
    versions: Record<string, string>,
    readFile: (file: string) => string | undefined,
    listFiles: (pattern: string) => string[],
    rules: readonly PackagePin[] = PACKAGE_PINS
): string[] {
    const missing = [...new Set(rules.map(rule => rule.name))]
        .filter(name => !versions[name])
        .map(name => `${name}: no manifest version to pin`)
    const pinned = rules.filter(rule => versions[rule.name])
    return [...missing, ...findPinMismatches(versions, readFile, listFiles, pinned)]
}

/** Writes a publication date the way release sections show it: `December 5, 2026` (UTC). */
export function formatReleaseDate(date: Date): string {
    return new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
    }).format(date)
}

/**
 * Fills the pending section of `version` in `releases.mdx` with the publication date,
 * published digest, source, publication run and package versions.
 */
export function completeReleaseSection(
    content: string,
    release: {
        version: string
        digest: string
        source: string
        run: string
        cli: string
        n8n: string
        /** Publication date, written as `formatReleaseDate` returns it. */
        released: string
    }
): string {
    const section = parseReleaseSections(content).find(entry => entry.version === release.version)
    if (!section) throw new Error(`${RELEASES_FILE}: no "## ${release.version}" section`)
    if (section.digest !== null) {
        throw new Error(`${RELEASES_FILE}: ${release.version} already has a digest`)
    }
    if (!/^- Released: pending$/m.test(section.body)) {
        throw new Error(`${RELEASES_FILE}: ${release.version} needs a "- Released: pending" line`)
    }
    const filled = section.body
        .replace(/^- Released: pending$/m, `- Released: ${release.released}`)
        .replace(/Manifest digest:\s*`?pending`?/, `Manifest digest: \`${release.digest}\``)
        .replace(
            /\[Matching source\]\(([^)]*\/tree\/)(?:pending|[0-9a-f]{40})\)/,
            `[Matching source]($1${release.source})`
        )
        .replace(
            /\[Publication and native acceptance\]\((?:pending|[^)]*)\)/,
            `[Publication and native acceptance](${release.run})`
        )
        .replace(/`@postdot\/cli`\s+`[^`]+`/, `\`@postdot/cli\` \`${release.cli}\``)
        .replace(
            /`@postdot\/n8n-nodes-postdot`\s+`[^`]+`/,
            `\`@postdot/n8n-nodes-postdot\` \`${release.n8n}\``
        )
    if (!filled.includes(release.digest)) {
        throw new Error(
            `${RELEASES_FILE}: ${release.version} needs a "Manifest digest: \`pending\`" line`
        )
    }
    return content.replace(section.body, filled)
}
