import { describe, expect, it } from 'bun:test'

import {
    createAccessStore,
    createManualStore,
    createNotificationDestinationSecretCipher,
    createPersonalNotificationStore,
    createWeeklyDigestStore,
    type DatabaseHandle,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createWeeklyDigestPlanner } from './weekly-digest-planner'

const monday = Date.UTC(2026, 11, 21, 8) // Monday 09:00 in Europe/Paris.

async function fixture() {
    const database = (await openTestDatabase()).database
    await database.sql.exec(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at) values ('owner', 'Owner', 'owner@example.test', 1, 1, 1)`
    )
    const access = createAccessStore(database)
    await access.claimFirstAccount({ userId: 'owner' })
    const workspace = (await access.getDefaultWorkspace())!
    const project = await createManualStore(database).createProject({
        name: 'Field notes',
        subjectId: 'owner',
        displayName: 'Owner',
        workspaceId: workspace.id,
    })
    await access.ensureProjectOwnerMembership({ projectId: project.project.id, userId: 'owner' })
    const personal = createPersonalNotificationStore(database, {
        cipher: createNotificationDestinationSecretCipher({
            keyId: 'weekly-digest-test-v1',
            key: new Uint8Array(32).fill(7),
        }),
        channelIds: ['email'],
        emailChannelId: 'email',
    })
    const digest = createWeeklyDigestStore(database, {
        channelIds: ['email'],
        emailChannelId: 'email',
    })
    await personal.setPreference('owner', 'weekly_digest', 'email', true)
    await digest.setSchedule('owner', { weekday: 1, hour: 9, timeZone: 'Europe/Paris' })
    return { database, projectId: project.project.id, digest }
}

async function deliveryCount(database: DatabaseHandle): Promise<number> {
    const row = await database.sql
        .statement<{ readonly count: number }, []>(
            'select count(*) as count from user_weekly_digest_deliveries'
        )
        .get()
    return Number(row?.count ?? 0)
}

async function pendingCount(database: DatabaseHandle): Promise<number> {
    const row = await database.sql
        .statement<{ readonly count: number }, []>(
            "select count(*) as count from user_weekly_digest_deliveries where state = 'pending'"
        )
        .get()
    return Number(row?.count ?? 0)
}

describe('weekly digest worker', () => {
    it('sends one digest per member, project and week, even when it plans again', async () => {
        const { database, projectId, digest } = await fixture()
        try {
            let now = monday
            const planner = createWeeklyDigestPlanner({ store: digest, now: () => now })

            expect(await planner.planDue()).toBe(1)
            expect(await deliveryCount(database)).toBe(1)

            // A restart plans the same week again: the outbox week key refuses the second row.
            expect(await planner.planDue()).toBe(0)
            expect(await deliveryCount(database)).toBe(1)

            const claimed = await digest.claimNextDueJob({
                actorId: 'weekly-digest-worker',
                claimToken: 'claim-1',
                now,
                leaseExpiresAt: now + 60_000,
            })
            expect(claimed?.eventKind).toBe('weekly_digest')
            expect(claimed?.channel).toBe('email')
            expect(claimed?.projectId).toBe(projectId)
            expect(claimed?.urlPath).toBe(
                `/dashboard/projects/${encodeURIComponent(projectId)}/performance`
            )
            expect(claimed?.context.digest?.weekStart).toBe('2026-12-21')

            await digest.startExternalEffect(claimed!.id, 'claim-1', now)
            expect(
                await digest.completeExternalEffect({
                    jobId: claimed!.id,
                    claimToken: 'claim-1',
                    completedAt: now + 1_000,
                    outcome: { type: 'published' },
                })
            ).toBe('published')
            expect(await pendingCount(database)).toBe(0)

            // Planning the week that was already delivered adds nothing.
            now = monday + 60 * 60 * 1000
            expect(await planner.planDue()).toBe(0)
            expect(await deliveryCount(database)).toBe(1)

            // The next week is a new week, and gets its own digest.
            now = monday + 7 * 24 * 60 * 60 * 1000
            expect(await planner.planDue()).toBe(1)
            expect(await deliveryCount(database)).toBe(2)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('skips a project that is archived', async () => {
        const { database, projectId, digest } = await fixture()
        try {
            await database.sql
                .statement(
                    `insert into resource_lifecycles (kind, resource_id, name, state, revision, actor_id, impact_json, updated_at)
                     values ('project', ?1, 'Field notes', 'archived', 1, 'owner', '{}', 1)`
                )
                .run(projectId)
            const planner = createWeeklyDigestPlanner({ store: digest, now: () => monday })
            expect(await planner.planDue()).toBe(0)
            expect(await deliveryCount(database)).toBe(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('announces the next instant the member schedule fires', async () => {
        const { database, digest } = await fixture()
        try {
            expect(await digest.getNextDigestAt(monday - 1)).toBe(monday)
            expect(await digest.getNextDigestAt(monday)).toBe(monday + 7 * 24 * 60 * 60 * 1000)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
