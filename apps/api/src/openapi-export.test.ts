import { describe, expect, it, spyOn } from 'bun:test'

import { Check } from 'typebox/value'

import { createPostBody } from './modules/projects/models'
import { exportOpenAPISchema } from './openapi-export'

describe('isolated OpenAPI export', () => {
    it('is reproducible without a network request or deployment origin', async () => {
        const network = spyOn(globalThis, 'fetch').mockRejectedValue(
            new Error('Schema generation must not contact a server')
        )
        try {
            const first = await exportOpenAPISchema()
            const second = await exportOpenAPISchema()
            expect(Check(createPostBody, Reflect.get(createPostBody, 'example'))).toBe(true)
            expect(second).toEqual(first)
            expect(network).not.toHaveBeenCalled()
            expect(first.servers).toBeUndefined()
            expect(JSON.stringify(first)).not.toContain('postdot.invalid')
            expect(first.paths['/api/projects/{projectId}/posts']?.post?.operationId).toBe(
                'createPost'
            )
            expect(
                first.paths['/api/projects/{projectId}/posts/import-csv']?.post?.operationId
            ).toBe('importProjectPostsCsv')
            const composition =
                first.paths['/api/projects/{projectId}/posts/{postId}/composition']?.put
            expect(composition?.operationId).toBe('savePostComposition')
            expect(composition?.responses['409']).toMatchObject({
                content: {
                    'application/json': {
                        schema: {
                            properties: {
                                error: {
                                    properties: { conflictingPublicationIds: { type: 'array' } },
                                },
                            },
                        },
                    },
                },
            })
            expect(first.paths['/api/projects/{projectId}/media/uploads']?.post).toBeDefined()
            type Operation = {
                operationId?: string
                parameters?: { in?: string; name?: string }[]
            }
            const structuredTextWrites = Object.values(first.paths)
                .flatMap(item => Object.values((item ?? {}) as Record<string, Operation>))
                .filter(operation =>
                    operation.parameters?.some(
                        parameter =>
                            parameter.in === 'header' &&
                            parameter.name === 'postdot-structured-text-acknowledgement'
                    )
                )
                .map(operation => operation.operationId)
                .toSorted()
            expect(structuredTextWrites).toEqual([
                'addPostDestinationDrafts',
                'createPost',
                'savePostComposition',
                'savePostSource',
                'savePublicationDraft',
            ])
            expect(
                first.paths[
                    '/api/projects/{projectId}/channels/{channelId}/publisher/discord/connect'
                ]?.post?.security
            ).toBeUndefined()
            expect(
                first.paths[
                    '/api/projects/{projectId}/channels/{channelId}/publisher/bluesky/connect'
                ]?.post?.security
            ).toEqual([{ sessionCookie: [] }])
            expect(
                first.paths['/api/projects/{projectId}/channels/{channelId}/publisher/x/connect']
                    ?.post?.security
            ).toEqual([{ sessionCookie: [] }])
            const composer = first.paths['/api/projects/{projectId}/publication-composer-draft']
            expect(composer?.delete?.requestBody).toBeUndefined()
            expect(composer?.delete?.parameters).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        name: 'expectedRevision',
                        in: 'query',
                        required: false,
                    }),
                    expect.objectContaining({
                        name: 'expectedDraftId',
                        in: 'query',
                        required: false,
                    }),
                ])
            )
            expect(composer?.delete?.responses['409']).toBeDefined()
            expect(composer?.get?.parameters).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        name: 'expectedUserId',
                        in: 'query',
                        required: false,
                    }),
                ])
            )
            expect(composer?.get?.responses['409']).toBeDefined()
            expect(first.paths['/health']?.get?.security).toEqual([])
            expect(first.security).toEqual([{ bearerAuth: [] }, { sessionCookie: [] }])
            expect(first.paths['/api/account/avatar']?.delete?.security).toEqual([
                { sessionCookie: [] },
            ])
            expect(first.paths['/api/account/avatar']?.delete?.responses).toMatchObject({
                '200': { content: { 'application/json': { example: { success: true } } } },
                '401': {},
                '403': {},
                '503': {},
            })
            expect(first.paths['/api/projects/{projectId}/posts']?.post?.requestBody).toMatchObject(
                {
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                example: {
                                    publications: [{ channelId: 'REPLACE_WITH_CHANNEL_ID' }],
                                    sourceContent: { body: { format: 'plain_text' } },
                                },
                            },
                        },
                    },
                }
            )
        } finally {
            network.mockRestore()
        }
        // It builds the whole server twice, which a busy machine takes its time for.
    }, 30_000)
})
