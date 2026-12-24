/**
 * Builds the renderer as a folder that needs nothing else but Bun: the program, the drawing
 * library of this platform, and the fonts.
 *
 *     bun run --cwd packages/design-renderer build
 */
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

import { collectFonts } from '../src/fonts'

const here = resolve(import.meta.dir, '..')
const out = join(here, 'dist')
rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'fonts'), { recursive: true })

const result = await Bun.build({
    entrypoints: [join(here, 'src/process.ts')],
    outdir: out,
    target: 'bun',
    minify: true,
})
if (!result.success) {
    for (const log of result.logs) console.error(log)
    process.exit(1)
}

const { faces, stacks } = collectFonts(resolve(here, '../..'))
for (const { file } of faces) copyFileSync(file, join(out, 'fonts', basename(file)))
writeFileSync(
    join(out, 'fonts/fonts.json'),
    JSON.stringify({ faces: faces.map(face => ({ ...face, file: basename(face.file) })), stacks })
)
console.info(`[design-renderer] built with ${faces.length} faces in ${out}`)
