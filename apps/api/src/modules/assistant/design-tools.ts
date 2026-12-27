import type { AssistantApprovalSnapshot, AssistantBlock } from '@postdot/core'
import { FONTS } from '@postdot/image-model'

import {
    AssistantToolError,
    display,
    encode,
    findOrganizerRecord,
    isRecord,
    newOrganizerTarget,
    ok,
    organizerRecords,
    organizerTarget,
    pinnedOrganizerRecord,
    projectParameter,
    records,
    requiredText,
    resolveProject,
    resolveWriteProject,
    studioProjectPath,
    type AssistantApi,
    type AssistantToolSpec,
    type Json,
    type OrganizerRecord,
    type Project,
} from './tool-support'

/**
 * The image editor's designs for the assistant (SPEC-027). Three tools for every model, and one
 * that returns a picture, offered only to models that read pictures. Layers are described in
 * words and numbers as well, so that a model without eyes can still place them.
 */

export const seeDesignToolName = 'see_design'
/** Tools whose writes need the right to manage the media library. */
export const designWriteToolNames: ReadonlySet<string> = new Set(['edit_design', 'export_design'])

export interface DesignResult {
    readonly text: string
    /** What a shared conversation can check: a result that is text alone is withheld there. */
    readonly data?: Json
    readonly block?: AssistantBlock
    readonly image?: { readonly data: string; readonly mimeType: string }
}

const designParameter = { type: 'string', description: 'A design name or id from read_designs.' }

const changesParameter = {
    type: 'array',
    maxItems: 100,
    items: {
        type: 'object',
        properties: {
            do: {
                type: 'string',
                enum: [
                    'page',
                    'add',
                    'set',
                    'place',
                    'remove',
                    'order',
                    'group',
                    'ungroup',
                    'split',
                ],
            },
            id: { type: 'string' },
            ids: { type: 'array', items: { type: 'string' } },
            layer: { type: 'object' },
            place: { type: 'object' },
            split: { type: 'boolean' },
            name: { type: 'string' },
        },
        required: ['do'],
    },
    description: [
        'Applied in order, all or none.',
        'page: width, height, color.',
        'add: layer, place. set: id, layer with only the fields to change, place. place: id, place.',
        'remove, ungroup, split: ids; split turns vector layers into shapes that can be changed one by one. group: ids, name; groups can hold groups. order: ids, to front, forward, backward or back.',
        'layer.kind is text, image, shape, path, vector or blur. Every layer has name, x, y, width, height (a text finds its own), rotation, opacity, as numbers in page pixels.',
        `text: text, fontSize, typeface (${FONTS.map(({ id }) => id).join(', ')}), weight (100 to 900), italic, align, color, background. image: assetId, radius.`,
        'shape: shape (rect, ellipse, line, arrow), fill, stroke, strokeWidth, radius.',
        'vector: svg. To illustrate, draw one: viewBox, flat #rrggbb fills, a g with an id for each thing, 10 to 40 shapes, no text, script, style, gradient or clipPath; add it with split true.',
        'path: points [{x, y, in, out}] in page pixels, in and out being {x, y} from their point to bend the line; closed, fill, stroke, strokeWidth.',
        'place: {x: left, center or right, y: top, middle or bottom, margin}; prefer it to guessed numbers.',
        'Colors are #rrggbb. The last layer is on top. A new page is 1080 × 1080 and white.',
    ].join(' '),
}

const root = (project: Project) => `/api/projects/${encode(project.id)}/image-designs`

async function listDesigns(api: AssistantApi, project: Project): Promise<OrganizerRecord[]> {
    const body = await ok(api, 'GET', root(project))
    return organizerRecords(body.designs, design => (design.isTemplate === true ? 'template' : ''))
}

const link = (project: Project, id: string) =>
    `${studioProjectPath(project.id)}/media?designId=${encode(id)}`

/** A longer path is a drawing: its numbers would tell a model nothing. */
const MAX_POINTS_READ = 60

