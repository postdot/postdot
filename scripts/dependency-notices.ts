/**
 * Collects the notice files of installed production dependencies into
 * `licenses/JavaScript-dependencies.LICENSE` and prints the counts and hash that
 * `licenses/README.md` and `THIRD_PARTY_NOTICES.md` quote.
 *
 *   bun run notices            # rewrite the file
 *   bun run notices --check    # exit 1 when the file is out of date
 *   bun run notices --mobile   # rewrite licenses/JavaScript-mobile-dependencies.LICENSE
 *
 * The closure starts at the shipped server workspaces' `dependencies`, then walks
 * installed `dependencies` and `optionalDependencies` from the declaring package's
 * real location. Peer-only and development-only edges are excluded. The mobile app
 * is never a server root: its notices are generated separately with `--mobile`, so
 * Expo and React Native stay out of the server closure and the server image.
 * Run it after `bun install`.
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const mobileMode = process.argv.includes('--mobile')
const MOBILE_ROOT = join(ROOT, 'apps/mobile')
const OUTPUT = mobileMode
    ? join(ROOT, 'licenses/JavaScript-mobile-dependencies.LICENSE')
    : join(ROOT, 'licenses/JavaScript-dependencies.LICENSE')
const outputLabel = mobileMode
    ? 'licenses/JavaScript-mobile-dependencies.LICENSE'
    : 'licenses/JavaScript-dependencies.LICENSE'
// cspell:ignore licen
const NOTICE = /^(licen[cs]e|copying)/i

interface Manifest {
    name?: string
    version?: string
    license?: string | { type?: string }
    dependencies?: Record<string, string>
    optionalDependencies?: Record<string, string>
}

const readManifest = (directory: string) =>
    JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Manifest

function installed(name: string, from: string): string | undefined {
    let directory = from
    for (;;) {
        const candidate = join(directory, 'node_modules', name)
        if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate)
        const parent = dirname(directory)
        if (parent === directory) return undefined
        directory = parent
    }
}

const workspaces = (readManifest(ROOT) as { workspaces?: string[] }).workspaces ?? []
const allRoots = workspaces.flatMap(pattern => {
    const base = join(ROOT, pattern.replace(/\/\*$/, ''))
    return readdirSync(base, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && existsSync(join(base, entry.name, 'package.json')))
        .map(entry => join(base, entry.name))
})
const workspaceNames = new Set(allRoots.map(directory => readManifest(directory).name))
const roots = mobileMode
    ? allRoots.filter(directory => directory === MOBILE_ROOT)
    : allRoots.filter(directory => directory !== MOBILE_ROOT)

const packages = new Map<string, string>()
const queue: { name: string; from: string; optional: boolean }[] = roots.flatMap(directory =>
    Object.keys(readManifest(directory).dependencies ?? {}).map(name => ({
        name,
        from: directory,
        optional: false,
    }))
)
while (queue.length > 0) {
    const { name, from, optional } = queue.shift()!
    if (workspaceNames.has(name)) continue
    const directory = installed(name, from)
    if (!directory) {
        if (optional) continue
        throw new Error(`${name} is not installed for ${from}; run bun install`)
    }
    const manifest = readManifest(directory)
    const key = `${manifest.name}@${manifest.version}`
    if (packages.has(key)) continue
    packages.set(key, directory)
    for (const dependency of Object.keys(manifest.dependencies ?? {}))
        queue.push({ name: dependency, from: directory, optional: false })
    for (const dependency of Object.keys(manifest.optionalDependencies ?? {}))
        queue.push({ name: dependency, from: directory, optional: true })
}

const date = new Date().toISOString().slice(0, 10)
let withNotice = 0
const sections: string[] = []
const withoutNotice: string[] = []
for (const key of [...packages.keys()].sort()) {
    const directory = packages.get(key)!
    const files = readdirSync(directory, { withFileTypes: true })
        .filter(entry => entry.isFile() && NOTICE.test(entry.name))
        .map(entry => entry.name)
        .sort()
    if (files.length === 0) {
        withoutNotice.push(key)
        continue
    }
    withNotice++
    const license = readManifest(directory).license
    const declared = typeof license === 'string' ? license : (license?.type ?? 'not declared')
    sections.push(
        [
            '========================================================================',
            key,
            `Declared license: ${declared}`,
            '',
            files
                .map(file => {
                    const text = readFileSync(join(directory, file), 'utf8').trimEnd()
                    return `\n--- ${file} ---\n${text}\n`
                })
                .join('\n'),
        ].join('\n')
    )
}

const header = mobileMode
    ? `Installed production dependency notices for the mobile app, snapshot ${date}.

Separate from the server notices in licenses/JavaScript-dependencies.LICENSE.
Conservative closure of the mobile workspace dependencies and installed optional dependencies.
Individual texts apply only to their respective upstream material.

`
    : `Installed production dependency notices, snapshot ${date}.

Conservative closure of workspace dependencies and installed optional dependencies.
Individual texts apply only to their respective upstream material.
Packages without a shipped notice file are listed in README.md.

`
const content = `${header}\n${sections.join('\n\n\n')}\n`
const hash = createHash('sha256').update(content).digest('hex')
console.log(`${withNotice} of ${packages.size} installed production packages ship notices`)
console.log(`without notices: ${withoutNotice.join(', ') || 'none'}`)
console.log(`sha256: ${hash}`)
if (process.argv.includes('--check')) {
    const current = existsSync(OUTPUT) ? readFileSync(OUTPUT, 'utf8') : ''
    const strip = (text: string) => text.replace(/snapshot \d{4}-\d{2}-\d{2}/, '')
    if (strip(current) !== strip(content)) {
        console.error(
            `${outputLabel} is out of date; run bun run notices${mobileMode ? ' --mobile' : ''}`
        )
        process.exit(1)
    }
} else {
    writeFileSync(OUTPUT, content)
}
