import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DatabaseHandle } from './client'
import { createSecretCipher, type SecretKeyOptions } from './encrypted-secret-crypto'
import {
    createInstallationEmailSettingsStore,
    createInstallationOidcSettingsStore,
} from './installation-email-settings-store'
import { runPortableMigrations } from './sql/migrator'
import { testEngines } from './sql/test-engines'
import {
    initializeStoredSecretKey,
    resolveStoredSecretKey,
    rotateStoredSecrets,
    verifyStoredSecrets,
} from './stored-secret-rotation'
import { exportDatabase, importDatabase } from './transfer'

const oldKey = new Uint8Array(32).fill(11)
const newKey = new Uint8Array(32).fill(22)
const initial = { keyId: 'v1', key: oldKey }

function source(pairs: [string, Uint8Array][], initialKeyId = 'v1') {
    return { initialKeyId, keys: new Map(pairs) }
}

function settings(database: DatabaseHandle, keys: SecretKeyOptions) {
    return {
        email: createInstallationEmailSettingsStore(
            database,
            createSecretCipher({ ...keys, domain: 'postdot.installation-email' })
        ),
        oidc: createInstallationOidcSettingsStore(
            database,
            createSecretCipher({ ...keys, domain: 'postdot.installation-oidc' })
        ),
    }
}

for (const engine of testEngines) {
    test(`resumes a partially rotated backup on ${engine.name}`, async () => {
        const original = await engine.open()
        const restored = await engine.open()
        const directory = await mkdtemp(join(tmpdir(), 'postdot-rotation-'))
        try {
            await runPortableMigrations(original.database)
            const legacy = settings(original.database, initial)
            await legacy.email.write('mail-secret')
            await legacy.oidc.write('sign-in-secret')
            const both = source([
                ['v1', oldKey],
                ['rotated', newKey],
            ])
            await initializeStoredSecretKey(original.database, both)

            expect(
                await rotateStoredSecrets(original.database, both, 'rotated', { maxBatches: 1 })
            ).toEqual({ activeKeyId: 'rotated', remaining: 1 })
            const live = settings(
                original.database,
                await resolveStoredSecretKey(original.database, both)
            )
            expect(await live.email.read()).toBe('mail-secret')
            expect(await live.oidc.read()).toBe('sign-in-secret')
            await expect(legacy.email.read()).rejects.toMatchObject({ code: 'unknown_key' })

            const wrong = new Uint8Array(32).fill(33)
            const wrongActive = source([
                ['v1', oldKey],
                ['rotated', wrong],
            ])
            await expect(
                rotateStoredSecrets(original.database, wrongActive, 'rotated')
            ).rejects.toThrow('does not match the saved active secret key')

            const backup = join(directory, 'mixed')
            await exportDatabase(original.database, backup)
            await importDatabase(restored.database, backup)
            expect(await rotateStoredSecrets(restored.database, both, 'rotated')).toEqual({
                activeKeyId: 'rotated',
                remaining: 0,
            })

            const retired = source([['rotated', newKey]], 'rotated')
            const active = await resolveStoredSecretKey(restored.database, retired)
            expect(await verifyStoredSecrets(restored.database, active)).toEqual({
                activeKeyId: 'rotated',
                remaining: 0,
            })
            const current = settings(restored.database, active)
            expect(await current.email.read()).toBe('mail-secret')
            expect(await current.oidc.read()).toBe('sign-in-secret')
        } finally {
            await original.close()
            await restored.close()
            await rm(directory, { recursive: true, force: true })
        }
    })

    test(`rejects wrong key material before changing any envelopes on ${engine.name}`, async () => {
        const { database, close } = await engine.open()
        try {
            await runPortableMigrations(database)
            const legacy = settings(database, initial)
            await legacy.email.write('mail-secret')
            await legacy.oidc.write('sign-in-secret')
            const wrong = new Uint8Array(32).fill(33)
            const wrongSource = source([
                ['v1', wrong],
                ['rotated', newKey],
            ])
            await expect(rotateStoredSecrets(database, wrongSource, 'rotated')).rejects.toThrow(
                'Could not authenticate stored secrets'
            )
            expect(await legacy.email.read()).toBe('mail-secret')
            expect(await legacy.oidc.read()).toBe('sign-in-secret')
            expect((await resolveStoredSecretKey(database, source([['v1', oldKey]]))).keyId).toBe(
                'v1'
            )
        } finally {
            await close()
        }
    })
}
