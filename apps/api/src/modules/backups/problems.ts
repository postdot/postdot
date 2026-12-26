import { BackupBucketError, type BackupBucketFailureCode } from './bucket'
import type { StoredBackup } from './files'
import { type BackupJobError, describeBackupFailure, type BackupFailureCode } from './jobs'

/** What stays free on the disk after a backup, so that Postdot can go on writing. */
export const diskReserve = 0.1

export interface DiskSpace {
    readonly freeBytes: number
    readonly totalBytes: number
}

export interface BackupActivity {
    readonly id: string
    readonly kind: 'backup' | 'check' | 'restore'
    /** The backup that is checked or restored; null while one is made. */
    readonly name: string | null
    readonly step:
        | 'preparing'
        | 'database'
        | 'files'
        | 'sending'
        /** Bringing a copy back from the bucket. */
        | 'fetching'
        | 'checking'
        /** Saving the present state before it is replaced. */
        | 'saving'
        /** The server is about to stop; the next one finishes. */
        | 'stopping'
    readonly doneBytes: number
    readonly totalBytes: number
    readonly startedAt: number
}

export type BackupProblemCode = BackupFailureCode | `bucket_${BackupBucketFailureCode}`

/** Why a backup or a restore could not be done, in words a page can translate. */
export interface BackupProblem {
    /** `bucket_…`: the backup was made, and its copy did not reach the bucket. */
    readonly code: BackupProblemCode
    /** With `disk_full`: what must be free, and what is. */
    readonly neededBytes: number | null
    readonly freeBytes: number | null
}

export interface BackupFailure extends BackupProblem {
    readonly at: number
}

export class BackupRefusedError extends Error {
    readonly code: 'busy' | 'unavailable' | 'disk_full' | 'not_found' | 'invalid' | 'expired'
    readonly neededBytes: number | null
    readonly freeBytes: number | null

    constructor(
        code: BackupRefusedError['code'],
        message: string,
        disk: { readonly neededBytes: number; readonly freeBytes: number } | null = null
    ) {
        super(message)
        this.name = 'BackupRefusedError'
        this.code = code
        this.neededBytes = disk?.neededBytes ?? null
        this.freeBytes = disk?.freeBytes ?? null
    }
}

export function outOfSpace(disk: { readonly neededBytes: number; readonly freeBytes: number }) {
    return new BackupRefusedError('disk_full', 'There is not enough free space on the disk', disk)
}

/** One backup, wherever it is. */
export interface KnownBackup extends StoredBackup {
    readonly onServer: boolean
    readonly inBucket: boolean
    /** Brought by somebody: the daily rule never removes it. */
    readonly uploaded: boolean
}

export function describeProblem(error: unknown): BackupProblem {
    if (error instanceof BackupRefusedError)
        return {
            code: error.code === 'disk_full' ? 'disk_full' : 'failed',
            neededBytes: error.neededBytes,
            freeBytes: error.freeBytes,
        }
    if (error instanceof BackupBucketError)
        return { code: `bucket_${error.code}`, neededBytes: null, freeBytes: null }
    const failure: BackupJobError = describeBackupFailure(error)
    return { code: failure.code, neededBytes: null, freeBytes: null }
}
