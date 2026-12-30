import { randomUUID } from 'node:crypto'

import { botsPerPersonDefault } from '@postdot/core'

import type { DatabaseHandle } from './client'

/**
 * Assistant token accounting (ADR-105 Phase 2, ISSUE-240): the durable usage
 * ledger and the installation budget caps from migration 0093. One ledger row
 * per model call; the caps live on `installation_assistant_config` beside the
 * other assistant settings. A null cap means unlimited for that scope.
 */

export const assistantUsageSources = ['chat', 'composer', 'automation'] as const
export type AssistantUsageSource = (typeof assistantUsageSources)[number]

export interface AssistantUsageEventInput {
    readonly userId: string
    readonly projectId?: string | null
    readonly conversationId?: string | null
    readonly source: AssistantUsageSource
    readonly provider: string
    readonly model: string
    readonly inputTokens: number
    readonly outputTokens: number
    /** Defaults to input + output when the provider reports no total. */
    readonly totalTokens?: number
    readonly createdAt?: number
}

export interface AssistantUsageTotals {
    readonly inputTokens: number
    readonly outputTokens: number
    readonly totalTokens: number
    readonly events: number
}

export interface AssistantUserUsage extends AssistantUsageTotals {
    readonly userId: string
    readonly name: string | null
}

export interface AssistantUsageSummary {
    /** Start of the calendar month (UTC, epoch ms) the totals cover. */
    readonly monthStart: number
    readonly installation: AssistantUsageTotals
    readonly perUser: readonly AssistantUserUsage[]
    /** The requested person's totals, or null when no person was requested. */
    readonly user: (AssistantUserUsage & { readonly userId: string }) | null
}

export interface AssistantBudgetSettings {
    readonly monthlyInstallationTokenCap: number | null
    readonly monthlyUserTokenCap: number | null
    readonly perRunTokenCap: number | null
    /** Image generations the installation may start per month (0097); null is unlimited. */
    readonly monthlyImageGenerationCap: number | null
    readonly automationsPaused: boolean
    /** The most bots one person may have. */
    readonly botsPerPerson: number
}

export type AssistantBudgetSettingsPatch = Partial<AssistantBudgetSettings>

interface UsageTotalsRow {
    readonly inputTokens: number
    readonly outputTokens: number
    readonly totalTokens: number
    readonly events: number
}

interface BudgetRow {
    readonly monthlyInstallationTokenCap: number | null
    readonly monthlyUserTokenCap: number | null
    readonly perRunTokenCap: number | null
    readonly monthlyImageGenerationCap: number | null
    readonly automationsPaused: number
    readonly botsPerPerson: number | null
}

const emptyTotals: AssistantUsageTotals = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    events: 0,
}

function monthStartOf(timestamp: number): number {
    const date = new Date(timestamp)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)
}

function normalizeUserName(value: string | null | undefined): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}
function totalsOf(row: UsageTotalsRow | null | undefined): AssistantUsageTotals {
    if (row === null || row === undefined) return emptyTotals
    return {
        inputTokens: Number(row.inputTokens ?? 0),
        outputTokens: Number(row.outputTokens ?? 0),
        totalTokens: Number(row.totalTokens ?? 0),
        events: Number(row.events ?? 0),
    }
}

