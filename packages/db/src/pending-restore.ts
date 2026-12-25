import { Database } from 'bun:sqlite'
import { randomUUID } from 'node:crypto'
import {
    closeSync,
    existsSync,
    fsyncSync,
    openSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { copyFile, link, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

import type { MediaStore } from '@postdot/media'

import { hashStream, prepareDatabaseReplacement, type MediaBackupManifest } from './backup'
import {
    BackupArchiveError,
    prepareBackupRestore,
    restoreArchivedMedia,
    syncDirectory,
    type BackupAbout,
    type BackupArchiveEntry,
    type BackupProgress,
    type PrepareBackupRestoreOptions,
} from './backup-archive'
import {
    createRecoveryHold,
    readRecoveryHold,
    releaseRecoveryHold,
    type RecoveryHold,
} from './recovery-hold'
import {
    acquireRuntimeQuiescenceLock,
    clearRuntimeMarker,
    type RuntimeQuiescenceLock,
} from './runtime-quiescence'

/**
 * A restore asked from a running server (SPEC-029).
 *
 * The server prepares everything while it runs: the checked, migrated database waits in
 * `<database>.restore/`. It then writes `<database>.restore.json`, which says what is about to
 * happen, and stops. The process that starts next reads that file before it opens the database.
 *
 * The database is replaced by one rename, and the present one is kept under another name until
 * the server has started on the new one. So a process killed at any moment leaves a whole
 * database, the present one or the restored one, and the file says how to go on:
 *
 * - `requested`: nothing was replaced. Media are only ever added, so this can be done again.
 * - `replaced`: the restored database is in place and has not proved itself yet.
 * - `undoing`: it did not start; the present database goes back in place.
 * - `failed`: nothing changed, or everything was put back; the server says why once it runs.
 */
export interface PendingRestore {
    readonly version: 1
    readonly id: string
    readonly requestedAt: number
    readonly requestedBy: { readonly userId: string | null; readonly name: string | null }
    /** Beside the database, so that the same volume mounted elsewhere still finds it. */
    readonly archive: string
    readonly backupName: string
    readonly backupCreatedAt: number
    /** The backup of the present state made just before. */
    readonly safetyBackupName: string | null
    readonly secrets: 'kept' | 'lost'
    readonly database: { readonly size: number; readonly sha256: string }
    readonly stage: 'requested' | 'replacing' | 'replaced' | 'undoing' | 'failed'
    /** How many times a server tried to start on the restored database. */
    readonly starts: number
    /** The hold that was there before, which a restore that fails must leave in place. */
    readonly previousHold: RecoveryHold | null
    readonly runtimeTokens: readonly string[]
    readonly failure: string | null
}

/** A database that kills its server is given this many chances, then the present one returns. */
const maximumStarts = 3

interface StagedContents {
    readonly about: BackupAbout
    readonly manifest: MediaBackupManifest
    readonly entries: readonly BackupArchiveEntry[]
}

export interface StagedRestore {
    readonly about: BackupAbout
    readonly database: { readonly size: number; readonly sha256: string }
    readonly secrets: 'kept' | 'lost'
    /** Media this server no longer has, which the restore writes again. */
    readonly missingMediaBytes: number
}

function restorePaths(databaseFilename: string) {
    const database = resolve(databaseFilename)
    const folder = `${database}.restore`
    return {
        database,
        home: dirname(database),
        plan: `${database}.restore.json`,
        processLock: `${database}.restore.lock`,
        folder,
        staged: join(folder, 'database.sqlite'),
        contents: join(folder, 'contents.json'),
        previous: join(folder, 'previous.sqlite'),
    }
}

/** Checks an archive from end to end and unpacks its database, ready to take the place. */
export async function stageBackupRestore(
    options: Omit<PrepareBackupRestoreOptions, 'stagedDatabaseFilename' | 'mediaStoreId'> & {
        readonly databaseFilename: string
        readonly mediaStore: MediaStore
    }
): Promise<StagedRestore> {
    const paths = restorePaths(options.databaseFilename)
    if (existsSync(paths.plan)) throw new Error('Another restore is waiting for the server')
    await rm(paths.folder, { recursive: true, force: true })
    await mkdir(paths.folder, { recursive: true, mode: 0o700 })
    try {
        const prepared = await prepareBackupRestore({
            ...options,
            stagedDatabaseFilename: paths.staged,
            mediaStoreId: options.mediaStore.storeId,
        })
        const contents: StagedContents = {
            about: prepared.about,
            manifest: prepared.manifest,
            entries: [...prepared.entries.values()],
        }
        writeDurably(paths.contents, JSON.stringify(contents))
        let missingMediaBytes = 0
        for (const item of [
            ...prepared.manifest.representations,
            ...(prepared.manifest.avatars ?? []),
        ])
            if (!item.missing && (await options.mediaStore.stat(item.objectKey)) === null)
                missingMediaBytes += item.size
        return {
            about: prepared.about,
            database: prepared.database,
            secrets: prepared.secrets,
            missingMediaBytes,
        }
    } catch (error) {
        await rm(paths.folder, { recursive: true, force: true })
        throw error
    }
}

/** Forgets a prepared restore nobody confirmed. Leaves one the server already waits for. */
export async function discardStagedRestore(databaseFilename: string): Promise<void> {
    const paths = restorePaths(databaseFilename)
    if (existsSync(paths.plan)) return
    await rm(paths.folder, { recursive: true, force: true })
    await rm(paths.processLock, { force: true })
}

export interface RequestRestoreInput {
    readonly databaseFilename: string
    readonly archiveFilename: string
    readonly staged: StagedRestore
    readonly requestedBy: PendingRestore['requestedBy']
    readonly backupName: string
    readonly safetyBackupName: string | null
    readonly now?: () => number
}

/**
 * The point of no return of the running server, which must stop right after. It keeps a lock
 * that ends with its process, so that whoever starts next knows it is gone, even if it was
 * killed before it could remove its runtime marker.
 */
export function requestPendingRestore(input: RequestRestoreInput): PendingRestore {
    const paths = restorePaths(input.databaseFilename)
    const archive = relative(paths.home, resolve(input.archiveFilename))
    if (archive.startsWith('..') || isAbsolute(archive))
        throw new Error('The backup must be beside the database')
    if (!existsSync(paths.staged) || !existsSync(paths.contents))
        throw new Error('The restore was not prepared')
    holdProcessLock(paths.processLock)
    const plan: PendingRestore = {
        version: 1,
        id: randomUUID(),
        requestedAt: (input.now ?? Date.now)(),
        requestedBy: input.requestedBy,
        archive,
        backupName: input.backupName,
        backupCreatedAt: input.staged.about.createdAt,
        safetyBackupName: input.safetyBackupName,
        secrets: input.staged.secrets,
        database: input.staged.database,
        stage: 'requested',
        starts: 0,
        previousHold: readRecoveryHold(paths.database),
        runtimeTokens: readRuntimeToken(paths.database),
        failure: null,
    }
    writePlan(paths.plan, plan)
    return plan
}

export function readPendingRestore(databaseFilename: string): PendingRestore | null {
    if (databaseFilename === ':memory:') return null
    const paths = restorePaths(databaseFilename)
    let text: string
    try {
        text = readFileSync(paths.plan, 'utf8')
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
    }
    try {
        const plan = JSON.parse(text) as PendingRestore
        if (
            plan.version === 1 &&
            typeof plan.id === 'string' &&
            typeof plan.archive === 'string' &&
            ['requested', 'replacing', 'replaced', 'undoing', 'failed'].includes(plan.stage)
        )
            return plan
    } catch {
        // Handled below like any other content nobody wrote.
    }
    // The file is only ever renamed into place, so this one is not ours. The database is whole.
    renameSync(paths.plan, `${paths.plan}.invalid`)
    return null
}

export type PendingRestoreStep =
    | 'started'
    | 'media'
    | 'present database closed'
    | 'present database kept'
    | 'replacing'
    | 'deliveries on hold'
    | 'database replaced'
    | 'restored'
    | 'undoing'
    | 'present database back'
    | 'undone'

export interface ResumePendingRestoreOptions {
    readonly databaseFilename: string
    readonly mediaStore: MediaStore
    /** Told before the work after it begins; the server writes it in its log. */
    readonly onStep?: (step: PendingRestoreStep) => void
    readonly onProgress?: (progress: BackupProgress) => void
}

export interface ResumedRestore {
    /** The lock of the server that starts, already held. */
    readonly lock: RuntimeQuiescenceLock
    /** `replaced`: the server tries the restored database. `failed`: it has the present one. */
    readonly plan: PendingRestore
}

/**
 * Finishes the restore the last process asked for. Called by the server that starts, before it
 * opens the database; answers null when there is none and the server starts as usual.
 */
export async function resumePendingRestore(
    options: ResumePendingRestoreOptions
): Promise<ResumedRestore | null> {
    const first = readPendingRestore(options.databaseFilename)
    if (first === null) return null
    const paths = restorePaths(options.databaseFilename)
    const step = options.onStep ?? (() => {})
    holdProcessLock(paths.processLock)

    // The former holder of the marker held the process lock too, and it is free: it is gone.
    // Its token was written in the plan before the marker, so no other marker is ever removed.
    const token = randomUUID()
    let plan = first
    const save = (change: Partial<PendingRestore>) => {
        plan = { ...plan, ...change }
        writePlan(paths.plan, plan)
    }
    clearRuntimeMarker(paths.database, plan.runtimeTokens)
    save({ runtimeTokens: [token] })
    const lock = acquireRuntimeQuiescenceLock(paths.database, 'server', { token })
    try {
        step('started')
        // The rename is what counts: it may have happened just before a process was killed.
        if (plan.stage === 'replacing')
            save({ stage: existsSync(paths.staged) ? 'requested' : 'replaced' })

        if (plan.stage === 'requested') {
            try {
                await replaceDatabase()
            } catch (error) {
                await undo(error)
            }
        } else if (plan.stage === 'undoing') {
            await undo(plan.failure)
        }
        if (plan.stage === 'replaced') {
            if (plan.starts >= maximumStarts)
                await undo('Postdot could not start on the restored database')
            else save({ starts: plan.starts + 1 })
        }
        return { lock, plan }
    } catch (error) {
        lock.release()
        throw error
    }

    async function replaceDatabase(): Promise<void> {
        const staged = await hashStream(Bun.file(paths.staged).stream())
        if (staged.sha256 !== plan.database.sha256) throw new BackupArchiveError('damaged')
        const contents = JSON.parse(await readFile(paths.contents, 'utf8')) as StagedContents
        step('media')
        await restoreArchivedMedia({
            archiveFilename: resolve(paths.home, plan.archive),
            manifest: contents.manifest,
            entries: new Map(contents.entries.map(entry => [entry.name, entry])),
            mediaStore: options.mediaStore,
            ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
        })
        // Media reach the disk before a database that refers to them does.
        Bun.spawnSync(['sync'], { stdout: 'ignore', stderr: 'ignore' })

        prepareDatabaseReplacement(paths.database)
        step('present database closed')
        if (existsSync(paths.database)) await keepPrevious()
        step('present database kept')
        save({ stage: 'replacing' })
        step('replacing')
        createRecoveryHold(paths.database, 'restore', true)
        step('deliveries on hold')
        await rename(paths.staged, paths.database)
        await syncDirectory(paths.home)
        step('database replaced')
        save({ stage: 'replaced' })
        step('restored')
    }

    /** A second name for the same file where the disk allows it, and a copy elsewhere. */
    async function keepPrevious(): Promise<void> {
        await rm(paths.previous, { force: true })
        try {
            await link(paths.database, paths.previous)
        } catch {
            const copy = `${paths.previous}.partial`
            await copyFile(paths.database, copy)
            fsyncPath(copy)
            await rename(copy, paths.previous)
        }
        await syncDirectory(paths.folder)
    }

    async function undo(reason: unknown): Promise<void> {
        const failure = reason instanceof Error ? reason.message : String(reason ?? 'Unknown error')
        await putBack(paths, plan, failure, save, step)
    }
}

async function putBack(
    paths: ReturnType<typeof restorePaths>,
    plan: PendingRestore,
    failure: string,
    save: (change: Partial<PendingRestore>) => void,
    step: (step: PendingRestoreStep) => void
): Promise<void> {
    const replaced =
        plan.stage === 'replaced' ||
        plan.stage === 'undoing' ||
        (plan.stage === 'replacing' && !existsSync(paths.staged))
    if (replaced) {
        save({ stage: 'undoing', failure })
        step('undoing')
        if (existsSync(paths.previous)) {
            // Its WAL belongs to the restored database, which is given up as a whole.
            for (const suffix of ['-wal', '-shm', '-journal'])
                await rm(`${paths.database}${suffix}`, { force: true })
            await rename(paths.previous, paths.database)
            await syncDirectory(paths.home)
        }
        // Without it, the way back was finished before, or somebody removed it: the database in
        // place is the only one there is, and it stays.
        step('present database back')
    }
    if (plan.previousHold === null) {
        const hold = readRecoveryHold(paths.database)
        if (hold !== null) releaseRecoveryHold(paths.database, hold.token)
    }
    save({ stage: 'failed', failure })
    step('undone')
}

/**
 * Puts the present database back after the server could not start on the restored one. The
 * database must be closed; the process then ends, and the next one starts as before.
 */
export async function undoPendingRestore(
    databaseFilename: string,
    reason: unknown,
    onStep: (step: PendingRestoreStep) => void = () => {}
): Promise<void> {
    const paths = restorePaths(databaseFilename)
    let plan = readPendingRestore(databaseFilename)
    if (plan === null || plan.stage === 'failed') return
    await putBack(
        paths,
        plan,
        reason instanceof Error ? reason.message : String(reason),
        change => {
            plan = { ...plan!, ...change }
            writePlan(paths.plan, plan)
        },
        onStep
    )
}

/** The server runs: what the restore kept aside is no longer needed. */
export async function forgetPendingRestore(databaseFilename: string): Promise<void> {
    const paths = restorePaths(databaseFilename)
    rmSync(paths.plan, { force: true })
    await syncDirectory(paths.home)
    await rm(paths.folder, { recursive: true, force: true })
    releaseProcessLock(paths.processLock)
}

function writePlan(filename: string, plan: PendingRestore): void {
    writeDurably(filename, `${JSON.stringify(plan)}\n`)
}

function writeDurably(filename: string, content: string): void {
    const temporary = `${filename}.${randomUUID()}.partial`
    try {
        const descriptor = openSync(temporary, 'wx', 0o600)
        try {
            writeFileSync(descriptor, content)
            fsyncSync(descriptor)
        } finally {
            closeSync(descriptor)
        }
        renameSync(temporary, filename)
        fsyncPath(dirname(filename))
    } finally {
        rmSync(temporary, { force: true })
    }
}

function fsyncPath(path: string): void {
    const descriptor = openSync(path, 'r')
    try {
        fsyncSync(descriptor)
    } finally {
        closeSync(descriptor)
    }
}

function readRuntimeToken(database: string): readonly string[] {
    try {
        const marker = JSON.parse(readFileSync(`${database}.runtime.lock`, 'utf8')) as {
            readonly token?: unknown
        }
        return typeof marker.token === 'string' ? [marker.token] : []
    } catch {
        return []
    }
}

/**
 * SQLite's own file lock, on an empty file: the system releases it when the process ends,
 * however it ends. The runtime marker cannot tell, and is never removed on a guess (ADR-068).
 */
const processLocks = new Map<string, Database>()

function holdProcessLock(filename: string): void {
    if (processLocks.has(filename)) return
    const database = new Database(filename)
    try {
        database.run('PRAGMA busy_timeout = 2000')
        database.run('BEGIN EXCLUSIVE')
    } catch (error) {
        database.close()
        throw new Error('Another process is restoring this database', { cause: error })
    }
    processLocks.set(filename, database)
}

function releaseProcessLock(filename: string): void {
    rmSync(filename, { force: true })
    processLocks.get(filename)?.close()
    processLocks.delete(filename)
}
