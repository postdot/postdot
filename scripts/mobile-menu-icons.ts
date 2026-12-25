/**
 * Draws Solar's glyphs for the native menus of Android, which take Android's own drawings.
 *
 *     bun run scripts/mobile-menu-icons.ts          # write
 *     bun run scripts/mobile-menu-icons.ts --check  # fail when a drawing is out of date
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const MOBILE = resolve(import.meta.dir, '../apps/mobile')
const SOURCE = readFileSync(join(MOBILE, 'src/components/Icon.tsx'), 'utf8')
const TYPES = readFileSync(join(MOBILE, 'src/components/primitives/menu-types.ts'), 'utf8')

/** The names of `MenuIcon`. */
export const menuIcons = (types: string): string[] => {
    const union = /export type MenuIcon =([\s\S]*?)\n\n/.exec(types)?.[1] ?? ''
    return [...union.matchAll(/'(\w+)'/g)].map(match => match[1]!)
}

/** A glyph of `Icon.tsx` as a vector drawable. */
export function drawable(source: string, name: string): string {
    const glyphs = source.slice(source.indexOf('const glyphs: Record<IconName'))
    // Up to the next glyph: a short one is written on a single line.
    const body = new RegExp(`\\n    ${name}: (\\{[\\s\\S]*?)(?=\\n    \\w+: \\{|\\n\\})`).exec(
        glyphs
    )?.[1]
    if (body === undefined) throw new Error(`Icon.tsx has no glyph named ${name}`)
    const circles = [...body.matchAll(/cx: ([\d.]+),\s*cy: ([\d.]+),\s*r: ([\d.]+)/g)].map(
        match => {
            const [x, y, r] = match.slice(1).map(Number) as [number, number, number]
            return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
        }
    )
    const paths = [...body.matchAll(/'(M[^']*)'/g)].map(match => match[1]!)
    if (paths.length + circles.length === 0) throw new Error(`${name} draws nothing`)
    const lines = [...paths, ...circles].map(
        path =>
            `    <path android:strokeColor="@android:color/white" android:strokeWidth="1.5" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="${path}" />`
    )
    return [
        '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">',
        ...lines,
        '</vector>',
        '',
    ].join('\n')
}

if (import.meta.main) {
    const check = process.argv.includes('--check')
    let stale = 0
    for (const name of menuIcons(TYPES)) {
        const path = join(MOBILE, `assets/menu/${name}.xml`)
        const wanted = drawable(SOURCE, name)
        let kept = ''
        try {
            kept = readFileSync(path, 'utf8')
        } catch {
            // Not drawn yet.
        }
        if (kept === wanted) continue
        stale += 1
        if (!check) writeFileSync(path, wanted)
    }
    if (check && stale > 0) {
        console.error(`${stale} menu icons are out of date: bun run scripts/mobile-menu-icons.ts`)
        process.exit(1)
    }
    console.log(`${stale} menu icons written.`)
}
