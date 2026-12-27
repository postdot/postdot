// cspell:words monstera
/**
 * Asks models to draw illustrations as SVG, cleans them and takes them apart as the image editor
 * does, and draws both so that a person can judge: what the model drew, and what is left of it once
 * it can be edited. It talks to no installation of Postdot.
 *
 *   OPENROUTER_API_KEY=… bun scripts/illustration-trial.ts --out <folder> \
 *     nvidia/nemotron-3.5-super-vl:free [more models] [--only fox,parcel] [--again]
 *
 * --again shows the picture to the model once and asks it to correct it (models that see). Only
 * models that cost nothing are asked. ILLUSTRATION_API replaces the address of the provider.
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { createDesignRenderer } from '../packages/design-renderer/src/client'
import {
    applyChanges,
    cleanSvg,
    createBlankDocument,
    type DesignChange,
    type ImageDocument,
} from '../packages/image-model/src/index'

const { values: flags, positionals: models } = parseArgs({
    allowPositionals: true,
    options: {
        out: { type: 'string' },
        only: { type: 'string' },
        again: { type: 'boolean', default: false },
        'at-once': { type: 'string', default: '4' },
    },
})
const out = flags.out
const key = process.env.OPENROUTER_API_KEY
if (models.length === 0 || out === undefined || key === undefined)
    throw new Error('Usage: OPENROUTER_API_KEY=… illustration-trial.ts --out <folder> <model>…')
const paid = models.find(model => !model.endsWith(':free'))
if (paid !== undefined) throw new Error(`${paid} is not free`)

const briefs = {
    monstera: 'A monstera plant in a clay pot on a small wooden stool, on a plain warm background.',
    parcel: 'An open cardboard parcel with nothing in it, for a page that has no content yet.',
    fox: 'A fox sitting at a café table, reading a newspaper, seen from the front.',
    espresso:
        'An espresso machine filling a cup, with a little steam, for the post of a coffee shop.',
    bicycle: 'A city bicycle with a basket of oranges, seen from the side.',
    meeting: 'Three people around a table with laptops, seen from above, in a team at work.',
}

const RULES = `You draw flat vector illustrations as SVG, like a good editorial illustrator.
Answer with one SVG and nothing else. It starts with <svg viewBox="0 0 800 800"> and:
- fills the whole view, its subject large and centred, on a background rectangle
- has 15 to 50 shapes: path, rect, circle, ellipse, polygon, line. Smooth curves where things are round
- uses 5 or 6 colors that go together, written #rrggbb, with a lighter and a darker tone of the main
  ones for light and shade
- puts each thing in a <g> with an id that names it, what is behind first
- has no text, gradient, filter, clipPath, mask, style, script, animation or picture
First work out where each thing stands and its size, so that parts touch where they should.`

interface Message {
    readonly role: 'system' | 'user' | 'assistant'
    readonly content: unknown
}

const address = process.env.ILLUSTRATION_API ?? 'https://openrouter.ai/api/v1'

async function ask(model: string, messages: readonly Message[]): Promise<string> {
    for (let attempt = 0; ; attempt += 1) {
        const response = await fetch(`${address}/chat/completions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
            body: JSON.stringify({ model, messages, max_tokens: 32_000 }),
            signal: AbortSignal.timeout(300_000),
        })
        const body = (await response.json().catch(() => null)) as {
            readonly choices?: readonly { readonly message?: { readonly content?: string } }[]
            readonly error?: { readonly message?: string }
        } | null
        const text = body?.choices?.[0]?.message?.content
        if (text) return text
        const why = `${response.status} ${body?.error?.message ?? 'no answer'}`
        // Free models are often busy. A quota that is used up stays so until the next day.
        // One that thought for minutes and said nothing would do so again.
        if (attempt === 3 || response.ok || /per-day/u.test(why)) throw new Error(why)
        await Bun.sleep(8_000 * 2 ** attempt)
    }
}

const svgIn = (answer: string) => /<svg[\s>][\s\S]*<\/svg>/iu.exec(answer)?.[0] ?? null

const root = new URL('..', import.meta.url).pathname
const renderer = createDesignRenderer({
    command: [process.execPath, `${root}packages/design-renderer/src/process.ts`],
})
const picture = async (document: ImageDocument) =>
    (await renderer.render({ document: JSON.stringify(document), images: [], format: 'png' })).bytes

const page = createBlankDocument()
const placed = (svg: string, split: boolean) =>
    applyChanges(
        page,
        [
            {
                do: 'add',
                layer: { kind: 'vector', svg, width: page.page.width, height: page.page.height },
                place: { x: 'center', y: 'middle' },
                split,
            } satisfies DesignChange,
        ],
        layer => ('height' in layer ? layer.height : 0)
    ).document

interface Result {
    readonly model: string
    readonly brief: string
    readonly seconds: number
    readonly problem?: string
    readonly layers?: number
    /** How many of them stayed small drawings, which can be moved but not recolored. */
    readonly kept?: number
}

