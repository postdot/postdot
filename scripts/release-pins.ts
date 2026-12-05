/**
 * After "Publish container release" succeeded, points every pin at the new release in one
 * commit on the release branch, so no separate pins pull request is needed:
 *
 *   bun run release:pins --version 0.1.0-alpha.16 --digest sha256:<64 hex> \
 *     --source <40 hex> --run https://github.com/postdot/postdot/actions/runs/<id>
 *
 * It fills the pending `releases.mdx` section of that version, then rewrites the pins.
 * The release date is today in UTC; pass `--released YYYY-MM-DD` for another day.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import {
    completeReleaseSection,
    findPackagePinMismatches,
    findPinMismatches,
    formatReleaseDate,
    latestPublishedRelease,
    PACKAGE_PINS,
    PIN_RULES,
    readPackageVersions,
    RELEASES_FILE,
    replacePin,
    resolveRuleFiles,
} from './release/pins'

const ROOT = resolve(import.meta.dir, '..')
const { values } = parseArgs({
    options: {
        version: { type: 'string' },
        digest: { type: 'string' },
        source: { type: 'string' },
        run: { type: 'string' },
        released: { type: 'string' },
    },
})

function required(name: keyof typeof values, pattern: RegExp): string {
    const value = values[name]?.trim()
    if (!value || !pattern.test(value)) {
        console.error(`--${name} is required and must match ${pattern}`)
        process.exit(2)
    }
    return value
}

const version = required('version', /^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/)
const digest = required('digest', /^sha256:[0-9a-f]{64}$/)
const source = required('source', /^[0-9a-f]{40}$/)
const run = required('run', /^https:\/\/github\.com\/postdot\/postdot\/actions\/runs\/\d+$/)
if (values.released !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(values.released)) {
    console.error('--released must be a date written YYYY-MM-DD')
    process.exit(2)
}
const released = formatReleaseDate(
    values.released ? new Date(`${values.released}T00:00:00Z`) : new Date()
)

const read = (file: string) => {
    const path = resolve(ROOT, file)
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}
const packageVersion = (file: string) =>
    (JSON.parse(read(file) ?? '{}') as { version?: string }).version ?? ''
const cli = packageVersion('integrations/cli/package.json')
const n8n = packageVersion('integrations/n8n/package.json')

const releases = completeReleaseSection(read(RELEASES_FILE) ?? '', {
    version,
    digest,
    source,
    run,
    cli,
    n8n,
    released,
})
writeFileSync(resolve(ROOT, RELEASES_FILE), releases)
const latest = latestPublishedRelease(releases)
if (latest.version !== version) {
    console.error(`${RELEASES_FILE}: ${version} must be the newest section`)
    process.exit(1)
}

const changed = new Set<string>()
for (const rule of PIN_RULES) {
    for (const file of resolveRuleFiles(rule.file, ROOT)) {
        const content = read(file)
        if (content === undefined) continue
        const updated = replacePin(content, rule.pattern, latest[rule.kind])
        if (updated !== content) {
            writeFileSync(resolve(ROOT, file), updated)
            changed.add(file)
        }
    }
}

// The packages publish when this pull request merges, so the guides name the manifests.
const packages = readPackageVersions(read)
for (const rule of PACKAGE_PINS) {
    const packageVersion = packages[rule.name]
    if (packageVersion === undefined) continue
    for (const file of resolveRuleFiles(rule.file, ROOT)) {
        const content = read(file)
        if (content === undefined) continue
        const updated = replacePin(content, rule.pattern, packageVersion)
        if (updated !== content) {
            writeFileSync(resolve(ROOT, file), updated)
            changed.add(file)
        }
    }
}

const mismatches = [
    ...findPinMismatches(latest, read, file => resolveRuleFiles(file, ROOT)),
    ...findPackagePinMismatches(packages, read, file => resolveRuleFiles(file, ROOT)),
]
console.log(`Pinned ${version} (${digest}) in ${changed.size} files:`)
for (const file of [...changed].sort()) console.log(`  ${file}`)
if (mismatches.length > 0) {
    console.error(`\nPins that still differ:\n  ${mismatches.join('\n  ')}`)
    process.exit(1)
}
console.log('\nReview the diff, run "bun test scripts/release-pins.test.ts" and commit.')
