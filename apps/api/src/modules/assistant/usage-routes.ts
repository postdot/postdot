import type { AccessStore, AssistantUsageStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'

/**
 * Installation assistant usage and budgets (ADR-105 Phase 2, ISSUE-240).
 * Administrators only, session or API-key sign-in like the other assistant
 * settings: how much the installation and each person spent this calendar
 * month, and the caps plus the automations kill switch that gate new turns.
 */

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}
const unavailable = {
    error: { code: 'unavailable', message: 'Assistant usage is unavailable' },
}

const capSchema = Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])

const totalsSchema = Type.Object({
    inputTokens: Type.Integer({ minimum: 0 }),
    outputTokens: Type.Integer({ minimum: 0 }),
    totalTokens: Type.Integer({ minimum: 0 }),
    events: Type.Integer({ minimum: 0 }),
})

const usageSchema = Type.Object({
    monthStart: Type.Integer(),
    installation: totalsSchema,
    perUser: Type.Array(Type.Object({ userId: Type.String(), ...totalsSchema.properties })),
    budgets: Type.Object({
        monthlyInstallationTokenCap: capSchema,
        monthlyUserTokenCap: capSchema,
        perRunTokenCap: capSchema,
        automationsPaused: Type.Boolean(),
    }),
})

const budgetsInputSchema = Type.Object(
    {
        monthlyInstallationTokenCap: Type.Optional(capSchema),
        monthlyUserTokenCap: Type.Optional(capSchema),
        perRunTokenCap: Type.Optional(capSchema),
        automationsPaused: Type.Optional(Type.Boolean()),
    },
    { additionalProperties: false }
)

export function registerAssistantUsageRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    store?: AssistantUsageStore
) {
    return app
        .get(
            '/api/settings/assistant/usage',
            {
                auth: true,
                response: {
                    200: usageSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getAssistantUsage',
                    summary: 'Read this month’s assistant token usage and budget caps',
                    description:
                        'Calendar-month token totals for the installation and per person, with the monthly installation and per-person caps, the per-run cap and whether automations are paused. A null cap means unlimited. Installation administrators only.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!store) return status(503, unavailable)
                const summary = await store.getAssistantUsageSummary()
                return {
                    monthStart: summary.monthStart,
                    installation: summary.installation,
                    perUser: [...summary.perUser],
                    budgets: await store.readBudgetSettings(),
                }
            }
        )
        .put(
            '/api/settings/assistant/usage/budgets',
            {
                auth: true,
                body: budgetsInputSchema,
                response: {
                    200: usageSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveAssistantBudgets',
                    summary: 'Set assistant token budget caps and pause or resume automations',
                    description:
                        'Omitted fields keep their current values; a null cap means unlimited for that scope. New turns are refused with a budget-exceeded response once a monthly cap is reached. Setting `automationsPaused` stops new automation runs. Installation administrators only.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!store) return status(503, unavailable)
                await store.updateBudgetSettings(body)
                const summary = await store.getAssistantUsageSummary()
                return {
                    monthStart: summary.monthStart,
                    installation: summary.installation,
                    perUser: [...summary.perUser],
                    budgets: await store.readBudgetSettings(),
                }
            }
        )
}
