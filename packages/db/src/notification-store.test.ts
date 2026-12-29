import { describe, expect, it } from 'bun:test'

import { CLIENT_APPROVED_NOTIFICATION_TITLE, DomainInvariantError } from '@postdot/core'

import { createAccessStore } from './access-store'
import { createEventJournalStore } from './event-journal-store'
import { createManualStore } from './manual-store'
import { createNotificationStore } from './notification-store'
import {
    closeTestDatabase,
    dropRejectingTrigger,
    installRejectingTrigger,
    openTestDatabase,
    seedTestWorkspace,
} from './testing'

const eventTime = 1_800_000_000_000
const operationTime = eventTime + 1_000

async function createFixture() {
    const database = (await openTestDatabase()).database
    let nextId = 0
    const createId = () => `generated-${++nextId}`
    const manual = createManualStore(database, { createId, now: () => eventTime - 1_000 })
    const project = await manual.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Postdot',
        subjectId: 'human-1',
        displayName: 'First human',
    })
    await database.sql.exec(`
        insert into "user" (id, name, email, email_verified, created_at, updated_at)
        values ('human-1', 'First human', 'human-1@example.test', 1, 1, 1)
    `)
    await database.sql
        .statement(
            'insert into instance_memberships (id, user_id, role, state, created_at, updated_at) values (?, ?, ?, ?, ?, ?)'
        )
        .run('membership-human-1', 'human-1', 'member', 'enabled', 1, 1)
    await database.sql
        .statement(
            'insert into member (id, organization_id, user_id, role, created_at) values (?, ?, ?, ?, ?)'
        )
        .run('workspace-member-human-1', 'test-workspace', 'human-1', 'member', 1)
    await createAccessStore(database).ensureProjectOwnerMembership({
        projectId: project.project.id,
        userId: 'human-1',
    })
    const journal = createEventJournalStore(database)
    const notifications = createNotificationStore(database, {
        createId,
        now: () => operationTime,
    })
    return { database, manual, project, journal, notifications }
}

async function grantEditor(
    fixture: Awaited<ReturnType<typeof createFixture>>,
    userId: string,
    projectId: string
) {
    await fixture.database.sql
        .statement(
            'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?, ?, ?, 1, 1, 1) on conflict(id) do nothing'
        )
        .run(userId, userId, `${userId}@example.test`)
    await fixture.database.sql
        .statement(
            'insert into instance_memberships (id, user_id, role, state, created_at, updated_at) values (?, ?, ?, ?, ?, ?) on conflict(user_id) do nothing'
        )
        .run(`membership-${userId}`, userId, 'member', 'enabled', 1, 1)
    await fixture.database.sql
        .statement(
            'insert into member (id, organization_id, user_id, role, created_at) values (?, ?, ?, ?, ?) on conflict(id) do nothing'
        )
        .run(`workspace-member-${userId}`, 'test-workspace', userId, 'member', 1)
    await createAccessStore(fixture.database).grantProjectUserAccess({
        projectId,
        userId,
        role: 'editor',
    })
}

function appendPublicationEvent(
    fixture: Awaited<ReturnType<typeof createFixture>>,
    input: { readonly id: string; readonly name: string; readonly version?: number }
) {
    return fixture.journal.append({
        id: input.id,
        projectId: fixture.project.project.id,
        actorId: fixture.project.actor.id,
        name: input.name,
        version: input.version ?? 1,
        subject: { type: 'publication', id: `publication-${input.id}` },
        occurredAt: eventTime,
    })
}

