import { BackupBucketError, type BackupBucketFailureCode } from './bucket'
import type { StoredBackup } from './files'
import { type BackupJobError, describeBackupFailure, type BackupFailureCode } from './jobs'

/** Absolute reserve kept free on large disks (matches diagnostics' 1 GiB low-space threshold). */
export const diskReserveBytes = 1024 * 1024 * 1024
/** Minimum reserve kept free even on tiny volumes so SQLite WAL and logs still have room. */
export const minimumDiskReserveBytes = 64 * 1024 * 1024
/** Share of a small disk (< 10 GiB) kept free, bounded between the minimum and absolute reserve. */
export const smallDiskReserveFraction = 0.1

export interface DiskSpace {
    readonly freeBytes: number
    readonly totalBytes: number
}

/**
 * Free space to keep on the disk after a backup, upload or restore.
 * Large disks keep a fixed 1 GiB reserve instead of a percentage; small disks keep 10%
 * down to a 64 MiB floor; when total disk size is unknown (0 or non-finite), fall back to 1 GiB.
 */
export function computeDiskReserve(disk: Pick<DiskSpace, 'totalBytes'>): number {
    if (!Number.isFinite(disk.totalBytes) || disk.totalBytes <= 0) return diskReserveBytes
    return Math.min(
        diskReserveBytes,
        Math.max(minimumDiskReserveBytes, Math.ceil(disk.totalBytes * smallDiskReserveFraction))
    )
}

/** Total free bytes required before writing `workBytes` to disk. */
export function requiredDiskBytes(workBytes: number, disk: Pick<DiskSpace, 'totalBytes'>): number {
    const safeWorkBytes = Number.isFinite(workBytes) && workBytes > 0 ? Math.ceil(workBytes) : 0
    return safeWorkBytes + computeDiskReserve(disk)
}

export function hasEnoughDiskSpace(disk: DiskSpace, neededBytes: number): boolean {
    return Number.isFinite(disk.freeBytes) && disk.freeBytes >= neededBytes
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
    return new BackupRefusedError('disk_full', 'There is not enough free space on the disk', {
        neededBytes: disk.neededBytes,
        freeBytes:
            Number.isFinite(disk.freeBytes) && disk.freeBytes >= 0 ? Math.floor(disk.freeBytes) : 0,
    })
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
