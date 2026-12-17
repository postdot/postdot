import { describe, expect, it } from 'bun:test'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { closeDatabase, createDatabase, type PostdotDatabase } from './client'
import { defaultMigrationsFolder, runMigrations } from './migrations'
import { analyzeAppliedMigrationNames, tablesTouchedByMigrations } from './postgres-analyze'
import { applyLegacyChain, legacyChainEnd } from './sql/legacy-chain'
import { loadPortableMigrations, runPortableMigrations } from './sql/migrator'
import { describeSchema } from './sql/schema-introspection'
import { postgresTestUrl, testEngines } from './sql/test-engines'

function tables(database: PostdotDatabase): string[] {
    return database.$client
        .query<{ readonly name: string }, []>(
            "select name from sqlite_master where type = 'table' order by name"
        )
        .all()
        .map(row => row.name)
}

function appliedMigrations(database: PostdotDatabase): string[] {
    return database.$client
        .query<{ readonly name: string }, []>('select name from postdot_migrations order by id')
        .all()
        .map(row => row.name)
}

async function withDatabase(run: (database: PostdotDatabase) => Promise<void>) {
    const database = createDatabase(':memory:')
    try {
        await run(database)
    } finally {
        closeDatabase(database)
    }
}

const allMigrations = loadPortableMigrations().map(migration => migration.name)