describe('notification store', () => {
    it('projects supported outcomes once for human actors only', async () => {
        const fixture = await createFixture()
        try {
            await fixture.database.sql
                .statement(`insert into actors (
                    id, project_id, kind, subject_id, display_name, created_at, updated_at
                ) values ('human-2', ?1, 'human', 'subject-2', 'Second human', 1, 1),
                         ('machine-1', ?1, 'api_token', 'token-1', 'Machine', 1, 1)`)
                .run(fixture.project.project.id)
            await grantEditor(fixture, 'subject-2', fixture.project.project.id)
            await appendPublicationEvent(fixture, {
                id: 'event-succeeded',
                name: 'publication.execution.succeeded',
            })
            await appendPublicationEvent(fixture, {
                id: 'event-claimed',
                name: 'publication.execution.claimed',
            })

            expect(await fixture.notifications.project(fixture.project.project.id)).toEqual({
                scanned: 3,
                created: 2,
                hasMore: false,
            })
            expect(await fixture.notifications.project(fixture.project.project.id)).toEqual({
                scanned: 0,
                created: 0,
                hasMore: false,
            })
            expect(
                await fixture.database.sql
                    .statement<{ recipientActorId: string }, []>(
                        'select recipient_actor_id as recipientActorId from notifications order by recipient_actor_id'
                    )
                    .all()
            ).toEqual([
                { recipientActorId: fixture.project.actor.id },
                { recipientActorId: 'human-2' },
            ])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('stops streaming project notifications to an editor who lost access', async () => {
        const fixture = await createFixture()
        const { database, project, notifications } = fixture
        try {
            const projectId = project.project.id
            await grantEditor(fixture, 'editor', projectId)
            await database.sql
                .statement(
                    "insert into actors (id, project_id, kind, subject_id, display_name) values ('editor-actor', ?1, 'human', 'editor', 'Editor')"
                )
                .run(projectId)
            expect(await notifications.listProjectIdsForUser('editor')).toEqual([projectId])
            expect(
                await createAccessStore(database).removeProjectUserAccess(projectId, 'editor')
            ).toBe(true)
            expect(await notifications.listProjectIdsForUser('editor')).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('sends a client decision to the link sharer and the post author, once each', async () => {
        const fixture = await createFixture()
        try {
            const projectId = fixture.project.project.id
            await grantEditor(fixture, 'subject-2', projectId)
            await fixture.database.sql
                .statement(`insert into actors (
                    id, project_id, kind, subject_id, display_name, created_at, updated_at
                ) values ('sharer-actor', ?1, 'human', 'subject-2', 'Second human', 1, 1),
                         ('reviewer-actor', ?1, 'human', 'reviewer:link-1', 'Camille Roux', 1, 1)`)
                .run(projectId)
            const channel = (await fixture.manual.createChannel({
                projectId,
                subjectId: 'human-1',
                name: 'Release notes',
            }))!
            const created = (await fixture.manual.createPost({
                projectId,
                subjectId: 'human-1',
                sourceContent: {
                    body: { format: 'plain_text', text: 'Release notes are ready' },
                    media: [],
                },
                publications: [
                    { channelId: channel.id, deliveryMode: 'manual', scheduledAt: eventTime },
                ],
            }))!
            const publicationId = created.publications[0]!.id
            const appendDecision = (id: string, sharedByActorId: string, occurredAt: number) =>
                fixture.journal.append({
                    id,
                    projectId,
                    actorId: 'reviewer-actor',
                    name: 'publication.review_link_decided',
                    version: 1,
                    subject: { type: 'publication', id: publicationId },
                    payload: {
                        reviewerName: 'Camille Roux',
                        decision: 'approved',
                        sharedByActorId,
                    },
                    occurredAt,
                })
            // The editor shared the link on a post the owner wrote.
            await appendDecision('review-decided-1', 'sharer-actor', eventTime)
            expect(await fixture.notifications.project(projectId)).toMatchObject({
                created: 2,
                hasMore: false,
            })
            const rows = await fixture.database.sql
                .statement<{ recipientUserId: string; kind: string; title: string }, []>(
                    `select recipient_user_id as recipientUserId, kind, title
                     from notifications order by recipient_user_id`
                )
                .all()
            expect(rows).toEqual([
                {
                    recipientUserId: 'human-1',
                    kind: 'client_review_decided',
                    title: CLIENT_APPROVED_NOTIFICATION_TITLE,
                },
                {
                    recipientUserId: 'subject-2',
                    kind: 'client_review_decided',
                    title: CLIENT_APPROVED_NOTIFICATION_TITLE,
                },
            ])

            // An author who shared the link hears about the next decision once.
            await appendDecision('review-decided-2', fixture.project.actor.id, eventTime + 1_000)
            expect(await fixture.notifications.project(projectId)).toMatchObject({
                created: 1,
                hasMore: false,
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('notifies live editors only and never the approval requester', async () => {
        const fixture = await createFixture()
        try {
            await grantEditor(fixture, 'editor-1', fixture.project.project.id)
            await fixture.database.sql
                .statement(
                    'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?, ?, ?, 1, 1, 1) on conflict(id) do nothing'
                )
                .run('viewer-1', 'viewer-1', 'viewer-1@example.test')
            await fixture.database.sql
                .statement(
                    'insert into instance_memberships (id, user_id, role, state, created_at, updated_at) values (?, ?, ?, ?, ?, ?) on conflict(user_id) do nothing'
                )
                .run('membership-viewer-1', 'viewer-1', 'member', 'enabled', 1, 1)
            await fixture.database.sql
                .statement(
                    'insert into member (id, organization_id, user_id, role, created_at) values (?, ?, ?, ?, ?) on conflict(id) do nothing'
                )
                .run('workspace-member-viewer-1', 'test-workspace', 'viewer-1', 'member', 1)
            await createAccessStore(fixture.database).grantProjectUserAccess({
                projectId: fixture.project.project.id,
                userId: 'viewer-1',
                role: 'viewer',
            })
            await fixture.database.sql
                .statement(`insert into actors (
                    id, project_id, kind, subject_id, display_name, created_at, updated_at
                ) values ('editor-actor', ?1, 'human', 'editor-1', 'Editor', 1, 1),
                         ('viewer-actor', ?1, 'human', 'viewer-1', 'Viewer', 1, 1)`)
                .run(fixture.project.project.id)
            await appendPublicationEvent(fixture, {
                id: 'event-failed',
                name: 'publication.execution.failed',
            })
            await appendPublicationEvent(fixture, {
                id: 'event-approval',
                name: 'publication.approval_requested',
            })
            await fixture.notifications.project(fixture.project.project.id)
            const rows = await fixture.database.sql
                .statement<{ recipientUserId: string; kind: string }, []>(
                    'select recipient_user_id as recipientUserId, kind from notifications order by recipient_user_id, kind'
                )
                .all()
            expect(rows).toEqual([
                { recipientUserId: 'editor-1', kind: 'approval_waiting' },
                { recipientUserId: 'editor-1', kind: 'publication_failed' },
                { recipientUserId: 'human-1', kind: 'publication_failed' },
            ])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('uses default preferences and suppresses only future matching items', async () => {
        const fixture = await createFixture()
        try {
            expect(
                await fixture.notifications.listPreferences(fixture.project.project.id, 'human-1')
            ).toEqual([
                { kind: 'publication_published', inAppEnabled: true },
                { kind: 'publication_failed', inAppEnabled: true },
                { kind: 'publication_ambiguous', inAppEnabled: true },
                { kind: 'webhook_paused', inAppEnabled: true },
                { kind: 'approval_waiting', inAppEnabled: true },
                { kind: 'manual_due', inAppEnabled: true },
                { kind: 'client_review_decided', inAppEnabled: true },
                { kind: 'post_comment_mention', inAppEnabled: true },
                { kind: 'connection_needs_attention', inAppEnabled: true },
                { kind: 'post_assigned', inAppEnabled: true },
            ])
            await fixture.notifications.updatePreference({
                projectId: fixture.project.project.id,
                subjectId: 'human-1',
                kind: 'publication_failed',
                inAppEnabled: false,
            })
            await appendPublicationEvent(fixture, {
                id: 'event-failed',
                name: 'publication.execution.failed',
            })
            await appendPublicationEvent(fixture, {
                id: 'event-ambiguous',
                name: 'publication.execution.ambiguous',
            })

            await fixture.notifications.project(fixture.project.project.id)
            expect(
                (
                    await fixture.notifications.list({
                        projectId: fixture.project.project.id,
                        subjectId: 'human-1',
                    })
                )?.items.map(notification => notification.kind)
            ).toEqual(['publication_ambiguous'])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('keeps every kind it announces, and the notices that follow it', async () => {
        const fixture = await createFixture()
        try {
            const projectId = fixture.project.project.id
            await grantEditor(fixture, 'editor-1', projectId)
            await fixture.database.sql
                .statement(`insert into actors (
                    id, project_id, kind, subject_id, display_name, created_at, updated_at
                ) values ('colleague', ?1, 'human', 'editor-1', 'Colleague', 1, 1)`)
                .run(projectId)
            const facts = [
                ['post.assigned', 'post', { postId: 'post-1', assigneeUserId: 'human-1' }],
                [
                    'post_comment.created',
                    'post_comment',
                    { postId: 'post-1', mentionUserIds: ['human-1'] },
                ],
                ['channel.connection.attention', 'channel', { channelName: 'Field Notes' }],
            ] as const
            for (const [index, [name, type, payload]] of facts.entries())
                await fixture.journal.append({
                    id: `event-${name}`,
                    projectId,
                    actorId: 'colleague',
                    name,
                    version: 1,
                    occurredAt: eventTime + index,
                    subject: { type, id: `${type}-1` },
                    payload,
                })
            await appendPublicationEvent(fixture, {
                id: 'event-after',
                name: 'publication.execution.failed',
            })
            await fixture.notifications.project(projectId)
            const listed = await fixture.notifications.list({ projectId, subjectId: 'human-1' })
            expect(new Set(listed?.items.map(({ kind }) => kind))).toEqual(
                new Set([
                    'post_assigned',
                    'post_comment_mention',
                    'connection_needs_attention',
                    'publication_failed',
                ])
            )
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('advances past unsupported versions and resumes from its durable cursor', async () => {
        const fixture = await createFixture()
        try {
            await appendPublicationEvent(fixture, {
                id: 'event-future',
                name: 'publication.execution.succeeded',
                version: 2,
            })
            expect(await fixture.notifications.project(fixture.project.project.id, 1)).toEqual({
                scanned: 1,
                created: 0,
                hasMore: true,
            })

            const restarted = createNotificationStore(fixture.database, {
                createId: () => crypto.randomUUID(),
                now: () => operationTime,
            })
            await appendPublicationEvent(fixture, {
                id: 'event-supported',
                name: 'publication.execution.succeeded',
            })
            while ((await restarted.project(fixture.project.project.id, 1)).hasMore) {}

            expect(
                (
                    await restarted.list({
                        projectId: fixture.project.project.id,
                        subjectId: 'human-1',
                    })
                )?.items.map(notification => notification.sourceEventId)
            ).toEqual(['event-supported'])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('rolls back inbox writes when cursor advancement fails', async () => {
        const fixture = await createFixture()
        try {
            await appendPublicationEvent(fixture, {
                id: 'event-rollback',
                name: 'publication.execution.failed',
            })
            await installRejectingTrigger(fixture.database, {
                name: 'reject_notification_cursor',
                table: 'notification_projection_cursors',
                timing: 'before',
                event: 'insert',
                message: 'cursor rejected',
            })

            await expect(
                fixture.notifications.project(fixture.project.project.id)
            ).rejects.toThrow()
            expect(
                (
                    await fixture.database.sql
                        .statement<{ count: number }, []>(
                            'select count(*) as count from notifications'
                        )
                        .get()
                )?.count
            ).toBe(0)

            await dropRejectingTrigger(fixture.database, 'reject_notification_cursor')
            expect((await fixture.notifications.project(fixture.project.project.id)).created).toBe(
                1
            )
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('supersedes an undone delivered notice in lists and unread counts, per member, without resurrection', async () => {
        const fixture = await createFixture()
        try {
            const appendPublished = (id: string, subjectId: string, occurredAt: number) =>
                fixture.journal.append({
                    id,
                    projectId: fixture.project.project.id,
                    actorId: fixture.project.actor.id,
                    name: 'publication.published',
                    version: 1,
                    subject: { type: 'publication', id: subjectId },
                    occurredAt,
                })
            await appendPublished('delivered-a', 'publication-a', eventTime)
            await appendPublished('delivered-b', 'publication-b', eventTime + 1_000)
            await fixture.notifications.project(fixture.project.project.id)

            const projectList = () =>
                fixture.notifications.list({
                    projectId: fixture.project.project.id,
                    subjectId: 'human-1',
                })
            const before = (await projectList())?.items ?? []
            expect(before.map(item => item.subject.id).sort()).toEqual([
                'publication-a',
                'publication-b',
            ])
            const retiredId = before.find(item => item.subject.id === 'publication-a')?.id
            expect(
                await fixture.notifications.countUnread(fixture.project.project.id, 'human-1')
            ).toBe(2)
            expect(await fixture.notifications.countUnreadForUser('human-1')).toBe(2)

            // Undoing publication-a's manual publish supersedes only its notice, in
            // the project list, the user list and both unread counts (PUB-03).
            await fixture.database.sql
                .statement(
                    `insert into audit_events (
                        id, project_id, actor_id, action, entity_type, entity_id, metadata_json, created_at
                    ) values ('undo-a', ?1, ?2, 'publication.publish_undone', 'publication', 'publication-a', '{}', ?3)`
                )
                .run(fixture.project.project.id, fixture.project.actor.id, eventTime + 5_000)

            expect(((await projectList())?.items ?? []).map(item => item.subject.id)).toEqual([
                'publication-b',
            ])
            expect(
                (await fixture.notifications.listForUser({ userId: 'human-1' })).items.map(
                    item => item.subject.id
                )
            ).toEqual(['publication-b'])
            expect(
                await fixture.notifications.countUnread(fixture.project.project.id, 'human-1')
            ).toBe(1)
            expect(await fixture.notifications.countUnreadForUser('human-1')).toBe(1)
            expect(
                (
                    await fixture.notifications.list({
                        projectId: fixture.project.project.id,
                        subjectId: 'human-1',
                        includeArchived: true,
                    })
                )?.items.map(item => item.id)
            ).not.toContain(retiredId)

            // A new publish can share the undo timestamp. Only the earlier notice retires.
            await appendPublished('delivered-a-again', 'publication-a', eventTime + 5_000)
            await fixture.notifications.project(fixture.project.project.id)
            const after = (await projectList())?.items ?? []
            expect(after.map(item => item.subject.id).sort()).toEqual([
                'publication-a',
                'publication-b',
            ])
            expect(after.map(item => item.id)).not.toContain(retiredId)
            expect(
                await fixture.notifications.countUnread(fixture.project.project.id, 'human-1')
            ).toBe(2)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('keeps read and archive transitions idempotent and project isolated', async () => {
        const fixture = await createFixture()
        try {
            await appendPublicationEvent(fixture, {
                id: 'event-lifecycle',
                name: 'publication.execution.ambiguous',
            })
            await fixture.notifications.project(fixture.project.project.id)
            const notification = (
                await fixture.notifications.list({
                    projectId: fixture.project.project.id,
                    subjectId: 'human-1',
                })
            )?.items[0]
            expect(notification).toBeDefined()
            expect(
                await fixture.notifications.countUnread(fixture.project.project.id, 'human-1')
            ).toBe(1)

            const firstRead = await fixture.notifications.markRead(
                fixture.project.project.id,
                notification?.id ?? '',
                'human-1'
            )
            const secondRead = await fixture.notifications.markRead(
                fixture.project.project.id,
                notification?.id ?? '',
                'human-1'
            )
            expect(secondRead?.readAt).toBe(firstRead?.readAt)
            expect(
                await fixture.notifications.countUnread(fixture.project.project.id, 'human-1')
            ).toBe(0)

            const archived = await fixture.notifications.archive(
                fixture.project.project.id,
                notification?.id ?? '',
                'human-1'
            )
            expect(archived?.archivedAt).toBe(operationTime)
            expect(
                (
                    await fixture.notifications.list({
                        projectId: fixture.project.project.id,
                        subjectId: 'human-1',
                    })
                )?.items
            ).toEqual([])
            expect(
                (
                    await fixture.notifications.list({
                        projectId: fixture.project.project.id,
                        subjectId: 'human-1',
                        includeArchived: true,
                    })
                )?.items[0]?.id
            ).toBe(notification?.id)
            expect(
                await fixture.notifications.markRead(
                    fixture.project.project.id,
                    notification?.id ?? '',
                    'other-human'
                )
            ).toBeNull()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('rejects unbounded reads and unknown project identities', async () => {
        const fixture = await createFixture()
        try {
            await expect(
                fixture.notifications.list({
                    projectId: fixture.project.project.id,
                    subjectId: 'human-1',
                    limit: 101,
                })
            ).rejects.toThrow(DomainInvariantError)
            expect(
                await fixture.notifications.list({
                    projectId: fixture.project.project.id,
                    subjectId: 'unknown',
                })
            ).toBeNull()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('paginates more than the default limit at one timestamp without gaps or duplicates', async () => {
        const fixture = await createFixture()
        try {
            for (let index = 0; index < 55; index += 1) {
                await appendPublicationEvent(fixture, {
                    id: `event-${index}`,
                    name: 'publication.execution.succeeded',
                })
            }
            await fixture.notifications.project(fixture.project.project.id)

            const ids: string[] = []
            let before: string | null | undefined
            do {
                const page = await fixture.notifications.list({
                    projectId: fixture.project.project.id,
                    subjectId: 'human-1',
                    limit: 20,
                    before,
                })
                expect(page).not.toBeNull()
                ids.push(...(page?.items.map(item => item.id) ?? []))
                before = page?.nextCursor
            } while (before !== null && before !== undefined)

            expect(ids).toHaveLength(55)
            expect(new Set(ids).size).toBe(55)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('rejects malformed inbox cursors', async () => {
        const fixture = await createFixture()
        try {
            for (const before of [
                'invalid',
                'notification:1',
                'notification:01:item',
                'notification:1:',
            ]) {
                await expect(
                    fixture.notifications.list({
                        projectId: fixture.project.project.id,
                        subjectId: 'human-1',
                        before,
                    })
                ).rejects.toThrow(DomainInvariantError)
            }
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('builds one user inbox across projects and keeps projectless notifications supported', async () => {
        const fixture = await createFixture()
        try {
            const second = await fixture.manual.createProject({
                workspaceId: await seedTestWorkspace(fixture.database),
                name: 'Second project',
                subjectId: 'human-1',
                displayName: 'First human',
            })
            const secondEvent = await fixture.journal.append({
                id: 'event-second-project',
                projectId: second.project.id,
                actorId: second.actor.id,
                name: 'publication.execution.succeeded',
                version: 1,
                subject: { type: 'publication', id: 'publication-second-project' },
                occurredAt: eventTime + 1,
            })
            await createAccessStore(fixture.database).ensureProjectOwnerMembership({
                projectId: second.project.id,
                userId: 'human-1',
            })
            await fixture.notifications.project(second.project.id)

            await fixture.database.sql
                .statement(`insert into notifications (
                    id, project_id, recipient_user_id, recipient_actor_id, source_event_id,
                    kind, severity, subject_type, subject_id, title, body, created_at
                ) values ('global-notification', null, 'human-1', null, 'system-update-1',
                    'publication_ambiguous', 'warning', 'system', 'system-update-1',
                    'Postdot update available', 'A new Postdot update is available.', ?1)`)
                .run(eventTime + 2)

            const page = await fixture.notifications.listForUser({ userId: 'human-1' })
            expect(page.items.map(item => item.sourceEventId)).toEqual([
                'system-update-1',
                secondEvent.id,
            ])
            expect(page.items[0]?.projectId).toBeNull()
            expect(page.items[1]?.projectId).toBe(second.project.id)
            expect(await fixture.notifications.countUnreadForUser('human-1')).toBe(2)

            const read = await fixture.notifications.markReadForUser(
                'global-notification',
                'human-1'
            )
            expect(read?.readAt).toBe(operationTime)
            expect(await fixture.notifications.countUnreadForUser('human-1')).toBe(1)
            expect(
                await fixture.notifications.markReadForUser('global-notification', 'other-user')
            ).toBeNull()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('applies user preferences before project fallbacks during projection', async () => {
        const fixture = await createFixture()
        try {
            await fixture.notifications.updateUserPreference({
                userId: 'human-1',
                kind: 'publication_failed',
                inAppEnabled: false,
            })
            await appendPublicationEvent(fixture, {
                id: 'event-user-preference-failed',
                name: 'publication.execution.failed',
            })
            await fixture.notifications.project(fixture.project.project.id)

            expect((await fixture.notifications.listForUser({ userId: 'human-1' })).items).toEqual(
                []
            )
            expect(await fixture.notifications.listUserPreferences('human-1')).toContainEqual({
                kind: 'publication_failed',
                inAppEnabled: false,
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})
