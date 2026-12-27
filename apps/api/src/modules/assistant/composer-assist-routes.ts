import type { PostdotAuth } from '@postdot/auth'
import {
    composerAssistAltTextProposalSchema,
    composerAssistAltTextRequestSchema,
    composerAssistProposalSchema,
    composerAssistRequestSchema,
    type ComposerAssistAltTextProposal,
    type ComposerAssistProposal,
} from '@postdot/core'
import type { AccessStore, AssistantComposerStore } from '@postdot/db'
import { Elysia } from 'elysia'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import {
    ComposerAssistForbiddenError,
    ComposerAssistModelError,
    ComposerAssistOffError,
    ComposerAssistOptedOutError,
    ComposerAssistValidationError,
    type ComposerAssistService,
} from './composer-assist'
import { assistantUnauthorized, assistantUserId } from './session'
import { AssistantBudgetError } from './usage'

/**
 * Composer writing help routes.
 *
 * The proposal, status and preference routes are Studio's own transport, like the assistant
 * panel routes: a signed-in person in a browser, never a delegated token. They carry
 * operationIds so the OpenAPI document names them, and the MCP and CLI registries record
 * why they stay out of the delegated surfaces. The installation switch routes sit beside
 * the other installation settings and are reachable from Studio, API, MCP and CLI.
 */

const problem = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status })

const errorSchema = Type.Object({
    error: Type.Object({ code: Type.String(), message: Type.String() }),
})

const statusSchema = Type.Object({
    available: Type.Boolean(),
    optedOut: Type.Boolean(),
    usage: Type.Record(Type.String(), Type.Integer({ minimum: 0 })),
})

const preferenceSchema = Type.Object({ optedOut: Type.Boolean() })

const installationSchema = Type.Object({
    enabled: Type.Boolean(),
    usage: Type.Record(Type.String(), Type.Integer({ minimum: 0 })),
})

const installationInputSchema = Type.Object({ enabled: Type.Boolean() })

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

export interface ComposerAssistRoutesOptions {
    readonly auth: PostdotAuth
    /** Absent when the assistant is not configured at all: every route answers as off. */
    readonly service?: ComposerAssistService
    /** When true, this cookie-authenticated person must set up two-factor first. */
    readonly requiresTwoFactorSetup?: (userId: string) => Promise<boolean>
}

