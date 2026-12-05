import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

/**
 * CI restores the Turbo cache, so a workspace task whose sources import a repository
 * file outside every workspace must list that file in `globalDependencies`. Otherwise
 * a change to it reuses a cached typecheck or type-aware lint that never saw it. A
 * package may instead name the file in its own task inputs.
 */
const root = resolve(import.meta.dir, '..')
const turbo = JSON.parse(readFileSync(resolve(root, 'turbo.json'), 'utf8')) as {
    globalDependencies?: string[]
}
const globs = (turbo.globalDependencies ?? []).map(pattern => new Bun.Glob(pattern))
const workspaces = ['apps', 'packages']
const sources = Bun.spawnSync(['git', 'ls-files', '-z', '--', ...workspaces], { cwd: root })
    .stdout.toString()
    .split('\0')
    .filter(file => /\.(?:[cm]?ts|tsx)$/.test(file))
const specifier = /(?:\bfrom\s*|\bimport\s*\(\s*)['"](\.\.?\/[^'"]+)['"]/g

function packageInputs(owner: string) {
    const path = resolve(root, owner, 'turbo.json')
    if (!existsSync(path)) return []
    const config = JSON.parse(readFileSync(path, 'utf8')) as {
        tasks?: Record<string, { inputs?: string[] }>
    }
    return Object.values(config.tasks ?? {})
        .flatMap(task => task.inputs ?? [])
        .filter(input => input.startsWith('$TURBO_ROOT$/'))
        .map(input => new Bun.Glob(input.slice('$TURBO_ROOT$/'.length)))
}

function resolveImport(file: string, path: string) {
    const base = resolve(root, dirname(file), path)
    const candidates = ['', '.ts', '.tsx', '.mts', '/index.ts'].map(suffix => base + suffix)
    return relative(root, candidates.find(candidate => existsSync(candidate)) ?? base)
}

describe('Turbo global inputs', () => {
    test('workspace sources only import root files that Turbo hashes globally', () => {
        const unhashed: string[] = []
        for (const file of sources) {
            const owner = file.split('/').slice(0, 2).join('/')
            const hashed = [...globs, ...packageInputs(owner)]
            for (const [, path] of readFileSync(resolve(root, file), 'utf8').matchAll(specifier)) {
                const target = resolveImport(file, path!)
                if (target.startsWith(`${owner}/`)) continue
                if (workspaces.some(directory => target.startsWith(`${directory}/`))) continue
                if (!hashed.some(glob => glob.match(target))) unhashed.push(`${file} -> ${target}`)
            }
        }
        expect(unhashed).toEqual([])
    })
})
