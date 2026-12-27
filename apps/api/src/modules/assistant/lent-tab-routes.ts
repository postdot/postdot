import { lentTabRefusals } from '@postdot/core/assistant-browser'
import { pageAutonomies } from '@postdot/core/page-actions'
import { Type } from 'typebox'

import type { AuthenticatedElysia } from '../../plugins/auth'
import { labsFeatureDisabledError } from '../labs/gate'
import { errorResponse } from '../projects/models'
import type { LentTabs } from './lent-tab'

/** Between the browser extension and its server only: not part of the public API. */
const detail = { hide: true }

const labsForbidden = Type.Object({
    error: Type.Object({
        code: Type.String(),
        message: Type.String(),
        featureId: Type.Optional(Type.String()),
    }),
})

const disabled = labsFeatureDisabledError('assistant-lent-tab')
const ended = {
    error: { code: 'lent_tab_ended', message: 'This tab is no longer lent' },
} as const
const elsewhere = {
    error: { code: 'lent_tab_elsewhere', message: 'The Assistant works in another browser' },
} as const
const onlyExtension = {
    error: { code: 'forbidden', message: 'Only the browser extension can lend a tab' },
} as const

const reportSchema = Type.Object({
    orderId: Type.String({ maxLength: 64 }),
    refusal: Type.Optional(Type.Union(lentTabRefusals.map(refusal => Type.Literal(refusal)))),
    answer: Type.Optional(
        Type.Object({
            url: Type.String({ maxLength: 4_096 }),
            title: Type.String({ maxLength: 300 }),
            text: Type.Optional(Type.String({ maxLength: 12_000 })),
            controls: Type.Optional(Type.String({ maxLength: 24_000 })),
            image: Type.Optional(
                Type.String({ maxLength: 4_000_000, pattern: '^[A-Za-z0-9+/]+={0,2}$' })
            ),
            wouldSubmit: Type.Optional(Type.Boolean()),
            risk: Type.Optional(Type.Union([Type.Literal('destructive'), Type.Literal('payment')])),
            linked: Type.Optional(Type.Boolean()),
            seen: Type.Optional(Type.String({ maxLength: 8_000 })),
            page: Type.Optional(
                Type.Object({
                    tab: Type.Integer(),
                    document: Type.String({ maxLength: 64 }),
                })
            ),
            tabs: Type.Optional(
                Type.Array(
                    Type.Object({
                        tab: Type.Integer({ minimum: 1 }),
                        url: Type.String({ maxLength: 4_096 }),
                        title: Type.String({ maxLength: 300 }),
                        current: Type.Boolean(),
                    }),
                    { maxItems: 20 }
                )
            ),
            targetLabel: Type.Optional(Type.String({ maxLength: 120 })),
            targetKind: Type.Optional(
                Type.Union([
                    Type.Literal('submit-button'),
                    Type.Literal('enter-in-form'),
                    Type.Literal('post-shortcut'),
                ])
            ),
        })
    ),
})

const autonomySchema = Type.Union(pageAutonomies.map(level => Type.Literal(level)))

const pageSchema = Type.Object({
    url: Type.Union([Type.String({ maxLength: 4_096 }), Type.Null()]),
    title: Type.String({ maxLength: 300 }),
    claim: Type.Optional(Type.Boolean()),
    autonomy: Type.Optional(autonomySchema),
})

const tabSchema = Type.Object({
    origin: Type.Union([Type.String(), Type.Null()]),
    title: Type.String(),
    lentAt: Type.Integer(),
})