export function createAssistantUsageStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number; readonly createId?: () => string } = {}
) {
    const { sql } = database
    const now = options.now ?? Date.now
    const createId = options.createId ?? randomUUID

    const insertStatement = sql.statement<
        void,
        [
            string,
            string,
            string | null,
            string | null,
            string,
            string,
            string,
            number,
            number,
            number,
            number,
        ]
    >(`
        insert into assistant_usage_events (
            id, user_id, project_id, conversation_id, source, provider, model,
            input_tokens, output_tokens, total_tokens, created_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
    `)

    const installationTotalsStatement = sql.statement<UsageTotalsRow, [number, number]>(`
        select coalesce(sum(input_tokens), 0) as "inputTokens",
               coalesce(sum(output_tokens), 0) as "outputTokens",
               coalesce(sum(total_tokens), 0) as "totalTokens",
               count(*) as "events"
        from assistant_usage_events
        where created_at >= ?1 and created_at < ?2
    `)

    const userTotalsStatement = sql.statement<UsageTotalsRow, [number, number, string]>(`
        select coalesce(sum(input_tokens), 0) as "inputTokens",
               coalesce(sum(output_tokens), 0) as "outputTokens",
               coalesce(sum(total_tokens), 0) as "totalTokens",
               count(*) as "events"
        from assistant_usage_events
        where created_at >= ?1 and created_at < ?2 and user_id = ?3
    `)

    const perUserStatement = sql.statement<
        UsageTotalsRow & { readonly userId: string; readonly name: string | null },
        [number, number]
    >(`
        select e.user_id as "userId",
               u.name as "name",
               coalesce(sum(e.input_tokens), 0) as "inputTokens",
               coalesce(sum(e.output_tokens), 0) as "outputTokens",
               coalesce(sum(e.total_tokens), 0) as "totalTokens",
               count(*) as "events"
        from assistant_usage_events e
        left join "user" u on u.id = e.user_id
        where e.created_at >= ?1 and e.created_at < ?2
        group by e.user_id, u.name
        order by e.user_id
    `)

    const userNameStatement = sql.statement<{ readonly name: string | null }, [string]>(`
        select name from "user" where id = ?1
    `)

    const readBudgetStatement = sql.statement<BudgetRow, []>(`
        select monthly_installation_token_cap as "monthlyInstallationTokenCap",
               monthly_user_token_cap as "monthlyUserTokenCap",
               per_run_token_cap as "perRunTokenCap",
               monthly_image_generation_cap as "monthlyImageGenerationCap",
               automations_paused as "automationsPaused",
               bots_per_person as "botsPerPerson"
        from installation_assistant_config
        where id = 'default'
    `)

    const upsertBudgetStatement = sql.statement<
        void,
        [number | null, number | null, number | null, number | null, number, number, number]
    >(`
        insert into installation_assistant_config (
            id,
            monthly_installation_token_cap,
            monthly_user_token_cap,
            per_run_token_cap,
            monthly_image_generation_cap,
            automations_paused,
            updated_at,
            bots_per_person
        ) values ('default', ?1, ?2, ?3, ?4, ?5, ?6, ?7)
        on conflict (id) do update set
            monthly_installation_token_cap = excluded.monthly_installation_token_cap,
            monthly_user_token_cap = excluded.monthly_user_token_cap,
            per_run_token_cap = excluded.per_run_token_cap,
            monthly_image_generation_cap = excluded.monthly_image_generation_cap,
            automations_paused = excluded.automations_paused,
            bots_per_person = excluded.bots_per_person,
            updated_at = excluded.updated_at
    `)

    function decodeBudget(row: BudgetRow | null | undefined): AssistantBudgetSettings {
        if (row === null || row === undefined) {
            return {
                monthlyInstallationTokenCap: null,
                monthlyUserTokenCap: null,
                perRunTokenCap: null,
                monthlyImageGenerationCap: null,
                automationsPaused: false,
                botsPerPerson: botsPerPersonDefault,
            }
        }
        return {
            monthlyInstallationTokenCap:
                row.monthlyInstallationTokenCap === null
                    ? null
                    : Number(row.monthlyInstallationTokenCap),
            monthlyUserTokenCap:
                row.monthlyUserTokenCap === null ? null : Number(row.monthlyUserTokenCap),
            perRunTokenCap: row.perRunTokenCap === null ? null : Number(row.perRunTokenCap),
            monthlyImageGenerationCap:
                row.monthlyImageGenerationCap === null
                    ? null
                    : Number(row.monthlyImageGenerationCap),
            automationsPaused: Number(row.automationsPaused) === 1,
            botsPerPerson: Number(row.botsPerPerson ?? botsPerPersonDefault),
        }
    }

    return {
        /** Records one model call in the durable ledger. */
        async recordAssistantUsage(input: AssistantUsageEventInput): Promise<void> {
            const inputTokens = Math.max(0, Math.floor(input.inputTokens))
            const outputTokens = Math.max(0, Math.floor(input.outputTokens))
            const totalTokens = Math.max(
                0,
                Math.floor(input.totalTokens ?? inputTokens + outputTokens)
            )
            await insertStatement.run(
                createId(),
                input.userId,
                input.projectId ?? null,
                input.conversationId ?? null,
                input.source,
                input.provider,
                input.model,
                inputTokens,
                outputTokens,
                totalTokens,
                input.createdAt ?? now()
            )
        },

        /**
         * Calendar-month (UTC) totals for the installation and per person.
         * Pass `userId` to read one person's totals alongside the breakdown.
         */
        async getAssistantUsageSummary(options?: {
            readonly userId?: string
            readonly now?: number
        }): Promise<AssistantUsageSummary> {
            const monthStart = monthStartOf(options?.now ?? now())
            // The upper bound keeps a future-dated row in its own month only,
            // instead of counting it in every earlier month's summary too.
            const startDate = new Date(monthStart)
            const nextMonthStart = Date.UTC(
                startDate.getUTCFullYear(),
                startDate.getUTCMonth() + 1,
                1
            )
            const installation = totalsOf(
                await installationTotalsStatement.get(monthStart, nextMonthStart)
            )
            const rows = await perUserStatement.all(monthStart, nextMonthStart)
            const perUser = rows.map(row => ({
                userId: row.userId,
                name: normalizeUserName(row.name),
                ...totalsOf(row),
            }))
            let user: AssistantUsageSummary['user'] = null
            if (options?.userId !== undefined) {
                const found = perUser.find(row => row.userId === options.userId)
                if (found !== undefined) {
                    user = found
                } else {
                    const userRow = await userNameStatement.get(options.userId)
                    user = {
                        userId: options.userId,
                        name: normalizeUserName(userRow?.name),
                        ...totalsOf(
                            await userTotalsStatement.get(
                                monthStart,
                                nextMonthStart,
                                options.userId
                            )
                        ),
                    }
                }
            }
            return { monthStart, installation, perUser, user }
        },

        /** The budget caps and kill switch; absent config reads as unlimited and not paused. */
        async readBudgetSettings(): Promise<AssistantBudgetSettings> {
            return decodeBudget(await readBudgetStatement.get())
        },

        /**
         * Merges a patch into the stored caps and kill switch. The read,
         * merge and write run in one immediate transaction, so two
         * concurrent admin patches cannot lose each other's fields — a
         * cap update racing the `automationsPaused` kill switch keeps both.
         */
        async updateBudgetSettings(
            patch: AssistantBudgetSettingsPatch
        ): Promise<AssistantBudgetSettings> {
            return sql.transaction(async () => {
                const current = decodeBudget(await readBudgetStatement.get())
                const next: AssistantBudgetSettings = {
                    monthlyInstallationTokenCap:
                        patch.monthlyInstallationTokenCap !== undefined
                            ? patch.monthlyInstallationTokenCap
                            : current.monthlyInstallationTokenCap,
                    monthlyUserTokenCap:
                        patch.monthlyUserTokenCap !== undefined
                            ? patch.monthlyUserTokenCap
                            : current.monthlyUserTokenCap,
                    perRunTokenCap:
                        patch.perRunTokenCap !== undefined
                            ? patch.perRunTokenCap
                            : current.perRunTokenCap,
                    monthlyImageGenerationCap:
                        patch.monthlyImageGenerationCap !== undefined
                            ? patch.monthlyImageGenerationCap
                            : current.monthlyImageGenerationCap,
                    automationsPaused:
                        patch.automationsPaused !== undefined
                            ? patch.automationsPaused
                            : current.automationsPaused,
                    botsPerPerson: patch.botsPerPerson ?? current.botsPerPerson,
                }
                await upsertBudgetStatement.run(
                    next.monthlyInstallationTokenCap,
                    next.monthlyUserTokenCap,
                    next.perRunTokenCap,
                    next.monthlyImageGenerationCap,
                    next.automationsPaused ? 1 : 0,
                    now(),
                    next.botsPerPerson
                )
                return next
            }, 'immediate')
        },
    }
}

export type AssistantUsageStore = ReturnType<typeof createAssistantUsageStore>
