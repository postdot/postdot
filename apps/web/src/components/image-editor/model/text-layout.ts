import type { TextLayer } from '@postdot/image-model'
import { fontCss, setPaintPlatform } from '@postdot/image-paint'

const stacks = new Map<string, string>()

/** The stacks live in `fonts.css`; canvas 2d cannot read var() itself. */
function fontStack(typeface: string): string {
    // Persian swaps the script face, and people can change language with the editor open.
    const key = `${document.documentElement.lang} ${typeface}`
    const known = stacks.get(key)
    if (known !== undefined) return known
    const styles = getComputedStyle(document.documentElement)
    let value = styles.getPropertyValue(`--font-canvas-${typeface}`).trim()
    for (let depth = 0; depth < 3 && value.includes('var('); depth += 1) {
        value = value.replace(/var\((--[a-z\d-]+)\)/gu, (_match, name: string) =>
            styles.getPropertyValue(name).trim()
        )
    }
    if (value === '') return 'sans-serif'
    stacks.set(key, value)
    return value
}

setPaintPlatform({
    createCanvas: (width, height) => {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        return canvas
    },
    createImageData: (pixels, width, height) => new ImageData(pixels, width, height),
    fontStack,
})

export { fitText, fontCss, forgetLayouts, layerHeight, layoutText } from '@postdot/image-paint'

/** Resolves once the face can draw this text, so it is never measured in a fallback. */
export async function loadFont(layer: TextLayer): Promise<void> {
    await document.fonts.load(fontCss(layer), layer.text || 'a').catch(() => [])
}
