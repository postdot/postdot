import { describe, expect, it } from 'bun:test'

import type { DatabaseHandle } from './client'
import { createManualStore } from './manual-store'
import { createProjectOverviewStore } from './project-overview-store'
import type { SqlValue } from './sql/port'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'
import { createWorkspaceActorStore } from './workspace-actor-store'

const now = 1_800_000_000_000

describe('project overview store', () => {
    it('returns empty summaries for no projects and zeroed rows for quiet projects', async () => {
        const database = (await openTestDatabase()).database
        try {
            const store = createManualStore(database, { now: () => now })
            const overview = createProjectOverviewStore(database)
            expect(await overview.getSummaries([], now)).toEqual([])

            const created = await store.createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Quiet project',
                subjectId: 'user-1',
                displayName: 'Operator',
            })
            const summaries = await overview.getSummaries([created.project.id], now)
            expect(summaries).toEqual([
                {
                    projectId: created.project.id,
                    failedCount: 0,
                    uncertainCount: 0,
                    needsReviewCount: 0,
                    pendingApprovalsCount: 0,
                    reconnectChannelCount: 0,
                    publishedLast7DaysCount: 0,
                    nextScheduled: null,
                    lastPublished: null,
                },
            ])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('aggregates attention, approvals, channels to reconnect, next scheduled and last published per project', async () => {
        const database = (await openTestDatabase()).database
        try {
            const store = createManualStore(database, { now: () => now })
            const workspaceId = await seedTestWorkspace(database)
            const first = await store.createProject({
                workspaceId,
                name: 'First project',
                subjectId: 'user-1',
                displayName: 'Operator',
            })
            const second = await store.createProject({
                workspaceId,
                name: 'Second project',
                subjectId: 'user-1',
                displayName: 'Operator',
            })
            const firstChannel = await store.createChannel({
                projectId: first.project.id,
                subjectId: 'user-1',
                name: 'First manual',
            })
            const secondChannel = await store.createChannel({
                projectId: second.project.id,
                subjectId: 'user-1',
                name: 'Second manual',
            })
            expect(firstChannel).not.toBeNull()
            expect(secondChannel).not.toBeNull()

            const setTitle = database.sql.statement('update posts set title = ?1 where id = ?2')
            async function publication(
                projectId: string,
                channelId: string,
                title: string,
                scheduledAt?: number
            ) {
                const created = await store.createPost({
                    projectId,
                    subjectId: 'user-1',
                    sourceContent: {
                        body: { text: title, format: 'plain_text' },
                        media: [],
                    },
                    publications:
                        scheduledAt === undefined
                            ? [{ channelId, deliveryMode: 'manual' as const }]
                            : [{ channelId, deliveryMode: 'manual' as const, scheduledAt }],
                })
                const item = created!.publications[0]!
                await setTitle.run(title, item.postId)
                return item
            }

            const failed = await publication(first.project.id, firstChannel!.id, 'Failed post')
            await database.sql
                .statement(
                    "update publications set state = 'failed', error_message = 'delivery failed' where id = ?1"
                )
                .run(failed.id)

            const uncertain = await publication(
                first.project.id,
                firstChannel!.id,
                'Uncertain post'
            )
            await database.sql
                .statement(
                    "update publications set state = 'ambiguous', error_message = 'could not confirm' where id = ?1"
                )
                .run(uncertain.id)

            const review = await publication(first.project.id, firstChannel!.id, 'Review post')
            await database.sql
                .statement("update publications set review_state = 'review_required' where id = ?1")
                .run(review.id)

            await publication(first.project.id, firstChannel!.id, 'Later post', now + 120_000)
            const soon = await publication(
                first.project.id,
                firstChannel!.id,
                'Soon post',
                now + 60_000
            )
            const past = await publication(
                first.project.id,
                firstChannel!.id,
                'Past post',
                now + 180_000
            )
            await database.sql
                .statement('update publications set scheduled_at = ?1 where id = ?2')
                .run(now - 1_000, past.id)

            const olderPublished = await publication(
                first.project.id,
                firstChannel!.id,
                'Older published'
            )
            await database.sql
                .statement(
                    'update publications set state = ?, published_at = ?, published_by_actor_id = ? where id = ?'
                )
                .run('published', now - 120_000, olderPublished.createdByActorId, olderPublished.id)
            const lastPublished = await publication(
                first.project.id,
                firstChannel!.id,
                'Freshly published'
            )
            await database.sql
                .statement(
                    'update publications set state = ?, published_at = ?, published_by_actor_id = ? where id = ?'
                )
                .run('published', now - 30_000, lastPublished.createdByActorId, lastPublished.id)

            // One pending approval against the scheduled publication, whose
            // target revision the approval request references.
            const approvalRow = await database.sql
                .statement<
                    {
                        readonly targetRevisionId: string | null
                        readonly createdByActorId: string
                    },
                    [string]
                >(
                    'select target_revision_id as "targetRevisionId", created_by_actor_id as "createdByActorId" from publications where id = ?1'
                )
                .get(soon.id)
            expect(approvalRow?.targetRevisionId).not.toBeNull()
            await database.sql
                .statement(
                    `insert into publication_approval_requests
                     (id, project_id, publication_id, target_revision_id, draft_revision,
                      proposed_scheduled_at, state, requested_by_actor_id, created_at, updated_at)
                     values ('approval-1', ?1, ?2, ?3, 1, ?4, 'pending', ?5, ?6, ?6)`
                )
                .run(
                    first.project.id,
                    soon.id,
                    approvalRow!.targetRevisionId,
                    now + 3_600_000,
                    approvalRow!.createdByActorId,
                    now
                )

            // A second, automatic channel in the first project needs reconnection.
            // (A channel published by hand cannot carry a publisher.)
            const reconnectChannel = await store.createChannel({
                projectId: first.project.id,
                subjectId: 'user-1',
                name: 'First automatic',
            })
            expect(reconnectChannel).not.toBeNull()
            await database.sql
                .statement("update channels set execution_mode = 'automatic' where id = ?1")
                .run(reconnectChannel!.id)
            const workspaceActor = await createWorkspaceActorStore(database).ensureFromProjectActor(
                {
                    workspaceId,
                    projectActorId: review.createdByActorId,
                }
            )
            expect(workspaceActor).not.toBeNull()
            const ciphertext = new Uint8Array(24).fill(1)
            const nonce = new Uint8Array(12).fill(5)
            await database.sql
                .statement(
                    `insert into publisher_credentials
                     (id, workspace_id, provider_id, external_account_id, scopes, state,
                      connected_by_actor_id, encryption_version, encryption_key_id,
                      access_token_ciphertext, access_token_nonce, created_at, updated_at)
                     values ('cred-1', ?1, 'custom_http', 'acct-1', '[]', 'reconnect_required',
                             ?2, 1, 'primary', ?3, ?4, ?5, ?5)`
                )
                .run(workspaceId, workspaceActor!.id, ciphertext, nonce, now)
            await database.sql
                .statement(
                    `insert into publishers (id, workspace_id, channel_id, kind, created_at, updated_at)
                     values ('pub-1', ?1, ?2, 'custom_http', ?3, ?3)`
                )
                .run(workspaceId, reconnectChannel!.id, now)
            await database.sql
                .statement(
                    `insert into publisher_connections
                     (id, workspace_id, publisher_id, credential_id, connected_by_actor_id, created_at, updated_at)
                     values ('conn-1', ?1, 'pub-1', 'cred-1', ?2, ?3, ?3)`
                )
                .run(workspaceId, workspaceActor!.id, now)

            // The second project has only a quiet draft: nothing leaks across.
            await publication(second.project.id, secondChannel!.id, 'Second draft')

            const overview = createProjectOverviewStore(database)
            const summaries = await overview.getSummaries(
                [first.project.id, second.project.id, first.project.id],
                now
            )
            expect(summaries).toHaveLength(2)
            const [firstSummary, secondSummary] = summaries
            expect(firstSummary).toMatchObject({
                projectId: first.project.id,
                failedCount: 1,
                uncertainCount: 1,
                needsReviewCount: 1,
                pendingApprovalsCount: 1,
                reconnectChannelCount: 1,
                publishedLast7DaysCount: 2,
            })
            expect(firstSummary!.nextScheduled).toEqual({
                publicationId: soon.id,
                postId: soon.postId,
                title: 'Soon post',
                channelId: firstChannel!.id,
                channelName: 'First manual',
                scheduledAt: now + 60_000,
            })
            expect(firstSummary!.lastPublished).toEqual({
                publicationId: lastPublished.id,
                postId: lastPublished.postId,
                title: 'Freshly published',
                channelId: firstChannel!.id,
                channelName: 'First manual',
                publishedAt: now - 30_000,
            })
            expect(past.id).not.toBe(firstSummary!.nextScheduled!.publicationId)
            expect(olderPublished.id).not.toBe(firstSummary!.lastPublished!.publicationId)
            expect(secondSummary).toEqual({
                projectId: second.project.id,
                failedCount: 0,
                uncertainCount: 0,
                needsReviewCount: 0,
                pendingApprovalsCount: 0,
                reconnectChannelCount: 0,
                publishedLast7DaysCount: 0,
                nextScheduled: null,
                lastPublished: null,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('breaks timestamp ties deterministically without full-table window sorts', async () => {
        const database = (await openTestDatabase()).database
        try {
            const store = createManualStore(database, { now: () => now })
            const workspaceId = await seedTestWorkspace(database)
            const project = await store.createProject({
                workspaceId,
                name: 'Tie-break project',
                subjectId: 'user-1',
                displayName: 'Operator',
            })
            const channel = await store.createChannel({
                projectId: project.project.id,
                subjectId: 'user-1',
                name: 'Main channel',
            })
            expect(channel).not.toBeNull()

            async function createPub(title: string, scheduledAt?: number) {
                const created = await store.createPost({
                    projectId: project.project.id,
                    subjectId: 'user-1',
                    sourceContent: { body: { text: title, format: 'plain_text' }, media: [] },
                    publications:
                        scheduledAt === undefined
                            ? [{ channelId: channel!.id, deliveryMode: 'manual' as const }]
                            : [
                                  {
                                      channelId: channel!.id,
                                      deliveryMode: 'manual' as const,
                                      scheduledAt,
                                  },
                              ],
                })
                const item = created!.publications[0]!
                await database.sql
                    .statement('update posts set title = ?1 where id = ?2')
                    .run(title, item.postId)
                return item
            }

            const schedA = await createPub('Scheduled A', now + 60_000)
            const schedB = await createPub('Scheduled B', now + 60_000)
            const pubA = await createPub('Published A')
            const pubB = await createPub('Published B')
            for (const pub of [pubA, pubB]) {
                await database.sql
                    .statement(
                        'update publications set state = ?, published_at = ?, published_by_actor_id = ? where id = ?'
                    )
                    .run('published', now - 10_000, pub.createdByActorId, pub.id)
            }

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

            const summaries = await createProjectOverviewStore(spyHandle).getSummaries(
                [project.project.id],
                now
            )
            const expectedNext = schedA.id < schedB.id ? schedA : schedB
            const expectedLast = pubA.id > pubB.id ? pubA : pubB
            expect(summaries[0]!.nextScheduled?.publicationId).toBe(expectedNext.id)
            expect(summaries[0]!.lastPublished?.publicationId).toBe(expectedLast.id)

            const timelineQueries = executed.filter(
                entry => entry.sql.includes('scheduled_at') || entry.sql.includes('published_at')
            )
            expect(timelineQueries.length).toBeGreaterThanOrEqual(2)
            for (const entry of timelineQueries) {
                const prefix =
                    database.sql.dialect === 'sqlite' ? 'EXPLAIN QUERY PLAN ' : 'EXPLAIN '
                const planRows = await database.sql
                    .statement<Record<string, unknown>, SqlValue[]>(`${prefix}${entry.sql}`)
                    .all(...entry.params)
                const planText = planRows.map(row => Object.values(row).join(' ')).join('\n')
                expect(planText).not.toContain('TEMP B-TREE')
                expect(planText).not.toContain('WindowAgg')
            }
        } finally {
            await closeTestDatabase(database)
        }
    })
})
