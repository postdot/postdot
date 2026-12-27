import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
    closeDatabase,
    createDatabase,
    createInstallationBackupStore,
    defaultMigrationsFolder,
    forgetPendingRestore,
    readPendingRestore,
    runMigrations,
    type PostdotDatabase,
} from '@postdot/db'
import { seedTestWorkspace } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import type { BackupBucketSettings } from './bucket'
import { performBackupJob, type BackupJobRunner } from './jobs'
import type { DiskSpace } from './problems'
import { createBackupService, type BackupServiceOptions } from './service'
import { startTestBucket } from './test-bucket'

const day = 24 * 3_600_000
const ada = { userId: 'ada', name: 'Ada' }
const roomy: DiskSpace = { freeBytes: 500e9, totalBytes: 1_000e9 }

let directory: string
let database: PostdotDatabase
let time: number
beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'postdot-backup-service-'))
    database = createDatabase(join(directory, 'postdot.sqlite'))
    await runMigrations(database)
    // 14:00 in Paris, in winter.
    time = Date.UTC(2026, 11, 25, 13)
})
afterEach(async () => {
    closeDatabase(database)
    await rm(directory, { recursive: true, force: true })
})

const inProcess: BackupJobRunner = (job, onProgress) =>
    performBackupJob(
        job,
        {
            databaseFilename: join(directory, 'postdot.sqlite'),
            mediaStore: createLocalMediaStore({
                storeId: 'local-default',
                rootDirectory: join(directory, 'media'),
                maxObjectBytes: 1_000_000,
            }),
            mediaInBucket: false,
            migrationsDirectory: defaultMigrationsFolder,
            secretKeys: () => undefined,
            postdotVersion: '0.13.0',
        },
        onProgress
    )

function service(overrides: Partial<BackupServiceOptions> = {}) {
    return createBackupService({
        databaseFilename: join(directory, 'postdot.sqlite'),
        mediaInBucket: false,
        store: createInstallationBackupStore(database, { now: () => time }),
        runJob: inProcess,
        now: () => time,
        readDisk: async () => roomy,
        onError: error => console.error(error),
        serverTimeZone: 'Europe/Paris',
        ...overrides,
    })
}

async function seedPost(id: string, createdAt: number) {
    const workspaceId = await seedTestWorkspace(database)
    const run = (sql: string, ...values: (string | number)[]) => database.$client.run(sql, values)
    run(
        `insert into projects (id, name, workspace_id, created_at, updated_at)
         values ('project', 'Project', ?, 1, 1) on conflict do nothing`,
        workspaceId
    )
    run(
        `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
         values ('actor', 'project', 'human', 'ada', 'Ada', 1, 1) on conflict do nothing`
    )
    run(
        `insert into posts (id, project_id, source_content, created_by_actor_id, created_at, updated_at)
         values (?, 'project', ?, 'actor', ?, ?)`,
        id,
        JSON.stringify({ version: 1, blocks: [], media: [] }),
        createdAt,
        createdAt
    )
}

const files = async () => (await readdir(join(directory, 'backups')).catch(() => [])).sort()
async function view(backups: ReturnType<typeof service>) {
    const state = await backups.view()
    if (!state.available) throw new Error('Backups should be available')
    return state
}