/** What a layer says, without what it leaves at rest or what no model needs to read. */
function layerSummary(layer: Json): Json {
    return Object.fromEntries(
        Object.entries(layer).flatMap(([name, value]) => {
            if (value === null || value === false || name === 'autoWidth') return []
            if (value === 0 && name !== 'x' && name !== 'y') return []
            if (value === 1 && name === 'opacity') return []
            if (isRecord(value)) {
                const inner = layerSummary(value)
                return Object.keys(inner).length === 0 ? [] : [[name, inner]]
            }
            if (Array.isArray(value) && value.length === 0) return []
            if (name === 'points' && Array.isArray(value) && value.length > MAX_POINTS_READ)
                return [[name, `(${value.length} points)`]]
            if (name === 'svg') return [[name, `(${String(value).length} characters)`]]
            if (typeof value === 'number') return [[name, Math.round(value * 100) / 100]]
            if (typeof value === 'string' && value.length > 300)
                return [[name, `${value.slice(0, 300)}…`]]
            return [[name, value]]
        })
    )
}

const WEIGHTS: Readonly<Record<string, number>> = { normal: 400, regular: 400, bold: 700 }

/** Nothing would show with one of these at zero: it was filled in, not chosen. */
const NEVER_ZERO = new Set(['width', 'height', 'opacity', 'fontSize', 'lineHeight', 'weight'])

/** Smaller models write numbers as text, a weight as its name, and nothing as ''. */
const numbered = (layer: Json): Json =>
    Object.fromEntries(
        Object.entries(layer).flatMap(([name, value]) => {
            if (value === '' || (Number(value) === 0 && NEVER_ZERO.has(name))) return []
            if (typeof value !== 'string' || name === 'text') return [[name, value]]
            if (value === 'none' || value === 'transparent' || value === 'null')
                return [[name, null]]
            if (name === 'weight' && value in WEIGHTS) return [[name, WEIGHTS[value]]]
            return [[name, /^-?\d+(\.\d+)?$/u.test(value) ? Number(value) : value]]
        })
    )

const parsed = (value: unknown): unknown => {
    if (typeof value !== 'string') return value
    try {
        return JSON.parse(value) as unknown
    } catch {
        return value
    }
}

/** Models put the fields of a change in its layer, and those of a layer one level too deep. */
function inPlace(change: Json, layer: Json): Json {
    if (change.do === 'page') {
        const { layer: _, ...page } = change
        return { ...numbered(layer), ...page }
    }
    const { split, place, ...own } = layer
    const nested = typeof own.kind === 'string' ? own[own.kind] : undefined
    if (isRecord(nested)) delete own[own.kind as string]
    return {
        ...(split === undefined ? {} : { split }),
        ...(place === undefined ? {} : { place }),
        ...change,
        layer: numbered(isRecord(nested) ? { ...nested, ...own } : own),
    }
}

/** The changes as objects, also when a model wrote the list, or each of them, as text. */
function prepareEdit(input: unknown): unknown {
    if (!isRecord(input) || input.changes === undefined) return input
    const list = parsed(input.changes)
    return {
        ...input,
        changes: (Array.isArray(list) ? list : [list]).map(item => {
            const change = parsed(item)
            if (!isRecord(change)) return change
            const layer = parsed(change.layer)
            return isRecord(layer) ? inPlace(change, layer) : change
        }),
    }
}

function changesOf(input: Json): Json[] {
    const prepared = prepareEdit(input) as Json
    const list = prepared.changes ?? []
    if (!Array.isArray(list) || !list.every(isRecord))
        throw new AssistantToolError('changes must be a list of objects.')
    return list
}

/** What a model without eyes would miss: a text with something drawn over it. */
function coveredTexts(layers: readonly Json[]): string[] {
    const side = (layer: Json, name: string) => Number(layer[name] ?? 0)
    const meet = (one: Json, other: Json, start: string, size: string) =>
        side(one, start) < side(other, start) + side(other, size) &&
        side(other, start) < side(one, start) + side(one, size)
    return layers.flatMap((layer, index) => {
        if (layer.kind !== 'text') return []
        const over = layers
            .slice(index + 1)
            .filter(other => meet(layer, other, 'x', 'width') && meet(layer, other, 'y', 'height'))
        return over.length === 0
            ? []
            : [
                  `Check: text ${String(layer.id)} is under ${over.map(({ id }) => String(id)).join(', ')}. Move one, or order the text to front.`,
              ]
    })
}

