import { Database } from 'bun:sqlite'
import { randomUUID } from 'node:crypto'
import {
    closeSync,
    existsSync,
    fsyncSync,
    mkdirSync,
    openSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs'
import { hostname } from 'node:os'
import { dirname, resolve } from 'node:path'

import { adoptLegacyDatabaseName } from './legacy-database-name'

const RUNTIME_LOCK_VERSION = 1
const RUNTIME_LOCK_SUFFIX = '.runtime.lock'
const RUNTIME_LOCK_HOLD_SUFFIX = '.hold'
const LINUX_BOOT_ID_PATH = '/proc/sys/kernel/random/boot_id'
const FRESH_HOLD_RETRY_ATTEMPTS = 20
const FRESH_HOLD_RETRY_DELAY_MS = 25
const sleepBuffer = new Int32Array(new SharedArrayBuffer(4))

/**
 * Tracks lock files held by this process. POSIX fcntl byte-range locks (used by
 * SQLite) are per-process rather than per-descriptor, so an in-process check is
 * required to reject a second acquisition within the same process without
 * disturbing the active handle.
 */
const heldLockPaths = new Set<string>()

export type RuntimeQuiescenceOwner = 'server' | 'restore' | 'recovery'

export interface RuntimeQuiescenceLock {
    readonly databaseFilename: string
    readonly lockFilename: string
    readonly owner: RuntimeQuiescenceOwner
    /**
     * Removes the marker when it still carries this lock's token. Returns
     * true when no marker remains and false when a marker is retained. A
     * false result keeps the fail-closed exclusion: callers must report it,
     * never delete the marker by another path.
     *
     * The first outcome is memoized: repeated calls return it without
     * retrying the removal or closing the descriptor twice.
     */
    release(): boolean
}

export interface AcquireRuntimeQuiescenceLockOptions {
    /** Chosen by a caller that wrote it down first, to recognise its own marker later. */
    readonly token?: string
    /**
     * Overrides the host boot identity for testing. Production callers omit
     * this and read `/proc/sys/kernel/random/boot_id` on Linux.
     */
    readonly bootId?: string | null
}

/**
 * Acquires the process-level boundary shared by the API runtime and recovery
 * commands.
 *
 * The marker stays fail-closed whenever ownership is in doubt (different host,
 * host reboot, legacy marker, or missing hold file). On the same host and boot
 * (`bootId` matches), each owner also holds an OS-enforced exclusive lock on
 * `<database>.runtime.lock.hold`: the kernel releases it automatically when the
 * owning process dies, even on SIGKILL or OOM, and even when a restarted
 * container reuses PID 1 and the same hostname. A new process on the same host
 * that acquires the exclusive lock on the existing hold file therefore knows
 * with certainty that the prior owner is dead and reclaims the marker safely.
 */
export function acquireRuntimeQuiescenceLock(
    databaseFilename: string,
    owner: RuntimeQuiescenceOwner,
    options: AcquireRuntimeQuiescenceLockOptions = {}
): RuntimeQuiescenceLock {
    if (databaseFilename === ':memory:') {
        throw new Error('Runtime quiescence requires a filesystem-backed database')
    }

    const databasePath = resolve(databaseFilename)
    const lockFilename = `${databasePath}${RUNTIME_LOCK_SUFFIX}`
    const holdFilename = `${lockFilename}${RUNTIME_LOCK_HOLD_SUFFIX}`
    mkdirSync(dirname(lockFilename), { recursive: true })

    if (heldLockPaths.has(lockFilename)) {
        throw lockAlreadyHeldError(databasePath, lockFilename)
    }

    const bootId = options.bootId !== undefined ? options.bootId : readHostBootId()
    let holdExistedBefore = existsSync(holdFilename)
    let holdInodeBefore = holdExistedBefore ? readInode(holdFilename) : null
    const hold = acquireKernelHoldWithRetry(holdFilename, lockFilename, () => {
        holdExistedBefore = existsSync(holdFilename)
        holdInodeBefore = holdExistedBefore ? readInode(holdFilename) : null
    })
    if (hold === null) {
        throw lockAlreadyHeldError(databasePath, lockFilename)
    }

    const token = options.token ?? randomUUID()
    const record = {
        version: RUNTIME_LOCK_VERSION,
        owner,
        pid: process.pid,
        host: hostname(),
        ...(bootId === null ? {} : { bootId }),
        kernelLock: true,
        acquiredAt: new Date().toISOString(),
        token,
    }
    const serialized = `${JSON.stringify(record)}\n`

    let descriptor: number | undefined
    try {
        descriptor = openSync(lockFilename, 'wx', 0o600)
        writeFileSync(descriptor, serialized, 'utf8')
        fsyncSync(descriptor)
        adoptLegacyDatabaseName(databasePath)
    } catch (error) {
        if (descriptor !== undefined) {
            closeSync(descriptor)
            descriptor = undefined
            removeLockIfOwned(lockFilename, token)
            releaseKernelHold(hold, holdFilename, !holdExistedBefore)
            throw error
        }
        if (errorCode(error) !== 'EEXIST') {
            releaseKernelHold(hold, holdFilename, !holdExistedBefore)
            throw error
        }
        // The marker already exists. Only reclaim it when we acquired the
        // kernel hold on the *existing* hold file (proving the prior owner is
        // dead on this exact local kernel) and the marker proves it came from
        // this same host boot with kernel locking enabled. Hostname is not
        // required to match because a restarted container on the same host
        // may receive a new container ID.
        const sameHoldFile =
            holdExistedBefore &&
            holdInodeBefore !== null &&
            readInode(holdFilename) === holdInodeBefore
        if (!sameHoldFile || !canSafelyReclaimMarker(lockFilename, bootId)) {
            releaseKernelHold(hold, holdFilename, !holdExistedBefore)
            throw lockAlreadyHeldError(databasePath, lockFilename)
        }
        try {
            adoptLegacyDatabaseName(databasePath)
            replaceMarkerAtomically(lockFilename, serialized)
        } catch (reclaimError) {
            releaseKernelHold(hold, holdFilename, false)
            throw reclaimError
        }
    }

    heldLockPaths.add(lockFilename)

    let outcome: boolean | undefined
    return {
        databaseFilename: databasePath,
        lockFilename,
        owner,
        release() {
            if (outcome !== undefined) return outcome
            try {
                if (descriptor !== undefined) {
                    closeSync(descriptor)
                    descriptor = undefined
                }
                outcome = removeLockIfOwned(lockFilename, token)
            } catch (error) {
                outcome = false
                heldLockPaths.delete(lockFilename)
                releaseKernelHold(hold, holdFilename, false)
                throw error
            }
            heldLockPaths.delete(lockFilename)
            releaseKernelHold(hold, holdFilename, outcome)
            return outcome
        },
    }
}

/**
 * Removes a marker whose owner is proven dead, recognised by its token. The proof is the
 * caller's: see `pending-restore.ts`. Any other marker stays, and stops the server as usual.
 */
export function clearRuntimeMarker(databaseFilename: string, tokens: readonly string[]): void {
    const lockFilename = `${resolve(databaseFilename)}${RUNTIME_LOCK_SUFFIX}`
    for (const token of tokens) if (removeLockIfOwned(lockFilename, token)) return
}

function lockAlreadyHeldError(databasePath: string, lockFilename: string): Error {
    return new Error(
        `Cannot acquire Postdot runtime lock for ${databasePath}: ${lockFilename} is already held. Stop the active Postdot runtime, or verify and remove this exact stale marker after a forced stop, before retrying.`
    )
}

function readHostBootId(): string | null {
    if (process.platform !== 'linux') return null
    try {
        const value = readFileSync(LINUX_BOOT_ID_PATH, 'utf8').trim()
        return value.length > 0 ? value : null
    } catch {
        return null
    }
}

function readInode(path: string): number | null {
    try {
        return statSync(path).ino
    } catch {
        return null
    }
}

function acquireKernelHoldWithRetry(
    holdFilename: string,
    lockFilename: string,
    onRetry: () => void
): Database | null {
    for (let attempt = 0; attempt < FRESH_HOLD_RETRY_ATTEMPTS; attempt += 1) {
        if (attempt > 0) {
            Atomics.wait(sleepBuffer, 0, 0, FRESH_HOLD_RETRY_DELAY_MS)
            onRetry()
        }
        const hold = tryAcquireKernelHold(holdFilename)
        if (hold !== null) return hold
        // When a marker already exists on disk, SQLITE_BUSY means a live owner
        // holds the lock — fail immediately instead of waiting. Only retry
        // transient fresh-file / release-window contention when no marker exists.
        if (existsSync(lockFilename)) return null
    }
    return null
}

function tryAcquireKernelHold(holdFilename: string): Database | null {
    // Ensure newly created hold files have restricted 0600 permissions like the marker.
    const fd = openSync(holdFilename, 'a', 0o600)
    closeSync(fd)

    let database: Database | undefined
    try {
        database = new Database(holdFilename)
        database.run('PRAGMA journal_mode = MEMORY')
        database.run('PRAGMA busy_timeout = 0')
        database.run('BEGIN EXCLUSIVE')
        return database
    } catch (error) {
        try {
            database?.close()
        } catch {
            // Best-effort close on failed acquisition.
        }
        if (isSqliteBusyError(error)) return null
        throw new Error(
            `Cannot open Postdot runtime hold lock at ${holdFilename}: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error }
        )
    }
}

function isSqliteBusyError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const code = 'code' in error && typeof error.code === 'string' ? error.code : ''
    if (code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED') return true
    const message = error instanceof Error ? error.message : ''
    return /database is locked|database table is locked/i.test(message)
}

function releaseKernelHold(database: Database, holdFilename: string, removeFile: boolean): void {
    if (removeFile) {
        try {
            rmSync(holdFilename, { force: true })
        } catch {
            // Best-effort cleanup of the sidecar hold file.
        }
    }
    try {
        database.close()
    } catch {
        // Best-effort close on release.
    }
}

function canSafelyReclaimMarker(lockFilename: string, currentBootId: string | null): boolean {
    if (currentBootId === null) return false
    let parsed: unknown
    try {
        parsed = JSON.parse(readFileSync(lockFilename, 'utf8'))
    } catch {
        return false
    }
    if (!isRecord(parsed)) return false
    return (
        parsed.kernelLock === true &&
        typeof parsed.bootId === 'string' &&
        parsed.bootId === currentBootId
    )
}

function replaceMarkerAtomically(lockFilename: string, serialized: string): void {
    const tempFilename = `${lockFilename}.${randomUUID()}.reclaim`
    let descriptor: number | undefined
    try {
        descriptor = openSync(tempFilename, 'wx', 0o600)
        writeFileSync(descriptor, serialized, 'utf8')
        fsyncSync(descriptor)
        closeSync(descriptor)
        descriptor = undefined
        renameSync(tempFilename, lockFilename)
        fsyncDirectory(dirname(lockFilename))
    } catch (error) {
        if (descriptor !== undefined) closeSync(descriptor)
        rmSync(tempFilename, { force: true })
        throw error
    }
}

function fsyncDirectory(directory: string): void {
    try {
        const descriptor = openSync(directory, 'r')
        try {
            fsyncSync(descriptor)
        } finally {
            closeSync(descriptor)
        }
    } catch {
        // Some filesystems disallow fsync on directory descriptors.
    }
}

function removeLockIfOwned(lockFilename: string, token: string): boolean {
    if (!existsSync(lockFilename)) return true

    let parsed: unknown
    try {
        parsed = JSON.parse(readFileSync(lockFilename, 'utf8'))
    } catch {
        return false
    }
    if (!isRecord(parsed) || parsed.token !== token) return false

    try {
        unlinkSync(lockFilename)
    } catch (error) {
        if (errorCode(error) === 'ENOENT') return true
        console.error(`[postdot-db] failed to release runtime lock ${lockFilename}`, error)
        return false
    }
    return true
}

function errorCode(error: unknown): string | undefined {
    if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
    return typeof error.code === 'string' ? error.code : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}
