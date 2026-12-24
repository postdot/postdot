/**
 * The designs of the demo project, for the product pictures and the demo: one poster in the
 * making and two templates. They are composed through the public API, as an agent would.
 */
import type { DesignChange } from '../packages/image-model/src/index'

/** The mark of the fictional magazine: three lines of tide under a sun. */
const FIELD_NOTES_MARK = (ink: string) =>
    `<svg viewBox="0 0 64 64" fill="none" stroke="${ink}" stroke-width="4" stroke-linecap="round"><circle cx="32" cy="17" r="9" fill="${ink}" stroke="none"/><path d="M6 37c7-6 11-6 17 0s11 6 18 0 11-6 17 0"/><path d="M6 49c7-6 11-6 17 0s11 6 18 0 11-6 17 0"/><path d="M14 60c5-4 8-4 13 0"/></svg>`

export interface DemoDesign {
    readonly name: string
    readonly isTemplate: boolean
    readonly changes: readonly DesignChange[]
}

export const posterName = 'Tide tables, read slowly'

/** `photo` is the asset of a photograph of the project, 1800 by 1200. */
export function demoDesigns(photo: string): readonly DemoDesign[] {
    return [
        {
            name: 'Quote of the week',
            isTemplate: true,
            changes: [
                { do: 'page', width: 1080, height: 1080, color: '#f1ece2' },
                {
                    do: 'add',
                    layer: {
                        kind: 'shape',
                        shape: 'rect',
                        x: 0,
                        y: 0,
                        width: 1080,
                        height: 24,
                        fill: '#c2552d',
                    },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'text',
                        text: '“',
                        typeface: 'lora',
                        fontSize: 320,
                        weight: 700,
                        color: '#c2552d',
                        x: 84,
                        y: 60,
                    },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'text',
                        text: 'The gauge does not care what we hoped the water would do.',
                        typeface: 'lora',
                        fontSize: 84,
                        weight: 500,
                        lineHeight: 1.2,
                        color: '#1f2a2e',
                        x: 90,
                        y: 330,
                        width: 900,
                    },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'text',
                        text: 'Keeper’s log, 14 March',
                        typeface: 'grotesk',
                        fontSize: 34,
                        weight: 500,
                        color: '#6d6a60',
                        x: 90,
                        y: 930,
                    },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'vector',
                        svg: FIELD_NOTES_MARK('#1f2a2e'),
                        x: 900,
                        y: 890,
                        width: 96,
                        height: 96,
                    },
                },
            ],
        },
        {
            name: 'Reading evening',
            isTemplate: true,
            changes: [
                { do: 'page', width: 1080, height: 1350, color: '#12343b' },
                {
                    do: 'add',
                    layer: {
                        kind: 'shape',
                        shape: 'ellipse',
                        x: 250,
                        y: 150,
                        width: 580,
                        height: 580,
                        fill: '#e8a14c',
                    },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'shape',
                        shape: 'rect',
                        x: 0,
                        y: 560,
                        width: 1080,
                        height: 790,
                        fill: '#0b2429',
                    },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'text',
                        text: 'Reading\nevening',
                        typeface: 'lora',
                        fontSize: 190,
                        weight: 600,
                        lineHeight: 1,
                        color: '#f7f1e3',
                        align: 'center',
                        y: 640,
                    },
                    place: { x: 'center' },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'text',
                        text: 'Thursday 15 March, 19:00',
                        typeface: 'grotesk',
                        fontSize: 46,
                        weight: 500,
                        color: '#e8a14c',
                    },
                    place: { x: 'center', y: 'bottom', margin: 130 },
                },
            ],
        },
        {
            name: posterName,
            isTemplate: false,
            changes: [
                { do: 'page', width: 1080, height: 1350, color: '#0d1f29' },
                {
                    do: 'add',
                    layer: {
                        kind: 'image',
                        assetId: photo,
                        x: -472,
                        y: 0,
                        width: 2025,
                        height: 1350,
                    },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'shape',
                        shape: 'rect',
                        x: 0,
                        y: 0,
                        width: 1080,
                        height: 1350,
                        fill: '#0d1f29',
                        opacity: 0.32,
                    },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'vector',
                        svg: FIELD_NOTES_MARK('#ffffff'),
                        x: 80,
                        y: 80,
                        width: 112,
                        height: 112,
                    },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'text',
                        text: 'Tide tables,\nread slowly',
                        typeface: 'lora',
                        fontSize: 168,
                        weight: 600,
                        lineHeight: 1.04,
                        color: '#ffffff',
                        x: 76,
                        y: 800,
                    },
                },
                {
                    do: 'add',
                    layer: {
                        kind: 'text',
                        text: 'A long read on forty years of one gauge',
                        typeface: 'grotesk',
                        fontSize: 42,
                        weight: 500,
                        color: '#ffffff',
                        x: 82,
                        y: 1190,
                    },
                },
            ],
        },
    ]
}

/**
 * Draws the designs for the public site, whole and the poster layer by layer:
 *
 *     bun scripts/product-designs.ts
 */
async function draw() {
    const { applyChanges, createBlankDocument, placeLayers } =
        await import('../packages/image-model/src/index')
    const { createDesignRenderer } = await import('../packages/design-renderer/src/client')
    const root = new URL('..', import.meta.url).pathname
    const renderer = createDesignRenderer({
        command: [process.execPath, `${root}packages/design-renderer/src/process.ts`],
    })
    const photo = await Bun.file(`${root}apps/docs/public/photos/bay.webp`).bytes()
    const out = `${root}apps/docs/public/product/`
    const save = async (document: unknown, file: string) => {
        const { bytes } = await renderer.render({
            document: JSON.stringify(document),
            images: [['photo', photo]],
            format: 'webp',
            edge: 1000,
        })
        await Bun.write(`${out}${file}.webp`, bytes)
        console.info(file, bytes.byteLength)
    }
    try {
        for (const { name, changes } of demoDesigns('photo')) {
            const next = applyChanges(createBlankDocument(), changes, () => 90)
            const measured = await renderer.measure({ document: JSON.stringify(next.document) })
            const heights = new Map(measured.boxes.map(({ id, height }) => [id, height]))
            const document = placeLayers(
                JSON.parse(measured.document) as typeof next.document,
                next.places,
                layer => heights.get(layer.id) ?? 0
            )
            const file = `design-${name.toLowerCase().replaceAll(/[^a-z]+/g, '-')}`
            await save(document, file)
            if (name !== posterName) continue
            for (const [index, layer] of document.layers.entries())
                await save(
                    { ...document, page: { ...document.page, color: null }, layers: [layer] },
                    `${file}-${index + 1}`
                )
        }
    } finally {
        renderer.stop()
    }
}

if (import.meta.main) await draw()
