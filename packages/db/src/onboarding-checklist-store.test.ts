import { describe, expect, it } from 'bun:test'

import { createManualStore } from './manual-store'
import { createOnboardingChecklistStore } from './onboarding-checklist-store'
import { closeTestDatabase, insertRow, openTestDatabase, seedTestWorkspace } from './testing'

const now = 1_800_000_000_000

async function seedUsers(database: Awaited<ReturnType<typeof openTestDatabase>>['database']) {
    const insertUser = database.sql.statement(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values (?1, ?2, ?3, 1, ?4, ?4)`
    )
    await insertUser.run('user-1', 'Ada', 'ada@postdot.test', now)
    await insertUser.run('user-2', 'Bo', 'bo@postdot.test', now)
}

async function seedUsersExtra(
    database: Awaited<ReturnType<typeof openTestDatabase>>['database'],
    firstId: string,
    secondId: string,
    at: number
) {
    const insertUser = database.sql.statement(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values (?1, ?2, ?3, 1, ?4, ?4)`
    )
    await insertUser.run(firstId, 'Cy', 'cy@postdot.test', at)
    await insertUser.run(secondId, 'Di', 'di@postdot.test', at)
}

describe('onboarding checklist store', () => {
    it('derives each step from real data as the first run progresses', async () => {
        const opened = await openTestDatabase()
        try {
            const database = opened.database
            await seedUsers(database)
            const manual = createManualStore(database, { now: () => now })
            const checklist = createOnboardingChecklistStore(database)

            expect(await checklist.getState('user-1', [])).toEqual({
                steps: {
                    project: false,
                    channel: false,
                    draft: false,
                    scheduled: false,
                    agent: false,
                },
                complete: false,
                dismissed: false,
                dismissedAt: null,
            })

            const workspaceId = await seedTestWorkspace(database)
            const project = (
                await manual.createProject({
                    workspaceId,
                    name: 'Launch project',
                    subjectId: 'user-1',
                    displayName: 'Operator',
                })
            ).project
            expect((await checklist.getState('user-1', [project.id])).steps).toEqual({
                project: true,
                channel: false,
                draft: false,
                scheduled: false,
                agent: false,
            })

            const channel = await manual.createChannel({
                projectId: project.id,
                subjectId: 'user-1',
                name: 'Manual notes',
            })
            expect(channel).not.toBeNull()
            expect((await checklist.getState('user-1', [project.id])).steps).toEqual({
                project: true,
                channel: true,
                draft: false,
                scheduled: false,
                agent: false,
            })

            await manual.createPost({
                projectId: project.id,
                subjectId: 'user-1',
                sourceContent: { body: { text: 'First draft', format: 'plain_text' }, media: [] },
                publications: [{ channelId: channel!.id, deliveryMode: 'manual' }],
            })
            expect((await checklist.getState('user-1', [project.id])).steps).toEqual({
                project: true,
                channel: true,
                draft: true,
                scheduled: false,
                agent: false,
            })

            await manual.createPost({
                projectId: project.id,
                subjectId: 'user-1',
                sourceContent: {
                    body: { text: 'Scheduled post', format: 'plain_text' },
                    media: [],
                },
                publications: [
                    { channelId: channel!.id, deliveryMode: 'manual', scheduledAt: now + 60_000 },
                ],
            })
            expect((await checklist.getState('user-1', [project.id])).steps).toEqual({
                project: true,
                channel: true,
                draft: true,
                scheduled: true,
                agent: false,
            })

            // Scheduling the draft keeps the draft step: a done step
            // stays done (onboarding-16). The draft above is scheduled, so
            // no draft-state publication remains in the project.
            await database.sql
                .statement(`delete from publications where project_id = ?1 and state = 'draft'`)
                .run(project.id)
            await manual.createPost({
                projectId: project.id,
                subjectId: 'user-1',
                sourceContent: {
                    body: { text: 'Scheduled draft', format: 'plain_text' },
                    media: [],
                },
                publications: [
                    { channelId: channel!.id, deliveryMode: 'manual', scheduledAt: now + 60_000 },
                ],
            })
            expect((await checklist.getState('user-1', [project.id])).steps).toEqual({
                project: true,
                channel: true,
                draft: true,
                scheduled: true,
                agent: false,
            })

            // A disabled key does not count as a connected agent.
            await insertRow(database, 'apikey', {
                id: 'key-disabled',
                referenceId: 'user-1',
                key: 'hash-disabled',
                enabled: 0,
                createdAt: new Date(now),
                updatedAt: new Date(now),
            })
            expect((await checklist.getState('user-1', [project.id])).steps.agent).toBe(false)

            // A personal API key is not a connected agent (onboarding-18).
            await insertRow(database, 'apikey', {
                id: 'key-personal',
                referenceId: 'user-1',
                name: 'Personal key',
                key: 'hash-personal',
                enabled: 1,
                createdAt: new Date(now),
                updatedAt: new Date(now),
            })
            expect((await checklist.getState('user-1', [project.id])).steps.agent).toBe(false)

            await insertRow(database, 'apikey', {
                id: 'key-quick-start',
                referenceId: 'user-1',
                name: 'Claude Code',
                key: 'hash-quick-start',
                enabled: 1,
                metadata: {
                    postdotApiKeyVersion: 2,
                    postdotProjectAccess: 'all',
                    postdotKeyOrigin: 'quick-start',
                    postdotAgent: 'claude-code',
                },
                createdAt: new Date(now),
                updatedAt: new Date(now),
            })
            // A minted quick-start key is only a pending connection: the
            // wizard stamps it "not detected yet" until the agent's first
            // call, so the step stays undone while the key is unused
            // (onboarding-06 phantom step 5).
            expect((await checklist.getState('user-1', [project.id])).steps.agent).toBe(false)

            await database.sql
                .statement(
                    `insert into api_key_usage
                     (api_key_id, last_used_at, last_client, first_used_at, first_client)
                     values (?1, ?2, ?3, ?4, ?5)`
                )
                .run('key-quick-start', now, 'test-client', now, 'test-client')
            const complete = await checklist.getState('user-1', [project.id])
            expect(complete.steps).toEqual({
                project: true,
                channel: true,
                draft: true,
                scheduled: true,
                agent: true,
            })
            expect(complete.complete).toBe(true)

            // Steps only read the projects passed in: an empty project has none of the work.
            const other = (
                await manual.createProject({
                    workspaceId,
                    name: 'Other project',
                    subjectId: 'user-1',
                    displayName: 'Operator',
                })
            ).project
            expect((await checklist.getState('user-1', [other.id])).steps).toEqual({
                project: true,
                channel: false,
                draft: false,
                scheduled: false,
                agent: true,
            })

            // The built-in Studio assistant key counts only through the
            // server-written assistant_people link, never through its
            // user-settable display name.
            await insertRow(database, 'apikey', {
                id: 'key-studio-assistant',
                referenceId: 'user-2',
                name: 'Studio assistant',
                key: 'hash-studio',
                enabled: 1,
                createdAt: new Date(now),
                updatedAt: new Date(now),
            })
            expect((await checklist.getState('user-2', [])).steps.agent).toBe(false)
            await database.sql
                .statement(
                    `insert into assistant_people
                     (user_id, api_key_id, encryption_version, encryption_key_id, nonce, ciphertext, created_at, last_active_at)
                     values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
                )
                .run(
                    'user-2',
                    'key-studio-assistant',
                    1,
                    'test-key',
                    Buffer.from('nonce'),
                    Buffer.from('ciphertext'),
                    now,
                    now
                )
            expect((await checklist.getState('user-2', [])).steps.agent).toBe(true)

            // Connections from before api_key_usage existed carry the legacy
            // apikey counters instead of a usage row, and count the same;
            // an OAuth grant counts once it has a recorded first use.
            await seedUsersExtra(database, 'user-3', 'user-4', now)
            await insertRow(database, 'apikey', {
                id: 'key-legacy',
                referenceId: 'user-3',
                name: 'Legacy agent',
                key: 'hash-legacy',
                enabled: 1,
                requestCount: 3,
                createdAt: new Date(now),
                updatedAt: new Date(now),
                metadata: {
                    postdotApiKeyVersion: 2,
                    postdotProjectAccess: 'all',
                    postdotKeyOrigin: 'quick-start',
                },
            })
            expect((await checklist.getState('user-3', [])).steps.agent).toBe(true)
            await database.sql
                .statement(
                    `insert into oauth_grants
                     (id, user_id, client_id, client_name, project_ids, capabilities, scope, resource, created_at, last_used_at)
                     values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
                )
                .run(
                    'grant-1',
                    'user-4',
                    'client-1',
                    'Agent',
                    '[]',
                    '[]',
                    'openid',
                    'https://postdot.example.test/mcp',
                    now,
                    now
                )
            expect((await checklist.getState('user-4', [])).steps.agent).toBe(true)
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('keeps dismissal per user across saves', async () => {
        const opened = await openTestDatabase()
        try {
            const database = opened.database
            await seedUsers(database)
            const checklist = createOnboardingChecklistStore(database)

            expect(await checklist.readDismissedAt('user-1')).toBeNull()
            await checklist.dismiss('user-1', now + 10)
            expect(await checklist.readDismissedAt('user-1')).toBe(now + 10)
            expect(await checklist.readDismissedAt('user-2')).toBeNull()

            const state = await checklist.getState('user-1', [])
            expect(state.dismissed).toBe(true)
            expect(state.dismissedAt).toBe(now + 10)

            await checklist.dismiss('user-1', now + 20)
            expect(await checklist.readDismissedAt('user-1')).toBe(now + 20)

            await checklist.restore('user-1')
            expect(await checklist.readDismissedAt('user-1')).toBeNull()
            expect((await checklist.getState('user-1', [])).dismissed).toBe(false)
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
