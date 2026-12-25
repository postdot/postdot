import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createLocalMediaStore } from '@postdot/media'

import { createBackupArchive } from './backup-archive'
import { closeDatabase, createDatabase } from './client'
import { previewFixturePng } from './image-preview-fixture'
import { createMediaAssetStore } from './media-asset-store'
import { runMigrations } from './migrations'
import {
    readPendingRestore,
    stageBackupRestore,
    type PendingRestore,
    type PendingRestoreStep,
} from './pending-restore'
import { createRecoveryHold, readRecoveryHold } from './recovery-hold'
import { acquireRuntimeQuiescenceLock } from './runtime-quiescence'
import { seedTestWorkspace } from './testing'

/** A server and a backup of another one, made once and copied for each test. */
let template: string
let home: string
const at = 1_800_000_000_000
const storeIn = (directory: string) =>
    createLocalMediaStore({
        storeId: 'local-default',
        rootDirectory: join(directory, 'media'),
        maxObjectBytes: 50_000_000,
    })

async function seed(directory: string, name: string, pictures: number) {
    const databaseFilename = join(directory, 'postdot.sqlite')
    await Bun.write(join(directory, '.keep'), '')
    const database = createDatabase(databaseFilename)
    await runMigrations(database)
    const workspaceId = await seedTestWorkspace(database)
    database.$client.run(
        'insert into projects (id, name, workspace_id, created_at, updated_at) values (?, ?, ?, ?, ?)',
        ['project-1', name, workspaceId, at, at]
    )
    database.$client.run(
        `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
         values ('actor-1', 'project-1', 'human', 'subject-1', 'Operator', ?, ?)`,
        [at, at]
    )
    const media = createMediaAssetStore(database, storeIn(directory), { now: () => at })
    for (let index = 1; index <= pictures; index += 1) {
        const bytes = previewFixturePng(3 + index, 3)
        const who = { projectId: 'project-1', subjectId: 'subject-1' }
        const reserved = await media.reserveUpload({
            ...who,
            originalFilename: `${index}.png`,
            expectedSize: bytes.length,
        })
        const intentId = reserved!.intent.id
        await media.upload({ ...who, intentId, source: new Blob([bytes]).stream() })
        expect((await media.finalizeUpload({ ...who, intentId })).kind).toBe('ready')
    }
    closeDatabase(database)
}

beforeAll(async () => {
    template = await mkdtemp(join(tmpdir(), 'postdot-restore-template-'))
    const source = join(template, 'source')
    await seed(source, 'Restored', 3)
    await createBackupArchive({
        databaseFilename: join(source, 'postdot.sqlite'),
        destinationFilename: join(template, 'server', 'backups', 'postdot-1.tar'),
        mediaStore: storeIn(source),
        origin: 'manual',
    })
    await seed(join(template, 'server'), 'Present', 1)
})
afterAll(async () => {
    await rm(template, { recursive: true, force: true })
})
beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'postdot-restore-'))
    await cp(join(template, 'server'), home, { recursive: true })
})
afterEach(async () => {
    await rm(home, { recursive: true, force: true })
})

const databaseFilename = () => join(home, 'postdot.sqlite')

/** A server that prepares the restore, asks for it, then stops or is killed first. */
async function askForRestore(end: 'stopped' | 'killed' = 'stopped') {
    const staged = await stageBackupRestore({
        databaseFilename: databaseFilename(),
        archiveFilename: join(home, 'backups', 'postdot-1.tar'),
        mediaStore: storeIn(home),
    })
    const server = Bun.spawnSync([
        process.execPath,
        '-e',
        `import { acquireRuntimeQuiescenceLock } from ${JSON.stringify(join(import.meta.dir, 'runtime-quiescence.ts'))}
         import { requestPendingRestore } from ${JSON.stringify(join(import.meta.dir, 'pending-restore.ts'))}
         const [databaseFilename, archiveFilename, staged, end] = process.argv.slice(1)
         const lock = acquireRuntimeQuiescenceLock(databaseFilename, 'server')
         requestPendingRestore({
             databaseFilename, archiveFilename, staged: JSON.parse(staged),
             requestedBy: { userId: 'ada', name: 'Ada' },
             backupName: 'postdot-1.tar', safetyBackupName: null,
         })
         if (end === 'killed') process.kill(process.pid, 'SIGKILL')
         lock.release()`,
        databaseFilename(),
        join(home, 'backups', 'postdot-1.tar'),
        JSON.stringify(staged),
        end,
    ])
    expect(server.stderr.toString()).toBe('')
    expect(readPendingRestore(databaseFilename())?.stage).toBe('requested')
}

function start(killAt = 'never') {
    const child = Bun.spawnSync([
        process.execPath,
        join(import.meta.dir, 'pending-restore-child.ts'),
        databaseFilename(),
        join(home, 'media'),
        killAt,
    ])
    if (child.signalCode === 'SIGKILL') return { killed: true as const }
    expect(child.stderr.toString()).toBe('')
    return {
        killed: false as const,
        ...(JSON.parse(child.stdout.toString()) as Pick<PendingRestore, 'stage' | 'failure'>),
    }
}

