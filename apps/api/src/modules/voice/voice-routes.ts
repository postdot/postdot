import { postVersionsMax, studioAssistantKeyName } from '@postdot/core'
import { Type } from 'typebox'

import { inheritServingRequest } from '../../serving'
import type { AssistantApi } from '../assistant/assistant-tools'
import { guidelineOriginSchema } from '../projects/guideline-routes'
import { GuidelineError } from '../projects/guidelines'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { VoiceError, type VoiceService } from './voice'

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const revision = Type.Optional(
    Type.Integer({
        minimum: 1,
        description: 'The revision that was read. A set that changed since answers 409.',
    })
)
const text = Type.String({ minLength: 1, maxLength: 20_000 })
const others = Type.Optional(
    Type.Array(Type.Object({ channel: Type.String({ minLength: 1 }), text }), {
        maxItems: 50,
        description: 'The channels whose text differs.',
    })
)
const nullable = Type.Union([Type.String(), Type.Null()])

export const postVersionsSchema = Type.Object({
    id,
    projectId: id,
    projectName: Type.String(),
    timeZone: Type.String(),
    subject: Type.String(),
    channels: Type.Array(
        Type.Object({
            id: Type.String(),
            name: Type.String(),
            profileId: Type.String(),
            imageUrl: nullable,
            scheduledAt: Type.Integer(),
            publicationId: nullable,
        })
    ),
    media: Type.Array(Type.String()),
    versions: Type.Array(
        Type.Object({ name: Type.String(), texts: Type.Record(Type.String(), Type.String()) })
    ),
    edited: Type.Optional(Type.Boolean()),
    chosen: Type.Union([Type.Integer(), Type.Null()], {
        description: 'The position of the version that was taken, from 0.',
    }),
    state: Type.Union([
        Type.Literal('open'),
        Type.Literal('left'),
        Type.Literal('taken'),
        Type.Literal('planned'),
        Type.Literal('published'),
    ]),
    postId: nullable,
    methodId: Type.Optional(nullable),
    revision: Type.Integer(),
    createdAt: Type.Integer(),
})
export const voiceNoteSchema = Type.Object({
    id,
    projectId: id,
    projectName: Type.String(),
    kind: Type.Union([Type.Literal('way'), Type.Literal('language')]),
    statement: Type.String(),
    state: Type.Union([Type.Literal('waiting'), Type.Literal('kept'), Type.Literal('refused')]),
    origins: Type.Array(guidelineOriginSchema),
    guidelineId: nullable,
    canDecide: Type.Boolean(),
})
const refused = Type.Object({
    error: Type.Object({
        code: Type.String(),
        message: Type.String(),
        confirmation: Type.Optional(Type.String()),
        warnings: Type.Optional(Type.Array(Type.Unknown())),
    }),
})
const errors = {
    400: refused,
    401: errorResponse,
    403: refused,
    404: refused,
    409: refused,
    422: refused,
}

/** The API as whoever sent this request: a choice makes, changes and plans posts with their rights. */
export function apiOf(
    request: Request,
    dispatch: (request: Request) => Promise<Response>,
    now: () => number
): AssistantApi {
    return {
        now,
        async call(method, path, body) {
            const headers = new Headers(request.headers)
            for (const name of [
                'content-length',
                'transfer-encoding',
                'content-type',
                // The answers are read here, not by a browser.
                'accept-encoding',
            ])
                headers.delete(name)
            headers.set('accept', 'application/json')
            if (body !== undefined) headers.set('content-type', 'application/json')
            const response = await dispatch(
                inheritServingRequest(
                    request,
                    new Request(new URL(path, request.url).href, {
                        method,
                        headers,
                        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                    })
                )
            )
            const written = await response.text()
            return {
                status: response.status,
                body: (() => {
                    try {
                        return written === '' ? null : (JSON.parse(written) as unknown)
                    } catch {
                        return null
                    }
                })(),
            }
        },
    }
}

const versionsPath = '/api/projects/:projectId/post-versions'
const voicePath = '/api/projects/:projectId/voice'