export function registerLentTabRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    lentTabs: LentTabs
) {
    return app
        .get(
            '/api/assistant/lent-tab',
            {
                auth: true,
                response: {
                    200: Type.Object({ tab: Type.Union([tabSchema, Type.Null()]) }),
                    401: errorResponse,
                    403: labsForbidden,
                },
                detail,
            },
            async ({ user, status }) =>
                (await lentTabs.enabled())
                    ? { tab: await lentTabs.current(user.id) }
                    : status(403, disabled)
        )
        .post(
            '/api/assistant/lent-tab',
            {
                auth: true,
                body: pageSchema,
                response: {
                    201: Type.Object({ id: Type.String() }),
                    409: errorResponse,
                    401: errorResponse,
                    403: labsForbidden,
                },
                detail,
            },
            async ({ user, apiKeyId, apiKeyProjectIds, body, status }) => {
                if (!(await lentTabs.enabled())) return status(403, disabled)
                // A page signed in to Studio is not a browser that can answer for a tab.
                if (apiKeyId === undefined) return status(403, onlyExtension)
                const loan = lentTabs.lend(
                    {
                        userId: user.id,
                        connectionId: apiKeyId,
                        projectIds: apiKeyProjectIds ?? null,
                    },
                    body
                )
                return loan === null ? status(409, elsewhere) : status(201, loan)
            }
        )
        .post(
            '/api/assistant/lent-tab/:id/page',
            {
                auth: true,
                params: Type.Object({ id: Type.String({ maxLength: 64 }) }),
                body: pageSchema,
                response: {
                    200: Type.Object({ shown: Type.Boolean() }),
                    401: errorResponse,
                    403: labsForbidden,
                    410: errorResponse,
                },
                detail,
            },
            async ({ user, apiKeyId, params, body, status }) => {
                if (apiKeyId === undefined) return status(403, onlyExtension)
                const shown = await lentTabs.show(
                    { userId: user.id, connectionId: apiKeyId },
                    params.id,
                    body
                )
                // Not shown: the Assistant is at work, and the extension keeps to its page too.
                if (shown !== null) return { shown: shown === 'shown' }
                const taken = lentTabs.wentElsewhere({ connectionId: apiKeyId }, params.id)
                return status(410, taken ? elsewhere : ended)
            }
        )
        .post(
            '/api/assistant/lent-tab/:id/next',
            {
                auth: true,
                params: Type.Object({ id: Type.String({ maxLength: 64 }) }),
                body: Type.Object({
                    report: Type.Optional(reportSchema),
                    autonomy: Type.Optional(autonomySchema),
                }),
                response: {
                    200: Type.Object({
                        order: Type.Union([Type.Any(), Type.Null()]),
                        working: Type.Boolean(),
                    }),
                    401: errorResponse,
                    403: labsForbidden,
                    410: errorResponse,
                },
                detail,
            },
            async ({ user, apiKeyId, params, body, request, server, status }) => {
                if (apiKeyId === undefined) return status(403, onlyExtension)
                // This request waits for an order longer than the server lets others be silent.
                server?.timeout(request, 60)
                const next = await lentTabs.next(
                    { userId: user.id, connectionId: apiKeyId },
                    params.id,
                    body.report,
                    request.signal,
                    body.autonomy
                )
                return (
                    next ??
                    status(
                        410,
                        lentTabs.wentElsewhere({ connectionId: apiKeyId }, params.id)
                            ? elsewhere
                            : ended
                    )
                )
            }
        )
        .put(
            '/api/assistant/lent-tab/:id/autonomy',
            {
                auth: true,
                params: Type.Object({ id: Type.String({ maxLength: 64 }) }),
                body: Type.Object({ autonomy: autonomySchema }),
                response: {
                    200: Type.Object({ autonomy: autonomySchema }),
                    401: errorResponse,
                    403: labsForbidden,
                    410: errorResponse,
                },
                detail,
            },
            ({ user, apiKeyId, params, body, status }) => {
                if (apiKeyId === undefined) return status(403, onlyExtension)
                const holder = { userId: user.id, connectionId: apiKeyId }
                return lentTabs.choose(holder, params.id, body.autonomy)
                    ? { autonomy: body.autonomy }
                    : status(410, ended)
            }
        )
        .delete(
            '/api/assistant/lent-tab',
            {
                auth: true,
                query: Type.Object({ id: Type.Optional(Type.String({ maxLength: 64 })) }),
                response: { 200: Type.Object({ ended: Type.Boolean() }), 401: errorResponse },
                detail,
            },
            // The person ends it from anywhere. The extension names its own loan, so a late goodbye
            // does not end the next one.
            ({ user, query }) => ({ ended: lentTabs.end(user.id, query.id) })
        )
}
