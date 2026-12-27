import { afterEach, beforeEach, expect, it } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
    closeDatabase,
    createDatabase,
    runMigrations,
    verifyBackupArchive,
    type BackupProgress,
} from '@postdot/db'

import { createChildBackupRunner } from './jobs'

let directory: string
beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'postdot-backup-job-'))
    const database = createDatabase(join(directory, 'postdot.sqlite'))
    await runMigrations(database)
    closeDatabase(database)
})
afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
})

/** The program itself, with the storage of this test and nothing else. */
const runner = () =>
    createChildBackupRunner([
        'env',
        `DB_FILE_NAME=${join(directory, 'postdot.sqlite')}`,
        `POSTDOT_MEDIA_DIRECTORY=${join(directory, 'media')}`,
        process.execPath,
        new URL('../../index.ts', import.meta.url).pathname,
    ])
const job = (name: string) => ({
    kind: 'create' as const,
    destinationFilename: join(directory, 'backups', name),
    ownerId: 'backup-test',
    origin: 'manual' as const,
    madeBy: 'Ada',
})

it('makes a backup in a process of its own and reports how far it went', async () => {
    const seen: BackupProgress[] = []
    const made = await runner()(
        job('one.tar'),
        progress => seen.push(progress),
        new AbortController().signal
    )
    expect(made.about.madeBy).toBe('Ada')
    expect(seen.length).toBeGreaterThan(0)
    const verified = await verifyBackupArchive(join(directory, 'backups', 'one.tar'))
    expect(verified.about).toEqual(made.about)
}, 20_000)

it('answers why it failed', async () => {
    await Bun.write(join(directory, 'backups', 'one.tar'), 'already here')
    await expect(
        runner()(job('one.tar'), () => {}, new AbortController().signal)
    ).rejects.toMatchObject({ code: 'failed' })
}, 20_000)

it('stops with the server and never leaves a file that looks complete', async () => {
    const stop = new AbortController()
    const outcome = await runner()(job('one.tar'), () => stop.abort(), stop.signal).catch(
        (error: { readonly code: string }) => error.code
    )
    const left = await readdir(join(directory, 'backups'))
    const shown = left.filter(name => !name.startsWith('.'))
    // The stop may come when the last word is already written. A file that shows is then whole.
    if (outcome !== 'stopped') expect(shown).toEqual(['one.tar'])
    for (const name of shown) await verifyBackupArchive(join(directory, 'backups', name))
}, 20_000)
