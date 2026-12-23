/**
 * Gives the phone app the words of Studio.
 *
 * The app calls `say('key', params)` with a key of `apps/web/messages`. This script copies the
 * messages it calls, in the 21 languages, into `apps/mobile/src/lib/studio-messages/`, so both
 * clients read the same and the app carries nothing it does not show.
 *
 *     bun run scripts/mobile-messages.ts          # write
 *     bun run scripts/mobile-messages.ts --check  # fail when the copies are out of date
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const CATALOGS = join(ROOT, 'apps/web/messages')
const SOURCES = join(ROOT, 'apps/mobile/src')
const OUTPUT = join(SOURCES, 'lib/studio-messages')

/** A message, or its plural forms and the parameter that chooses between them. */
export type SharedMessage =
    | string
    | { readonly by: string; readonly forms: Readonly<Record<string, string>> }

interface Variant {
    readonly declarations: readonly string[]
    readonly selectors: readonly string[]
    readonly match: Readonly<Record<string, string>>
}

export function convertMessage(key: string, value: string | readonly Variant[]): SharedMessage {
    if (typeof value === 'string') return value
    const variant = value[0]
    if (value.length !== 1 || variant === undefined || variant.selectors.length !== 1)
        throw new Error(`${key}: only one plural per message can be shared with the app`)
    const selector = variant.selectors[0]!
    const plural = variant.declarations
        .map(entry => /^local (\w+) = (\w+): plural$/.exec(entry))
        .find(match => match?.[1] === selector)
    if (!plural) throw new Error(`${key}: ${selector} is not a plural`)
    // `{c}` is Studio's formatted copy of a number; the app formats the number it passes.
    const formatted = new Map(
        variant.declarations.flatMap(entry => {
            const match = /^local (\w+) = (\w+): number\b/.exec(entry)
            return match ? [[match[1]!, match[2]!] as const] : []
        })
    )
    return {
        by: plural[2]!,
        forms: Object.fromEntries(
            Object.entries(variant.match).map(([condition, text]) => [
                condition.slice(condition.indexOf('=') + 1),
                text.replace(/\{(\w+)\}/g, (_, name: string) => `{${formatted.get(name) ?? name}}`),
            ])
        ),
    }
}

/** Every key the app names in `say('…')`, or lists with `studioKey('…')`. */
export function usedKeys(source: string): string[] {
    return [...source.matchAll(/\b(?:say|studioKey)\(\s*'([a-z0-9_]+)'/g)].map(match => match[1]!)
}

function build(): Map<string, string> {
    const keys = new Set<string>()
    for (const file of readdirSync(SOURCES, { recursive: true, encoding: 'utf8' })) {
        if (!/\.tsx?$/.test(file) || file.includes('.test.')) continue
        for (const key of usedKeys(readFileSync(join(SOURCES, file), 'utf8'))) keys.add(key)
    }
    const files = new Map<string, string>()
    for (const file of readdirSync(CATALOGS).filter(name => name.endsWith('.json'))) {
        const catalog = JSON.parse(readFileSync(join(CATALOGS, file), 'utf8')) as Record<
            string,
            string | readonly Variant[]
        >
        const shared = Object.fromEntries(
            [...keys].toSorted().map(key => {
                const value = catalog[key]
                if (value === undefined) throw new Error(`${file}: no message named ${key}`)
                return [key, convertMessage(key, value)]
            })
        )
        files.set(join(OUTPUT, file), `${JSON.stringify(shared, null, 4)}\n`)
    }
    return files
}

if (import.meta.main) {
    const check = process.argv.includes('--check')
    const stale: string[] = []
    for (const [path, content] of build()) {
        let current = ''
        try {
            current = readFileSync(path, 'utf8')
        } catch {
            // A new language has no copy yet.
        }
        if (current === content) continue
        stale.push(path)
        if (!check) writeFileSync(path, content)
    }
    if (check && stale.length > 0) {
        console.error('Run "bun run scripts/mobile-messages.ts": the app copies are out of date.')
        process.exit(1)
    }
    console.info(check ? 'The app copies are up to date.' : `${stale.length} files written.`)
}
