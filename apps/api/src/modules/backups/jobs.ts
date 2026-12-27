// cspell:ignore bunfs
import { setPriority } from 'node:os'

import {
    BackupArchiveError,
    createBackupArchive,
    stageBackupRestore,
    type BackupAbout,
    type BackupArchiveErrorCode,
    type BackupOrigin,
    type BackupProgress,
    type StagedRestore,
    type StoredSecretKeySource,
} from '@postdot/db'
import type { MediaStore } from '@postdot/media'

/**
 * Copying a database and hashing gigabytes hold a thread for seconds, and the server has one.
 * The work runs in a process of its own: the same program, with a job on its standard input,
 * that answers one JSON line per step.
 */
export type BackupJob = CreateBackupJob | StageRestoreJob

export interface CreateBackupJob {
    readonly kind: 'create'
    readonly destinationFilename: string
    readonly ownerId: string
    readonly origin: BackupOrigin
    readonly madeBy: string | null
}

/** Checks a backup from end to end and unpacks its database beside the present one. */
export interface StageRestoreJob {
    readonly kind: 'stage'
    readonly archiveFilename: string
    readonly maximumDatabaseBytes: number
}

export type BackupJobResult = CreatedBackup | StagedBackup

export interface StagedBackup extends StagedRestore {
    readonly kind: 'stage'
}

export interface CreatedBackup {
    readonly kind: 'create'
    readonly about: BackupAbout
    readonly size: number
    readonly damagedMediaFiles: number
}

export type BackupFailureCode =
    | BackupArchiveErrorCode
    /** Another backup, perhaps one started by the command. */
    | 'busy'
    | 'disk_full'
    | 'not_allowed'
    | 'stopped'
    | 'failed'

export class BackupJobError extends Error {
    readonly code: BackupFailureCode

    constructor(code: BackupFailureCode, message: string) {
        super(message)
        this.name = 'BackupJobError'
        this.code = code
    }
}

export interface BackupJobContext {
    readonly databaseFilename: string
    readonly mediaStore: MediaStore
    /** The media have a bucket of their own, so a backup is the database alone. */
    readonly mediaInBucket: boolean
    readonly migrationsDirectory: string
    readonly secretKeys: () => StoredSecretKeySource | undefined
    readonly postdotVersion: string | null
}

export type BackupJobRunner = (
    job: BackupJob,
    onProgress: (progress: BackupProgress) => void,
    signal: AbortSignal
) => Promise<BackupJobResult>

export async function performBackupJob(
    job: BackupJob,
    context: BackupJobContext,
    onProgress: (progress: BackupProgress) => void
): Promise<BackupJobResult> {
    if (job.kind === 'stage') {
        const secretKeys = context.secretKeys()
        const staged = await stageBackupRestore({
            databaseFilename: context.databaseFilename,
            archiveFilename: job.archiveFilename,
            maximumDatabaseBytes: job.maximumDatabaseBytes,
            mediaStore: context.mediaStore,
            migrationsFolder: context.migrationsDirectory,
            ...(secretKeys === undefined ? {} : { secretKeys }),
            onProgress,
        })
        return { kind: 'stage', ...staged }
    }
    const created = await createBackupArchive({
        databaseFilename: context.databaseFilename,
        destinationFilename: job.destinationFilename,
        ...(context.mediaInBucket ? {} : { mediaStore: context.mediaStore }),
        ownerId: job.ownerId,
        origin: job.origin,
        madeBy: job.madeBy,
        postdotVersion: context.postdotVersion,
        onProgress,
    })
    return { kind: 'create', ...created }
}

export function describeBackupFailure(error: unknown): BackupJobError {
    if (error instanceof BackupJobError) return error
    const message = error instanceof Error ? error.message : 'Unknown error'
    if (error instanceof BackupArchiveError) return new BackupJobError(error.code, message)
    const code = (error as { readonly code?: unknown } | null)?.code
    if (code === 'ENOSPC' || code === 'EDQUOT' || code === 'SQLITE_FULL')
        return new BackupJobError('disk_full', message)
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
        return new BackupJobError('not_allowed', message)
    if (message === 'Another media backup or restore is already in progress')
        return new BackupJobError('busy', message)
    return new BackupJobError('failed', message)
}

type JobLine =
    | { readonly progress: BackupProgress }
    | { readonly result: BackupJobResult }
    | { readonly error: { readonly code: BackupFailureCode; readonly message: string } }

export const backupJobCommand = 'backup-job'
const progressIntervalMs = 200

/** The other side of `createChildBackupRunner`: `postdot backup-job`, never typed by a person. */
export async function runBackupJobCommand(context: BackupJobContext): Promise<void> {
    const write = (line: JobLine) => process.stdout.write(`${JSON.stringify(line)}\n`)
    let reportedAt = 0
    try {
        const job = (await Bun.stdin.json()) as BackupJob
        const result = await performBackupJob(job, context, progress => {
            const at = Date.now()
            if (at - reportedAt < progressIntervalMs) return
            reportedAt = at
            write({ progress })
        })
        write({ result })
    } catch (error) {
        console.error('[postdot-backup]', error)
        const failure = describeBackupFailure(error)
        write({ error: { code: failure.code, message: failure.message } })
        process.exitCode = 1
    }
}

/** How this process starts itself again: a compiled binary is its own program. */
function selfCommand(): readonly string[] {
    const compiled = Bun.main.startsWith('/$bunfs/')
    return compiled ? [process.execPath] : [process.execPath, Bun.main]
}

export function createChildBackupRunner(
    command: readonly string[] = selfCommand()
): BackupJobRunner {
    return async (job, onProgress, signal) => {
        const child = Bun.spawn([...command, backupJobCommand], {
            stdin: new Blob([JSON.stringify(job)]),
            stdout: 'pipe',
            stderr: 'inherit',
        })
        try {
            // Publishing matters more than a backup that ends a minute later.
            setPriority(child.pid, 10)
        } catch {
            // Not allowed everywhere, and only a kindness.
        }
        const stop = () => child.kill('SIGKILL')
        signal.addEventListener('abort', stop, { once: true })
        if (signal.aborted) stop()
        try {
            let result: BackupJobResult | undefined
            for await (const text of lines(child.stdout)) {
                const line = JSON.parse(text) as JobLine
                if ('progress' in line) onProgress(line.progress)
                else if ('result' in line) result = line.result
                else throw new BackupJobError(line.error.code, line.error.message)
            }
            await child.exited
            // Stopped a moment after its last word: the work is done, and its file is whole.
            if (result !== undefined) return result
            if (signal.aborted) throw new BackupJobError('stopped', 'The backup was stopped')
            throw new BackupJobError(
                'failed',
                `The backup process ended early (${child.signalCode ?? child.exitCode})`
            )
        } finally {
            signal.removeEventListener('abort', stop)
            child.kill('SIGKILL')
        }
    }
}

async function* lines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
    let rest = ''
    const decoder = new TextDecoder()
    for await (const chunk of stream) {
        rest += decoder.decode(chunk, { stream: true })
        const complete = rest.split('\n')
        rest = complete.pop() ?? ''
        // A log line of a library is not ours to read.
        yield* complete.filter(line => line.startsWith('{'))
    }
    if (rest.startsWith('{')) yield rest
}
