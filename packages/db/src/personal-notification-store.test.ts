import { describe, expect, it } from 'bun:test'

import type { ChannelProfileDefinition } from '@postdot/core'

import { createAccessStore } from './access-store'
import { createEventJournalStore } from './event-journal-store'
import { createManualStore } from './manual-store'
import { createNotificationDestinationSecretCipher } from './notification-destination-secret-crypto'
import { createPersonalNotificationStore } from './personal-notification-store'
import { closeTestDatabase, openTestDatabase } from './testing'

const profile: ChannelProfileDefinition = {
    id: 'personal-provider',
    version: 1,
    profileHash: 'sha256:personal-provider-v1',
    schemaHash: 'sha256:personal-provider-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: { body: { type: 'string', minLength: 1 } },
        required: ['body'],
        additionalProperties: false,
    },
    fieldBindings: [{ id: 'body', semantic: 'primary_text', path: '/body' }],
    capabilities: {
        revision: 'inbox-v1',
        textFields: [
            { bindingId: 'body', acceptedSourceFormats: ['plain_text'], maxLength: 1_000 },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: { kind: 'built_in', contractId: 'personal-provider', revision: 'v1' },
}

const eventTime = 1_800_000_000_000

async function createFixture() {
    const database = (await openTestDatabase()).database
    let nextId = 0
    const createId = () => `generated-${++nextId}`
    const now = () => eventTime
    await database.sql.exec(`
        insert into "user" (id, name, email, email_verified, created_at, updated_at) values
            ('owner', 'Owner', 'owner@example.test', 1, 1, 1),
            ('editor', 'Editor', 'editor@example.test', 1, 1, 1),
            ('viewer', 'Viewer', 'viewer@example.test', 1, 1, 1)
    `)
    const access = createAccessStore(database, { createId, now })
    await access.claimFirstAccount({ userId: 'owner' })
    const workspace = (await access.getDefaultWorkspace())!
    for (const userId of ['editor', 'viewer']) {
        await database.sql
            .statement(
                'insert into instance_memberships (id, user_id, role, state, created_at, updated_at) values (?, ?, ?, ?, ?, ?)'
            )
            .run(`membership-${userId}`, userId, 'member', 'enabled', 1, 1)
        await database.sql
            .statement(
                'insert into member (id, organization_id, user_id, role, created_at) values (?, ?, ?, ?, ?)'
            )
            .run(`workspace-member-${userId}`, workspace.organizationId, userId, 'member', 1)
    }
    const manual = createManualStore(database, { createId, now })
    const { project, actor } = await manual.createProject({
        workspaceId: workspace.id,
        name: 'Alerts',
        subjectId: 'owner',
        displayName: 'Owner',
    })
    await access.ensureProjectOwnerMembership({ projectId: project.id, userId: 'owner' })
    await access.grantProjectUserAccess({ projectId: project.id, userId: 'editor', role: 'editor' })
    await access.grantProjectUserAccess({ projectId: project.id, userId: 'viewer', role: 'viewer' })
    const channel = (await manual.createChannel({
        projectId: project.id,
        subjectId: 'owner',
        name: 'Release notes',
        profile,
    }))!
    const created = (await manual.createPost({
        projectId: project.id,
        subjectId: 'owner',
        sourceContent: {
            body: { format: 'plain_text', text: 'Release notes are ready' },
            media: [],
        },
        publications: [{ channelId: channel.id, deliveryMode: 'manual', scheduledAt: eventTime }],
    }))!
    const publication = created.publications[0]!
    const journal = createEventJournalStore(database)
    const store = createPersonalNotificationStore(database, {
        cipher: createNotificationDestinationSecretCipher({
            keyId: 'personal-test-v1',
            key: new Uint8Array(32).fill(7),
        }),
        createId,
        now,
    })
    const append = (id: string, name: string, actorId: string = actor.id, occurredAt = eventTime) =>
        journal.append({
            id,
            projectId: project.id,
            actorId,
            name,
            version: 1,
            subject: { type: 'publication', id: publication.id },
            occurredAt,
        })
    return { database, access, project, actor, publication, channel, store, append }
}

describe('personal notification store', () => {
    it('sends only opted-in event and channel pairs, once per event', async () => {
        const fixture = await createFixture()
        try {
            const { store, project } = fixture
            await store.setChannelConfig('owner', 'ntfy', {
                configuration: { serverUrl: 'https://ntfy.sh', topic: 'postdot-owner' },
                secret: 'tk_owner_secret',
            })
            await store.setPreference('owner', 'publication_failed', 'ntfy', true)
            await store.setPreference('owner', 'publication_failed', 'telegram', true)
            await store.setPreference('owner', 'manual_due', 'ntfy', true)

            await fixture.append('failed-1', 'publication.execution.failed')
            await fixture.append('due-1', 'publication.due')
            expect((await store.project(project.id)).created).toBe(2)
            // Replaying the projection creates nothing new.
            expect((await store.project(project.id)).created).toBe(0)

            const deliveries = await store.listDeliveries('owner')
            expect(deliveries.map(delivery => `${delivery.eventKind}:${delivery.channel}`)).toEqual(
                ['manual_due:ntfy', 'publication_failed:ntfy']
            )
            const failed = deliveries.find(delivery => delivery.eventKind === 'publication_failed')!
            expect(failed.title).toBe('Publication failed')
            expect(failed.body).toBe('Release notes are ready on Release notes failed to publish.')
            expect(failed.urlPath).toBe(
                `/dashboard/projects/${project.id}/publications/${fixture.publication.id}`
            )
            expect(failed.configuration).toEqual({
                serverUrl: 'https://ntfy.sh',
                topic: 'postdot-owner',
            })
            expect(await store.resolveSecretForClaim(failed)).toBe('tk_owner_secret')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('routes an approval only to editors other than the requester', async () => {
        const fixture = await createFixture()
        try {
            const { store, project, access } = fixture
            for (const userId of ['owner', 'editor', 'viewer']) {
                await store.setChannelConfig(userId, 'telegram', {
                    configuration: { chatId: `chat-${userId}` },
                    secret: `token-${userId}`,
                })
                await store.setPreference(userId, 'approval_waiting', 'telegram', true)
            }
            // The owner requested the approval; the editor can decide it.
            const ownerActor = fixture.actor.id
            await fixture.append('approval-1', 'publication.approval_requested', ownerActor)
            expect((await store.project(project.id)).created).toBe(1)
            expect(
                (await store.listDeliveries('editor')).map(delivery => delivery.channel)
            ).toEqual(['telegram'])
            expect(await store.listDeliveries('owner')).toEqual([])
            expect(await store.listDeliveries('viewer')).toEqual([])
            expect(await access.canAccessProject(project.id, 'editor', 'editor')).toBe(true)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('never returns secrets in settings and rotates them on save', async () => {
        const fixture = await createFixture()
        try {
            const { store } = fixture
            await store.setChannelConfig('owner', 'telegram', {
                configuration: { chatId: '12345' },
                secret: 'bot-token-one',
            })
            let settings = await store.getSettings('owner')
            const telegram = settings.channels.find(item => item.channel === 'telegram')!
            expect(telegram).toMatchObject({
                configured: true,
                configuration: { chatId: '12345' },
                secretSet: true,
            })
            expect(JSON.stringify(settings)).not.toContain('bot-token-one')
            expect(await store.resolveChannelTarget('owner', 'telegram')).toMatchObject({
                secret: 'bot-token-one',
            })

            await store.setChannelConfig('owner', 'telegram', {
                configuration: { chatId: '67890' },
            })
            expect(await store.resolveChannelTarget('owner', 'telegram')).toMatchObject({
                configuration: { chatId: '67890' },
                secret: 'bot-token-one',
            })

            await store.setChannelConfig('owner', 'telegram', {
                configuration: { chatId: '67890' },
                secret: 'bot-token-two',
            })
            expect(await store.resolveChannelTarget('owner', 'telegram')).toMatchObject({
                secret: 'bot-token-two',
            })
            settings = await store.getSettings('owner')
            expect(JSON.stringify(settings)).not.toContain('bot-token-two')

            await store.clearChannelConfig('owner', 'telegram')
            expect(await store.resolveChannelTarget('owner', 'telegram')).toBeNull()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('claims, retries with backoff input and completes deliveries', async () => {
        const fixture = await createFixture()
        try {
            const { store, project } = fixture
            await store.setChannelConfig('owner', 'ntfy', {
                configuration: { topic: 'postdot-owner' },
            })
            await store.setPreference('owner', 'manual_due', 'ntfy', true)
            await fixture.append('due-1', 'publication.due')
            await store.project(project.id)

            const claimed = await store.claimNextDueJob({
                actorId: 'worker-1',
                claimToken: 'claim-1',
                now: eventTime + 1_000,
                leaseExpiresAt: eventTime + 61_000,
            })
            expect(claimed?.eventKind).toBe('manual_due')
            expect(claimed?.attempts).toBe(1)
            expect(await store.startExternalEffect(claimed!.id, 'claim-1', eventTime + 2_000)).toBe(
                true
            )
            expect(
                await store.completeExternalEffect({
                    jobId: claimed!.id,
                    claimToken: 'claim-1',
                    completedAt: eventTime + 3_000,
                    outcome: {
                        type: 'retryable_failure',
                        effectOccurred: false,
                        errorMessage: 'ntfy unavailable',
                    },
                    retryAt: eventTime + 63_000,
                })
            ).toBe('retry_scheduled')

            expect(
                await store.claimNextDueJob({
                    actorId: 'worker-1',
                    claimToken: 'claim-2',
                    now: eventTime + 4_000,
                    leaseExpiresAt: eventTime + 64_000,
                })
            ).toBeNull()
            const retried = await store.claimNextDueJob({
                actorId: 'worker-1',
                claimToken: 'claim-3',
                now: eventTime + 63_000,
                leaseExpiresAt: eventTime + 123_000,
            })
            expect(retried?.attempts).toBe(2)
            await store.startExternalEffect(retried!.id, 'claim-3', eventTime + 63_500)
            expect(
                await store.completeExternalEffect({
                    jobId: retried!.id,
                    claimToken: 'claim-3',
                    completedAt: eventTime + 64_000,
                    outcome: { type: 'published' },
                })
            ).toBe('published')
            expect((await store.listDeliveries('owner'))[0]?.state).toBe('delivered')
            expect(await store.getNextAttemptAt()).toBeNull()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('rejects invalid channel configuration', async () => {
        const fixture = await createFixture()
        try {
            const { store } = fixture
            await expect(
                store.setChannelConfig('owner', 'ntfy', { configuration: { topic: 'bad/topic' } })
            ).rejects.toThrow('ntfy topic')
            await expect(
                store.setChannelConfig('owner', 'telegram', { configuration: { chatId: '1' } })
            ).rejects.toThrow('bot token')
            await expect(
                store.setChannelConfig('owner', 'ntfy', {
                    configuration: { serverUrl: 'https://user:pass@ntfy.sh', topic: 'ok' },
                })
            ).rejects.toThrow('credentials')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})
