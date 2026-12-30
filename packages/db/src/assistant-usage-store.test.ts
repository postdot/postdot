import { describe, expect, test } from 'bun:test'

import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createAssistantUsageStore } from './assistant-usage-store'

async function seedUsers(database: Awaited<ReturnType<typeof openTestDatabase>>['database']) {
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ('ada', 'Ada', 'ada@postdot.local', 0, 1, 1),
                    ('grace', 'Grace', 'grace@postdot.local', 0, 1, 1)`
        )
        .run()
}

const june = Date.UTC(2026, 5, 15, 12)
const may = Date.UTC(2026, 4, 31, 23)

describe('assistant usage store', () => {
    test('records usage and rolls up the calendar month per installation and per user', async () => {
        const { database } = await openTestDatabase()
        try {
            await seedUsers(database)
            const store = createAssistantUsageStore(database, { now: () => june })
            await store.recordAssistantUsage({
                userId: 'ada',
                conversationId: 'conv-1',
                source: 'chat',
                provider: 'openai',
                model: 'gpt-5',
                inputTokens: 100,
                outputTokens: 40,
                createdAt: june,
            })
            await store.recordAssistantUsage({
                userId: 'ada',
                source: 'composer',
                provider: 'openai',
                model: 'gpt-5',
                inputTokens: 10,
                outputTokens: 5,
                totalTokens: 99,
                createdAt: june + 1000,
            })
            await store.recordAssistantUsage({
                userId: 'grace',
                source: 'automation',
                provider: 'anthropic',
                model: 'claude',
                inputTokens: 20,
                outputTokens: 7,
                createdAt: june,
            })
            // Last month's spend stays out of this month's totals.
            await store.recordAssistantUsage({
                userId: 'ada',
                source: 'chat',
                provider: 'openai',
                model: 'gpt-5',
                inputTokens: 1000,
                outputTokens: 1000,
                createdAt: may,
            })

            const summary = await store.getAssistantUsageSummary({ userId: 'ada' })
            expect(summary.monthStart).toBe(Date.UTC(2026, 5, 1))
            expect(summary.installation).toEqual({
                inputTokens: 130,
                outputTokens: 52,
                totalTokens: 266,
                events: 3,
            })
            expect(summary.perUser).toEqual([
                {
                    userId: 'ada',
                    name: 'Ada',
                    inputTokens: 110,
                    outputTokens: 45,
                    totalTokens: 239,
                    events: 2,
                },
                {
                    userId: 'grace',
                    name: 'Grace',
                    inputTokens: 20,
                    outputTokens: 7,
                    totalTokens: 27,
                    events: 1,
                },
            ])
            expect(summary.user).toEqual({
                userId: 'ada',
                name: 'Ada',
                inputTokens: 110,
                outputTokens: 45,
                totalTokens: 239,
                events: 2,
            })

            const anonymous = await store.getAssistantUsageSummary()
            expect(anonymous.user).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('budget settings default to unlimited and not paused, then round-trip a patch', async () => {
        const { database } = await openTestDatabase()
        try {
            const store = createAssistantUsageStore(database, { now: () => june })
            expect(await store.readBudgetSettings()).toEqual({
                monthlyInstallationTokenCap: null,
                monthlyUserTokenCap: null,
                perRunTokenCap: null,
                monthlyImageGenerationCap: null,
                automationsPaused: false,
                botsPerPerson: 5,
            })

            const updated = await store.updateBudgetSettings({
                monthlyUserTokenCap: 5000,
                automationsPaused: true,
                monthlyImageGenerationCap: 25,
            })
            expect(updated).toEqual({
                monthlyInstallationTokenCap: null,
                monthlyUserTokenCap: 5000,
                perRunTokenCap: null,
                monthlyImageGenerationCap: 25,
                automationsPaused: true,
                botsPerPerson: 5,
            })
            expect(await store.readBudgetSettings()).toEqual(updated)

            // A later patch keeps the fields it does not name.
            await store.updateBudgetSettings({ monthlyUserTokenCap: null, perRunTokenCap: 800 })
            expect(await store.readBudgetSettings()).toEqual({
                monthlyInstallationTokenCap: null,
                monthlyUserTokenCap: null,
                perRunTokenCap: 800,
                monthlyImageGenerationCap: 25,
                automationsPaused: true,
                botsPerPerson: 5,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('concurrent budget patches keep both updates', async () => {
        const { database } = await openTestDatabase()
        try {
            const store = createAssistantUsageStore(database, { now: () => june })
            await Promise.all([
                store.updateBudgetSettings({ automationsPaused: true }),
                store.updateBudgetSettings({ monthlyUserTokenCap: 5000 }),
                store.updateBudgetSettings({ monthlyImageGenerationCap: 40 }),
            ])
            expect(await store.readBudgetSettings()).toEqual({
                monthlyInstallationTokenCap: null,
                monthlyUserTokenCap: 5000,
                perRunTokenCap: null,
                monthlyImageGenerationCap: 40,
                automationsPaused: true,
                botsPerPerson: 5,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('a future-dated row counts only in its own month', async () => {
        const { database } = await openTestDatabase()
        try {
            await seedUsers(database)
            const store = createAssistantUsageStore(database, { now: () => june })
            await store.recordAssistantUsage({
                userId: 'ada',
                source: 'chat',
                provider: 'openai',
                model: 'gpt-5',
                inputTokens: 70,
                outputTokens: 30,
                createdAt: Date.UTC(2026, 6, 1),
            })

            const juneSummary = await store.getAssistantUsageSummary({ userId: 'ada', now: june })
            expect(juneSummary.installation.totalTokens).toBe(0)
            expect(juneSummary.user?.totalTokens).toBe(0)

            const julySummary = await store.getAssistantUsageSummary({
                userId: 'ada',
                now: Date.UTC(2026, 6, 15),
            })
            expect(julySummary.installation.totalTokens).toBe(100)
            expect(julySummary.user?.totalTokens).toBe(100)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('returns null name when a user has no display name', async () => {
        const { database } = await openTestDatabase()
        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('former', '   ', 'former@postdot.local', 0, 1, 1)`
                )
                .run()
            const store = createAssistantUsageStore(database, { now: () => june })
            await store.recordAssistantUsage({
                userId: 'former',
                source: 'chat',
                provider: 'openai',
                model: 'gpt-5',
                inputTokens: 10,
                outputTokens: 5,
                createdAt: june,
            })
            const summary = await store.getAssistantUsageSummary()
            expect(summary.perUser).toEqual([
                {
                    userId: 'former',
                    name: null,
                    inputTokens: 10,
                    outputTokens: 5,
                    totalTokens: 15,
                    events: 1,
                },
            ])
        } finally {
            await closeTestDatabase(database)
        }
    })
})
