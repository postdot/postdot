import { describe, expect, test } from 'bun:test'

import {
    createManualStore,
    createProjectBrowserSessionsStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'

import { browserPurgePlaceholderKey } from './browser'
import { createBrowserArchivePurger, MAX_BROWSER_ARCHIVE_PURGE_ATTEMPTS } from './browser-purge'

const browserToken = 'postdot-browser-purge-test-token-32-chars'

describe('browser archive purge job', () => {
    test('an interrupted purge keeps its queue row, bumps attempts, and a later pass finishes with an audit entry', async () => {
        const { database } = await openTestDatabase()
        const received: Record<string, unknown>[] = []
        let sidecarDown = true
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            async fetch(request) {
                const body = (await request.json()) as Record<string, unknown>
                received.push(body)
                if (sidecarDown) {
                    return Response.json({ error: 'The browser is unavailable' }, { status: 503 })
                }
                return Response.json({ deleted: true })
            },
        })
        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('user-1', 'User', 'user@postdot.test', 1, 100, 100)`
                )
                .run()
            const { project } = await createManualStore(database).createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Blog',
                subjectId: 'user-1',
                displayName: 'User',
            })
            const sessions = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({
                    keyId: 'v1',
                    key: new Uint8Array(32).fill(17),
                    domain: 'postdot.project-browser-session',
                })
            )
            const { session } = await sessions.ensure(project.id, 'default')
            const removed = await sessions.deleteAndEnqueuePurge(
                project.id,
                'default',
                'sign_out',
                'user-1'
            )
            expect(removed?.archiveId).toBe(session.archiveId)

            const purger = createBrowserArchivePurger({
                sessions,
                origin: `http://127.0.0.1:${server.port}`,
                token: browserToken,
            })

            // Interrupted: the sidecar is down, the queue row stays for a retry.
            expect(await purger.purgePending()).toEqual({ purged: 0, failed: 1 })
            expect(await sessions.pendingPurges()).toEqual([
                expect.objectContaining({
                    archiveId: session.archiveId,
                    projectId: project.id,
                    cause: 'sign_out',
                    attempts: 1,
                }),
            ])

            // The next pass deletes the archive by ID and audits the purge.
            sidecarDown = false
            expect(await purger.purgePending()).toEqual({ purged: 1, failed: 0 })
            expect(await sessions.pendingPurges()).toEqual([])
            expect(received.at(-1)).toMatchObject({
                actor: 'studio',
                action: 'delete',
                id: session.archiveId,
                profileKey: browserPurgePlaceholderKey,
            })
            const purged = await database.sql
                .statement<
                    { readonly action: string; readonly metadataJson: string | null },
                    [string]
                >(
                    `select action, metadata_json as "metadataJson" from audit_events
                     where project_id = ?1 and action = 'browser.archive.purged'`
                )
                .all(project.id)
            expect(purged).toHaveLength(1)
            expect(JSON.parse(purged[0]!.metadataJson ?? '{}')).toMatchObject({
                archiveId: session.archiveId,
                cause: 'sign_out',
            })
        } finally {
            await server.stop(true)
            await closeTestDatabase(database)
        }
    })
    test('a sidecar that never answers caps attempts, records the failure, and stops blocking', async () => {
        const { database } = await openTestDatabase()
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            async fetch() {
                return Response.json({ error: 'The browser is unavailable' }, { status: 503 })
            },
        })
        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('user-1', 'User', 'user@postdot.test', 1, 100, 100)`
                )
                .run()
            const { project } = await createManualStore(database).createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Blog',
                subjectId: 'user-1',
                displayName: 'User',
            })
            const sessions = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({
                    keyId: 'v1',
                    key: new Uint8Array(32).fill(17),
                    domain: 'postdot.project-browser-session',
                })
            )
            await sessions.ensure(project.id, 'default')
            await sessions.deleteAndEnqueuePurge(project.id, 'default', 'sign_out', 'user-1')
            const purger = createBrowserArchivePurger({
                sessions,
                origin: `http://127.0.0.1:${server.port}`,
                token: browserToken,
            })
            for (let attempt = 0; attempt < MAX_BROWSER_ARCHIVE_PURGE_ATTEMPTS; attempt++) {
                expect(await purger.purgePending()).toEqual({ purged: 0, failed: 1 })
            }
            // Terminal: recorded, excluded from pending work, and no longer
            // holding the project (or a sign-out retry) hostage.
            expect(await sessions.pendingPurges()).toEqual([])
            expect(await sessions.pendingPurgesForProject(project.id)).toBe(0)
            const row = await database.sql
                .statement<
                    { attempts: number; lastError: string | null; failedAt: number | null },
                    [string]
                >(
                    `select attempts, last_error as "lastError", failed_at as "failedAt"
                     from browser_archive_purges where project_id = ?1`
                )
                .get(project.id)
            expect(row?.attempts).toBe(MAX_BROWSER_ARCHIVE_PURGE_ATTEMPTS)
            expect(row?.failedAt).not.toBeNull()
            expect(row?.lastError).toContain('unavailable')
            // Further passes do not retry the terminal row.
            expect(await purger.purgePending()).toEqual({ purged: 0, failed: 0 })
        } finally {
            await server.stop(true)
            await closeTestDatabase(database)
        }
    })

    test('a legacy migration purge row cleans up without any audit row', async () => {
        const { database } = await openTestDatabase()
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            async fetch() {
                return Response.json({ deleted: true })
            },
        })
        try {
            await database.sql
                .statement(
                    `insert into browser_archive_purges
                        (archive_id, project_id, actor_user_id, name, cause, attempts, created_at, updated_at)
                     values ('legacy-archive', null, null, 'my-blog', 'profile_migration', 0, 100, 100)`
                )
                .run()
            const sessions = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({
                    keyId: 'v1',
                    key: new Uint8Array(32).fill(17),
                    domain: 'postdot.project-browser-session',
                })
            )
            const purger = createBrowserArchivePurger({
                sessions,
                origin: `http://127.0.0.1:${server.port}`,
                token: browserToken,
            })
            expect(await purger.purgePending()).toEqual({ purged: 1, failed: 0 })
            expect(await sessions.pendingPurges()).toEqual([])
            const audits = await database.sql
                .statement<{ readonly n: number }, []>(
                    `select count(*) as n from audit_events where action = 'browser.archive.purged'`
                )
                .get()
            expect(audits?.n).toBe(0)
        } finally {
            await server.stop(true)
            await closeTestDatabase(database)
        }
    })
})
