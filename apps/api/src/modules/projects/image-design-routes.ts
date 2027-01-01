import {
    imageDesignDocumentMaxLength,
    imageDesignNameMaxLength,
    imageDesignPreviewMaxLength,
} from '@postdot/core'
import {
    FONTS,
    MAX_LAYERS,
    MAX_PAGE_SIZE,
    MAX_PATH_POINTS,
    type DesignChange,
} from '@postdot/image-model'
import { Type } from 'typebox'

import { payloadTooLarge, readBoundedRequestBytes } from '../../request-body'
import { mediaReferenceSchema, toMediaReferenceResponse } from '../media/routes'
import {
    designFileMaxBytes,
    ImageDesignError,
    previewContentType,
    type ImageDesignService,
} from './image-designs'
import { errorResponse } from './models'
import type { AuthenticatedElysia } from './types'

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const nullableText = Type.Union([Type.String(), Type.Null()])
const name = Type.String({ minLength: 1, maxLength: imageDesignNameMaxLength })
const document = Type.String({ minLength: 2, maxLength: imageDesignDocumentMaxLength })
const preview = Type.Union([
    Type.String({ minLength: 1, maxLength: imageDesignPreviewMaxLength }),
    Type.Null(),
])

const designSchema = Type.Object({
    id,
    projectId: id,
    name,
    isTemplate: Type.Boolean(),
    hasPrevious: Type.Boolean({ description: 'Whether its last change can be undone.' }),
    revision: Type.Integer({ minimum: 1 }),
    createdBy: nullableText,
    updatedBy: nullableText,
    updatedByName: nullableText,
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
})

const errors = {
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
    503: errorResponse,
}
const responseError = (error: ImageDesignError) => ({
    error: { code: error.code, message: error.message },
})

const optional = Type.Optional
const color = (description: string) =>
    optional(Type.Union([Type.String(), Type.Null()], { description }))
const layerIds = Type.Array(Type.String(), { minItems: 1, maxItems: MAX_LAYERS })
const kind = Type.Union([
    Type.Literal('text'),
    Type.Literal('image'),
    Type.Literal('vector'),
    Type.Literal('shape'),
    Type.Literal('blur'),
    Type.Literal('drawing'),
    Type.Literal('path'),
])
const handle = (description: string) =>
    Type.Union([Type.Object({ x: Type.Number(), y: Type.Number() }), Type.Null()], { description })
