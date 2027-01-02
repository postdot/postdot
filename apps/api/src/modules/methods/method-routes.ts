import {
    libraryMethodKeys,
    methodLineMax,
    methodLinesMax,
    methodLinesMin,
    methodNameMax,
    methodServesMax,
    readingNetworks,
    studioAssistantKeyName,
} from '@postdot/core'
import { Type } from 'typebox'

import { GuidelineError } from '../projects/guidelines'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { VoiceError } from '../voice/voice'
import { apiOf } from '../voice/voice-routes'
import { readingsText } from './method-lines'
import { accountsMax, MethodError, type MethodService } from './methods'
import { methodText } from './trial'

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const nullable = Type.Union([Type.String(), Type.Null()])
const instant = Type.Union([Type.Integer(), Type.Null()])
const number = Type.Union([Type.Number(), Type.Null()])
const libraryKey = Type.Enum(libraryMethodKeys)
const language = Type.Optional(
    Type.String({
        maxLength: 10,
        description: 'The language in which the methods of Postdot are read, such as fr.',
    })
)
const revision = Type.Optional(
    Type.Integer({
        minimum: 1,
        description: 'The revision that was read. A method that changed since answers 409.',
    })
)
const name = Type.String({ minLength: 1, maxLength: methodNameMax * 2 })
const serves = Type.Optional(
    Type.String({ maxLength: methodServesMax * 2, description: 'When it serves.' })
)
const lines = Type.Array(Type.String({ minLength: 1, maxLength: methodLineMax * 2 }), {
    minItems: methodLinesMin,
    maxItems: methodLinesMax,
    description: 'What whoever writes the posts does, one order for each line.',
})

export const projectMethodSchema = Type.Object({
    id,
    projectId: id,
    projectName: Type.String(),
    key: Type.Union([libraryKey, Type.Null()]),
    origin: Type.Enum(['postdot', 'accounts', 'project', 'person'] as const),
    name: Type.String(),
    serves: Type.String(),
    lines: Type.Array(Type.String()),
    state: Type.Enum(['waiting', 'kept', 'refused', 'removed'] as const),
    portraits: Type.Array(
        Type.Object({
            id: Type.String(),
            name: Type.String(),
            network: Type.Enum(readingNetworks),
            place: nullable,
            url: nullable,
            readAt: Type.Integer(),
            figures: Type.Object(
                {
                    posts: Type.Integer(),
                    from: instant,
                    to: instant,
                    perWeek: number,
                    silentSince: instant,
                    measure: Type.Union([Type.Literal('likes'), Type.Null()]),
                    kinds: Type.Array(
                        Type.Object({
                            kind: Type.Enum(['video', 'image', 'link', 'quote', 'text'] as const),
                            posts: Type.Integer(),
                            average: number,
                        })
                    ),
                },
                { description: 'Counted by Postdot on the posts it read.' }
            ),
            does: Type.String(),
            sounds: Type.String(),
            never: Type.String(),
            unsure: Type.String(),
            moments: Type.Array(
                Type.Object({
                    shows: Type.String(),
                    excerpt: Type.String(),
                    url: nullable,
                    at: instant,
                })
            ),
        })
    ),
    trial: Type.Union([
        Type.Object({ without: Type.String(), with: Type.String(), versionsId: nullable }),
        Type.Null(),
    ]),
    canDecide: Type.Boolean(),
    revision: Type.Integer(),
    createdAt: Type.Integer(),
})
const refused = Type.Object({ error: Type.Object({ code: Type.String(), message: Type.String() }) })
const errors = {
    400: refused,
    401: errorResponse,
    403: refused,
    404: refused,
    409: refused,
    422: refused,
    503: refused,
}

const root = '/api/projects/:projectId/methods'

