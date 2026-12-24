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

/** A ring and an arrow drawn by hand, as points `x, y, press` of a brush. */
function ring(x: number, y: number, rx: number, ry: number) {
    return Array.from({ length: 44 }, (_, at) => {
        const turn = -2.2 + (at / 43) * 6.9
        const drift = 1 + at / 420
        return [
            x + Math.cos(turn) * rx * drift,
            y + Math.sin(turn) * ry * drift,
            0.45 + 0.5 * Math.sin((at / 43) * Math.PI),
        ]
    }).flat()
}

const photoSizes = {
    bay: [1800, 1200],
    boats: [900, 589],
    lighthouse: [1920, 1080],
    'low-tide': [960, 640],
    wake: [720, 608],
} as const
type Photo = keyof typeof photoSizes

/** A photograph that covers a box, `x` and `y` being the share of it kept in the middle. */
function covering(
    photo: Photo,
    box: { x: number; y: number; width: number; height: number },
    middle = { x: 0.5, y: 0.5 },
    zoom = 1
) {
    const [width, height] = photoSizes[photo]
    const scale = Math.max(box.width / width, box.height / height) * zoom
    const share = { width: box.width / scale / width, height: box.height / scale / height }
    const keep = (at: number, part: number) => Math.min(1 - part / 2, Math.max(part / 2, at))
    return {
        kind: 'image' as const,
        assetId: photo,
        ...box,
        crop: {
            x: keep(middle.x, share.width),
            y: keep(middle.y, share.height),
            ...share,
            angle: 0,
            flip: false,
        },
    }
}

/** What the editor can do, each shown by a picture it made. */
function featureDesigns(filters: Readonly<Record<string, object>>): Record<string, DesignChange[]> {
    const add = (layer: Extract<DesignChange, { do: 'add' }>['layer']): DesignChange => ({
        do: 'add',
        layer,
    })
    const word = (text: string, typeface: string, fontSize: number, more: object) =>
        add({ kind: 'text', text, typeface, fontSize, color: '#1f2a2e', ...more })
    const announcement = (width: number, height: number, size: number): DesignChange[] => [
        { do: 'page', width, height, color: '#0d1f29' },
        add(covering('lighthouse', { x: 0, y: 0, width, height }, { x: 0.53, y: 0.5 })),
        word('Night\nwatch', 'lora', size, {
            color: '#ffffff',
            weight: 600,
            lineHeight: 1,
            x: size * 0.45,
            y: height - size * 2.5,
        }),
    ]
    const strips = ['none', 'vivid', 'golden', 'faded', 'mono', 'noir']
    const wide = 1500 / strips.length
    return {
        filters: [
            { do: 'page', width: 1500, height: 900, color: '#ffffff' },
            ...strips.map((name, at) => {
                const whole = covering('boats', { x: 0, y: 0, width: 1500, height: 900 })
                const part = whole.crop.width / strips.length
                return add({
                    ...whole,
                    x: at * wide,
                    width: wide,
                    crop: {
                        ...whole.crop,
                        x: whole.crop.x - whole.crop.width / 2 + part * (at + 0.5),
                        width: part,
                    },
                    adjustments: filters[name],
                })
            }),
        ],
        fonts: [
            { do: 'page', width: 1080, height: 900, color: '#f1c9a5' },
            word('Tide', 'poster', 300, { x: 70, y: 40, weight: 400, color: '#7a2416' }),
            word('slowly', 'pacifico', 150, { x: 600, y: 110, weight: 400 }),
            word('Low water', 'playfair', 150, { x: 70, y: 395, weight: 500, italic: true }),
            word('بحر', 'reem', 230, { x: 720, y: 520, weight: 600, color: '#7a2416' }),
            word('06:42', 'jetbrains', 150, { x: 70, y: 645, weight: 300 }),
        ],
        drawing: [
            { do: 'page', width: 960, height: 960, color: '#1b2f45' },
            add(covering('wake', { x: 0, y: 0, width: 960, height: 960 }, { x: 0.36, y: 0.5 })),
            add({
                kind: 'drawing',
                strokes: [
                    { tool: 'brush', color: '#ffd23f', size: 22, points: ring(435, 372, 118, 100) },
                    {
                        tool: 'brush',
                        color: '#ffd23f',
                        size: 22,
                        points: Array.from({ length: 24 }, (_, at) => {
                            const t = at / 23
                            return [
                                850 - 265 * t,
                                120 + 210 * t - 70 * Math.sin(t * Math.PI),
                                0.5 + 0.4 * t,
                            ]
                        }).flat(),
                    },
                    {
                        tool: 'brush',
                        color: '#ffd23f',
                        size: 22,
                        points: [
                            598, 258, 0.6, 590, 296, 0.9, 584, 332, 1, 622, 330, 0.8, 664, 322, 0.5,
                        ],
                    },
                ],
            }),
        ],
        effects: [
            { do: 'page', width: 1080, height: 900, color: '#dfe5df' },
            ...(
                [
                    ['low-tide', 70, 210, 480, 560, -8, 0.7],
                    ['bay', 540, 90, 480, 560, 7, 0.45],
                    ['boats', 330, 270, 480, 560, -2, 0.62],
                ] as const
            ).flatMap(([photo, x, y, width, height, rotation, at]) => [
                add({
                    kind: 'shape',
                    shape: 'rect',
                    x,
                    y,
                    width,
                    height,
                    rotation,
                    fill: '#fffdf8',
                    shadow: { color: '#1f2a2e66', x: 0, y: 18, blur: 44 },
                }),
                add({
                    ...covering(
                        photo,
                        { x: x + 26, y: y + 26, width: width - 52, height: height - 52 },
                        { x: at, y: 0.5 }
                    ),
                    rotation,
                    grain: 45,
                }),
            ]),
        ],
        square: announcement(1080, 1080, 190),
        story: announcement(1080, 1920, 230),
        wide: announcement(1920, 1080, 190),
    }
}

