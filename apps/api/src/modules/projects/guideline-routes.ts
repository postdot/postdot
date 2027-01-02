import { projectGuidelineLimitRanges, projectGuidelineTopics } from '@postdot/core'
import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { apiKeyHasCapability } from './api-key-permissions'
import { GuidelineError, publicGuideline, type ProjectGuidelineService } from './guidelines'
import { errorResponse } from './models'
import type { AuthenticatedElysia } from './types'

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const topic = Type.Enum(projectGuidelineTopics)
const channelIds = Type.Union([Type.Array(id, { maxItems: 10 }), Type.Null()])
const revision = Type.Integer({ minimum: 1 })
const nullableText = Type.Union([Type.String(), Type.Null()])
const statement = Type.String({ minLength: 1, maxLength: 1500 })

export const guidelineOriginSchema = Type.Object({
    postId: nullableText,
    publicationId: nullableText,
    title: Type.String(),
    way: Type.String(),
    at: Type.Integer(),
})

export const guidelineSchema = Type.Object({
    id,
    projectId: id,
    topic,
    statement,
    basis: nullableText,
    origins: Type.Array(guidelineOriginSchema, {
        description: 'The posts the rule comes from, when people chose the same way several times.',
    }),
    channelIds,
    conversationSource: Type.Optional(Type.Object({ conversationId: id, messageId: id })),
    source: Type.Union([Type.Literal('studio'), Type.Literal('api'), Type.Literal('assistant')]),
    createdBy: nullableText,
    createdByName: nullableText,
    updatedBy: nullableText,
    updatedByName: nullableText,
    revision,
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
})
const limits = Type.Object({
    maxEntries: Type.Integer(projectGuidelineLimitRanges.maxEntries),
    maxCharacters: Type.Integer(projectGuidelineLimitRanges.maxCharacters),
})
const errors = {
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
}
const responseError = (error: GuidelineError) => ({
    error: { code: error.code, message: error.message },
})
const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required.' },
}
const path = '/api/projects/:projectId/guidelines'
const limitsPath = '/api/settings/assistant/guideline-limits'

export function registerProjectGuidelineRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    service: ProjectGuidelineService,
    access: AccessStore,
    mayReadSource?: (userId: string, conversationId: string) => Promise<boolean>
) {
    return app
        .get(
            path,
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                query: Type.Object({
                    conversationId: Type.Optional(id),
                }),
                response: {
                    200: Type.Object({
                        guidelines: Type.Array(guidelineSchema),
                        canManage: Type.Boolean(),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'getProjectGuidelines',
                    summary: 'Read the project’s shared guidance for writing content',
                    description:
                        'Each entry carries basis, the bounded excerpt of the author message the rule was grounded in, when the rule has one. Pass conversationId to read only the rules that conversation recorded.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, query, status, authMethod, apiKeyPermissions }) => {
                try {
                    const entries = await service.list(
                        user.id,
                        params.projectId,
                        query.conversationId === undefined
                            ? undefined
                            : { conversationId: query.conversationId }
                    )
                    return {
                        guidelines: await Promise.all(
                            entries.map(async entry => {
                                const guideline = publicGuideline(entry)
                                if (
                                    authMethod !== 'session' ||
                                    entry.sourceConversationId === null ||
                                    entry.basisMessageId === null ||
                                    !(await mayReadSource?.(user.id, entry.sourceConversationId))
                                )
                                    return guideline
                                return {
                                    ...guideline,
                                    conversationSource: {
                                        conversationId: entry.sourceConversationId,
                                        messageId: entry.basisMessageId,
                                    },
                                }
                            })
                        ),
                        canManage:
                            (authMethod === 'session' ||
                                apiKeyHasCapability(
                                    apiKeyPermissions ?? null,
                                    'guidelines:write'
                                )) &&
                            (await service.canManage(user.id, params.projectId)),
                    }
                } catch (error) {
                    if (!(error instanceof GuidelineError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .post(
            path,
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                body: Type.Object({ topic, statement, channelIds: Type.Optional(channelIds) }),
                response: { 201: guidelineSchema, ...errors },
                detail: {
                    operationId: 'saveProjectGuideline',
                    summary: 'Add a project guideline',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, authMethod, apiKeyId, status }) => {
                try {
                    const { entry } = await service.save(user.id, params.projectId, {
                        ...body,
                        source: authMethod === 'user_api_key' ? 'api' : 'studio',
                        sourceRef: apiKeyId,
                    })
                    return status(201, publicGuideline(entry))
                } catch (error) {
                    if (!(error instanceof GuidelineError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .patch(
            `${path}/:guidelineId`,
            {
                auth: true,
                params: Type.Object({ projectId: id, guidelineId: id }),
                body: Type.Object({
                    topic: Type.Optional(topic),
                    statement: Type.Optional(statement),
                    channelIds: Type.Optional(channelIds),
                    revision,
                }),
                response: { 200: guidelineSchema, ...errors },
                detail: {
                    operationId: 'updateProjectGuideline',
                    summary: 'Edit a project guideline',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, authMethod, apiKeyId, status }) => {
                try {
                    const { entry } = await service.save(
                        user.id,
                        params.projectId,
                        {
                            ...body,
                            source: authMethod === 'user_api_key' ? 'api' : 'studio',
                            sourceRef: apiKeyId,
                        },
                        { id: params.guidelineId, revision: body.revision }
                    )
                    return publicGuideline(entry)
                } catch (error) {
                    if (!(error instanceof GuidelineError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .delete(
            `${path}/:guidelineId`,
            {
                auth: true,
                params: Type.Object({ projectId: id, guidelineId: id }),
                query: Type.Object({ revision: Type.Optional(Type.Integer({ minimum: 1 })) }),
                response: { 200: Type.Object({ deleted: Type.Literal(true) }), ...errors },
                detail: {
                    operationId: 'deleteProjectGuideline',
                    summary: 'Delete a project guideline',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, query, authMethod, status }) => {
                try {
                    await service.remove(
                        user.id,
                        params.projectId,
                        params.guidelineId,
                        authMethod === 'user_api_key' ? 'api' : 'studio',
                        query.revision
                    )
                    return { deleted: true as const }
                } catch (error) {
                    if (!(error instanceof GuidelineError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .get(
            limitsPath,
            {
                auth: true,
                response: { 200: limits, ...errors },
                detail: {
                    operationId: 'getProjectGuidelineLimits',
                    summary: 'Read project guideline limits',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                return service.limits()
            }
        )
        .put(
            limitsPath,
            {
                auth: true,
                body: limits,
                response: { 200: limits, ...errors },
                detail: {
                    operationId: 'saveProjectGuidelineLimits',
                    summary: 'Set project guideline limits',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                return service.setLimits(body)
            }
        )
}
