import { Type } from 'typebox'

import { forbiddenProjectMutation } from '../projects/authorization'
import { errorResponse, projectParams } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import {
    inboxAssistCategories,
    inboxAssistPriorities,
    inboxAssistTones,
    InboxAssistForbiddenError,
    InboxAssistModelError,
    InboxAssistNotFoundError,
    InboxAssistOffError,
    InboxAssistOptedOutError,
    type InboxAssistService,
} from './inbox-assist'
import { AssistantBudgetError } from './usage'

/**
 * Inbox triage and assisted reply routes, beside the project inbox list. Like the
 * composer writing help, these are Studio's own transport: a signed-in person in a
 * browser, never a delegated token (no API key capability maps to this path, so keys
 * fail closed). The endpoint only reads: `draft_reply` returns a draft for the person
 * to review, and sending stays with the existing publication reply route.
 */

const inboxAssistBodySchema = Type.Object({
    commentId: Type.String({ minLength: 1, maxLength: 2048 }),
    publicationId: Type.Optional(Type.String({ minLength: 1, maxLength: 255 })),
    mode: Type.Union([Type.Literal('triage'), Type.Literal('draft_reply')]),
    tone: Type.Optional(
        Type.Union([
            Type.Literal(inboxAssistTones[0]),
            Type.Literal(inboxAssistTones[1]),
            Type.Literal(inboxAssistTones[2]),
        ])
    ),
})

const inboxAssistResponseSchema = Type.Object({
    mode: Type.Union([Type.Literal('triage'), Type.Literal('draft_reply')]),
    category: Type.Union([
        Type.Literal(inboxAssistCategories[0]),
        Type.Literal(inboxAssistCategories[1]),
        Type.Literal(inboxAssistCategories[2]),
        Type.Literal(inboxAssistCategories[3]),
        Type.Literal(inboxAssistCategories[4]),
    ]),
    needsReply: Type.Boolean(),
    priority: Type.Union([
        Type.Literal(inboxAssistPriorities[0]),
        Type.Literal(inboxAssistPriorities[1]),
        Type.Literal(inboxAssistPriorities[2]),
    ]),
    summary: Type.String(),
    reply: Type.Union([Type.String(), Type.Null()]),
})

export interface ProjectInboxAssistRoutesOptions {
    /** Absent when the assistant is not configured at all: the route answers as unavailable. */
    readonly service?: InboxAssistService
}

export function registerProjectInboxAssistRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: ProjectInboxAssistRoutesOptions
) {
    const { service } = options
    return app.post(
        '/api/projects/:projectId/inbox/assist',
        {
            auth: true,
            params: projectParams,
            body: inboxAssistBodySchema,
            response: {
                200: inboxAssistResponseSchema,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                422: errorResponse,
                429: errorResponse,
                502: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'assistProjectInboxComment',
                summary: 'Triage a project inbox comment or draft a reply to it',
                description:
                    'One stateless model call through the installation provider connection. Mode "triage" classifies the comment; mode "draft_reply" returns a draft reply for a person to review. Nothing is sent or persisted. Session sign-in only: the Studio inbox transport.',
                tags: ['Publications'],
            },
        },
        async ({ params, body, user, status }) => {
            if (service === undefined) {
                return status(503, {
                    error: {
                        code: 'assistant_unavailable',
                        message: 'The assistant is not configured',
                    },
                })
            }
            try {
                return await service.assist(user.id, params.projectId, body)
            } catch (error) {
                if (error instanceof AssistantBudgetError)
                    return status(429, {
                        error: { code: 'assistant_budget_exceeded', message: error.message },
                    })
                if (error instanceof InboxAssistOffError)
                    return status(503, {
                        error: { code: 'assistant_unavailable', message: error.message },
                    })
                if (error instanceof InboxAssistOptedOutError)
                    return status(403, {
                        error: { code: 'inbox_assist_opted_out', message: error.message },
                    })
                if (error instanceof InboxAssistForbiddenError)
                    return status(403, forbiddenProjectMutation())
                if (error instanceof InboxAssistNotFoundError)
                    return status(404, {
                        error: { code: 'not_found', message: error.message },
                    })
                if (error instanceof InboxAssistModelError)
                    return status(502, {
                        error: { code: 'inbox_assist_failed', message: error.message },
                    })
                throw error
            }
        }
    )
}