export function registerVoiceRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    voice: VoiceService,
    options: {
        readonly dispatch: (request: Request) => Promise<Response>
        readonly now?: () => number
    }
) {
    const now = options.now ?? Date.now
    const as = (request: Request) => apiOf(request, options.dispatch, now)
    const said = (error: unknown) => {
        if (error instanceof VoiceError)
            return {
                status: error.status,
                body: {
                    error: {
                        code: error.code,
                        message: error.message,
                        ...(error.confirmation === undefined
                            ? {}
                            : { confirmation: error.confirmation, warnings: [...error.warnings] }),
                    },
                },
            }
        if (error instanceof GuidelineError)
            return {
                status: error.status,
                body: { error: { code: error.code, message: error.message } },
            }
        throw error
    }
    const inProject = Type.Object({ projectId: id })
    const ofSet = Type.Object({ projectId: id, versionsId: id })
    const ofNote = Type.Object({ projectId: id, noteId: id })
    return app
        .get(
            versionsPath,
            {
                auth: true,
                params: inProject,
                query: Type.Object({
                    waiting: Type.Optional(Type.Boolean()),
                }),
                response: {
                    200: Type.Object({ sets: Type.Array(postVersionsSchema) }),
                    ...errors,
                },
                detail: {
                    operationId: 'listWaitingPostVersions',
                    summary: 'List recent taken post versions waiting for a channel',
                    tags: ['Posts'],
                },
            },
            async ({ user, params, status }) => {
                try {
                    return { sets: await voice.waiting(user.id, params.projectId) }
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            versionsPath,
            {
                auth: true,
                params: inProject,
                body: Type.Object({
                    subject: Type.String({ minLength: 1, maxLength: 200 }),
                    channels: Type.Optional(
                        Type.Array(Type.String({ minLength: 1 }), {
                            maxItems: 50,
                            description:
                                'Channel names or ids. Omit or pass empty when the project has no channels yet.',
                        })
                    ),
                    versions: Type.Array(
                        Type.Object({
                            name: Type.String({ minLength: 1, maxLength: 80 }),
                            text,
                            others,
                        }),
                        { minItems: 1, maxItems: postVersionsMax }
                    ),
                    time: Type.Optional(
                        Type.String({
                            description:
                                'YYYY-MM-DD HH:MM in the time zone of the project. Left out, the next free time of each channel.',
                        })
                    ),
                    media: Type.Optional(Type.Array(Type.String(), { maxItems: 20 })),
                    mediaDescriptions: Type.Optional(Type.Array(Type.String(), { maxItems: 20 })),
                    publication: Type.Optional(id),
                }),
                response: { 201: postVersionsSchema, ...errors },
                detail: {
                    operationId: 'proposePostVersions',
                    summary: 'Propose versions of one post to choose from',
                    description:
                        'Two to four versions of the same post, for one choice (or one single draft when the project has no channels yet). Nothing becomes a draft until one is taken. Versions that tell the same things, whatever the order, are refused once.',
                    tags: ['Posts'],
                },
            },
            async ({ user, params, body, request, status }) => {
                try {
                    return status(
                        201,
                        await voice.propose(user.id, params.projectId, body, as(request))
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .get(
            `${versionsPath}/:versionsId`,
            {
                auth: true,
                params: ofSet,
                response: { 200: postVersionsSchema, ...errors },
                detail: {
                    operationId: 'getPostVersions',
                    summary: 'Read the versions of a post and what was chosen',
                    tags: ['Posts'],
                },
            },
            async ({ user, params, status }) => {
                try {
                    return await voice.view(user.id, params.projectId, params.versionsId)
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${versionsPath}/:versionsId/channels`,
            {
                auth: true,
                params: ofSet,
                body: Type.Object({
                    channels: Type.Array(Type.String({ minLength: 1 }), {
                        minItems: 1,
                        maxItems: 50,
                        description: 'Channel names or ids to place these versions on.',
                    }),
                    revision,
                }),
                response: { 200: postVersionsSchema, ...errors },
                detail: {
                    operationId: 'placePostVersionsOnChannels',
                    summary: 'Attach channels to versions written without a channel',
                    description:
                        'Moves a channel-less set onto the named channels without rewriting its text. If a version was already taken, creates its draft publications right away.',
                    tags: ['Posts'],
                },
            },
            async ({ user, params, body, request, status }) => {
                try {
                    return await voice.place(
                        user.id,
                        params.projectId,
                        params.versionsId,
                        body,
                        as(request)
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${versionsPath}/:versionsId/take`,
            {
                auth: true,
                params: ofSet,
                body: Type.Object({
                    versions: Type.Array(Type.Integer({ minimum: 1, maximum: 8 }), {
                        minItems: 1,
                        maxItems: 4,
                        description: 'The numbers as they are shown, from 1. Several are a mix.',
                    }),
                    text: Type.Optional(text),
                    others,
                    revision,
                }),
                response: { 200: postVersionsSchema, ...errors },
                detail: {
                    operationId: 'takePostVersion',
                    summary: 'Take one version, or another one in its place',
                    description:
                        'The version becomes the draft of the post. Nothing is planned. Another one can take its place until the post goes out.',
                    tags: ['Posts'],
                },
            },
            async ({ user, params, body, request, status }) => {
                try {
                    return await voice.take(
                        user.id,
                        params.projectId,
                        params.versionsId,
                        { ...body, chosen: body.versions.map(number => number - 1) },
                        as(request)
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${versionsPath}/:versionsId/leave`,
            {
                auth: true,
                params: ofSet,
                body: Type.Object({ revision }),
                response: { 200: postVersionsSchema, ...errors },
                detail: {
                    operationId: 'leavePostVersions',
                    summary: 'Take none of the versions',
                    description: 'The draft of the version that was taken leaves with the choice.',
                    tags: ['Posts'],
                },
            },
            async ({ user, params, body, request, status }) => {
                try {
                    return await voice.leave(
                        user.id,
                        params.projectId,
                        params.versionsId,
                        body.revision,
                        as(request)
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${versionsPath}/:versionsId/plan`,
            {
                auth: true,
                params: ofSet,
                body: Type.Object({
                    revision,
                    times: Type.Record(Type.String(), Type.Integer({ minimum: 0 }), {
                        description: 'When each channel receives it, by channel id.',
                    }),
                    confirmation: Type.Optional(Type.String({ maxLength: 200 })),
                }),
                response: { 200: postVersionsSchema, ...errors },
                detail: {
                    operationId: 'planPostVersion',
                    summary: 'Plan the version that was taken',
                    tags: ['Posts'],
                },
            },
            async ({ user, params, body, request, status }) => {
                try {
                    return await voice.plan(
                        user.id,
                        params.projectId,
                        params.versionsId,
                        body,
                        as(request)
                    )
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${voicePath}/language`,
            {
                auth: true,
                params: inProject,
                body: Type.Object({
                    statement: Type.String({ minLength: 1, maxLength: 300 }),
                    basis: Type.String({ minLength: 1, maxLength: 1_000 }),
                    channels: Type.Optional(Type.Array(Type.String(), { maxItems: 10 })),
                }),
                response: { 201: voiceNoteSchema, ...errors },
                detail: {
                    operationId: 'keepProjectLanguage',
                    summary: 'Keep the language somebody asked for as a guideline',
                    description:
                        'It takes the place of the language guideline of the same channels, which comes back when the answer is only for one post.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    return status(201, await voice.keepLanguage(user.id, params.projectId, body))
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            voicePath,
            {
                auth: true,
                params: inProject,
                body: Type.Object({ statement: Type.String({ minLength: 1, maxLength: 300 }) }),
                response: { 201: voiceNoteSchema, ...errors },
                detail: {
                    operationId: 'proposeProjectVoice',
                    summary: 'Propose a sentence for the way people keep choosing',
                    description:
                        'Possible after three choices of the same way on different posts. Nothing is kept before somebody accepts it.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    return status(201, await voice.proposeNote(user.id, params.projectId, body))
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .get(
            `${voicePath}/:noteId`,
            {
                auth: true,
                params: ofNote,
                response: { 200: voiceNoteSchema, ...errors },
                detail: {
                    operationId: 'getProjectVoiceNote',
                    summary: 'Read a sentence proposed or kept for the project',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                try {
                    return await voice.noteView(user.id, params.projectId, params.noteId)
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
        .post(
            `${voicePath}/:noteId/answer`,
            {
                auth: true,
                params: ofNote,
                body: Type.Object({
                    keep: Type.Boolean(),
                    statement: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
                }),
                response: { 200: voiceNoteSchema, ...errors },
                detail: {
                    operationId: 'answerProjectVoiceNote',
                    summary: 'Keep a proposed sentence as a guideline, or not',
                    description:
                        'For a language kept at once, keep false puts back what was there before.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status, authMethod, apiKeyName }) => {
                try {
                    // Only a person says how their project speaks.
                    if (authMethod === 'user_api_key' && apiKeyName === studioAssistantKeyName)
                        throw new VoiceError(403, 'forbidden', 'Only a person can answer this.')
                    return await voice.answerNote(user.id, params.projectId, params.noteId, body)
                } catch (error) {
                    const answer = said(error)
                    return status(answer.status, answer.body)
                }
            }
        )
}