/** What the changes accept of a layer. The model checks each value and says what is wrong. */
const layerFields = {
    x: optional(Type.Number({ description: 'Left edge, in page pixels.' })),
    y: optional(Type.Number({ description: 'Top edge, in page pixels.' })),
    width: optional(
        Type.Number({
            description: 'A text wraps at its width; without one it stays on its lines.',
        })
    ),
    height: optional(
        Type.Number({ description: 'Not for a text, whose height follows its lines.' })
    ),
    rotation: optional(Type.Number({ description: 'Degrees, clockwise.' })),
    opacity: optional(Type.Number({ description: '0 to 1.' })),
    hidden: optional(Type.Boolean()),
    locked: optional(Type.Boolean()),
    text: optional(Type.String()),
    fontSize: optional(Type.Number()),
    typeface: optional(Type.String({ description: FONTS.map(({ id }) => id).join(', ') })),
    weight: optional(Type.Number({ description: '100 to 900.' })),
    italic: optional(Type.Boolean()),
    align: optional(
        Type.String({ description: 'left, center or right, inside the box of a text.' })
    ),
    lineHeight: optional(Type.Number()),
    color: color('Of a text: #rrggbb or #rrggbbaa.'),
    background: color('Behind a text: a color, or null.'),
    assetId: optional(
        Type.String({
            description: 'The picture of an image layer, from the media library of the project.',
        })
    ),
    svg: optional(
        Type.String({
            description:
                'The source of a vector layer. Scripts, pictures and addresses in it are dropped.',
        })
    ),
    shape: optional(Type.String({ description: 'rect, ellipse, line or arrow.' })),
    fill: color('Of a shape or a path: a color, or null.'),
    stroke: color('Of a shape or a path: a color, or null.'),
    strokeWidth: optional(Type.Number()),
    points: optional(
        Type.Array(
            Type.Object({
                x: Type.Number(),
                y: Type.Number(),
                in: optional(handle('Pulls the line that arrives.')),
                out: optional(handle('Pulls the line that leaves.')),
            }),
            {
                maxItems: MAX_PATH_POINTS,
                description:
                    'Of a path layer, at least two, in page pixels: a line from each to the next. A handle bends it, as in a cubic Bézier curve, and is given from its own point. The box of the path follows them.',
            }
        )
    ),
    closed: optional(
        Type.Boolean({ description: 'Of a path: joins the last point to the first.' })
    ),
    cap: optional(Type.String({ description: 'Ends of a path: round, butt or square.' })),
    join: optional(Type.String({ description: 'Corners of a path: round or miter.' })),
    strokes: optional(
        Type.Array(
            Type.Object({
                tool: Type.String({ description: 'pencil, brush or eraser.' }),
                color: Type.String(),
                size: Type.Number(),
                points: Type.Array(Type.Number(), {
                    description: 'x, y and the share of the size there from 0 to 1, repeated.',
                }),
            }),
            {
                description:
                    'Of a drawing layer, in page pixels: lines drawn by hand. An eraser removes what the strokes before it left.',
            }
        )
    ),
    radius: optional(Type.Number({ description: 'Of the corners.' })),
    effect: optional(
        Type.String({
            description:
                'Of a blur layer: blur or pixels. To hide something private, cover it with a filled shape instead.',
        })
    ),
    amount: optional(Type.Number({ description: 'Strength of a blur layer.' })),
    shadow: optional(
        Type.Union([
            Type.Object({
                color: Type.String(),
                x: Type.Number(),
                y: Type.Number(),
                blur: Type.Number(),
            }),
            Type.Null(),
        ])
    ),
    soften: optional(Type.Number({ description: 'Puts the layer out of focus.' })),
    grain: optional(Type.Number({ description: '0 to 100.' })),
}
const place = Type.Object(
    {
        x: optional(
            Type.Union([Type.Literal('left'), Type.Literal('center'), Type.Literal('right')])
        ),
        y: optional(
            Type.Union([Type.Literal('top'), Type.Literal('middle'), Type.Literal('bottom')])
        ),
        margin: optional(Type.Number({ minimum: 0 })),
    },
    { description: 'Stands the layer on the page by edges and middles, once its size is known.' }
)
const loose = { additionalProperties: true }
const changeSchema = Type.Union([
    Type.Object({
        do: Type.Literal('add'),
        layer: Type.Object({ kind, ...layerFields }, loose),
        place: optional(place),
        split: optional(
            Type.Boolean({
                description:
                    'For a vector layer: takes the drawing apart at once into shapes, paths and texts that can be changed one by one.',
            })
        ),
    }),
    Type.Object({
        do: Type.Literal('set'),
        id: Type.String(),
        layer: Type.Object(layerFields, loose),
        place: optional(place),
    }),
    Type.Object({ do: Type.Literal('place'), id: Type.String(), place }),
    Type.Object({ do: Type.Literal('remove'), ids: layerIds }),
    Type.Object({
        do: Type.Literal('order'),
        ids: layerIds,
        to: Type.Union([
            Type.Literal('front'),
            Type.Literal('forward'),
            Type.Literal('backward'),
            Type.Literal('back'),
        ]),
    }),
    Type.Object({
        do: Type.Literal('group'),
        ids: layerIds,
        name: Type.Optional(Type.String({ maxLength: 80 })),
    }),
    Type.Object({ do: Type.Literal('ungroup'), ids: layerIds }),
    Type.Object({ do: Type.Literal('split'), ids: layerIds }),
    Type.Object({
        do: Type.Literal('page'),
        width: optional(Type.Integer()),
        height: optional(Type.Integer()),
        color: color('#rrggbb, or null for a transparent page.'),
        keepSizes: optional(
            Type.Boolean({ description: 'Moves the edges of the page and scales nothing.' })
        ),
    }),
])
const changesSchema = (minItems: number) =>
    Type.Array(changeSchema, {
        minItems,
        maxItems: 200,
        description:
            'Applied in order, all or none. Layers are drawn in order: the last one is on top. A new page is 1080 × 1080 and white.',
    })