describe('database migrations', () => {
    it('creates the current schema and seeds a claimable instance', async () => {
        await withDatabase(async database => {
            expect((await runMigrations(database)).applied).toHaveLength(allMigrations.length)
            expect(tables(database)).toEqual(
                expect.arrayContaining([
                    'instance_state',
                    'apikey',
                    'webhook_subscriptions',
                    'webhook_deliveries',
                    'two_factor',
                    'installation_security_settings',
                    'passkey',
                    'installation_oidc_settings',
                    'installation_problems',
                    'assistant_conversations',
                    'assistant_model_preferences',
                    'assistant_provider_connections',
                    'installation_assistant_config',
                    'assistant_leader',
                    'installation_transcription_settings',
                    'installation_web_search_settings',
                    'installation_trash_settings',
                    'assistant_memories',
                    'assistant_memory_settings',
                    'youtube_upload_checkpoints',
                    'tiktok_publish_checkpoints',
                    'temporary_video_retention',
                    'installation_media_settings',
                    'installation_upgrade_steps',
                    'installation_labs_settings',
                    'installation_error_reporting',
                    'assistant_channel_instructions',
                    'assistant_due_runs',
                    'project_browser_sessions',
                    'browser_archive_purges',
                    'assistant_browser_profiles',
                    'browser_views',
                    'browser_tabs',
                    'assistant_shared_search_messages',
                    'assistant_shared_mentions',
                    'installation_update_settings',
                    'update_notice_dismissals',
                ])
            )
            expect(
                database.$client
                    .query<{ readonly name: string }, []>('pragma table_info("user")')
                    .all()
                    .map(column => column.name)
            ).toContain('two_factor_enabled')
            expect(tables(database)).not.toContain('__drizzle_migrations')
            expect(
                database.$client
                    .query(
                        `select state, bootstrap_blocked as bootstrapBlocked
                         from instance_state where id = 'default'`
                    )
                    .get()
            ).toEqual({ state: 'claimable', bootstrapBlocked: 0 })
            expect(appliedMigrations(database)).toEqual(allMigrations)
        })
    })

    it('allows the webhook_paused kind on every kind-constrained table and keeps their data', async () => {
        const migrations = loadPortableMigrations()
        const index = migrations.findIndex(m => m.name === 'webhook_paused_notifications')
        expect(index).toBeGreaterThan(0)
        await withDatabase(async database => {
            await runPortableMigrations(database, migrations.slice(0, index))
            database.$client.run(
                `insert into notifications (id, recipient_user_id, source_event_id, kind, severity, subject_type, subject_id, title, body, created_at)
                 values ('n_publication', 'user_1', 'evt_1', 'publication_failed', 'error', 'publication', 'pub_1', 'Publication failed', 'Body', 10),
                        ('n_webhook', 'user_1', 'evt_2', 'publication_failed', 'error', 'webhook_subscription', 'wh_1', 'Webhook paused after delivery failures', 'Body', 20)`
            )
            database.$client.run(
                `insert into notification_user_preferences (id, user_id, kind, in_app_enabled)
                 values ('pref_1', 'user_1', 'publication_failed', 0)`
            )
            const indexesBefore = database.$client
                .query<{ readonly name: string }, []>(
                    "select name from sqlite_master where type = 'index' and name like 'notification%' order by name"
                )
                .all()
            const triggersBefore = database.$client
                .query<{ readonly name: string }, []>(
                    "select name from sqlite_master where type = 'trigger' order by name"
                )
                .all()

            // Stop after this rebuild: later migrations may add triggers of their own.
            await runPortableMigrations(database, migrations.slice(0, index + 1))

            // Data is preserved; earlier webhook pause alerts move to the dedicated kind.
            expect(
                database.$client.query('select id, kind from notifications order by id').all()
            ).toEqual([
                { id: 'n_publication', kind: 'publication_failed' },
                { id: 'n_webhook', kind: 'webhook_paused' },
            ])
            expect(
                database.$client
                    .query(
                        'select kind, in_app_enabled as enabled from notification_user_preferences'
                    )
                    .all()
            ).toEqual([{ kind: 'publication_failed', enabled: 0 }])
            // Indexes and triggers survive the rebuild.
            expect(
                database.$client
                    .query(
                        "select name from sqlite_master where type = 'index' and name like 'notification%' order by name"
                    )
                    .all()
            ).toEqual(indexesBefore)
            expect(
                database.$client
                    .query("select name from sqlite_master where type = 'trigger' order by name")
                    .all()
            ).toEqual(triggersBefore)
            expect(
                database.$client
                    .query("select name from sqlite_master where name like '%\\_old' escape '\\'")
                    .all()
            ).toEqual([])

            database.$client.run(
                `insert into notification_user_preferences (id, user_id, kind, in_app_enabled)
                 values ('pref_2', 'user_1', 'webhook_paused', 0)`
            )
            expect(() =>
                database.$client.run(
                    `insert into notification_user_preferences (id, user_id, kind, in_app_enabled)
                     values ('pref_3', 'user_1', 'webhook_unknown', 0)`
                )
            ).toThrow()
            expect(
                database.$client
                    .query(
                        "select name from pragma_table_info('webhook_deliveries') where name = 'manual'"
                    )
                    .all()
            ).toEqual([{ name: 'manual' }])
        })
    })

    it('allows the approval_waiting and manual_due kinds on every kind-constrained table', async () => {
        const migrations = loadPortableMigrations()
        const index = migrations.findIndex(m => m.name === 'personal_notifications')
        expect(index).toBeGreaterThan(0)
        await withDatabase(async database => {
            await runPortableMigrations(database, migrations.slice(0, index + 1))
            database.$client.run(
                `insert into notifications (id, recipient_user_id, source_event_id, kind, severity, subject_type, subject_id, title, body, created_at)
                 values ('n_approval', 'user_1', 'evt_approval', 'approval_waiting', 'warning', 'publication', 'pub_1', 'Approval requested', 'Body', 10),
                        ('n_due', 'user_1', 'evt_due', 'manual_due', 'warning', 'publication', 'pub_2', 'Publication due', 'Body', 20)`
            )
            database.$client.run(
                `insert into notification_user_preferences (id, user_id, kind, in_app_enabled)
                 values ('pref_approval', 'user_1', 'approval_waiting', 0),
                        ('pref_due', 'user_1', 'manual_due', 1)`
            )
            expect(
                database.$client
                    .query(
                        'select kind, in_app_enabled as enabled from notification_user_preferences order by kind desc'
                    )
                    .all()
            ).toEqual([
                { kind: 'manual_due', enabled: 1 },
                { kind: 'approval_waiting', enabled: 0 },
            ])
            expect(() =>
                database.$client.run(
                    `insert into notification_user_preferences (id, user_id, kind, in_app_enabled)
                     values ('pref_bad', 'user_1', 'publication_unknown', 0)`
                )
            ).toThrow()
            expect(
                (
                    database.$client
                        .query(
                            "select name from sqlite_master where type = 'trigger' order by name"
                        )
                        .all() as Array<{ readonly name: string }>
                ).map(row => row.name)
            ).toContain('user_notification_deliveries_lifecycle_admission')
        })
    })

    it('is idempotent and preserves the connection foreign-key setting', async () => {
        await withDatabase(async database => {
            await runMigrations(database)
            expect((await runMigrations(database)).applied).toEqual([])
            expect(database.$client.query('pragma foreign_keys').get()).toEqual({
                foreign_keys: 1,
            })
        })
    })

    it('adopts a database whose legacy chain is complete, keeping its data', async () => {
        await withDatabase(async legacy => {
            applyLegacyChain(legacy.$client)
            legacy.$client.run("insert into projects (id, name) values ('kept', 'Kept project')")

            const result = await runMigrations(legacy)

            expect(result.applied).toEqual(
                loadPortableMigrations()
                    .slice(1)
                    .map(m => `${String(m.id).padStart(4, '0')}_${m.name}`)
            )
            expect(appliedMigrations(legacy)).toEqual(allMigrations)
            expect(
                legacy.$client.query("select name from projects where id = 'kept'").get()
            ).toEqual({
                name: 'Kept project',
            })
            await withDatabase(async fresh => {
                await runMigrations(fresh)
                expect(await describeSchema(legacy)).toEqual(await describeSchema(fresh))
            })
            // A second start is a no-op.
            expect((await runMigrations(legacy)).applied).toEqual([])
        })
    })

    it('refuses an incomplete legacy chain without changing the database', async () => {
        await withDatabase(async legacy => {
            applyLegacyChain(legacy.$client, legacyChainEnd.count - 2)
            const before = await describeSchema(legacy)
            await expect(runMigrations(legacy)).rejects.toThrow('upgrades are incomplete')
            expect(tables(legacy)).not.toContain('postdot_migrations')
            expect(await describeSchema(legacy)).toEqual(before)
        })
    })

    it('refuses a legacy database whose schema drifted from the baseline', async () => {
        await withDatabase(async legacy => {
            applyLegacyChain(legacy.$client)
            legacy.$client.run('create index local_projects_name_idx on projects (name)')
            await expect(runMigrations(legacy)).rejects.toThrow('table projects')
            expect(tables(legacy)).not.toContain('postdot_migrations')
        })
    })

    it('reports migrations recorded by a newer release without refusing them', async () => {
        await withDatabase(async database => {
            await runMigrations(database)
            database.$client.run(
                "insert into postdot_migrations (id, name, checksum, applied_at) values (9999, 'from_the_future', 'x', 0)"
            )
            const result = await runMigrations(database)
            expect(result.applied).toEqual([])
            expect(result.newer).toEqual(['9999_from_the_future'])
        })
    })

    it('refuses an applied migration that was modified afterwards', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'postdot-migrations-'))
        try {
            copyFileSync(
                join(defaultMigrationsFolder, '0000_baseline.sql'),
                join(folder, '0000_baseline.sql')
            )
            await withDatabase(async database => {
                await runMigrations(database, folder)
                writeFileSync(join(folder, '0000_baseline.sql'), '-- postdot:common\nselect 1;\n')
                await expect(runMigrations(database, folder)).rejects.toThrow('was modified')
            })
        } finally {
            rmSync(folder, { recursive: true, force: true })
        }
    })

    it('rolls back a migration that would leave foreign-key violations', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'postdot-migrations-'))
        try {
            copyFileSync(
                join(defaultMigrationsFolder, '0000_baseline.sql'),
                join(folder, '0000_baseline.sql')
            )
            writeFileSync(
                join(folder, '0001_dangling.sql'),
                `-- postdot:common
                 create table migration_probe (id text primary key);
                 insert into actors (id, project_id, kind, subject_id, display_name)
                 values ('dangling', 'missing-project', 'human', 'nobody', 'Nobody');`
            )
            await withDatabase(async database => {
                await expect(runMigrations(database, folder)).rejects.toThrow(
                    'foreign-key violations'
                )
                expect(tables(database)).not.toContain('migration_probe')
                expect(appliedMigrations(database)).toEqual(['baseline'])
                expect(database.$client.query('pragma foreign_keys').get()).toEqual({
                    foreign_keys: 1,
                })
            })
        } finally {
            rmSync(folder, { recursive: true, force: true })
        }
    })

    it('refuses to run inside a caller transaction', async () => {
        await withDatabase(async database => {
            await database.sql.transaction(async () => {
                await expect(runMigrations(database)).rejects.toThrow('their own transaction')
            })
        })
    })

    it('upgrades a 0.4.0 database by queueing legacy browser archives for purge, never attaching them to a project', async () => {
        await withDatabase(async database => {
            const migrations = loadPortableMigrations()
            const release = migrations.findIndex(migration => migration.name === 'api_key_usage')
            expect(release).toBeGreaterThan(0)
            await runPortableMigrations(database, migrations.slice(0, release + 1))
            database.$client.run(
                `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                 values ('person', 'Person', 'person@postdot.test', 1, 100, 100)`
            )
            database.$client.run(
                `insert into assistant_browser_profiles (
                    user_id, profile_name, archive_id, encryption_version, encryption_key_id,
                    nonce, ciphertext, created_at, updated_at
                 ) values ('person', 'my-blog', 'archive-1', 1, 'v1', x'01', x'02', 100, 100)`
            )

            await runPortableMigrations(database, migrations.slice(release + 1))

            // The legacy table stays for one release (rolling upgrade and
            // rollback), emptied; it is dropped next release.
            expect(tables(database)).toContain('assistant_browser_profiles')
            expect(
                database.$client.query('select count(*) as n from assistant_browser_profiles').get()
            ).toEqual({ n: 0 })
            expect(tables(database)).toContain('project_browser_sessions')
            expect(
                database.$client
                    .query(
                        `select archive_id as "archiveId", project_id as "projectId",
                                actor_user_id as "actorUserId", name, cause, attempts
                         from browser_archive_purges`
                    )
                    .all()
            ).toEqual([
                {
                    archiveId: 'archive-1',
                    projectId: null,
                    actorUserId: null,
                    name: 'my-blog',
                    cause: 'profile_migration',
                    attempts: 0,
                },
            ])
            expect(
                database.$client.query('select count(*) as n from project_browser_sessions').get()
            ).toEqual({ n: 0 })
        })
    })

    it('gives an existing project membership the approval policy defaults', async () => {
        await withDatabase(async database => {
            const migrations = loadPortableMigrations()
            const release = migrations.findIndex(
                migration => migration.name === 'project_member_approval_policy'
            )
            expect(release).toBeGreaterThan(0)
            await runPortableMigrations(database, migrations.slice(0, release))
            database.$client.run(
                `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                 values ('person', 'Person', 'person@postdot.test', 1, 100, 100)`
            )
            database.$client.run(
                `insert into "projects" (id, name, workspace_id) values ('project-1', 'Field notes', null)`
            )
            database.$client.run(
                `insert into "project_user_grants" (id, project_id, user_id, role)
                 values ('grant-1', 'project-1', 'person', 'editor')`
            )

            await runPortableMigrations(database, migrations.slice(release))

            // An upgrade keeps what the project could already do: any editor
            // decides another member's request, and nobody needs approval to
            // schedule.
            expect(
                database.$client
                    .query(
                        `select can_approve as "canApprove",
                                requires_approval as "requiresApproval"
                         from project_user_grants where id = 'grant-1'`
                    )
                    .get()
            ).toEqual({ canApprove: 1, requiresApproval: 0 })
        })
    })

    it('collects the tables a migration touches', () => {
        const touched = tablesTouchedByMigrations([
            {
                id: 1,
                name: 'widget_setup',
                checksum: 'test',
                sections: [
                    {
                        engine: 'common',
                        maintenance: false,
                        sql: [
                            'CREATE TABLE "widget" ("id" INTEGER PRIMARY KEY);',
                            'CREATE INDEX "widget_id_idx" ON "widget" ("id");',
                            'INSERT INTO "gadget" ("id") VALUES (1);',
                            'UPDATE "widget" SET "id" = "id";',
                        ].join('\n'),
                    },
                ],
            },
        ])
        expect(touched).toEqual(['gadget', 'widget'])
    })

    it.skipIf(postgresTestUrl === undefined)(
        'refreshes planner statistics for applied migrations only when asked, and not when nothing applied',
        async () => {
            const engine = testEngines.find(candidate => candidate.name === 'postgres')!
            const opened = await engine.open()
            try {
                // runMigrations itself never analyzes: callers schedule the
                // refresh (server startup, in the background) so startup is
                // never blocked on a full-database ANALYZE.
                const applied = await runMigrations(opened.database)
                expect(applied.applied.length).toBeGreaterThan(0)
                const countAnalyzed = async () =>
                    Number(
                        (
                            await opened.database.sql
                                .statement<{ readonly count: number }>(
                                    `select count(*) as count from pg_stat_user_tables
                                     where relname = 'publications' and last_analyze is not null`
                                )
                                .get()
                        )?.count ?? 0
                    )
                expect(await countAnalyzed()).toBe(0)

                const result = await analyzeAppliedMigrationNames(
                    opened.database,
                    applied.applied,
                    defaultMigrationsFolder
                )
                expect(result.analyzed).toContain('publications')
                expect(await countAnalyzed()).toBe(1)

                // Nothing applied, nothing analyzed.
                const second = await runMigrations(opened.database)
                expect(second.applied).toEqual([])
                const empty = await analyzeAppliedMigrationNames(
                    opened.database,
                    second.applied,
                    defaultMigrationsFolder
                )
                expect(empty).toEqual({ analyzed: [], skipped: [] })
            } finally {
                await opened.close()
            }
        }
    )
})
