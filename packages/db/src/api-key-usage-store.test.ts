import { describe, expect, it } from 'bun:test'

import { createAgentOnboardingStore, createApiKeyUsageStore } from './api-key-usage-store'
import { closeTestDatabase, openTestDatabase } from './testing'

const now = 1_800_000_000_000

async function createFixture() {
    const opened = await openTestDatabase()
    const sql = opened.database.sql
    const insertUser = sql.statement(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values (?1, ?2, ?3, 1, ?4, ?4)`
    )
    await insertUser.run('user-1', 'Ada', 'ada@postdot.test', now)
    await insertUser.run('user-2', 'Bo', 'bo@postdot.test', now)
    const insertKey = sql.statement(
        `insert into apikey (id, reference_id, key, created_at, updated_at)
         values (?1, 'user-1', ?2, ?3, ?3)`
    )
    await insertKey.run('key-1', 'hash-1', now)
    await insertKey.run('key-2', 'hash-2', now)
    return opened
}

describe('api key usage store', () => {
    it('records the first use once and keeps it while last use moves', async () => {
        const opened = await createFixture()
        try {
            const store = createApiKeyUsageStore(opened.database)
            const first = await store.recordUse('key-1', 'Claude Code', now)
            expect(first.firstUse).toBe(true)
            expect(first.usage).toEqual({
                lastUsedAt: now,
                lastClient: 'Claude Code',
                firstUsedAt: now,
                firstClient: 'Claude Code',
            })

            // Inside the write window the call records nothing new.
            const second = await store.recordUse('key-1', 'Postdot CLI', now + 5_000)
            expect(second.firstUse).toBe(false)
            expect(second.usage).toBeNull()
            expect((await store.readUsage(['key-1'])).get('key-1')).toEqual({
                lastUsedAt: now,
                lastClient: 'Claude Code',
                firstUsedAt: now,
                firstClient: 'Claude Code',
            })

            // Past the window the next call lands.
            await store.recordUse('key-1', 'Postdot CLI', now + 61_000)
            const usage = await store.readUsage(['key-1', 'key-2', 'key-1'])
            expect(usage.size).toBe(1)
            expect(usage.get('key-1')).toEqual({
                lastUsedAt: now + 61_000,
                lastClient: 'Postdot CLI',
                firstUsedAt: now,
                firstClient: 'Claude Code',
            })
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('writes once for a hundred calls inside one minute', async () => {
        const opened = await createFixture()
        try {
            const store = createApiKeyUsageStore(opened.database)
            let firstUses = 0
            for (let index = 0; index < 100; index += 1) {
                const recorded = await store.recordUse('key-1', 'Claude Code', now + index * 500)
                if (recorded.firstUse) firstUses += 1
            }
            expect(firstUses).toBe(1)
            // Every call after the first landed inside the window, so the stored
            // row still shows the first call: one write for the whole burst.
            expect((await store.readUsage(['key-1'])).get('key-1')).toEqual({
                lastUsedAt: now,
                lastClient: 'Claude Code',
                firstUsedAt: now,
                firstClient: 'Claude Code',
            })
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('removes usage with its key', async () => {
        const opened = await createFixture()
        try {
            const store = createApiKeyUsageStore(opened.database)
            await store.recordUse('key-2', 'Codex', now)
            await opened.database.sql.statement('delete from apikey where id = ?1').run('key-2')
            expect((await store.readUsage(['key-2'])).size).toBe(0)
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})

describe('agent onboarding store', () => {
    it('keeps the dismissal per user across saves', async () => {
        const opened = await createFixture()
        try {
            const store = createAgentOnboardingStore(opened.database)
            expect(await store.readDismissedAt('user-1')).toBeNull()

            await store.dismiss('user-1', now + 10)
            expect(await store.readDismissedAt('user-1')).toBe(now + 10)
            expect(await store.readDismissedAt('user-2')).toBeNull()

            await store.dismiss('user-1', now + 20)
            expect(await store.readDismissedAt('user-1')).toBe(now + 20)

            await store.restore('user-1')
            expect(await store.readDismissedAt('user-1')).toBeNull()
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
