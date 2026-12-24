import {
    imageDesignDocumentMaxLength,
    imageDesignNameMaxLength,
    imageDesignPreviewMaxLength,
} from '@postdot/core'
import { Type } from 'typebox'

import { ImageDesignError, previewContentType, type ImageDesignService } from './image-designs'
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
}
const responseError = (error: ImageDesignError) => ({
    error: { code: error.code, message: error.message },
})
const path = '/api/projects/:projectId/image-designs'
const projectParams = Type.Object({ projectId: id })
const designParams = Type.Object({ projectId: id, designId: id })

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
}