/** What anybody would find by opening the database now, and whether all its media are there. */
async function whatIsThere(): Promise<string> {
    const look = await mkdtemp(join(tmpdir(), 'postdot-restore-look-'))
    try {
        for (const suffix of ['', '-wal', '-shm'])
            if (await Bun.file(`${databaseFilename()}${suffix}`).exists())
                await cp(`${databaseFilename()}${suffix}`, join(look, `copy.sqlite${suffix}`))
        const database = new Database(join(look, 'copy.sqlite'))
        try {
            expect(database.query('pragma integrity_check').all()).toEqual([
                { integrity_check: 'ok' },
            ])
            const objects = database
                .query<{ objectKey: string; sha256: string }, []>(
                    'select object_key as objectKey, sha256 from media_representations'
                )
                .all()
            expect(objects.length).toBeGreaterThan(0)
            for (const object of objects) {
                const bytes = await Bun.file(join(home, 'media', object.objectKey)).bytes()
                expect(Bun.SHA256.hash(bytes, 'hex')).toBe(object.sha256)
            }
            return database.query<{ name: string }, []>('select name from projects').get()!.name
        } finally {
            database.close()
        }
    } finally {
        await rm(look, { recursive: true, force: true })
    }
}

/** Nothing of the restore is left beside the database and its backups. */
async function expectTidy() {
    const left = (await readdir(home)).filter(
        name => !['.keep', 'backups', 'media', 'postdot.sqlite'].includes(name)
    )
    expect(left.filter(name => name !== 'postdot.sqlite.recovery.json')).toEqual([])
}

describe('a restore asked from a running server', () => {
    it('is done by the next start, with deliveries on hold', async () => {
        await askForRestore()
        expect(await whatIsThere()).toBe('Present')
        expect(start()).toMatchObject({ stage: 'replaced', failure: null })
        expect(await whatIsThere()).toBe('Restored')
        expect(readRecoveryHold(databaseFilename())?.reason).toBe('restore')
        await expectTidy()
        // Later starts are ordinary ones.
        expect(start()).toMatchObject({ stage: null })
        expect(await whatIsThere()).toBe('Restored')
    }, 20_000)

    const steps: [PendingRestoreStep | 'first file back', 'Present' | 'Restored'][] = [
        ['started', 'Present'],
        ['media', 'Present'],
        ['first file back', 'Present'],
        ['present database closed', 'Present'],
        ['present database kept', 'Present'],
        ['replacing', 'Present'],
        ['deliveries on hold', 'Present'],
        ['database replaced', 'Restored'],
        ['restored', 'Restored'],
    ]
    for (const [step, found] of steps) {
        it(`survives a kill at "${step}" and ends at the next start`, async () => {
            await askForRestore()
            expect(start(step).killed).toBe(true)
            expect(await whatIsThere()).toBe(found)
            // Restored data never leaves by itself: the hold is there before the database is.
            if (found === 'Restored')
                expect(readRecoveryHold(databaseFilename())?.reason).toBe('restore')

            expect(start()).toMatchObject({ stage: 'replaced', failure: null })
            expect(await whatIsThere()).toBe('Restored')
            await expectTidy()
        }, 20_000)
    }

    it('needs nobody when the asking server is killed before it lets go', async () => {
        await askForRestore('killed')
        expect(await Bun.file(`${databaseFilename()}.runtime.lock`).exists()).toBe(true)
        expect(start()).toMatchObject({ stage: 'replaced' })
        expect(await whatIsThere()).toBe('Restored')
    }, 20_000)

    it('never removes the marker of a process it knows nothing about', async () => {
        await askForRestore()
        const other = acquireRuntimeQuiescenceLock(databaseFilename(), 'recovery')
        const child = Bun.spawnSync([
            process.execPath,
            join(import.meta.dir, 'pending-restore-child.ts'),
            databaseFilename(),
            join(home, 'media'),
        ])
        expect(child.stderr.toString()).toContain('already held')
        expect(await whatIsThere()).toBe('Present')
        expect(other.release()).toBe(true)
        expect(start()).toMatchObject({ stage: 'replaced' })
    }, 20_000)

    it('goes back to the present database when the restored one kills the server each time', async () => {
        await askForRestore()
        for (let attempt = 1; attempt <= 3; attempt += 1) {
            expect(start('server starting').killed).toBe(true)
            expect(await whatIsThere()).toBe('Restored')
        }
        expect(start()).toMatchObject({ stage: 'failed' })
        expect(await whatIsThere()).toBe('Present')
        expect(readRecoveryHold(databaseFilename())).toBeNull()
        await expectTidy()
    }, 30_000)

    for (const step of ['undoing', 'present database back', 'undone'] as const) {
        it(`survives a kill at "${step}" on the way back`, async () => {
            await askForRestore()
            for (let attempt = 1; attempt <= 3; attempt += 1) start('server starting')
            expect(start(step).killed).toBe(true)
            expect(await whatIsThere()).toBe(step === 'undoing' ? 'Restored' : 'Present')
            expect(start()).toMatchObject({ stage: 'failed' })
            expect(await whatIsThere()).toBe('Present')
            expect(readRecoveryHold(databaseFilename())).toBeNull()
        }, 30_000)
    }

    it('changes nothing when the backup is gone or altered since it was checked', async () => {
        await askForRestore()
        await rm(join(home, 'backups', 'postdot-1.tar'))
        expect(start()).toMatchObject({ stage: 'failed' })
        expect(await whatIsThere()).toBe('Present')
        expect(readRecoveryHold(databaseFilename())).toBeNull()
        await expectTidy()
    }, 20_000)

    it('leaves a hold that was already there when it fails', async () => {
        createRecoveryHold(databaseFilename(), 'external_restore')
        await askForRestore()
        await Bun.write(`${databaseFilename()}.restore/database.sqlite`, 'altered')
        expect(start()).toMatchObject({ stage: 'failed' })
        expect(await whatIsThere()).toBe('Present')
        expect(readRecoveryHold(databaseFilename())).not.toBeNull()
    }, 20_000)
})
