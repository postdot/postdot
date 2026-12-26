import { describe, expect, it } from 'bun:test'

import {
    CLIENT_APPROVED_NOTIFICATION_TITLE,
    CLIENT_CHANGES_NOTIFICATION_TITLE,
    personalNotificationEventKinds,
    type ChannelProfileDefinition,
} from '@postdot/core'

import { createAccessStore } from './access-store'
import { runActingThrough } from './acting-through'
import { createEventJournalStore } from './event-journal-store'
import { createManualStore } from './manual-store'
import { createNotificationDestinationSecretCipher } from './notification-destination-secret-crypto'
import { createNotificationStore } from './notification-store'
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
        channelIds: ['email', 'ntfy', 'telegram'],
        emailChannelId: 'email',
        createId,
        now,
    })
    const append = (
        id: string,
        name: string,
        actorId: string = actor.id,
        occurredAt = eventTime,
        payload: Readonly<Record<string, unknown>> = {}
    ) =>
        journal.append({
            id,
            projectId: project.id,
            actorId,
            name,
            version: 1,
            subject: { type: 'publication', id: publication.id },
            payload,
            occurredAt,
        })
    return { database, access, project, actor, publication, channel, store, append }
}

/** The actor row a granted member already has, so a test can name them in an event. */
async function reviewerActor(
    fixture: Awaited<ReturnType<typeof createFixture>>,
    userId: string
): Promise<{ readonly id: string }> {
    const row = await fixture.database.sql
        .statement<{ readonly id: string }, [string, string]>(
            'select id from actors where project_id = ?1 and subject_id = ?2'
        )
        .get(fixture.project.id, userId)
    if (row === null) throw new Error(`No actor for ${userId}`)
    return row
}

/** The actor a review link creates for the person outside the project. */
async function addReviewerActor(
    fixture: Awaited<ReturnType<typeof createFixture>>,
    id: string,
    displayName: string
): Promise<string> {
    await fixture.database.sql
        .statement(
            `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
             values (?1, ?2, 'human', ?3, ?4, ?5, ?5)`
        )
        .run(id, fixture.project.id, `reviewer:${id}`, displayName, eventTime)
    return id
}

