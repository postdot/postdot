import { botsPerPersonMost } from '@postdot/core'
import type { AccessStore, AssistantUsageStore, MediaGenerationStore } from '@postdot/db'
import { Type, type Static } from 'typebox'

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

const botsSchema = Type.Integer({ minimum: 1, maximum: botsPerPersonMost })

const totalsSchema = Type.Object({
    inputTokens: Type.Integer({ minimum: 0 }),
    outputTokens: Type.Integer({ minimum: 0 }),
    totalTokens: Type.Integer({ minimum: 0 }),
    events: Type.Integer({ minimum: 0 }),
})

const usageSchema = Type.Object({
    monthStart: Type.Integer(),
    installation: totalsSchema,
    perUser: Type.Array(
        Type.Object({
            userId: Type.String(),
            name: Type.Union([Type.String(), Type.Null()]),
            ...totalsSchema.properties,
        })
    ),
    budgets: Type.Object({
        monthlyInstallationTokenCap: capSchema,
        monthlyUserTokenCap: capSchema,
        perRunTokenCap: capSchema,
        monthlyImageGenerationCap: capSchema,
        automationsPaused: Type.Boolean(),
        botsPerPerson: botsSchema,
    }),
    // Billable image generations started this month; present only when the
    // generation store is wired (the full app), absent in minimal apps.
    monthlyImageGenerationCount: Type.Optional(Type.Integer({ minimum: 0 })),
})

const budgetsInputSchema = Type.Object(
    {
        monthlyInstallationTokenCap: Type.Optional(capSchema),
        monthlyUserTokenCap: Type.Optional(capSchema),
        perRunTokenCap: Type.Optional(capSchema),
        monthlyImageGenerationCap: Type.Optional(capSchema),
        automationsPaused: Type.Optional(Type.Boolean()),
        botsPerPerson: Type.Optional(botsSchema),
    },
    { additionalProperties: false }
)

export type AssistantUsageResponse = Static<typeof usageSchema>
export type AssistantBudgetsResponse = AssistantUsageResponse['budgets']
export type AssistantBudgetsInput = Static<typeof budgetsInputSchema>

export function registerAssistantUsageRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    store?: AssistantUsageStore,
    generationStore?: MediaGenerationStore,
    /** Keeps what the Assistant runs on, which the row of the budgets would hide. */
    keepAssistant?: () => Promise<void>
) {
    async function usageResponse() {
        const summary = await store!.getAssistantUsageSummary()
        const budgets = await store!.readBudgetSettings()
        const imageStatus =
            generationStore === undefined ? undefined : await generationStore.monthlyCapStatus()
        return {
            monthStart: summary.monthStart,
            installation: summary.installation,
            perUser: [...summary.perUser],
            budgets,
            ...(imageStatus === undefined
                ? {}
                : { monthlyImageGenerationCount: imageStatus.count }),
        }
    }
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
                        'Calendar-month token totals for the installation and per person (including each person’s display name, or null when unavailable), with the monthly installation and per-person caps, the per-run cap, the monthly image generation cap and how many billable images started this month, whether automations are paused, and how many bots one person may have. A null cap means unlimited. Installation administrators only.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!store) return status(503, unavailable)
                return usageResponse()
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
                    summary: 'Set assistant budget caps and pause or resume automations',
                    description:
                        'Omitted fields keep their current values; a null cap means unlimited for that scope. New turns are refused with a budget-exceeded response once a monthly cap is reached. `monthlyImageGenerationCap` limits billable image generations per month; reaching it refuses new generations before any provider spend. Setting `automationsPaused` stops new automation runs. `botsPerPerson` is the most bots one person may have, from 1 to 50; bots that already exist stay when it is lowered. Installation administrators only.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!store) return status(503, unavailable)
                await keepAssistant?.()
                await store.updateBudgetSettings(body)
                return usageResponse()
            }
        )
}