export function createComposerAssistRoutes(options: ComposerAssistRoutesOptions) {
    const { auth, service } = options

    const off = () => problem(404, 'composer_assist_off', 'Writing help is not configured')

    async function guarded(
        request: Request,
        run: (userId: string, service: ComposerAssistService) => Promise<Response>
    ): Promise<Response> {
        const userId = await assistantUserId(auth, request)
        if (userId === null) return assistantUnauthorized()
        if (await options.requiresTwoFactorSetup?.(userId))
            return problem(
                403,
                'two_factor_setup_required',
                'Two-factor authentication must be set up before accessing Postdot'
            )
        if (service === undefined) return off()
        return await run(userId, service)
    }

    function proposalError(error: unknown): Response {
        if (error instanceof ComposerAssistValidationError)
            return problem(400, 'composer_assist_invalid_request', error.message)
        if (error instanceof AssistantBudgetError)
            return problem(429, 'assistant_budget_exceeded', error.message)
        if (error instanceof ComposerAssistOffError)
            return problem(404, 'composer_assist_off', error.message)
        if (error instanceof ComposerAssistOptedOutError)
            return problem(403, 'composer_assist_opted_out', error.message)
        if (error instanceof ComposerAssistForbiddenError)
            return problem(403, 'composer_assist_forbidden', error.message)
        if (error instanceof ComposerAssistModelError)
            return problem(502, 'composer_assist_failed', error.message)
        throw error
    }

    return new Elysia({ name: 'postdot-composer-assist' })
        .post(
            '/api/assistant/composer-assist',
            {
                body: composerAssistRequestSchema,
                response: {
                    200: composerAssistProposalSchema,
                    400: errorSchema,
                    401: errorSchema,
                    403: errorSchema,
                    404: errorSchema,
                    429: errorSchema,
                    502: errorSchema,
                },
                detail: {
                    operationId: 'createComposerAssistProposal',
                    summary: 'Ask the configured model for a writing proposal for the composer',
                    description:
                        'One stateless model call through the installation provider connection. Returns a proposal only; nothing is applied or persisted. Session sign-in only: the Studio composer transport.',
                    tags: ['Assistant'],
                },
            },
            async ({ request, body }) =>
                await guarded(request, async (userId, service) => {
                    try {
                        const proposal: ComposerAssistProposal = await service.propose(userId, body)
                        return Response.json(proposal)
                    } catch (error) {
                        return proposalError(error)
                    }
                })
        )
        .post(
            '/api/assistant/composer-assist/alt-text',
            {
                body: composerAssistAltTextRequestSchema,
                response: {
                    200: composerAssistAltTextProposalSchema,
                    400: errorSchema,
                    401: errorSchema,
                    403: errorSchema,
                    404: errorSchema,
                    429: errorSchema,
                    502: errorSchema,
                },
                detail: {
                    operationId: 'generateComposerAssistAltText',
                    summary: 'Ask the configured model for alt text for one attached image',
                    description:
                        'One stateless model call through the installation provider connection. The image rides along only when the selected model takes image input; otherwise the filename and post context carry the fallback. Returns a proposal only, for the person to review in the alt-text field. Session sign-in only: the Studio composer transport.',
                    tags: ['Assistant'],
                },
            },
            async ({ request, body }) =>
                await guarded(request, async (userId, service) => {
                    try {
                        const proposal: ComposerAssistAltTextProposal =
                            await service.generateAltText(userId, body)
                        return Response.json(proposal)
                    } catch (error) {
                        return proposalError(error)
                    }
                })
        )
        .get(
            '/api/assistant/composer-assist/status',
            {
                response: { 200: statusSchema, 401: errorSchema },
                detail: {
                    operationId: 'getComposerAssistStatus',
                    summary: 'Read whether writing help is available to this person',
                    description:
                        'Available means the installation switch is on and a model is configured. Installation administrators also receive the usage counters. Session sign-in only.',
                    tags: ['Assistant'],
                },
            },
            async ({ request }) =>
                await guarded(request, async (userId, service) =>
                    Response.json(await service.status(userId))
                )
        )
        .put(
            '/api/assistant/composer-assist/preference',
            {
                body: preferenceSchema,
                response: { 200: preferenceSchema, 401: errorSchema },
                detail: {
                    operationId: 'saveComposerAssistPreference',
                    summary: 'Turn writing help off or on for the signed-in person',
                    description:
                        'Per-person opt-out for the composer spark actions. Session sign-in only.',
                    tags: ['Assistant'],
                },
            },
            async ({ request, body }) =>
                await guarded(request, async (userId, service) => {
                    await service.setOptOut(userId, body.optedOut)
                    return Response.json({ optedOut: body.optedOut })
                })
        )
}

/**
 * The installation switch, beside the other installation settings routes. Administrators
 * only; API keys need instance:admin, so MCP and CLI reach it like the other settings.
 */
export function registerComposerAssistSettingsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    store?: AssistantComposerStore
) {
    return app
        .get(
            '/api/settings/composer-assist',
            {
                auth: true,
                response: {
                    200: installationSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getComposerAssistSettings',
                    summary: 'Read the composer writing help switch and usage counters',
                    description:
                        'Returns whether the composer offers writing suggestions and how many proposals each action has made. No texts are stored or returned. Installation administrators only.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!store)
                    return status(503, {
                        error: {
                            code: 'unavailable',
                            message: 'Composer writing help is unavailable',
                        },
                    })
                return {
                    enabled: await store.readEnabled(),
                    usage: await store.readUsage(),
                }
            }
        )
        .put(
            '/api/settings/composer-assist',
            {
                auth: true,
                body: installationInputSchema,
                response: {
                    200: installationSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveComposerAssistSettings',
                    summary: 'Turn composer writing help on or off for this installation',
                    description:
                        'The switch starts off. Turning it on makes the spark actions appear in the composer for every person who has not opted out, and only when a model is configured. Installation administrators only.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status, body }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!store)
                    return status(503, {
                        error: {
                            code: 'unavailable',
                            message: 'Composer writing help is unavailable',
                        },
                    })
                await store.writeEnabled(body.enabled)
                return {
                    enabled: await store.readEnabled(),
                    usage: await store.readUsage(),
                }
            }
        )
}
