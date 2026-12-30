import { describe, expect, test } from 'bun:test'

import type { DatabaseHandle } from './client'
import { createManualStore } from './manual-store'
import {
    createProjectInboxStore,
    parseSnapshotComments,
    replaceProjectInboxComments,
} from './project-inbox-store'
import type { SqlValue } from './sql/port'
import {
    closeTestDatabase,
    openTestDatabase,
    seedTestWorkspace,
    seedWorkspaceMember,
} from './testing'

function snapshot(comments: unknown) {
    return JSON.stringify({ fetchedAt: 1_800_000_000_000, rootUri: 'root', comments })
}

describe('stored comment snapshots', () => {
    test('keeps every readable comment with its author, time and reply flag', () => {
        expect(
            parseSnapshotComments(
                snapshot([
                    {
                        id: 'at://did:plc:ada/app.bsky.feed.post/one',
                        parentUri: 'at://did:plc:root/app.bsky.feed.post/root',
                        depth: 0,
                        canReply: true,
                        availability: 'available',
                        authorDid: 'did:plc:ada',
                        authorHandle: 'ada.test',
                        text: 'Loving this release',
                        createdAt: 1_800_000_001_000,
                        externalUrl: null,
                    },
                ])
            )
        ).toEqual([
            {
                id: 'at://did:plc:ada/app.bsky.feed.post/one',
                parentUri: 'at://did:plc:root/app.bsky.feed.post/root',
                depth: 0,
                canReply: true,
                availability: 'available',
                authorHandle: 'ada.test',
                text: 'Loving this release',
                createdAt: 1_800_000_001_000,
                externalUrl: null,
            },
        ])
    })

    test('skips one malformed comment instead of failing the whole snapshot', () => {
        const parsed = parseSnapshotComments(
            snapshot([
                null,
                'not a comment',
                { id: '', availability: 'available', text: 'No URI' },
                { id: 'blocked', availability: 'blocked', text: 'Gone' },
                { id: 'negative', availability: 'available', text: 'Bad time', createdAt: -1 },
                {
                    id: 'at://did:plc:ada/app.bsky.feed.post/one',
                    availability: 'available',
                    text: 'Readable',
                    createdAt: 1_800_000_001_000,
                    depth: 'two',
                },
            ])
        )
        // Structural damage and unreadable comments are dropped; a comment with a
        // broken timestamp keeps its text and loses only the date.
        expect(parsed.map(comment => comment.id)).toEqual([
            'negative',
            'at://did:plc:ada/app.bsky.feed.post/one',
        ])
        expect(parsed[0]).toMatchObject({ createdAt: null, text: 'Bad time' })
        // A depth that is not a timestamp falls back to a root-level comment.
        expect(parsed[1]).toMatchObject({ createdAt: 1_800_000_001_000, depth: 0 })
    })

    test('yields no comments for text that is not a snapshot', () => {
        expect(parseSnapshotComments('{')).toEqual([])
        expect(parseSnapshotComments('null')).toEqual([])
        expect(parseSnapshotComments('{"comments":"none"}')).toEqual([])
        expect(parseSnapshotComments(snapshot('none'))).toEqual([])
    })
})

describe('project inbox store pagination plan', () => {
    test('walks project_inbox_comments_recent before joining publications and channels', async () => {
        const now = 1_800_000_000_000
        const database = (await openTestDatabase()).database
        try {
            const store = createManualStore(database, { now: () => now })
            const workspaceId = await seedTestWorkspace(database)
            await database.sql
                .statement(
                    'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?2, ?3, 1, ?4, ?4)'
                )
                .run('user-1', 'Operator', 'operator@example.test', now)
            await database.sql
                .statement(
                    "insert into instance_memberships (id, user_id, role, state, created_at, updated_at) values ('im-1', ?1, 'member', 'enabled', ?2, ?2)"
                )
                .run('user-1', now)
            await seedWorkspaceMember(database, workspaceId, 'user-1')
            const project = await store.createProject({
                workspaceId,
                name: 'Inbox project',
                subjectId: 'user-1',
                displayName: 'Operator',
            })
            await database.sql
                .statement(
                    'insert into project_user_grants (id, project_id, user_id, role, created_at, updated_at) values (?1, ?2, ?3, ?4, ?5, ?5)'
                )
                .run('grant-1', project.project.id, 'user-1', 'owner', now)
            const channel = await store.createChannel({
                projectId: project.project.id,
                subjectId: 'user-1',
                name: 'Main channel',
            })
            expect(channel).not.toBeNull()
            const created = await store.createPost({
                projectId: project.project.id,
                subjectId: 'user-1',
                sourceContent: {
                    body: { text: 'Published post', format: 'plain_text' },
                    media: [],
                },
                publications: [{ channelId: channel!.id, deliveryMode: 'manual' }],
            })
            const pub = created!.publications[0]!
            await database.sql
                .statement(
                    'update publications set state = ?, published_at = ?, published_by_actor_id = ? where id = ?'
                )
                .run('published', now - 10_000, pub.createdByActorId, pub.id)

            // Seed enough comments so the planner's choice between driving from
            // channels/publications vs walking project_inbox_comments_recent is exercised.
            await replaceProjectInboxComments(database, {
                projectId: project.project.id,
                publicationId: pub.id,
                fetchedAt: now,
                comments: Array.from({ length: 60 }, (_, index) => ({
                    id: `comment-${String(index).padStart(3, '0')}`,
                    parentUri: null,
                    depth: 0,
                    availability: 'available' as const,
                    authorHandle: `reader${index}.test`,
                    text: `Comment ${index}`,
                    createdAt: now - (60 - index) * 1_000,
                    externalUrl: null,
                })),
            })
            await database.sql.statement('analyze').run()

            const executed: { sql: string; params: SqlValue[] }[] = []
            const spyHandle: DatabaseHandle = {
                sql: new Proxy(database.sql, {
                    get(target, prop) {
                        if (prop === 'statement') {
                            return (text: string) => {
                                const stmt = target.statement(text)
                                return new Proxy(stmt, {
                                    get(s, method) {
                                        const val = Reflect.get(s, method, s)
                                        if (typeof val !== 'function') return val
                                        return (...args: SqlValue[]) => {
                                            executed.push({ sql: text, params: args })
                                            return val.apply(s, args)
                                        }
                                    },
                                })
                            }
                        }
                        const val = Reflect.get(target, prop, target)
                        return typeof val === 'function' ? val.bind(target) : val
                    },
                }),
            }

            const page = await createProjectInboxStore(spyHandle).list({
                projectId: project.project.id,
                subjectId: 'user-1',
                limit: 2,
            })
            expect(page?.comments.map(c => c.id)).toEqual(['comment-059', 'comment-058'])
            expect(page?.total).toBe(60)
            expect(page?.nextOffset).toBe(2)

            const pageQuery = executed.find(
                entry =>
                    entry.sql.includes('project_inbox_comments') && entry.sql.includes('limit ?5')
            )
            expect(pageQuery).toBeDefined()
            const prefix = database.sql.dialect === 'sqlite' ? 'EXPLAIN QUERY PLAN ' : 'EXPLAIN '
            const planRows = await database.sql
                .statement<Record<string, unknown>, SqlValue[]>(`${prefix}${pageQuery!.sql}`)
                .all(...pageQuery!.params)
            const planText = planRows.map(row => Object.values(row).join(' ')).join('\n')
            expect(planText).toContain('project_inbox_comments_recent')
            expect(planText).not.toContain('project_inbox_comments_publication')
        } finally {
            await closeTestDatabase(database)
        }
    })
})
