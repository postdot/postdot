import { expect, test } from 'bun:test'

import { createAccessStore } from '../access-store'
import { createNotificationStore } from '../notification-store'
import { insertRow, seedTestProject } from '../testing'
import { loadPortableMigrations, runPortableMigrations } from './migrator'
import { testEngines } from './test-engines'

const at = 1_800_000_000_000
const rebuilt = [
    'notifications',
    'notification_user_preferences',
    'user_notification_preferences',
    'user_notification_deliveries',
]

for (const engine of testEngines) {
    test(`a project stopped at an assignment gets its notices back on ${engine.name}`, async () => {
        const { database, close } = await engine.open()
        try {
            const migrations = loadPortableMigrations()
            await runPortableMigrations(
                database,
                migrations.filter(migration => migration.id <= 100)
            )
            const { sql } = database
            const { project, actor } = await seedTestProject(database, {
                name: 'Field Notes',
                subjectId: 'reader',
                displayName: 'Reader',
            })
            await sql.exec(`
                insert into "user" (id, name, email, email_verified, created_at, updated_at)
                values ('reader', 'Reader', 'reader@example.test', 1, 1, 1);
                insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
                values ('m', 'reader', 'member', 'enabled', 1, 1);
                insert into member (id, organization_id, user_id, role, created_at)
                values ('w', 'test-workspace', 'reader', 'member', 1);
                insert into actors
                    (id, project_id, kind, subject_id, display_name, created_at, updated_at)
                values ('colleague', '${project.id}', 'human', 'colleague', 'Colleague', 1, 1);
            `)
            await createAccessStore(database).ensureProjectOwnerMembership({
                projectId: project.id,
                userId: 'reader',
            })
            const append = (id: string, name: string, type: string, actorId: string) =>
                insertRow(database, 'audit_events', {
                    id,
                    projectId: project.id,
                    actorId,
                    action: name,
                    entityType: type,
                    entityId: `${type}-${id}`,
                    metadataJson: JSON.stringify({ assigneeUserId: 'reader', postId: 'post' }),
                    createdAt: at,
                })
            const notify = (id: string, kind: string) =>
                insertRow(database, 'notifications', {
                    id: `notice-${id}`,
                    projectId: project.id,
                    recipientUserId: 'reader',
                    recipientActorId: actor.id,
                    sourceEventId: id,
                    kind,
                    severity: 'error',
                    subjectType: 'publication',
                    subjectId: `publication-${id}`,
                    title: 'Title',
                    body: 'Body',
                    createdAt: at,
                })
            await append('before', 'publication.execution.failed', 'publication', actor.id)
            await notify('before', 'publication_failed')
            await sql.exec(`
                insert into user_notification_preferences
                    (id, user_id, event_kind, channel, enabled, created_at, updated_at)
                values ('p', 'reader', 'manual_due', 'email', 1, 1, 2);
                insert into notification_user_preferences
                    (id, user_id, kind, in_app_enabled, created_at, updated_at)
                values ('u', 'reader', 'webhook_paused', 0, 1, 2);
                insert into user_notification_deliveries
                    (id, user_id, channel, event_kind, source_event_id, project_id,
                     configuration_json, severity, subject_type, subject_id, title, body, url_path,
                     state, next_attempt_at, delivered_at, created_at, updated_at, context_json)
                values ('d', 'reader', 'email', 'manual_due', 'before', '${project.id}',
                        '{}', 'warning', 'publication', 'x', 'Title', 'Body', '/x',
                        'delivered', 5, 6, 4, 6, '{"a":1}');
            `)

            await append('assigned', 'post.assigned', 'post', 'colleague')
            await append('after', 'publication.execution.failed', 'publication', actor.id)
            // The schema of that time refused the kind, which is what stopped the project.
            await expect(notify('assigned', 'post_assigned')).rejects.toThrow()

            const contents = async () =>
                Promise.all(
                    rebuilt.map(table =>
                        sql.statement(`select * from "${table}" order by id`).all()
                    )
                )
            const kept = await contents()
            expect(kept.map(rows => rows.length)).toEqual([1, 1, 1, 1])
            await runPortableMigrations(database, migrations)
            expect(await contents()).toEqual(kept)

            await createNotificationStore(database, { now: () => at }).project(project.id)
            const kinds = await sql
                .statement<{ kind: string }>('select kind from notifications order by kind')
                .all()
            expect(kinds.map(({ kind }) => kind)).toEqual([
                'post_assigned',
                'publication_failed',
                'publication_failed',
            ])
        } finally {
            await close()
        }
    })
}