const changedSchema = Type.Object({
    design: designSchema,
    added: Type.Array(Type.String(), { description: 'The ids of the layers added, in order.' }),
    page: Type.Object({ width: Type.Number(), height: Type.Number(), color: nullableText }),
    layers: Type.Array(
        Type.Object({
            id: Type.String(),
            kind,
            x: Type.Number(),
            y: Type.Number(),
            width: Type.Number(),
            height: Type.Number(),
        }),
        { description: 'Where every layer stands, texts included.' }
    ),
})
const format = Type.Union([Type.Literal('png'), Type.Literal('jpeg'), Type.Literal('webp')])
const edge = Type.Integer({ minimum: 16, maximum: MAX_PAGE_SIZE })

const path = '/api/projects/:projectId/image-designs'
const projectParams = Type.Object({ projectId: id })
const designParams = Type.Object({ projectId: id, designId: id })

/** A name for the file, also in browsers that read only the plain one. */
const attachment = (name: string, extension: string) => {
    const plain = name.replaceAll(/[^\w .-]+/gu, '_').trim() || 'design'
    return `attachment; filename="${plain}.${extension}"; filename*=UTF-8''${encodeURIComponent(name).replaceAll("'", '%27')}.${extension}`
}

const asResponse = (changed: Awaited<ReturnType<ImageDesignService['change']>>) => ({
    design: changed.design,
    added: [...changed.added],
    page: changed.page,
    layers: changed.layers.map(layer => ({ ...layer })),
})