/** A text longer than the page is cut, which its place and size alone do not say. */
const cutTexts = (layers: readonly Json[], page: unknown): string[] =>
    layers.flatMap(({ id, kind, x, y, width, height }) => {
        if (kind !== 'text' || !isRecord(page)) return []
        const past =
            Number(x) < 0 ||
            Number(y) < 0 ||
            Number(x) + Number(width) > Number(page.width) ||
            Number(y) + Number(height) > Number(page.height)
        return past
            ? [
                  `Check: text ${String(id)} goes past the page. Give it a smaller fontSize, or a width to wrap in.`,
              ]
            : []
    })

/** The words a change writes: the part of it a person can judge without seeing the page. */
const wordsOf = (changes: readonly Json[]) =>
    changes
        .flatMap(({ layer }) => (isRecord(layer) && typeof layer.text === 'string' ? [layer] : []))
        .map(({ text }) => String(text).replace(/\s+/gu, ' ').trim().slice(0, 80))
        .filter(text => text !== '')
        .slice(0, 10)

/** What the person approves for a design tool, or null for a tool that is not one. */
export async function designApprovalSnapshot(
    name: string,
    input: Json,
    api: AssistantApi,
    project: Project
): Promise<Omit<AssistantApprovalSnapshot, 'project'> | null> {
    if (!designWriteToolNames.has(name)) return null
    const words = name === 'edit_design' ? wordsOf(changesOf(input)) : []
    const target =
        name === 'edit_design' && input.design === undefined
            ? newOrganizerTarget(requiredText(input.name, 'a name for the new design'))
            : organizerTarget(
                  findOrganizerRecord(await listDesigns(api, project), input.design, 'design')
              )
    return { targets: [target], ...(words.length > 0 ? { summaryLines: words } : {}) }
}

async function writtenDesign(
    input: Json,
    api: AssistantApi,
    snapshot: AssistantApprovalSnapshot | undefined,
    project: Project
): Promise<OrganizerRecord> {
    const designs = await listDesigns(api, project)
    return snapshot
        ? pinnedOrganizerRecord(snapshot, designs)
        : findOrganizerRecord(designs, input.design, 'design')
}

