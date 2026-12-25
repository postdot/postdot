/**
 * The still pictures of the last band of the public site (`apps/docs/public/closing/*`), drawn by
 * the scene that moves there. Take them again after a change to `logo-scene.ts`:
 *
 *     bun scripts/closing-stills.ts
 *
 * Needs the Chromium of Playwright, `magick` and `avifenc` on the PATH.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { chromium } from '@playwright/test'
import { $ } from 'bun'

const root = resolve(import.meta.dirname, '..')
const out = join(root, 'apps/docs/public/closing')
const work = await mkdtemp(join(tmpdir(), 'closing-'))
const built = await Bun.build({
    entrypoints: [join(root, 'apps/docs/src/components/logo-scene.ts')],
    target: 'browser',
    format: 'esm',
})
const code = await built.outputs[0]!.text()
const browser = await chromium.launch()
try {
    await mkdir(out, { recursive: true })
    const page = await browser.newPage()
    for (const [shape, width, height] of [
        ['wide', 1280, 640],
        ['tall', 480, 672],
    ] as const)
        for (const rightToLeft of [false, true]) {
            const url = await page.evaluate(
                async ({ code, width, height, rightToLeft }) => {
                    const address = URL.createObjectURL(
                        new Blob([code], { type: 'text/javascript' })
                    )
                    const { createLogoScene } = await import(address)
                    const canvas = document.createElement('canvas')
                    createLogoScene(canvas, true).draw(width, height, 2, {
                        time: 0,
                        look: [0, 0],
                        eyes: 1,
                        rightToLeft,
                    })
                    return canvas.toDataURL('image/png')
                },
                { code, width, height, rightToLeft }
            )
            const name = `${shape}${rightToLeft ? '-rtl' : ''}`
            const png = join(work, `${name}.png`)
            await Bun.write(png, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))
            await $`magick ${png} -quality 86 ${join(out, `${name}.webp`)}`.quiet()
            await $`avifenc -q 66 -s 4 ${png} ${join(out, `${name}.avif`)}`.quiet()
            console.info(name)
        }
} finally {
    await browser.close()
    await rm(work, { recursive: true, force: true })
}
