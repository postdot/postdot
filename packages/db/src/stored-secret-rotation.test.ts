import { expect, test } from 'bun:test'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
    providerApplicationPolicies,
    providerStoredSecretGroups,
} from '../../../apps/api/src/providers/registry'
import { createAssistantConnectionsStore } from './assistant-connections-store'
import { createAssistantPeopleStore } from './assistant-people-store'
import type { DatabaseHandle } from './client'
import { createSecretCipher, type SecretKeyOptions } from './encrypted-secret-crypto'
import {
    createInstallationAssistantSettingsStore,
    createInstallationEmailSettingsStore,
    createInstallationOidcSettingsStore,
    createInstallationTranscriptionSettingsStore,
    createInstallationWebSearchSettingsStore,
} from './installation-email-settings-store'
import { createManualStore } from './manual-store'
import { createAuthorizationAttemptStore } from './oauth-authorization-attempt-store'
import { createProjectBrowserSessionsStore } from './project-browser-sessions-store'
import { createProjectServiceStore } from './project-service-store'
import { createProviderApplicationStore } from './provider-application-store'
import { createPublisherCredentialCipher } from './publisher-credential-crypto'
import { runPortableMigrations } from './sql/migrator'
import { describeSchema } from './sql/schema-introspection'
import { testEngines } from './sql/test-engines'
import {
    adoptRestoredSecrets,
    initializeStoredSecretKey,
    resolveStoredSecretKey,
    rotateStoredSecrets,
    storedSecretGroups,
    verifyStoredSecrets,
} from './stored-secret-rotation'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'
import { exportDatabase, importDatabase } from './transfer'
import { createWebhookSecretCipher } from './webhook-secret-crypto'
import { createWebhookStore } from './webhook-store'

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
    }, 20_000)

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

    test(`rotates project browser session keys while keeping saved .aes archives readable on ${engine.name}`, async () => {
        const { database, close } = await engine.open()
        const directory = await mkdtemp(join(tmpdir(), 'postdot-browser-rotation-'))
        try {
            await runPortableMigrations(database)
            const time = 1_800_000_000_000
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('person', 'Person', 'person@postdot.test', 1, ?1, ?1)`
                )
                .run(time)
            const manual = createManualStore(database, { now: () => time })
            const { project } = await manual.createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Browser Rotation',
                subjectId: 'person',
                displayName: 'Person',
            })

            const beforeProfiles = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({ ...initial, domain: 'postdot.project-browser-session' }),
                () => time
            )
            const created = await beforeProfiles.getOrCreate(project.id, 'my-blog')

            // Encrypt a profile archive using the exact sidecar AES-256-GCM wire format.
            const archivePath = join(directory, `${created.archiveId}.aes`)
            const nonce = randomBytes(12)
            const cipher = createCipheriv(
                'aes-256-gcm',
                Buffer.from(created.profileKey, 'hex'),
                nonce
            )
            cipher.setAAD(Buffer.from(created.archiveId))
            const ciphertext = Buffer.concat([
                cipher.update(Buffer.from('session=saved-login-token')),
                cipher.final(),
            ])
            await writeFile(archivePath, Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]))

            const both = source([
                ['v1', oldKey],
                ['rotated', newKey],
            ])
            await initializeStoredSecretKey(database, both)
            expect(await rotateStoredSecrets(database, both, 'rotated')).toEqual({
                activeKeyId: 'rotated',
                remaining: 0,
            })

            const retired = source([['rotated', newKey]], 'rotated')
            const active = await resolveStoredSecretKey(database, retired)
            expect(await verifyStoredSecrets(database, active)).toEqual({
                activeKeyId: 'rotated',
                remaining: 0,
            })

            const afterProfiles = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({ ...active, domain: 'postdot.project-browser-session' }),
                () => time
            )
            const rotated = await afterProfiles.read(project.id, 'my-blog')
            expect(rotated).not.toBeNull()
            expect(rotated!.archiveId).toBe(created.archiveId)
            expect(rotated!.profileKey).toBe(created.profileKey)

            const raw = await readFile(archivePath)
            const decipher = createDecipheriv(
                'aes-256-gcm',
                Buffer.from(rotated!.profileKey, 'hex'),
                raw.subarray(0, 12)
            )
            decipher.setAAD(Buffer.from(rotated!.archiveId))
            decipher.setAuthTag(raw.subarray(12, 28))
            const plaintext = Buffer.concat([
                decipher.update(raw.subarray(28)),
                decipher.final(),
            ]).toString('utf8')
            expect(plaintext).toBe('session=saved-login-token')
        } finally {
            await close()
            await rm(directory, { recursive: true, force: true })
        }
    })
}

test('registers every encrypted column for rotation and verification', async () => {
    const { database } = await openTestDatabase()
    try {
        const { tables } = await describeSchema(database)
        const encrypted = Object.entries(tables).flatMap(([table, description]) =>
            Object.keys(description.columns)
                .filter(name => name.endsWith('ciphertext'))
                .map(name => `${table}.${name}`)
        )
        const registered = [...storedSecretGroups, ...providerStoredSecretGroups].flatMap(group =>
            group.columns.map(field => `${group.table}.${field.ciphertext}`)
        )
        expect(encrypted.length).toBeGreaterThan(0)
        expect(registered.toSorted()).toEqual(encrypted.toSorted())
    } finally {
        await closeTestDatabase(database)
    }
})

test('rotates every stored secret so its own store reads it with only the new key', async () => {
    const { database } = await openTestDatabase()
    try {
        const time = 1_800_000_000_000
        const manual = createManualStore(database, { now: () => time })
        const project = await manual.createProject({
            workspaceId: await seedTestWorkspace(database),
            name: 'Rotation',
            subjectId: 'human-1',
            displayName: 'Operator',
        })
        const channel = await manual.createChannel({
            projectId: project.project.id,
            subjectId: 'human-1',
            name: 'LinkedIn',
        })
        if (channel === null) throw new Error('Expected a channel')
        await database.sql
            .statement(
                `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                 values ('person', 'Person', 'person@postdot.test', 1, ?1, ?1)`
            )
            .run(time)

        let sequence = 0
        const stores = (keys: SecretKeyOptions) => {
            const cipher = (domain: string) => createSecretCipher({ ...keys, domain })
            const assistant = cipher('postdot.installation-assistant')
            return {
                ...settings(database, keys),
                assistant: createInstallationAssistantSettingsStore(database, assistant),
                transcription: createInstallationTranscriptionSettingsStore(
                    database,
                    cipher('postdot.installation-transcription')
                ),
                webSearch: createInstallationWebSearchSettingsStore(
                    database,
                    cipher('postdot.installation-web-search')
                ),
                services: createProjectServiceStore(database, cipher('postdot.project-service')),
                connections: createAssistantConnectionsStore(database, assistant),
                people: createAssistantPeopleStore(database, cipher('postdot.assistant-people')),
                browserProfiles: createProjectBrowserSessionsStore(
                    database,
                    cipher('postdot.project-browser-session'),
                    () => time
                ),
                applications: createProviderApplicationStore(database, {
                    policies: providerApplicationPolicies,
                    cipher: cipher('postdot.provider-application'),
                    now: () => time,
                    createId: () => `application-${++sequence}`,
                }),
                webhooks: createWebhookStore(database, {
                    cipher: createWebhookSecretCipher(keys),
                    createId: () => `webhook-${++sequence}`,
                    now: () => time,
                }),
                attempts: createAuthorizationAttemptStore(database, {
                    cipher: createPublisherCredentialCipher(keys),
                    now: () => time,
                    createId: () => `attempt-${++sequence}`,
                    ttlMs: 60_000,
                    validateReturnPath: path => path,
                }),
            }
        }

        const before = stores(initial)
        await before.email.write('mail-secret')
        await before.oidc.write('sign-in-secret')
        await before.assistant.write('assistant-secret')
        await before.transcription.write('transcription-secret')
        await before.webSearch.write('web-search-secret')
        const secret = crypto.randomUUID()
        await before.services.saveApplication('google-drive', 'client', secret)
        const serviceId = await before.services.create({
            project: project.project.id,
            user: 'person',
            service: 'github',
            client: null,
            account: 'reader',
            rights: null,
            expires: null,
            secret,
        })
        await before.connections.upsertConnection({
            id: 'connection',
            provider: 'openai',
            label: 'Team',
            baseUrl: '',
            enabled: true,
            modelsJson: '[]',
            contextWindow: null,
            apiKey: 'connection-secret',
        })
        await before.people.write('person', 'key-1', 'person-secret', time)
        const browserProfile = await before.browserProfiles.getOrCreate(
            project.project.id,
            'default'
        )
        const application = await before.applications.createProviderApplication({
            providerId: 'linkedin',
            name: 'LinkedIn',
            clientId: 'client',
            clientSecret: 'client-secret',
            createdByUserId: 'person',
        })
        if (application.kind !== 'created') throw new Error('Expected an application')
        const webhook = await before.webhooks.create({
            projectId: project.project.id,
            subjectId: 'human-1',
            url: 'https://hooks.example.com/postdot',
            events: ['publication.due'],
        })
        const webhookRotation = await before.webhooks.rotateSecret({
            projectId: project.project.id,
            subscriptionId: webhook!.subscription.id,
            subjectId: 'human-1',
        })
        const attempt = {
            projectId: project.project.id,
            channelId: channel.id,
            connectedByActorId: project.actor.id,
            providerId: 'linkedin',
            callbackUri: 'https://postdot.example.com/api/oauth/linkedin/callback',
            scopes: ['openid'],
            returnPath: '/projects',
            stateDigest: new Uint8Array(32).fill(4),
            codeVerifier: 'v'.repeat(43),
            providerState: 'provider-state',
        } as const
        expect((await before.attempts.createAuthorizationAttempt(attempt)).kind).toBe('created')

        const both = source([
            ['v1', oldKey],
            ['rotated', newKey],
        ])
        expect(await rotateStoredSecrets(database, both, 'rotated')).toEqual({
            activeKeyId: 'rotated',
            remaining: 0,
        })

        const after = stores({ keyId: 'rotated', key: newKey })
        expect((await after.services.application('google-drive'))?.clientSecret === secret).toBe(
            true
        )
        expect(await after.email.read()).toBe('mail-secret')
        expect(await after.oidc.read()).toBe('sign-in-secret')
        expect(await after.assistant.read()).toBe('assistant-secret')
        expect(await after.transcription.read()).toBe('transcription-secret')
        expect(await after.webSearch.read()).toBe('web-search-secret')
        expect(
            await after.services.locked(
                project.project.id,
                'github',
                serviceId,
                async record => (await record.read()) === secret
            )
        ).toBe(true)
        expect((await after.connections.readConnection('connection'))?.apiKey).toBe(
            'connection-secret'
        )
        expect((await after.people.read('person'))?.token).toBe('person-secret')
        expect(await after.browserProfiles.read(project.project.id, 'default')).toMatchObject({
            archiveId: browserProfile.archiveId,
            profileKey: browserProfile.profileKey,
        })
        expect(
            (await after.applications.resolveProviderApplication('linkedin'))?.clientSecret
        ).toBe('client-secret')
        expect(
            await after.webhooks.resolveSigningSecrets(project.project.id, webhook!.subscription.id)
        ).toMatchObject({ current: webhookRotation!.secret, previous: webhook!.secret })
        expect(
            await after.attempts.consumeAuthorizationAttempt({
                stateDigest: attempt.stateDigest,
                connectedByActorId: attempt.connectedByActorId,
                providerId: attempt.providerId,
                callbackUri: attempt.callbackUri,
            })
        ).toMatchObject({
            kind: 'consumed',
            codeVerifier: attempt.codeVerifier,
            providerState: attempt.providerState,
        })

        // The same database on a server that never had that key (a restore, SPEC-029): it
        // starts, keeps the records a person made and asks for their secrets again.
        const stranger = source([['v1', new Uint8Array(32).fill(44)]])
        expect(await adoptRestoredSecrets(database, both)).toBe('kept')
        expect(await adoptRestoredSecrets(database, stranger)).toBe('lost')
        const adopted = await initializeStoredSecretKey(database, stranger)
        expect(await verifyStoredSecrets(database, adopted)).toEqual({
            activeKeyId: 'v1',
            remaining: 0,
        })
        const there = stores(adopted)
        expect(await there.email.read()).toBeNull()
        expect(await there.services.application('google-drive')).toBeNull()
        expect(await there.services.list(project.project.id)).toEqual([])
        expect(await there.connections.readConnection('connection')).toBeNull()
        const states = await database.sql
            .statement<{ readonly state: string }>(
                `select state from provider_application_configurations
                 union all select state from webhook_subscriptions`
            )
            .all()
        expect(states.map(row => row.state)).toEqual(['disabled', 'paused'])
    } finally {
        await closeTestDatabase(database)
    }
})