export function registerMethodRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    methods: MethodService,
    options: {
        readonly dispatch: (request: Request) => Promise<Response>
        readonly now?: () => number
        /** The language a person reads Postdot in, when the request does not say. */
        readonly language?: ((userId: string) => Promise<string | null>) | undefined
    }
) {
    const as = (request: Request) => apiOf(request, options.dispatch, options.now ?? Date.now)
    const languageOf = async (userId: string, asked: string | undefined) =>
        asked ?? (await options.language?.(userId)) ?? null
    const said = (error: unknown) => {
        if (
            error instanceof MethodError ||
            error instanceof VoiceError ||
            error instanceof GuidelineError
        )
            return {
                status: error.status,
                body: { error: { code: error.code, message: error.message } },
            }
        throw error
    }
    /** Only a person says how their project writes. */
    const personOnly = (context: { authMethod?: unknown; apiKeyName?: unknown }) => {
        if (context.authMethod === 'user_api_key' && context.apiKeyName === studioAssistantKeyName)
            throw new MethodError(403, 'forbidden', 'Only a person can answer this.')
    }
    const inProject = Type.Object({ projectId: id })
    const ofMethod = Type.Object({ projectId: id, methodId: id })
    const query = Type.Object({ language })
    const tags = ['Projects']
    return app
        .get(
            root,
            {
                auth: true,
                params: inProject,
                query,
                response: {
                    200: Type.Object({
                        methods: Type.Array(projectMethodSchema),
                        library: Type.Array(
                            Type.Object({
                                key: libraryKey,
                                name: Type.String(),
                                example: Type.String(),
                                lines: Type.Array(Type.String()),
                                methodId: nullable,
                            })
                        ),
                        most: Type.Integer(),
                        canManage: Type.Boolean(),
                        canTry: Type.Boolean(),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'listProjectMethods',
                    summary: 'Read the methods a project writes with, and those of Postdot',
                    description:
                        'A method is a way of going about posts, in a few lines. It gives no right, and the guidelines of the project win over it.',
                    tags,
                },
            },
            async ({ user, params, query, status }) => {
                try {
                    return await methods.list(
                        user.id,
                        params.projectId,
                        await languageOf(user.id, query.language)
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            root,
            {
                auth: true,
                params: inProject,
                query,
                body: Type.Union([
                    Type.Object({ key: libraryKey }),
                    Type.Object({ restore: id }),
                    Type.Object({ name, serves, lines }),
                ]),
                response: { 201: projectMethodSchema, ...errors },
                detail: {
                    operationId: 'addProjectMethod',
                    summary: 'Use a method in a project',
                    description:
                        'One of Postdot by its key, or one in your own words. A project uses up to four at once.',
                    tags,
                },
            },
            async ({ user, params, query, body, status, authMethod, apiKeyName }) => {
                try {
                    personOnly({ authMethod, apiKeyName })
                    return status(
                        201,
                        await methods.add(
                            user.id,
                            params.projectId,
                            body,
                            await languageOf(user.id, query.language)
                        )
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${root}/try`,
            {
                auth: true,
                params: inProject,
                query,
                body: Type.Object({
                    method: Type.String({ minLength: 1, maxLength: 120 }),
                    subject: Type.String({ minLength: 1, maxLength: 200 }),
                    postLanguage: Type.Optional(Type.String({ maxLength: 100 })),
                    requested: Type.Optional(Type.Boolean()),
                    length: Type.Optional(Type.String({ maxLength: 100 })),
                    facts: Type.Array(Type.String({ minLength: 1, maxLength: 2_000 }), {
                        minItems: 1,
                        maxItems: 20,
                        description: 'What is known for this post. Both texts rest on it alone.',
                    }),
                    channel: Type.Optional(Type.String({ maxLength: 200 })),
                    time: Type.Optional(Type.String({ maxLength: 40 })),
                    by: Type.Optional(
                        Type.Object(
                            {
                                connectionId: Type.String({ maxLength: 200 }),
                                model: Type.String({ maxLength: 200 }),
                            },
                            { description: 'The model that writes. Left out, the usual one.' }
                        )
                    ),
                }),
                response: { 201: projectMethodSchema, ...errors },
                detail: {
                    operationId: 'tryProjectMethod',
                    summary: 'Write the same post without and with a method',
                    description:
                        'Two separate requests write them from the same facts: the first does not know the method, the second does not see the first text. Nothing is kept before somebody answers.',
                    tags,
                },
            },
            async ({ user, params, query, body, request, status }) => {
                try {
                    return status(
                        201,
                        await methods.propose(
                            user.id,
                            params.projectId,
                            body,
                            as(request),
                            await languageOf(user.id, query.language)
                        )
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${root}/preview`,
            {
                auth: true,
                params: inProject,
                body: Type.Object({ method: Type.String({ minLength: 1, maxLength: 120 }) }),
                response: {
                    200: Type.Object({ without: Type.String(), with: Type.String() }),
                    ...errors,
                },
                detail: {
                    operationId: 'previewProjectMethod',
                    summary: 'See a method on the latest post of a project',
                    description:
                        'Writes the subject of the latest post again, without and with the method. Nothing is kept.',
                    tags,
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    return await methods.preview(user.id, params.projectId, body.method)
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${root}/readings`,
            {
                auth: true,
                params: inProject,
                body: Type.Object({
                    accounts: Type.Optional(
                        Type.Array(Type.String({ minLength: 1, maxLength: 500 }), {
                            maxItems: accountsMax,
                            description:
                                'Addresses or handles on a network that shows them in public, a site with a feed, a GitHub repository, or a name to look for.',
                        })
                    ),
                    pasted: Type.Optional(
                        Type.Object({
                            name: Type.String({ minLength: 1, maxLength: 200 }),
                            posts: Type.Array(Type.String({ minLength: 1, maxLength: 10_000 }), {
                                minItems: 1,
                                maxItems: 40,
                            }),
                        })
                    ),
                    ours: Type.Optional(
                        Type.Boolean({ description: 'Read the posts of the project itself.' })
                    ),
                }),
                response: { 200: Type.Object({ text: Type.String() }), ...errors },
                detail: {
                    operationId: 'readAccountsForMethod',
                    summary: 'Read how accounts communicate, to make a method of it',
                    description:
                        'Reads what is public and counts it. The answer is a text for whoever writes the method, with the id of each reading.',
                    tags,
                },
            },
            async ({ user, params, body, request, status }) => {
                try {
                    return {
                        text: readingsText(
                            await methods.read(user.id, params.projectId, body, request.signal)
                        ),
                    }
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${root}/propose`,
            {
                auth: true,
                params: inProject,
                query,
                body: Type.Object({
                    name,
                    serves,
                    lines,
                    accounts: Type.Optional(
                        Type.Array(
                            Type.Object({
                                reading: Type.String({ minLength: 1, maxLength: 100 }),
                                does: Type.String({ maxLength: 2_000 }),
                                sounds: Type.String({ maxLength: 2_000 }),
                                never: Type.String({ maxLength: 2_000 }),
                                unsure: Type.Optional(Type.String({ maxLength: 2_000 })),
                                moments: Type.Optional(
                                    Type.Array(
                                        Type.Object({
                                            post: Type.Integer({ minimum: 1 }),
                                            shows: Type.String({ maxLength: 2_000 }),
                                        }),
                                        { maxItems: 10 }
                                    )
                                ),
                            }),
                            { maxItems: accountsMax }
                        )
                    ),
                    id: Type.Optional(id),
                }),
                response: { 201: projectMethodSchema, ...errors },
                detail: {
                    operationId: 'proposeProjectMethod',
                    summary: 'Propose a method made for a project',
                    description:
                        'From accounts that were read, from the posts of the project, or from words. With the id of a method that waits, changes it. Nothing is used before somebody keeps it.',
                    tags,
                },
            },
            async ({ user, params, query, body, status }) => {
                try {
                    return status(
                        201,
                        await methods.make(
                            user.id,
                            params.projectId,
                            body,
                            await languageOf(user.id, query.language)
                        )
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .get(
            `${root}/:methodId`,
            {
                auth: true,
                params: ofMethod,
                query,
                response: { 200: projectMethodSchema, ...errors },
                detail: {
                    operationId: 'getProjectMethod',
                    summary: 'Read a method of a project, whatever became of it',
                    tags,
                },
            },
            async ({ user, params, query, status }) => {
                try {
                    return await methods.view(
                        user.id,
                        params.projectId,
                        params.methodId,
                        await languageOf(user.id, query.language)
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .get(
            `${root}/:methodId/text`,
            {
                auth: true,
                params: Type.Object({
                    projectId: id,
                    methodId: Type.String({ minLength: 1, maxLength: 200 }),
                }),
                response: { 200: Type.Object({ text: Type.String() }), ...errors },
                detail: {
                    operationId: 'getProjectMethodText',
                    summary: 'Read a method in use, for whoever writes the posts',
                    description: 'By its id, its key or its name.',
                    tags,
                },
            },
            async ({ user, params, status }) => {
                try {
                    return {
                        text: methodText(
                            await methods.textOf(user.id, params.projectId, params.methodId)
                        ),
                    }
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .patch(
            `${root}/:methodId`,
            {
                auth: true,
                params: ofMethod,
                query,
                body: Type.Object({ name, serves, lines, revision }),
                response: { 200: projectMethodSchema, ...errors },
                detail: {
                    operationId: 'correctProjectMethod',
                    summary: 'Correct the words of a method',
                    tags,
                },
            },
            async ({ user, params, query, body, status, authMethod, apiKeyName }) => {
                try {
                    personOnly({ authMethod, apiKeyName })
                    return await methods.correct(
                        user.id,
                        params.projectId,
                        params.methodId,
                        body,
                        await languageOf(user.id, query.language)
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .delete(
            `${root}/:methodId`,
            {
                auth: true,
                params: ofMethod,
                response: { 200: Type.Object({ removed: Type.Boolean() }), ...errors },
                detail: {
                    operationId: 'removeProjectMethod',
                    summary: 'Stop using a method in a project',
                    tags,
                },
            },
            async ({ user, params, status, authMethod, apiKeyName }) => {
                try {
                    personOnly({ authMethod, apiKeyName })
                    await methods.remove(user.id, params.projectId, params.methodId)
                    return { removed: true }
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${root}/:methodId/answer`,
            {
                auth: true,
                params: ofMethod,
                query,
                body: Type.Object({
                    keep: Type.Boolean(),
                    text: Type.Optional(Type.Object({ name, lines })),
                    revision,
                }),
                response: { 200: projectMethodSchema, ...errors },
                detail: {
                    operationId: 'answerProjectMethod',
                    summary: 'Keep a proposed method, or not',
                    description:
                        'The post that was shown without and with it goes on with the matching text, as a draft. A method somebody refused is not proposed again.',
                    tags,
                },
            },
            async ({ user, params, query, body, request, status, authMethod, apiKeyName }) => {
                try {
                    personOnly({ authMethod, apiKeyName })
                    return await methods.answer(
                        user.id,
                        params.projectId,
                        params.methodId,
                        body,
                        as(request),
                        await languageOf(user.id, query.language)
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
}