async function draw(model: string, brief: keyof typeof briefs): Promise<Result> {
    const name = `${brief}--${model.replace(/[^\w.-]+/gu, '-')}`
    const start = performance.now()
    const seconds = () => Math.round((performance.now() - start) / 1000)
    try {
        const messages: Message[] = [
            { role: 'system', content: RULES },
            { role: 'user', content: briefs[brief] },
        ]
        let answer = await ask(model, messages)
        let svg = svgIn(answer)
        await Bun.write(join(out!, `${name}.txt`), answer)
        if (svg === null) return { model, brief, seconds: seconds(), problem: 'no SVG' }
        if (cleanSvg(svg) === null)
            return { model, brief, seconds: seconds(), problem: 'not readable' }
        if (flags.again) {
            await Bun.write(join(out!, `${name}-first.png`), await picture(placed(svg, false)))
            const seen = Buffer.from(await picture(placed(svg, false))).toString('base64')
            messages.push(
                { role: 'assistant', content: svg },
                {
                    role: 'user',
                    content: [
                        {
                            type: 'text',
                            text: 'This is how it looks. Correct what is wrong: parts that do not touch, wrong proportions, things that cannot be recognized, empty areas. Answer with the whole SVG again.',
                        },
                        { type: 'image_url', image_url: { url: `data:image/png;base64,${seen}` } },
                    ],
                }
            )
            answer = await ask(model, messages)
            const second = svgIn(answer)
            await Bun.write(join(out!, `${name}-again.txt`), answer)
            if (second !== null && cleanSvg(second) !== null) svg = second
        }
        const apart = placed(svg, true)
        await Promise.all([
            Bun.write(join(out!, `${name}.svg`), svg),
            Bun.write(join(out!, `${name}.png`), await picture(placed(svg, false))),
            Bun.write(join(out!, `${name}-layers.png`), await picture(apart)),
            Bun.write(join(out!, `${name}.json`), JSON.stringify(apart)),
        ])
        return {
            model,
            brief,
            seconds: seconds(),
            layers: apart.layers.length,
            kept: apart.layers.filter(({ kind }) => kind === 'vector').length,
        }
    } catch (error) {
        return { model, brief, seconds: seconds(), problem: String(error) }
    }
}

await mkdir(out, { recursive: true })
const only = flags.only?.split(',')
const names = (Object.keys(briefs) as (keyof typeof briefs)[]).filter(
    name => only?.includes(name) ?? true
)
const jobs = names.flatMap(brief => models.map(model => ({ model, brief })))
const results: Result[] = []
await Promise.all(
    Array.from({ length: Math.max(1, Number(flags['at-once'])) }, async () => {
        for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) {
            const result = await draw(job.model, job.brief)
            results.push(result)
            console.info(JSON.stringify(result))
        }
    })
)
renderer.stop()
await Bun.write(join(out, 'results.json'), JSON.stringify(results, null, 4))