export const designTools: readonly AssistantToolSpec<DesignResult>[] = [
    {
        name: 'read_designs',
        description:
            'List the editable pictures (designs) and templates of a project, or read the page and layers of one of them.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                design: { ...designParameter, description: 'A design name or id, to read it.' },
            },
            required: ['project'],
            additionalProperties: false,
        },
        approval: false,
        async run(input, api) {
            const project = await resolveProject(api, input.project)
            const designs = await listDesigns(api, project)
            if (input.design === undefined)
                return {
                    text:
                        designs.length === 0
                            ? `No designs in ${project.name} yet.`
                            : designs
                                  .map(
                                      ({ id, name, detail }) =>
                                          `- ${name} (id ${id}${detail === '' ? '' : `, ${detail}`}) | ${link(project, id)}`
                                  )
                                  .join('\n'),
                    data: {
                        projectId: project.id,
                        designs: designs.map(({ id, name, detail }) => ({
                            id,
                            name,
                            template: detail !== '',
                        })),
                    },
                }
            const design = findOrganizerRecord(designs, input.design, 'design')
            const body = await ok(api, 'GET', `${root(project)}/${encode(design.id)}`)
            const document: unknown = JSON.parse(String(body.document))
            const page = isRecord(document) && isRecord(document.page) ? document.page : {}
            const layers = isRecord(document) ? records(document.layers).map(layerSummary) : []
            return {
                text: [
                    `${design.name} (id ${design.id}) | ${link(project, design.id)}`,
                    `page ${JSON.stringify(page)}`,
                    ...layers.map(layer => JSON.stringify(layer)),
                ].join('\n'),
                data: { projectId: project.id, id: design.id, name: design.name, page, layers },
            }
        },
    },
    {
        name: 'edit_design',
        description:
            'Make a picture with text, shapes, logos and library images, or change one. Without design it begins a new one called name, from an empty page or from the design or template given as from. Put every change in one call. undo brings back the version before the last change. The result shows the picture to the person. To post it, use export_design.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                design: designParameter,
                name: { type: 'string', maxLength: 120, description: 'For a new design.' },
                from: {
                    type: 'string',
                    description:
                        'An existing design or template from read_designs to begin from. Leave it out for an empty page.',
                },
                changes: changesParameter,
                undo: { type: 'boolean' },
            },
            required: ['project'],
            additionalProperties: false,
        },
        approval: false,
        write: true,
        prepare: prepareEdit,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const changes = changesOf(input)
            const show = (id: string, name: string) =>
                ({ kind: 'image-design', projectId: project.id, designId: id, name }) as const
            const shown = (body: Json) => {
                const design = isRecord(body.design) ? body.design : body
                const id = requiredText(design.id, 'a design id')
                const name = requiredText(design.name, 'a design name')
                const layers = records(body.layers)
                return {
                    ...display(
                        [
                            `${name} (id ${id}) | ${link(project, id)}`,
                            ...(isRecord(body.page) ? [`page ${JSON.stringify(body.page)}`] : []),
                            ...layers.map(layer => JSON.stringify(layerSummary(layer))),
                            ...coveredTexts(layers),
                            ...cutTexts(layers, body.page),
                        ].join('\n'),
                        show(id, name)
                    ),
                }
            }
            if (input.design === undefined) {
                if (input.undo === true)
                    throw new AssistantToolError('Say which design to bring back.')
                const from =
                    input.from === undefined
                        ? undefined
                        : findOrganizerRecord(await listDesigns(api, project), input.from, 'design')
                return shown(
                    await ok(api, 'POST', `${root(project)}/compose`, {
                        name: requiredText(input.name, 'a name for the new design'),
                        ...(from === undefined ? {} : { from: from.id }),
                        changes,
                    })
                )
            }
            const design = await writtenDesign(input, api, snapshot, project)
            const path = `${root(project)}/${encode(design.id)}`
            if (input.undo === true)
                return shown(await ok(api, 'POST', `${path}/undo`, { revision: design.revision }))
            if (changes.length === 0) throw new AssistantToolError('Give at least one change.')
            return shown(
                await ok(api, 'POST', `${path}/changes`, { changes, revision: design.revision })
            )
        },
    },
    {
        name: seeDesignToolName,
        description:
            'Look at a design. Use it after a change whose result you must judge: overlaps, contrast, cut text. A larger edge costs more; keep it for fine text.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                design: designParameter,
                edge: {
                    type: 'integer',
                    minimum: 256,
                    maximum: 1536,
                    description: 'Longest side in pixels, 512 by default.',
                },
            },
            required: ['project', 'design'],
            additionalProperties: false,
        },
        approval: false,
        async run(input, api) {
            const project = await resolveProject(api, input.project)
            const design = findOrganizerRecord(
                await listDesigns(api, project),
                input.design,
                'design'
            )
            const edge = typeof input.edge === 'number' ? Math.round(input.edge) : 512
            const { image } = await ok(
                api,
                'GET',
                `${root(project)}/${encode(design.id)}/picture?format=jpeg&edge=${edge}`
            )
            if (!isRecord(image)) throw new AssistantToolError('The design could not be drawn.')
            return {
                text: `${design.name}, as it is now.`,
                image: { data: String(image.data), mimeType: String(image.mimeType) },
            }
        },
    },
    {
        name: 'export_design',
        description:
            'Add a design to the media library as a picture, and get the media id to give to create_draft or attach_media. The design stays editable; export it again after a change.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                design: designParameter,
                format: { type: 'string', enum: ['png', 'jpeg'] },
            },
            required: ['project', 'design'],
            additionalProperties: false,
        },
        approval: false,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const design = await writtenDesign(input, api, snapshot, project)
            const body = await ok(api, 'POST', `${root(project)}/${encode(design.id)}/export`, {
                format: input.format === 'jpeg' ? 'jpeg' : 'png',
            })
            const asset = isRecord(body.asset) ? body.asset : {}
            const id = requiredText(asset.id, 'a media id')
            return {
                text: `Exported ${String(asset.originalFilename)} (media id ${id}) | ${studioProjectPath(project.id)}/media?assetId=${encode(id)}`,
                data: { projectId: project.id, mediaId: id, name: String(asset.originalFilename) },
            }
        },
    },
]
