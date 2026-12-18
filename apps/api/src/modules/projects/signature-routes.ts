import { signatureMaxLength } from '@postdot/core'
import { Type } from 'typebox'

import { errorResponse } from './models'
import { SignatureError, type ProjectSignatureService } from './signatures'
import type { AuthenticatedElysia } from './types'

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const revision = Type.Integer({ minimum: 1 })
const nullableText = Type.Union([Type.String(), Type.Null()])
const text = Type.String({ minLength: 1, maxLength: signatureMaxLength })

export const signatureSchema = Type.Object({
    id,
    projectId: id,
    text,
    /** At most one signature per project carries the default. */
    isDefault: Type.Boolean(),
    createdBy: nullableText,
    createdByName: nullableText,
    updatedBy: nullableText,
    updatedByName: nullableText,
    revision,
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
const responseError = (error: SignatureError) => ({
    error: { code: error.code, message: error.message },
})
const path = '/api/projects/:projectId/signatures'

export function registerProjectSignatureRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    service: ProjectSignatureService
) {
    return app
        .get(
            path,
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                response: {
                    200: Type.Object({
                        signatures: Type.Array(signatureSchema),
                        canManage: Type.Boolean(),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'listSignatures',
                    summary: 'List the reusable signatures of a project',
                    description:
                        'Signatures are short reusable text blocks. The default one starts a new post in the composer; nothing is appended at publish time.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                try {
                    const signatures = await service.list(user.id, params.projectId)
                    return {
                        signatures,
                        canManage: await service.canManage(user.id, params.projectId),
                    }
                } catch (error) {
                    if (!(error instanceof SignatureError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .post(
            path,
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                body: Type.Object({
                    text,
                    isDefault: Type.Optional(Type.Boolean()),
                }),
                response: { 201: signatureSchema, ...errors },
                detail: {
                    operationId: 'createSignature',
                    summary: 'Add a signature, optionally as the default',
                    description:
                        'Setting isDefault clears the previous default of the project in the same transaction.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    const entry = await service.save(user.id, params.projectId, {
                        text: body.text,
                        ...(body.isDefault === undefined ? {} : { isDefault: body.isDefault }),
                    })
                    return status(201, entry)
                } catch (error) {
                    if (!(error instanceof SignatureError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .patch(
            `${path}/:signatureId`,
            {
                auth: true,
                params: Type.Object({ projectId: id, signatureId: id }),
                body: Type.Object({
                    text: Type.Optional(text),
                    isDefault: Type.Optional(Type.Boolean()),
                    revision,
                }),
                response: { 200: signatureSchema, ...errors },
                detail: {
                    operationId: 'updateSignature',
                    summary: 'Edit a signature or choose the default',
                    description:
                        'Setting isDefault to true clears the previous default of the project in the same transaction.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    return await service.save(
                        user.id,
                        params.projectId,
                        {
                            ...(body.text === undefined ? {} : { text: body.text }),
                            ...(body.isDefault === undefined ? {} : { isDefault: body.isDefault }),
                        },
                        { id: params.signatureId, revision: body.revision }
                    )
                } catch (error) {
                    if (!(error instanceof SignatureError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .delete(
            `${path}/:signatureId`,
            {
                auth: true,
                params: Type.Object({ projectId: id, signatureId: id }),
                query: Type.Object({ revision: Type.Optional(Type.Integer({ minimum: 1 })) }),
                response: { 200: Type.Object({ deleted: Type.Literal(true) }), ...errors },
                detail: {
                    operationId: 'deleteSignature',
                    summary: 'Delete a signature',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, query, status }) => {
                try {
                    await service.remove(
                        user.id,
                        params.projectId,
                        params.signatureId,
                        query.revision
                    )
                    return { deleted: true as const }
                } catch (error) {
                    if (!(error instanceof SignatureError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
}
