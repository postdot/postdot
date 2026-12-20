import { describe, expect, test } from 'bun:test'

import { createAgenticAutomationStore } from './agentic-automations-store'
import { closeTestDatabase, openTestDatabase } from './testing'

type TestDatabase = Awaited<ReturnType<typeof openTestDatabase>>['database']

async function seed(database: TestDatabase) {
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ('ada', 'Ada', 'ada@postdot.local', 0, 1, 1),
                    ('grace', 'Grace', 'grace@postdot.local', 0, 1, 1)`
        )
        .run()
    await database.sql
        .statement(
            `insert into "projects" (id, name) values ('project-a', 'Project A'), ('project-b', 'Project B')`
        )
        .run()
}

const schedule = { daysOfWeek: [1, 2, 3, 4, 5], hour: 9, minute: 30, timeZone: 'Europe/Paris' }

describe('agentic automations store', () => {
    test('creates, reads and updates an automation with its grants intact', async () => {
        const { database } = await openTestDatabase()
        try {
            await seed(database)
            let nextId = 0
            const store = createAgenticAutomationStore(database, {
                now: () => 1_000,
                createId: () => `automation-${++nextId}`,
            })
            const created = await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Morning fixer',
                instructions: 'Check failed channels and get them moving again.',
                triggerKind: 'schedule',
                schedule,
                allowedActions: ['draft', 'schedule', 'publish'],
                channelIds: ['channel-1'],
                maxActionsPerRun: 3,
                perRunTokenCap: 5000,
                model: 'gpt-5',
                nextRunAt: 2_000,
            })
            expect(created).toEqual({
                id: 'automation-1',
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Morning fixer',
                instructions: 'Check failed channels and get them moving again.',
                triggerKind: 'schedule',
                eventKind: null,
                schedule,
                allowedActions: ['draft', 'schedule', 'publish'],
                channelIds: ['channel-1'],
                maxActionsPerRun: 3,
                perRunTokenCap: 5000,
                model: 'gpt-5',
                status: 'active',
                pausedReason: null,
                consecutiveFailures: 0,
                nextRunAt: 2_000,
                lastRunAt: null,
                createdAt: 1_000,
                updatedAt: 1_000,
            })
            // Project scoping: the same id under another project is absent.
            expect(await store.getAutomation('project-b', created.id)).toBeNull()
            expect(await store.listProjectAutomations('project-b')).toEqual([])

            const updated = await store.updateAutomation('project-a', created.id, {
                instructions: 'Check, fix, verify, then summarize.',
                allowedActions: ['draft'],
                channelIds: null,
                perRunTokenCap: null,
                model: null,
                nextRunAt: 3_000,
                updatedAt: 1_500,
            })
            expect(updated).toMatchObject({
                instructions: 'Check, fix, verify, then summarize.',
                allowedActions: ['draft'],
                channelIds: null,
                perRunTokenCap: null,
                model: null,
                nextRunAt: 3_000,
                updatedAt: 1_500,
                maxActionsPerRun: 3,
            })
            expect(
                await store.updateAutomation('project-a', 'missing', { name: 'Nope' })
            ).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('lists only active scheduled automations that are due', async () => {
        const { database } = await openTestDatabase()
        try {
            await seed(database)
            const store = createAgenticAutomationStore(database, { now: () => 1_000 })
            const due = await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Due',
                instructions: 'Run.',
                triggerKind: 'schedule',
                schedule,
                nextRunAt: 5_000,
            })
            await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Later',
                instructions: 'Run.',
                triggerKind: 'schedule',
                schedule,
                nextRunAt: 9_000,
            })
            await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Manual',
                instructions: 'Run.',
                triggerKind: 'manual',
            })
            const paused = await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Paused',
                instructions: 'Run.',
                triggerKind: 'schedule',
                schedule,
                nextRunAt: 4_000,
            })
            await store.setAutomationStatus('project-a', paused.id, 'paused', 'By hand', 1_100)

            expect((await store.listDueAutomations(5_000)).map(item => item.id)).toEqual([due.id])
            expect((await store.claimDueAutomations(4_999)).map(item => item.id)).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('claims one scheduled occurrence once and settles the run with its automation', async () => {
        const { database } = await openTestDatabase()
        try {
            await seed(database)
            const store = createAgenticAutomationStore(database, { now: () => 1_000 })
            const automation = await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Weekday',
                instructions: 'Run.',
                triggerKind: 'schedule',
                schedule,
                nextRunAt: 5_000,
            })
            const first = await store.startAutomationRun({
                automationId: automation.id,
                projectId: 'project-a',
                triggeredBy: 'schedule',
                scheduledFor: 5_000,
                startedAt: 5_001,
            })
            expect(first).toMatchObject({ status: 'running', scheduledFor: 5_000 })
            // The same occurrence cannot be claimed twice.
            expect(
                await store.startAutomationRun({
                    automationId: automation.id,
                    projectId: 'project-a',
                    triggeredBy: 'schedule',
                    scheduledFor: 5_000,
                    startedAt: 5_002,
                })
            ).toBeNull()
            // Manual runs carry no occurrence, but a run already in
            // progress blocks a manual claim while it is running.
            const manualA = await store.startAutomationRun({
                automationId: automation.id,
                projectId: 'project-a',
                triggeredBy: 'manual',
                triggeredByUserId: 'ada',
                startedAt: 5_003,
            })
            const manualB = await store.startAutomationRun({
                automationId: automation.id,
                projectId: 'project-a',
                triggeredBy: 'manual',
                triggeredByUserId: 'ada',
                startedAt: 5_004,
            })
            expect(manualA).toBeNull()
            expect(manualB).toBeNull()

            const settled = await store.finishAutomationRun(first!.id, {
                status: 'completed',
                summary: 'All clear.',
                actionsTaken: ['draft'],
                inputTokens: 100,
                outputTokens: 40,
                totalTokens: 140,
                finishedAt: 6_000,
                nextRunAt: 86_400_000,
            })
            expect(settled?.run).toMatchObject({
                status: 'completed',
                summary: 'All clear.',
                actionsTaken: ['draft'],
                totalTokens: 140,
                finishedAt: 6_000,
            })
            expect(settled?.automation).toMatchObject({
                lastRunAt: 6_000,
                nextRunAt: 86_400_000,
                consecutiveFailures: 0,
                status: 'active',
            })
            // Settling twice is a no-op.
            expect(await store.finishAutomationRun(first!.id, { status: 'completed' })).toBeNull()
            const runs = await store.listAutomationRuns(automation.id)
            expect(runs.map(run => run.id)).toEqual([first!.id])
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('pauses after three consecutive failures and a completion resets the counter', async () => {
        const { database } = await openTestDatabase()
        try {
            await seed(database)
            const store = createAgenticAutomationStore(database, { now: () => 1_000 })
            const automation = await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Flaky',
                instructions: 'Run.',
                triggerKind: 'manual',
            })
            async function fail(at: number) {
                const run = await store.startAutomationRun({
                    automationId: automation.id,
                    projectId: 'project-a',
                    triggeredBy: 'manual',
                    triggeredByUserId: 'ada',
                    startedAt: at,
                })
                return store.finishAutomationRun(run!.id, {
                    status: 'failed',
                    errorMessage: 'boom',
                    finishedAt: at + 1,
                })
            }
            expect((await fail(10))?.automation).toMatchObject({
                consecutiveFailures: 1,
                status: 'active',
            })
            expect((await fail(20))?.automation).toMatchObject({
                consecutiveFailures: 2,
                status: 'active',
            })
            // A budget-blocked run is not the agent's fault: it must not
            // spend one of the remaining attempts.
            const blocked = await store.startAutomationRun({
                automationId: automation.id,
                projectId: 'project-a',
                triggeredBy: 'manual',
                triggeredByUserId: 'ada',
                startedAt: 25,
            })
            expect(
                (
                    await store.finishAutomationRun(blocked!.id, {
                        status: 'budget_exceeded',
                        errorMessage: 'cap',
                        finishedAt: 26,
                    })
                )?.automation
            ).toMatchObject({ consecutiveFailures: 2, status: 'active' })

            const third = await fail(30)
            expect(third?.automation).toMatchObject({
                consecutiveFailures: 3,
                status: 'paused',
                pausedReason: 'Paused after 3 failed runs in a row. Fix the cause, then resume it.',
            })

            // Resuming clears the counter; a completion keeps it cleared.
            const resumed = await store.setAutomationStatus(
                'project-a',
                automation.id,
                'active',
                null,
                40
            )
            expect(resumed).toMatchObject({
                status: 'active',
                pausedReason: null,
                consecutiveFailures: 0,
            })
            expect((await fail(50))?.automation.consecutiveFailures).toBe(1)
            const ok = await store.startAutomationRun({
                automationId: automation.id,
                projectId: 'project-a',
                triggeredBy: 'manual',
                triggeredByUserId: 'ada',
                startedAt: 60,
            })
            expect(
                (
                    await store.finishAutomationRun(ok!.id, {
                        status: 'completed',
                        summary: 'Fine.',
                        finishedAt: 61,
                    })
                )?.automation
            ).toMatchObject({ consecutiveFailures: 0, status: 'active' })
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('deleting an automation deletes its runs', async () => {
        const { database } = await openTestDatabase()
        try {
            await seed(database)
            const store = createAgenticAutomationStore(database, { now: () => 1_000 })
            const automation = await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Short lived',
                instructions: 'Run.',
                triggerKind: 'manual',
            })
            const run = await store.startAutomationRun({
                automationId: automation.id,
                projectId: 'project-a',
                triggeredBy: 'manual',
                triggeredByUserId: 'ada',
            })
            expect(await store.deleteAutomation('project-a', automation.id)).toBe(true)
            expect(await store.getAutomation('project-a', automation.id)).toBeNull()
            expect(await store.getAutomationRun(run!.id)).toBeNull()
            expect(await store.deleteAutomation('project-a', automation.id)).toBe(false)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('a manual run is refused while another run is still running', async () => {
        const { database } = await openTestDatabase()
        try {
            await seed(database)
            const store = createAgenticAutomationStore(database, { now: () => 1_000 })
            const automation = await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Guarded',
                instructions: 'Run.',
                triggerKind: 'manual',
            })
            expect(await store.hasRunningAutomationRun(automation.id)).toBe(false)
            const first = await store.startAutomationRun({
                automationId: automation.id,
                projectId: 'project-a',
                triggeredBy: 'manual',
                triggeredByUserId: 'ada',
            })
            expect(first?.status).toBe('running')
            expect(await store.hasRunningAutomationRun(automation.id)).toBe(true)
            expect(
                await store.startAutomationRun({
                    automationId: automation.id,
                    projectId: 'project-a',
                    triggeredBy: 'manual',
                    triggeredByUserId: 'ada',
                })
            ).toBeNull()
            await store.finishAutomationRun(first!.id, {
                status: 'completed',
                summary: 'Fine.',
                finishedAt: 2_000,
            })
            expect(await store.hasRunningAutomationRun(automation.id)).toBe(false)
            expect(
                await store.startAutomationRun({
                    automationId: automation.id,
                    projectId: 'project-a',
                    triggeredBy: 'manual',
                    triggeredByUserId: 'ada',
                })
            ).not.toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('lists active event automations and runs each happening once per identity', async () => {
        const { database } = await openTestDatabase()
        try {
            await seed(database)
            const store = createAgenticAutomationStore(database, { now: () => 1_000 })
            const listener = await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Comment watcher',
                instructions: 'Draft a reply.',
                triggerKind: 'event',
                eventKind: 'comment_received',
            })
            expect(listener).toMatchObject({ triggerKind: 'event', eventKind: 'comment_received' })
            await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Feed watcher',
                instructions: 'Summarize.',
                triggerKind: 'event',
                eventKind: 'feed_item',
            })
            const pausedListener = await store.createAutomation({
                projectId: 'project-a',
                ownerUserId: 'ada',
                name: 'Paused watcher',
                instructions: 'Draft a reply.',
                triggerKind: 'event',
                eventKind: 'comment_received',
            })
            await store.setAutomationStatus('project-a', pausedListener.id, 'paused', 'Paused.')

            const listed = await store.listActiveEventAutomations('project-a', 'comment_received')
            expect(listed.map(item => item.id)).toEqual([listener.id])
            expect(
                (await store.listActiveEventAutomations('project-b', 'comment_received')).map(
                    item => item.id
                )
            ).toEqual([])

            const first = await store.startAutomationRun({
                automationId: listener.id,
                projectId: 'project-a',
                triggeredBy: 'event',
                eventKind: 'comment_received',
                eventKey: 'pub-1:comment-1',
            })
            expect(first).toMatchObject({
                triggeredBy: 'event',
                eventKind: 'comment_received',
                eventKey: 'pub-1:comment-1',
            })
            // The same happening never claims a second run, even while the
            // first is still running.
            expect(
                await store.startAutomationRun({
                    automationId: listener.id,
                    projectId: 'project-a',
                    triggeredBy: 'event',
                    eventKind: 'comment_received',
                    eventKey: 'pub-1:comment-1',
                })
            ).toBeNull()
            // A distinct happening claims its own run alongside it.
            expect(
                await store.startAutomationRun({
                    automationId: listener.id,
                    projectId: 'project-a',
                    triggeredBy: 'event',
                    eventKind: 'comment_received',
                    eventKey: 'pub-1:comment-2',
                })
            ).not.toBeNull()
            // An event automation without an event kind is refused.
            await expect(
                store.createAutomation({
                    projectId: 'project-a',
                    ownerUserId: 'ada',
                    name: 'Broken',
                    instructions: 'Run.',
                    triggerKind: 'event',
                })
            ).rejects.toThrow('An event automation needs an event kind')
        } finally {
            await closeTestDatabase(database)
        }
    })
})