/**
 * Draws the designs for the public site, whole and the poster layer by layer:
 *
 *     bun scripts/product-designs.ts
 */
async function draw() {
    const { applyChanges, createBlankDocument, FILTERS, placeLayers } =
        await import('../packages/image-model/src/index')
    const { createDesignRenderer } = await import('../packages/design-renderer/src/client')
    const root = new URL('..', import.meta.url).pathname
    const renderer = createDesignRenderer({
        command: [process.execPath, `${root}packages/design-renderer/src/process.ts`],
    })
    const file = (name: string) => Bun.file(`${root}apps/docs/public/photos/${name}.webp`).bytes()
    const photo = await file('bay')
    const photos = await Promise.all(
        Object.keys(photoSizes).map(async name => [name, await file(name)] as const)
    )
    const out = `${root}apps/docs/public/product/`
    const save = async (document: unknown, file: string) => {
        const { bytes } = await renderer.render({
            document: JSON.stringify(document),
            images: [['photo', photo], ...photos],
            format: 'webp',
            edge: 1000,
        })
        await Bun.write(`${out}${file}.webp`, bytes)
        console.info(file, bytes.byteLength)
    }
    try {
        for (const [name, changes] of Object.entries(featureDesigns(FILTERS)))
            await save(
                applyChanges(createBlankDocument(), changes, () => 90).document,
                `feature-${name}`
            )
        const evening = demoDesigns('photo').find(({ name }) => name === 'Reading evening')!
        const green = applyChanges(
            createBlankDocument(),
            JSON.parse(
                JSON.stringify(evening.changes)
                    .replace('#12343b', '#1d4d36')
                    .replace('#0b2429', '#12341f')
                    .replace('Thursday 15 March', 'Friday 23 March')
            ),
            () => 90
        )
        const texts = await renderer.measure({ document: JSON.stringify(green.document) })
        const tall = new Map(texts.boxes.map(({ id, height }) => [id, height]))
        await save(
            placeLayers(
                JSON.parse(texts.document) as typeof green.document,
                green.places,
                layer => tall.get(layer.id) ?? 0
            ),
            'feature-evening-green'
        )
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
