import { describe, expect, it } from 'bun:test'

import { createAssistantPeopleStore } from './assistant-people-store'
import { createSecretCipher } from './encrypted-secret-crypto'
import { createInstallationAssistantSettingsStore } from './installation-email-settings-store'
import { closeTestDatabase, openTestDatabase } from './testing'

const now = 1_800_000_000_000
const cipher = createSecretCipher({
    domain: 'postdot.installation-settings',
    keyId: 'primary',
    key: new Uint8Array(32).fill(5),
})

async function createFixture() {
    const opened = await openTestDatabase()
    const insertUser = opened.database.sql.statement(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values (?1, ?2, ?3, 1, ?4, ?4)`
    )
    await insertUser.run('user-1', 'Ada', 'ada@postdot.test', now)
    await insertUser.run('user-2', 'Bo', 'bo@postdot.test', now)
    return opened
}

describe('assistant people store', () => {
    it('keeps each person’s key encrypted and bound to that person', async () => {
        const opened = await createFixture()
        try {
            const store = createAssistantPeopleStore(opened.database, cipher)
            await store.write('user-1', 'key-1', 'postdot_pat_secret_token', now)
            expect(await store.read('user-1')).toEqual({
                userId: 'user-1',
                apiKeyId: 'key-1',
                token: 'postdot_pat_secret_token',
                lastActiveAt: now,
            })
            expect(await store.read('user-2')).toBeNull()

            const raw = await opened.database.sql
                .statement<{ readonly ciphertext: Uint8Array }, []>(
                    `select ciphertext from assistant_people`
                )
                .get()
            expect(Buffer.from(raw!.ciphertext).toString('utf8')).not.toContain('secret_token')

            // A record moved to another person cannot be decrypted.
            await opened.database.sql
                .statement(`update assistant_people set user_id = 'user-2'`)
                .run()
            await expect(store.read('user-2')).rejects.toThrow()
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('lists people inactive since a time and forgets them', async () => {
        const opened = await createFixture()
        try {
            const store = createAssistantPeopleStore(opened.database, cipher)
            await store.write('user-1', 'key-1', 'token-1', now)
            await store.write('user-2', 'key-2', 'token-2', now)
            await store.touch('user-2', now + 10_000)
            expect(await store.inactiveSince(now + 5_000)).toEqual(['user-1'])
            await store.delete('user-1')
            expect(await store.inactiveSince(now + 50_000)).toEqual(['user-2'])
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('stores the installation settings as one encrypted record', async () => {
        const opened = await createFixture()
        try {
            const store = createInstallationAssistantSettingsStore(opened.database, cipher)
            expect(await store.read()).toBeNull()
            await store.write('{"apiKey":"sk-provider"}')
            expect(await store.read()).toBe('{"apiKey":"sk-provider"}')
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