describe('personal notification store', () => {
    it('keeps a choice for every kind of alert and every channel it offers', async () => {
        const fixture = await createFixture()
        try {
            for (const kind of personalNotificationEventKinds)
                for (const channel of ['email', 'ntfy', 'telegram'])
                    expect(
                        await fixture.store.setPreference('owner', kind, channel, true)
                    ).toMatchObject({ eventKind: kind, enabled: true })
            await expect(
                fixture.store.setPreference('owner', 'manual_due', 'pigeon', true)
            ).rejects.toThrow('unknown')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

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
            expect(failed.context).toEqual({
                postTitle: 'Release notes are ready',
                channelName: 'Release notes',
            })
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
                await store.setPreference(userId, 'publication_failed', 'telegram', true)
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

    it('tells a person what their own agent asked, when it is theirs to decide', async () => {
        const fixture = await createFixture()
        try {
            const { store, project } = fixture
            const inbox = createNotificationStore(fixture.database, { now: () => eventTime })
            for (const userId of ['owner', 'editor']) {
                await store.setChannelConfig(userId, 'telegram', {
                    configuration: { chatId: `chat-${userId}` },
                    secret: `token-${userId}`,
                })
                await store.setPreference(userId, 'approval_waiting', 'telegram', true)
            }
            // The editor's own posts wait for somebody else, whoever wrote them.
            await fixture.database.sql
                .statement(
                    "update project_user_grants set requires_approval = 1 where user_id = 'editor'"
                )
                .run()
            const editorActor = await reviewerActor(fixture, 'editor')
            const asked = (id: string, subjectId: string, actorId: string) =>
                runActingThrough({ kind: 'agent', name: 'Claude', subjectId }, () =>
                    fixture.append(id, 'publication.approval_requested', actorId)
                )
            await asked('by-owner-agent', 'owner', fixture.actor.id)
            await asked('by-editor-agent', 'editor', editorActor.id)

            await store.project(project.id)
            await inbox.project(project.id)
            expect(await store.listDeliveries('owner')).toHaveLength(2)
            expect(await store.listDeliveries('editor')).toHaveLength(1)
            expect(
                await fixture.database.sql
                    .statement(
                        `select recipient_user_id as who, count(*) as n from notifications
                         group by recipient_user_id order by who`
                    )
                    .all()
            ).toEqual([
                { who: 'editor', n: 1 },
                { who: 'owner', n: 2 },
            ])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('sends a client decision to the member who shared the link and the post author', async () => {
        const fixture = await createFixture()
        try {
            const { store, project } = fixture
            for (const userId of ['owner', 'editor', 'viewer']) {
                await store.setChannelConfig(userId, 'telegram', {
                    configuration: { chatId: `chat-${userId}` },
                    secret: `token-${userId}`,
                })
                await store.setPreference(userId, 'client_review_decided', 'telegram', true)
            }
            const editorActorId = (await reviewerActor(fixture, 'editor')).id
            const reviewerActorId = await addReviewerActor(fixture, 'reviewer-1', 'Camille Roux')
            // The editor shared the link, the owner wrote the post, a client decided it.
            await fixture.append(
                'review-1',
                'publication.review_link_decided',
                reviewerActorId,
                eventTime,
                {
                    reviewLinkId: 'link-1',
                    reviewerName: 'Camille Roux',
                    decision: 'approved',
                    sharedByActorId: editorActorId,
                }
            )

            expect((await store.project(project.id)).created).toBe(2)
            const owner = await store.listDeliveries('owner')
            expect(owner.map(delivery => delivery.eventKind)).toEqual(['client_review_decided'])
            expect(owner[0]!.title).toBe(CLIENT_APPROVED_NOTIFICATION_TITLE)
            expect(owner[0]!.severity).toBe('success')
            expect(owner[0]!.context).toEqual({
                postTitle: 'Release notes are ready',
                channelName: 'Release notes',
                reviewer: 'Camille Roux',
                decision: 'approved',
            })
            expect(owner[0]!.urlPath).toBe(
                `/dashboard/projects/${project.id}/publications/${fixture.publication.id}`
            )
            expect(
                (await store.listDeliveries('editor')).map(delivery => delivery.channel)
            ).toEqual(['telegram'])
            // A viewer did not share the link and did not write the post.
            expect(await store.listDeliveries('viewer')).toEqual([])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('notifies a member who shared their own post once, and respects the kind being off', async () => {
        const fixture = await createFixture()
        try {
            const { store, project } = fixture
            await store.setChannelConfig('owner', 'telegram', {
                configuration: { chatId: 'chat-owner' },
                secret: 'token-owner',
            })
            await store.setPreference('owner', 'client_review_decided', 'telegram', true)
            // The author shared the link themselves: one person, one delivery.
            await fixture.append(
                'review-2',
                'publication.review_link_decided',
                fixture.actor.id,
                eventTime,
                {
                    reviewerName: 'Camille Roux',
                    decision: 'changes_requested',
                    sharedByActorId: fixture.actor.id,
                }
            )

            expect((await store.project(project.id)).created).toBe(1)
            const decisions = await store.listDeliveries('owner')
            expect(decisions).toHaveLength(1)
            expect(decisions[0]!.title).toBe(CLIENT_CHANGES_NOTIFICATION_TITLE)
            expect(decisions[0]!.severity).toBe('warning')
            expect(decisions[0]!.context.decision).toBe('changes_requested')

            // Turning the kind off leaves the next decision on the post only.
            await store.setPreference('owner', 'client_review_decided', 'telegram', false)
            await fixture.append(
                'review-3',
                'publication.review_link_decided',
                fixture.actor.id,
                eventTime + 1_000,
                {
                    reviewerName: 'Camille Roux',
                    decision: 'approved',
                    sharedByActorId: fixture.actor.id,
                }
            )
            expect((await store.project(project.id)).created).toBe(0)
            expect(await store.listDeliveries('owner')).toHaveLength(1)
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

    it('rejects blank channel ids and non-string configuration values', async () => {
        const fixture = await createFixture()
        try {
            const { store } = fixture
            await expect(
                store.setChannelConfig('owner', ' ', { configuration: { topic: 'ok' } })
            ).rejects.toThrow('channel')
            await expect(
                store.setChannelConfig('owner', 'ntfy', {
                    configuration: { topic: 7 as unknown as string },
                })
            ).rejects.toThrow('configuration')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('retires the stored secret when the token is cleared', async () => {
        const fixture = await createFixture()
        try {
            const { store } = fixture
            await store.setChannelConfig('owner', 'telegram', {
                configuration: { chatId: '42' },
                secret: 'bot-token-one',
            })
            await store.setChannelConfig('owner', 'telegram', {
                configuration: { chatId: '42' },
                secret: null,
            })
            expect(await store.resolveChannelTarget('owner', 'telegram')).toMatchObject({
                secret: null,
            })
            const state = await fixture.database.sql
                .statement<{ state: string }, [string]>(`
                    select state from user_notification_channel_secrets
                    where user_id = ?1 and channel = 'telegram'
                `)
                .get('owner')
            expect(state?.state).toBe('retired')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('fails pending deliveries of a retired project instead of leaving them pending', async () => {
        const fixture = await createFixture()
        try {
            const { store, project } = fixture
            await store.setChannelConfig('owner', 'ntfy', {
                configuration: { topic: 'postdot-owner' },
            })
            await store.setPreference('owner', 'manual_due', 'ntfy', true)
            await fixture.append('due-1', 'publication.due')
            await store.project(project.id)
            expect((await store.listDeliveries('owner'))[0]?.state).toBe('pending')
            await fixture.database.sql
                .statement(
                    'insert into resource_lifecycles (kind, resource_id, name, state, actor_id, impact_json, updated_at) values (?, ?, ?, ?, ?, ?, ?)'
                )
                .run(
                    'project',
                    project.id,
                    project.id,
                    'archived',
                    fixture.actor.id,
                    '{}',
                    eventTime
                )
            await store.recoverExpiredClaims(eventTime + 10_000)
            expect((await store.listDeliveries('owner'))[0]?.state).toBe('failed')
            expect(await store.getNextAttemptAt()).toBeNull()
            expect(
                await store.claimNextDueJob({
                    actorId: 'worker-1',
                    claimToken: 'claim-x',
                    now: eventTime + 20_000,
                    leaseExpiresAt: eventTime + 80_000,
                })
            ).toBeNull()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('stores and resolves the account language', async () => {
        const fixture = await createFixture()
        try {
            const { store } = fixture
            expect(await store.resolveUserLanguage('owner')).toBeNull()
            await store.setUserLanguage('owner', 'de')
            expect(await store.resolveUserLanguage('owner')).toBe('de')
            expect((await store.getSettings('owner')).language).toBe('de')
            await expect(store.setUserLanguage('owner', 'deutsch-land!')).rejects.toThrow(
                'language'
            )
            await store.setUserLanguage('owner', null)
            expect(await store.resolveUserLanguage('owner')).toBeNull()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})