export function registerImageDesignRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    service: ImageDesignService
) {
    return app
        .get(
            path,
            {
                auth: true,
                params: projectParams,
                response: {
                    200: Type.Object({
                        designs: Type.Array(designSchema),
                        canManage: Type.Boolean(),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'listImageDesigns',
                    summary: 'List the designs of the image editor',
                    tags: ['Media'],
                },
            },
            async ({ user, params, status }) => {
                try {
                    return {
                        designs: await service.list(user.id, params.projectId),
                        canManage: await service.canManage(user.id, params.projectId),
                    }
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .post(
            path,
            {
                auth: true,
                params: projectParams,
                body: Type.Object({
                    name,
                    document,
                    preview: Type.Optional(preview),
                    isTemplate: Type.Optional(Type.Boolean()),
                }),
                response: { 201: designSchema, ...errors },
                detail: {
                    operationId: 'createImageDesign',
                    summary: 'Keep a design of the image editor',
                    tags: ['Media'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    return status(201, await service.save(user.id, params.projectId, body))
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .get(
            `${path}/:designId`,
            {
                auth: true,
                params: designParams,
                response: {
                    200: Type.Object({ design: designSchema, document: Type.String() }),
                    ...errors,
                },
                detail: {
                    operationId: 'getImageDesign',
                    summary: 'Open a design of the image editor',
                    tags: ['Media'],
                },
            },
            async ({ user, params, status }) => {
                try {
                    const found = await service.get(user.id, params.projectId, params.designId)
                    return { design: found.design, document: found.documentJson }
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .get(
            `${path}/:designId/preview`,
            {
                auth: true,
                params: designParams,
                response: errors,
                detail: {
                    operationId: 'getImageDesignPreview',
                    summary: 'See a small picture of a design',
                    tags: ['Media'],
                },
            },
            async ({ user, params, status }) => {
                try {
                    const found = await service.get(user.id, params.projectId, params.designId)
                    const bytes =
                        found.preview === null ? null : Buffer.from(found.preview, 'base64')
                    const contentType = bytes && previewContentType(bytes)
                    if (bytes === null || contentType === null)
                        return status(404, {
                            error: { code: 'not_found', message: 'No preview.' },
                        })
                    return new Response(bytes, {
                        headers: {
                            'cache-control': 'private, no-store',
                            'content-type': contentType,
                            'x-content-type-options': 'nosniff',
                        },
                    })
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .patch(
            `${path}/:designId`,
            {
                auth: true,
                params: designParams,
                body: Type.Object({
                    name: Type.Optional(name),
                    document: Type.Optional(document),
                    preview: Type.Optional(preview),
                    isTemplate: Type.Optional(Type.Boolean()),
                    revision: Type.Integer({ minimum: 1 }),
                }),
                response: { 200: designSchema, ...errors },
                detail: {
                    operationId: 'updateImageDesign',
                    summary: 'Save a design, rename it or make it a template',
                    tags: ['Media'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    const { revision, ...changes } = body
                    return await service.save(user.id, params.projectId, changes, {
                        id: params.designId,
                        revision,
                    })
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .delete(
            `${path}/:designId`,
            {
                auth: true,
                params: designParams,
                response: { 200: Type.Object({ deleted: Type.Literal(true) }), ...errors },
                detail: {
                    operationId: 'deleteImageDesign',
                    summary: 'Delete a design; the pictures exported from it stay',
                    tags: ['Media'],
                },
            },
            async ({ user, params, status }) => {
                try {
                    await service.remove(user.id, params.projectId, params.designId)
                    return { deleted: true as const }
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .post(
            `${path}/compose`,
            {
                auth: true,
                params: projectParams,
                body: Type.Object({
                    name,
                    from: optional(
                        Type.String({
                            ...id,
                            description:
                                'A design to begin from, a template for example: its layers keep their ids. Without it, the page is empty.',
                        })
                    ),
                    changes: changesSchema(0),
                }),
                response: { 201: changedSchema, ...errors },
                detail: {
                    operationId: 'composeImageDesign',
                    summary:
                        'Begin a design from a list of changes to an empty page or to another design',
                    tags: ['Media'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    return status(
                        201,
                        asResponse(
                            await service.change(user.id, params.projectId, {
                                name: body.name,
                                ...(body.from === undefined ? {} : { from: body.from }),
                                changes: body.changes as DesignChange[],
                            })
                        )
                    )
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .post(
            `${path}/:designId/changes`,
            {
                auth: true,
                params: designParams,
                body: Type.Object({
                    changes: changesSchema(1),
                    revision: Type.Integer({ minimum: 1 }),
                }),
                response: { 200: changedSchema, ...errors },
                detail: {
                    operationId: 'changeImageDesign',
                    summary: 'Change the layers and the page of a design',
                    tags: ['Media'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    return asResponse(
                        await service.change(
                            user.id,
                            params.projectId,
                            { changes: body.changes as DesignChange[] },
                            { id: params.designId, revision: body.revision }
                        )
                    )
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .post(
            `${path}/:designId/undo`,
            {
                auth: true,
                params: designParams,
                body: Type.Object({ revision: Type.Integer({ minimum: 1 }) }),
                response: { 200: designSchema, ...errors },
                detail: {
                    operationId: 'undoImageDesignChange',
                    summary: 'Bring back the version of a design before its last change',
                    description:
                        'One earlier version is kept. Undoing a second time brings the change back.',
                    tags: ['Media'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    return await service.undo(
                        user.id,
                        params.projectId,
                        params.designId,
                        body.revision
                    )
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .get(
            `${path}/:designId/picture`,
            {
                auth: true,
                params: designParams,
                query: Type.Object({
                    edge: optional(edge),
                    format: optional(Type.Union([...format.anyOf, Type.Literal('svg')])),
                }),
                response: errors,
                detail: {
                    operationId: 'seeImageDesign',
                    summary: 'Draw a design and see it',
                    description:
                        'Drawn on the server from the design as it is now. edge is the longest side in pixels, 512 when left out: a model reads a small picture for a fraction of the cost. svg has the size of the page and its texts as outlines.',
                    tags: ['Media'],
                },
            },
            async ({ user, params, query, status }) => {
                try {
                    const drawn = await service.picture(
                        user.id,
                        params.projectId,
                        params.designId,
                        { format: query.format ?? 'png', edge: query.edge ?? 512 }
                    )
                    return new Response(drawn.bytes as Uint8Array<ArrayBuffer>, {
                        headers: {
                            'cache-control': 'private, no-store',
                            'content-type':
                                query.format === 'svg'
                                    ? 'image/svg+xml'
                                    : `image/${query.format ?? 'png'}`,
                            'x-content-type-options': 'nosniff',
                            // Opened in a tab, a drawing could otherwise act as a page of Studio.
                            ...(query.format === 'svg'
                                ? {
                                      'content-disposition': attachment(drawn.design.name, 'svg'),
                                      'content-security-policy': "default-src 'none'; sandbox",
                                  }
                                : {}),
                        },
                    })
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .get(
            `${path}/:designId/file`,
            {
                auth: true,
                params: designParams,
                response: errors,
                detail: {
                    operationId: 'downloadImageDesignFile',
                    summary: 'Download a design and its pictures as one .postdot file',
                    tags: ['Media'],
                },
            },
            async ({ user, params, status }) => {
                try {
                    const file = await service.file(user.id, params.projectId, params.designId)
                    return new Response(file.bytes, {
                        headers: {
                            'cache-control': 'private, no-store',
                            'content-type': 'application/octet-stream',
                            'content-disposition': attachment(file.name, 'postdot'),
                            'x-content-type-options': 'nosniff',
                        },
                    })
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .post(
            `${path}/file`,
            {
                auth: true,
                params: projectParams,
                // Read here, within its own bound: the pictures come with it.
                parse: 'none',
                response: { 201: designSchema, 413: errorResponse, ...errors },
                detail: {
                    operationId: 'openImageDesignFile',
                    summary: 'Add the design of a .postdot file to the project',
                    description:
                        'Send the file as application/octet-stream. Its pictures join the media library of the project.',
                    tags: ['Media'],
                    requestBody: {
                        required: true,
                        content: {
                            'application/octet-stream': {
                                schema: { type: 'string', format: 'binary' },
                            },
                        },
                    },
                },
            },
            async ({ user, params, request, status }) => {
                const body = await readBoundedRequestBytes(request, designFileMaxBytes)
                if (!body.ok)
                    return body.reason === 'too_large'
                        ? status(413, payloadTooLarge)
                        : status(400, {
                              error: { code: 'invalid_input', message: 'Send a .postdot file.' },
                          })
                try {
                    return status(201, await service.open(user.id, params.projectId, body.bytes))
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .post(
            `${path}/:designId/export`,
            {
                auth: true,
                params: designParams,
                body: Type.Object({
                    format: optional(format),
                    edge: optional(edge),
                }),
                response: { 201: mediaReferenceSchema, ...errors },
                detail: {
                    operationId: 'exportImageDesign',
                    summary: 'Add a design to the media library as a picture',
                    description:
                        'The picture has the size of the page unless edge gives a smaller longest side. Attach its asset id to a post.',
                    tags: ['Media'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    return status(
                        201,
                        toMediaReferenceResponse(
                            await service.export(user.id, params.projectId, params.designId, {
                                format: body.format ?? 'png',
                                ...(body.edge === undefined ? {} : { edge: body.edge }),
                            })
                        )
                    )
                } catch (error) {
                    if (!(error instanceof ImageDesignError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
}
