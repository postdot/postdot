import { describe, expect, test } from 'bun:test'

import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createAssistantComposerStore } from './assistant-composer-store'

describe('assistant composer store', () => {
    test('the installation switch reads off until written, then round-trips', async () => {
        const { database } = await openTestDatabase()
        try {
            const store = createAssistantComposerStore(database, { now: () => 1000 })
            expect(await store.readEnabled()).toBe(false)
            await store.writeEnabled(true)
            expect(await store.readEnabled()).toBe(true)
            await store.writeEnabled(false)
            expect(await store.readEnabled()).toBe(false)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('a person opt-out reads false until written and round-trips per person', async () => {
        const { database } = await openTestDatabase()
        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('ada', 'Ada', 'ada@postdot.local', 0, 1, 1),
                            ('grace', 'Grace', 'grace@postdot.local', 0, 1, 1)`
                )
                .run()
            const store = createAssistantComposerStore(database, { now: () => 1000 })
            expect(await store.readOptOut('ada')).toBe(false)
            await store.writeOptOut('ada', true)
            expect(await store.readOptOut('ada')).toBe(true)
            expect(await store.readOptOut('grace')).toBe(false)
            await store.writeOptOut('ada', false)
            expect(await store.readOptOut('ada')).toBe(false)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('the usage counter increments per action and never stores text', async () => {
        const { database } = await openTestDatabase()
        try {
            const store = createAssistantComposerStore(database, { now: () => 1000 })
            expect(await store.readUsage()).toEqual({})
            await store.incrementUsage('improve')
            await store.incrementUsage('improve')
            await store.incrementUsage('translate')
            expect(await store.readUsage()).toEqual({ improve: 2, translate: 1 })
        } finally {
            await closeTestDatabase(database)
        }
    })
})
