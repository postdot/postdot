// cspell:ignore fonttools instancer fvar
/**
 * Copies the faces of the image editor into the phone app. Skia reads TrueType only, so each
 * WOFF2 file Studio serves is unpacked with `woff2_decompress` (package `woff2`). Its text layout
 * takes no variable weight either: three weights are cut out of each variable face with Python's
 * `fonttools`.
 *
 *   bun run scripts/mobile-editor-fonts.ts
 */
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

import { FONTS } from '../packages/image-model/src/fonts'

const ROOT = resolve(import.meta.dir, '..')
const OUT = join(ROOT, 'apps/mobile/assets/fonts/editor')
const MAP = join(ROOT, 'apps/mobile/src/components/image-editor/font-files.ts')
const VARIABLE = join(ROOT, 'apps/web/node_modules/@fontsource-variable')
const STATIC = join(ROOT, 'apps/web/node_modules/@fontsource')
const SUBSETS: readonly string[] = ['latin', 'latin-ext', 'arabic']

/** Editor ids whose package has another name. */
const PACKAGES: Record<string, string> = {
    bricolage: 'bricolage-grotesque',
    playfair: 'playfair-display',
    'dm-serif': 'dm-serif-display',
    abril: 'abril-fatface',
    bebas: 'bebas-neue',
    dancing: 'dancing-script',
    marker: 'permanent-marker',
    jetbrains: 'jetbrains-mono',
    reem: 'reem-kufi',
}
/** Faces the app already ships, and those of the phone itself. */
const OWN: Record<string, readonly string[]> = {
    grotesk: ['400', '500', '600', '700'].map(weight => `../host-grotesk-${weight}.ttf`),
    arabic: ['400', '500', '600', '700'].map(weight => `../noto-sans-arabic-${weight}.ttf`),
    persian: ['400', '500', '600', '700'].map(weight => `../vazirmatn-${weight}.ttf`),
    system: [],
    serif: [],
    mono: [],
}

function unpack(source: string): string {
    const name = basename(source, '.woff2')
    const work = join(tmpdir(), `${process.pid}-${name}.woff2`)
    copyFileSync(source, work)
    const { success } = Bun.spawnSync(['woff2_decompress', work], { stdout: 'ignore' })
    if (!success) throw new Error(`Could not unpack ${source}`)
    copyFileSync(work.replace(/woff2$/, 'ttf'), join(OUT, `${name}.ttf`))
    rmSync(work)
    rmSync(work.replace(/woff2$/, 'ttf'))
    return `${name}.ttf`
}

const CUT = `
import sys
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
source, target, weight = sys.argv[1:]
font = TTFont(source)
axes = {axis.axisTag: axis.defaultValue for axis in font['fvar'].axes}
axes['wght'] = float(weight)
instancer.instantiateVariableFont(font, axes).save(target)
`

/** The weights the phone has of a variable face: regular, bold and the heaviest. */
function cutWeights(weights: readonly number[]): number[] {
    const heaviest = Math.min(900, weights.at(-1)!)
    return [...new Set([400, Math.min(700, heaviest), heaviest])]
}

function cut(file: string, weights: readonly number[]): string[] {
    const source = join(OUT, file)
    const names = cutWeights(weights).map(weight => {
        const name = file.replace('-wght-', `-${weight}-`)
        const { success, stderr } = Bun.spawnSync([
            'python3',
            '-c',
            CUT,
            source,
            join(OUT, name),
            String(weight),
        ])
        if (!success) throw new Error(`${file} at ${weight}: ${stderr.toString()}`)
        return name
    })
    rmSync(source)
    return names
}

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

const licenses: string[] = []
const phoneWeights: string[] = []
const lines = FONTS.map(({ id, weights }) => {
    let files = OWN[id]
    if (id === 'poster') {
        const fonts = join(ROOT, 'packages/ui/src/assets/fonts')
        files = ['anton-latin', 'anton-latin-ext'].map(name => unpack(join(fonts, `${name}.woff2`)))
        licenses.push(readFileSync(join(fonts, 'anton-OFL.txt'), 'utf8').trim())
    }
    if (files === undefined) {
        const name = PACKAGES[id] ?? id
        const variable = existsSync(join(VARIABLE, name))
        const folder = join(variable ? VARIABLE : STATIC, name)
        const wanted = SUBSETS.flatMap(subset =>
            variable
                ? [`${name}-${subset}-wght-normal.woff2`]
                : weights.map(weight => `${name}-${subset}-${weight}-normal.woff2`)
        )
        const present = new Set(readdirSync(join(folder, 'files')))
        files = wanted
            .filter(file => present.has(file))
            .map(file => unpack(join(folder, 'files', file)))
            .flatMap(file => (variable ? cut(file, weights) : [file]))
        if (files.length === 0) throw new Error(`No file for ${id}`)
        licenses.push(readFileSync(join(folder, 'LICENSE'), 'utf8').trim())
    }
    const own = OWN[id]
    const has =
        own !== undefined
            ? own.length > 0
                ? [400, 500, 600, 700]
                : [400, 700]
            : id === 'poster' || !existsSync(join(VARIABLE, PACKAGES[id] ?? id))
              ? weights
              : cutWeights(weights)
    phoneWeights.push(`    ${JSON.stringify(id)}: [${has.join(', ')}],`)
    const inSubset = (subset: string) =>
        files.filter(
            file =>
                ([...SUBSETS]
                    .reverse()
                    .find(
                        name =>
                            file.includes(`-${name}`) &&
                            !(name === 'latin' && file.includes('-latin-ext'))
                    ) ?? 'latin') === subset
        )
    const list = (names: readonly string[]) =>
        `[${names.map(file => `require('../../../assets/fonts/editor/${file}')`).join(', ')}]`
    // One family per subset: a family picks one file for a weight, and a missing letter is then
    // looked up in the next family.
    const subsets = SUBSETS.map(subset =>
        list(
            id === 'arabic' || id === 'persian'
                ? subset === 'latin'
                    ? files
                    : []
                : inSubset(subset)
        )
    )
    return `    ${JSON.stringify(id)}: [${subsets.join(', ')}],`.replaceAll('editor/../', '')
})

writeFileSync(join(OUT, 'LICENSES.txt'), `${licenses.join('\n\n---\n\n')}\n`)
writeFileSync(
    MAP,
    `// Written by scripts/mobile-editor-fonts.ts.

/** The files of each face of the image editor by its id: Latin, more Latin, Arabic. None at all means a face of the phone. */
export const fontFiles: Readonly<Record<string, readonly (readonly number[])[]>> = {
${lines.join('\n')}
}

/** The weights of each face that the phone draws. */
export const faceWeights: Readonly<Record<string, readonly number[]>> = {
${phoneWeights.join('\n')}
}
`
)
Bun.spawnSync(['bun', 'fmt', MAP], { cwd: ROOT })
console.log(`${readdirSync(OUT).length - 1} files.`)