describe('backups on a server', () => {
    it('makes one when asked, names it after the time and says who made it', async () => {
        const backups = service()
        expect((await backups.create(ada)).kind).toBe('backup')
        await expect(backups.create(ada)).rejects.toMatchObject({ code: 'busy' })
        await backups.settled()

        const state = await view(backups)
        expect(state.activity).toBeNull()
        expect(state.failure).toBeNull()
        expect(state.lastBackupAt).not.toBeNull()
        expect(state.backups).toMatchObject([
            {
                name: 'postdot-2026-12-25-1400.tar',
                about: { origin: 'manual', madeBy: 'Ada', postdotVersion: '0.13.0' },
            },
        ])
        // The same minute again: neither replaces the other.
        await backups.create(ada)
        await backups.settled()
        expect(await files()).toEqual([
            'postdot-2026-12-25-1400-2.tar',
            'postdot-2026-12-25-1400.tar',
        ])
        await backups.remove('postdot-2026-12-25-1400.tar', ada)
        expect(await files()).toEqual(['postdot-2026-12-25-1400-2.tar'])
        expect((await backups.history()).map(event => [event.action, event.actor.name])).toEqual([
            ['backup.deleted', 'Ada'],
            ['backup.created', 'Ada'],
            ['backup.created', 'Ada'],
        ])
        for (const name of ['../postdot.sqlite', 'postdot.sqlite', '.hidden.tar', 'a/b.tar'])
            await expect(backups.remove(name, ada)).rejects.toMatchObject({ code: 'not_found' })
    })

    it('makes one backup across both occurrences of the same local hour', async () => {
        time = Date.UTC(2026, 9, 25, 0, 5)
        const backups = service()
        await backups.saveSettings(
            { automatic: true, hour: 2, timeZone: 'Europe/Paris', keepCount: 7 },
            ada
        )
        await backups.runDue()
        expect(await files()).toHaveLength(1)
        expect((await view(backups)).nextAutomaticAt).toBe(Date.UTC(2026, 9, 26, 1))
        time = Date.UTC(2026, 9, 25, 1, 5)
        await backups.runDue()
        expect(await files()).toHaveLength(1)
        expect((await view(backups)).nextAutomaticAt).toBe(Date.UTC(2026, 9, 26, 1))
    })

    it('makes one a day, when the server wakes up after the hour, and keeps the last seven', async () => {
        const backups = service()
        await backups.create(ada)
        await backups.settled()
        await backups.runDue()
        // Once for the day that began at four in the morning.
        await backups.runDue()
        expect(await files()).toHaveLength(2)
        time = Date.UTC(2026, 11, 26, 2, 30)
        await backups.runDue()
        expect(await files()).toHaveLength(2)
        for (let night = 1; night <= 8; night += 1) {
            time = Date.UTC(2026, 11, 25 + night, 3, 5)
            await backups.runDue()
        }
        const kept = await files()
        expect(kept.filter(name => name.endsWith('-0405.tar'))).toHaveLength(7)
        // The one a person asked for stays until a person deletes it.
        expect(kept).toContain('postdot-2026-12-25-1400.tar')
        expect(kept).toHaveLength(8)
        expect((await view(backups)).nextAutomaticAt).toBe(Date.UTC(2027, 0, 3, 3))
    })

    it('remembers the daily backup after a busy day of downloads', async () => {
        const backups = service()
        await backups.runDue()
        expect(await files()).toHaveLength(1)
        const store = createInstallationBackupStore(database, { now: () => time })
        time += 60_000
        for (let i = 0; i < 200; i++) {
            await store.record({ action: 'backup.downloaded', actor: ada })
        }
        await service().runDue()
        expect(await files()).toHaveLength(1)
    })

    it('leaves an unused installation, a stopped schedule and a held server alone', async () => {
        await service({ inUse: async () => false }).runDue()
        await service({ automaticAllowed: () => false }).runDue()
        const backups = service()
        await backups.saveSettings(
            { automatic: false, hour: 4, timeZone: 'Asia/Tokyo', keepCount: 14 },
            ada
        )
        await backups.runDue()
        expect(await files()).toEqual([])
        expect((await view(backups)).nextAutomaticAt).toBeNull()
    })

    it('allows a big almost-full disk, refuses when below the reserve, and says how much it needs', async () => {
        const bigAlmostFull = { freeBytes: 70e9, totalBytes: 900e9 }
        const tooFull = { freeBytes: 500 * 1024 * 1024, totalBytes: 900e9 }
        let disk = bigAlmostFull
        const backups = service({ readDisk: async () => disk })
        await backups.create(ada)
        await backups.settled()
        expect(await files()).toHaveLength(1)

        disk = tooFull
        const refusal = await backups.create(ada).catch((error: unknown) => error)
        expect(refusal).toMatchObject({ code: 'disk_full', freeBytes: tooFull.freeBytes })
        expect((refusal as { neededBytes: number }).neededBytes).toBeGreaterThan(tooFull.freeBytes)
        // Asked by a person, the answer is enough. At night, nobody is there to read it.
        expect((await view(backups)).failure).toBeNull()
        time += day
        await backups.runDue()
        const state = await view(backups)
        expect(state.failure).toMatchObject({
            code: 'disk_full',
            at: time,
            freeBytes: tooFull.freeBytes,
        })
        expect(state.lastBackupAt).not.toBeNull()
        expect(await files()).toHaveLength(1)
    })

    it('keeps a safe reserve on small disks and when disk size is unknown', async () => {
        const MiB = 1024 * 1024
        const GiB = 1024 * MiB
        let disk: DiskSpace = { freeBytes: 500 * MiB, totalBytes: 2 * GiB }
        const backups = service({ readDisk: async () => disk })

        // 2 GiB disk keeps 10% (~205 MiB): 500 MiB free fits, 150 MiB free is refused.
        await backups.create(ada)
        await backups.settled()
        expect(await files()).toHaveLength(1)

        disk = { freeBytes: 150 * MiB, totalBytes: 2 * GiB }
        await expect(backups.create(ada)).rejects.toMatchObject({ code: 'disk_full' })

        // Tiny 256 MiB disk keeps the 64 MiB floor: 50 MiB free is refused, 150 MiB fits.
        disk = { freeBytes: 50 * MiB, totalBytes: 256 * MiB }
        await expect(backups.create(ada)).rejects.toMatchObject({ code: 'disk_full' })
        disk = { freeBytes: 150 * MiB, totalBytes: 256 * MiB }
        await backups.create(ada)
        await backups.settled()
        expect(await files()).toHaveLength(2)

        // Unknown total disk size (0) falls back to the full 1 GiB reserve.
        disk = { freeBytes: 500 * MiB, totalBytes: 0 }
        await expect(backups.create(ada)).rejects.toMatchObject({ code: 'disk_full' })
        disk = { freeBytes: 2 * GiB, totalBytes: 0 }
        await backups.create(ada)
        await backups.settled()
        expect(await files()).toHaveLength(3)

        // Unreadable or non-finite free space fails safely without bypassing the check.
        disk = { freeBytes: Number.NaN, totalBytes: 0 }
        await expect(backups.create(ada)).rejects.toMatchObject({ code: 'disk_full' })

        const unreadable = service({
            readDisk: async () => {
                throw new Error('statfs unsupported')
            },
        })
        await expect(unreadable.create(ada)).rejects.toThrow('statfs unsupported')
    })

    it('applies the same reserve rule consistently to uploads', async () => {
        let disk: DiskSpace = { freeBytes: 70e9, totalBytes: 900e9 }
        const backups = service({ readDisk: async () => disk })

        const started = await backups.uploads.begin(50 * 1024 * 1024, ada.userId!)
        expect(started.id).toBeTruthy()
        await backups.uploads.cancel(started.id, ada.userId!)

        disk = { freeBytes: 500 * 1024 * 1024, totalBytes: 900e9 }
        await expect(backups.uploads.begin(50 * 1024 * 1024, ada.userId!)).rejects.toMatchObject({
            code: 'disk_full',
        })
    })

    it('makes another at once after one whose process was killed', async () => {
        let killed = true
        const backups = service({
            runJob: async (job, onProgress, signal) => {
                if (!killed || job.kind !== 'create') return inProcess(job, onProgress, signal)
                // What a process that dies in the middle leaves in the database.
                database.$client.run(
                    'insert into media_backup_fences (id, owner_id, expires_at) values (1, ?, ?)',
                    [job.ownerId, Date.now() + day]
                )
                throw new Error('The backup process ended early (SIGKILL)')
            },
        })
        await backups.create(ada)
        await backups.settled()
        expect(await files()).toEqual([])
        killed = false
        await backups.create(ada)
        await backups.settled()
        expect(await files()).toHaveLength(1)
        expect((await view(backups)).failure).toBeNull()
    })

    it('leaves no half-written file when the work stops, and says why', async () => {
        const errors: unknown[] = []
        const backups = service({
            runJob: async () => {
                throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
            },
            onError: error => errors.push(error),
        })
        await backups.create(ada)
        await backups.settled()
        expect((await view(backups)).failure).toMatchObject({ code: 'disk_full' })
        expect(errors).toHaveLength(1)
        expect(await files()).toEqual([])
    })

    it('lists a file that is not a backup so that somebody can delete it', async () => {
        await Bun.write(join(directory, 'backups', 'notes.tar'), 'not a backup')
        const backups = service()
        expect((await view(backups)).backups).toMatchObject([{ name: 'notes.tar', about: null }])
        expect((await view(backups)).lastBackupAt).toBeNull()
        await backups.remove('notes.tar', ada)
        expect(await files()).toEqual([])
    })

    describe('restoring', () => {
        const staging = () => readdir(directory).then(names => names.filter(n => /restore/.test(n)))

        it('says what a backup holds and what would be lost, and changes nothing', async () => {
            await seedPost('before', 1_000)
            const backups = service()
            await backups.create(ada)
            await backups.settled()
            const [backup] = (await view(backups)).backups
            await seedPost('after', Date.now() + 1_000)

            expect((await backups.inspect(backup!.name)).kind).toBe('check')
            await expect(backups.remove(backup!.name, ada)).rejects.toMatchObject({ code: 'busy' })
            await backups.settled()
            const { check } = await view(backups)
            expect(check).toMatchObject({
                name: backup!.name,
                problem: null,
                secrets: 'kept',
                about: { counts: { posts: 1 } },
                changes: { postsCreated: 1, postsChanged: 0, postsPublished: 0 },
            })
            expect(await staging()).toHaveLength(1)
            await backups.forgetCheck()
            expect((await view(backups)).check).toBeNull()
            expect(await staging()).toEqual([])
            expect(() => backups.restore(check!.id, ada)).toThrow('Check this backup again')
        })

        it('saves the present state, leaves its instructions and stops the server', async () => {
            const stopped: string[] = []
            const backups = service({ stopServer: reason => stopped.push(reason) })
            await backups.create(ada)
            await backups.settled()
            const [backup] = (await view(backups)).backups
            await backups.inspect(backup!.name)
            await backups.settled()
            backups.restore((await view(backups)).check!.id, ada)
            expect(backups.restoring()).toBe(true)
            await backups.settled()

            expect(stopped).toHaveLength(1)
            const safety = (await view(backups)).backups.find(
                item => item.about?.origin === 'before_restore'
            )
            expect(readPendingRestore(join(directory, 'postdot.sqlite'))).toMatchObject({
                stage: 'requested',
                archive: `backups/${backup!.name}`,
                safetyBackupName: safety!.name,
                requestedBy: ada,
            })
            await expect(backups.create(ada)).rejects.toMatchObject({ code: 'busy' })
            // What the next server does once it runs, here on the database nobody replaced.
            await forgetPendingRestore(join(directory, 'postdot.sqlite'))
        }, 20_000)

        it('refuses a broken file, and one there is no room for, before anything stops', async () => {
            let disk = roomy
            const backups = service({ readDisk: async () => disk })
            await backups.create(ada)
            await backups.settled()
            const [good] = (await view(backups)).backups
            const bytes = await Bun.file(join(directory, 'backups', good!.name)).bytes()
            await Bun.write(join(directory, 'backups', 'cut.tar'), bytes.slice(0, -4_000))
            const verdict = async (name: string, expectStaged: boolean) => {
                await backups.inspect(name)
                await backups.settled()
                expect(await staging()).toHaveLength(expectStaged ? 1 : 0)
                return (await view(backups)).check?.problem?.code ?? null
            }
            expect(await verdict('cut.tar', false)).toBe('incomplete')
            expect(await verdict(good!.name, true)).toBeNull()
            disk = { freeBytes: 70e9, totalBytes: 900e9 }
            expect(await verdict(good!.name, true)).toBeNull()
            disk = { freeBytes: 500 * 1024 * 1024, totalBytes: 900e9 }
            expect(await verdict(good!.name, false)).toBe('disk_full')
        }, 20_000)
    })

    describe('with a bucket', () => {
        let remote: ReturnType<typeof startTestBucket>
        let saved: string | null
        const bucketStore = {
            read: async () => saved,
            write: async (payload: string) => void (saved = payload),
            remove: async () => void (saved = null),
        }
        const place = (): BackupBucketSettings => ({
            endpoint: remote.endpoint,
            region: '',
            bucket: 'copies',
            prefix: 'postdot',
            accessKeyId: 'KEY',
            secretAccessKey: 'secret',
        })
        beforeEach(() => {
            saved = null
            remote = startTestBucket({ bucket: 'copies', accessKeyId: 'KEY' })
        })
        afterEach(() => remote.stop())

        it('sends each backup, keeps as many there, and finds them when the disk is gone', async () => {
            const backups = service({ bucketStore })
            await backups.saveBucket(place(), ada)
            for (let night = 0; night < 8; night += 1) {
                time += day
                await backups.runDue()
            }
            expect(remote.objects.size).toBe(7)
            expect((await view(backups)).backups.every(b => b.onServer && b.inBucket)).toBe(true)
            await rm(join(directory, 'backups'), { recursive: true })

            const elsewhere = service({ bucketStore })
            const state = await view(elsewhere)
            expect(state.backups).toHaveLength(7)
            expect(state.backups[0]).toMatchObject({
                onServer: false,
                inBucket: true,
                about: { origin: 'automatic' },
            })
            expect(JSON.stringify(state.bucket)).not.toContain('"secret"')
            await elsewhere.remove(state.backups[0]!.name, ada)
            expect(remote.objects.size).toBe(6)
        }, 20_000)

        it('keeps the backup here when the bucket fails, and tells it once', async () => {
            const backups = service({ bucketStore })
            await backups.saveBucket(place(), ada)
            remote.breakDown(true)
            await backups.runDue()
            time += day
            await backups.runDue()
            const state = await view(backups)
            expect(state.failure?.code).toBe('bucket_failed')
            expect(state.backups).toHaveLength(2)
            expect(state.bucket?.failure).toBe('failed')
            remote.breakDown(false)
            time += day
            await backups.runDue()
            expect((await view(backups)).failure).toBeNull()
        }, 30_000)

        it('saves only a place that works, and never the folder of the media', async () => {
            const backups = service({
                bucketStore,
                mediaBucket: { bucket: 'copies', endpoint: remote.endpoint, prefix: 'media' },
            })
            await expect(
                backups.saveBucket({ ...place(), prefix: 'media' }, ada)
            ).rejects.toMatchObject({ code: 'same_as_media' })
            await expect(
                backups.saveBucket({ ...place(), accessKeyId: 'WRONG' }, ada)
            ).rejects.toMatchObject({ code: 'wrong_keys' })
            expect(saved).toBeNull()

            await backups.saveBucket(place(), ada)
            // The page never receives the secret, so it cannot send it back.
            const { secretAccessKey: _, ...withoutSecret } = place()
            await backups.saveBucket({ ...withoutSecret, prefix: 'other' }, ada)
            expect(JSON.parse(saved!)).toMatchObject({ prefix: 'other', secretAccessKey: 'secret' })
            await backups.removeBucket(ada)
            expect(saved).toBeNull()
            expect((await view(backups)).bucket).toBeNull()
        }, 20_000)
    })

    it('says that PostgreSQL has its own tools', async () => {
        const backups = service({ databaseFilename: null })
        expect(await backups.view()).toEqual({ available: false })
        await expect(backups.create(ada)).rejects.toMatchObject({ code: 'unavailable' })
    })
})
