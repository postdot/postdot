import { mkdir } from 'node:fs/promises'

import {
    estimateBackupSize,
    type BackupOrigin,
    type InstallationBackupSettings,
    type InstallationBackupStore,
    type InstallationEventActor,
    type InstallationEvent,
} from '@postdot/db'

import { statfsNearestExisting } from '../diagnostics/checks'
import {
    backupBaseName,
    backupsDirectory,
    createBackupFolder,
    freeBackupName,
    type BackupFolder,
    type StoredBackup,
} from './files'
import {
    BackupJobError,
    describeBackupFailure,
    type BackupFailureCode,
    type BackupJobRunner,
} from './jobs'

/** What stays free on the disk after a backup, so that Postdot can go on writing. */
const diskReserve = 0.1
const minuteMs = 60_000
const hourMs = 60 * minuteMs
/** The first look at the schedule waits for the server to settle. */
const firstCheckMs = 2 * minuteMs
const nobody: InstallationEventActor = { userId: null, name: null }

export interface DiskSpace {
    readonly freeBytes: number
    readonly totalBytes: number
}

export interface BackupActivity {
    readonly id: string
    readonly kind: 'backup'
    readonly origin: BackupOrigin
    readonly step: 'preparing' | 'database' | 'files'
    readonly doneBytes: number
    readonly totalBytes: number
    readonly startedAt: number
}

export interface BackupFailure {
    readonly at: number
    readonly code: BackupFailureCode
    /** With `disk_full`: what must be free, and what is. */
    readonly neededBytes: number | null
    readonly freeBytes: number | null
}

export class BackupRefusedError extends Error {
    readonly code: 'busy' | 'unavailable' | 'disk_full' | 'not_found' | 'invalid'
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

export interface BackupServiceOptions {
    /** Null with PostgreSQL, which has its own tools: the service then only says so. */
    readonly databaseFilename: string | null
    readonly mediaInBucket: boolean
    readonly store: InstallationBackupStore
    readonly runJob: BackupJobRunner
    /** False while a restored server waits for somebody to look at it. */
    readonly automaticAllowed?: () => boolean
    /** Whether anybody uses the installation yet; an empty one has nothing to save. */
    readonly inUse?: () => Promise<boolean>
    readonly onNotified?: (userIds: readonly string[]) => void
    readonly onError?: (error: unknown) => void
    readonly now?: () => number
    readonly readDisk?: (directory: string) => Promise<DiskSpace>
    readonly serverTimeZone?: string
}

export function createBackupService(options: BackupServiceOptions) {
    const now = options.now ?? Date.now
    const store = options.store
    const readDisk = options.readDisk ?? readDiskSpace
    const serverTimeZone =
        options.serverTimeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone
    const databaseFilename =
        options.databaseFilename === ':memory:' ? null : options.databaseFilename
    const folder: BackupFolder | null =
        databaseFilename === null ? null : createBackupFolder(backupsDirectory(databaseFilename))
    let activity: BackupActivity | null = null
    let running: Promise<unknown> | undefined
    let abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let started = false

    function requireFolder(): BackupFolder {
        if (folder === null)
            throw new BackupRefusedError('unavailable', 'Backups need the SQLite database')
        return folder
    }

    const timeZoneOf = (settings: InstallationBackupSettings) => settings.timeZone ?? serverTimeZone

    /** Holds the only place there is for a backup or a restore while `work` runs. */
    function occupy(
        first: Omit<BackupActivity, 'id' | 'startedAt' | 'doneBytes' | 'totalBytes'>,
        work: (update: (change: Partial<BackupActivity>) => void) => Promise<void>
    ): BackupActivity {
        if (activity !== null)
            throw new BackupRefusedError('busy', 'A backup or a restore is already running')
        abort = new AbortController()
        const mine: BackupActivity = {
            ...first,
            id: crypto.randomUUID(),
            startedAt: now(),
            doneBytes: 0,
            totalBytes: 0,
        }
        activity = mine
        running = work(change => {
            if (activity?.id === mine.id) activity = { ...activity, ...change }
        }).finally(() => {
            if (activity?.id === mine.id) activity = null
        })
        return mine
    }

    /** What one more backup needs on the disk while it is made: two copies of the database. */
    async function measure() {
        const directory = requireFolder().directory
        const size = estimateBackupSize(databaseFilename!, !options.mediaInBucket)
        const disk = await readDisk(directory)
        const neededBytes = Math.ceil(
            size.databaseBytes * 2 + size.mediaBytes + disk.totalBytes * diskReserve
        )
        return {
            ...disk,
            neededBytes,
            estimatedBytes: size.databaseBytes + size.mediaBytes,
            enough: disk.freeBytes >= neededBytes,
        }
    }

    async function make(
        origin: BackupOrigin,
        actor: InstallationEventActor,
        update: (change: Partial<BackupActivity>) => void
    ): Promise<StoredBackup> {
        const files = requireFolder()
        const settings = await store.readSettings()
        await mkdir(files.directory, { recursive: true, mode: 0o700 })
        const room = await measure()
        if (!room.enough)
            throw new BackupRefusedError(
                'disk_full',
                'There is not enough free space on the disk for a backup',
                room
            )
        const taken = new Set((await files.list()).map(backup => backup.name))
        const name = freeBackupName(backupBaseName(now(), timeZoneOf(settings)), taken)
        const ownerId = `backup-${crypto.randomUUID()}`
        const made = await options
            .runJob(
                {
                    kind: 'create',
                    destinationFilename: files.path(name),
                    ownerId,
                    origin,
                    madeBy: actor.name,
                },
                progress => {
                    if (progress.step !== 'checking') update({ ...progress, step: progress.step })
                },
                abort.signal
            )
            .catch(async (error: unknown) => {
                await store.releaseFence(ownerId)
                throw error
            })
        await store.record({
            action: 'backup.created',
            actor,
            subject: name,
            payload: {
                origin,
                size: made.size,
                missingMediaFiles: made.about.counts.missingMediaFiles,
                damagedMediaFiles: made.damagedMediaFiles,
            },
        })
        return (await files.find(name))!
    }

    async function keepFailure(
        error: unknown,
        origin: BackupOrigin,
        actor: InstallationEventActor
    ): Promise<void> {
        const failure = describeFailure(error)
        // Stopping the server is not a failure of the backup: it starts again with the server.
        if (failure.code === 'stopped') return
        options.onError?.(error)
        const { notified } = await store.recordFailure({
            actor,
            reason: failureReasons[failure.code] ?? failureReasons.failed!,
            payload: { origin, ...failure },
        })
        options.onNotified?.(notified)
    }

    async function applyRetention(settings: InstallationBackupSettings): Promise<void> {
        const files = requireFolder()
        const automatic = (await files.list()).filter(
            backup => backup.about?.origin === 'automatic' && !isUploaded(backup.name)
        )
        for (const backup of automatic.slice(settings.keepCount)) await files.remove(backup.name)
    }

    /** The last hour a backup was meant to be made, today or yesterday. */
    function lastPlanned(settings: InstallationBackupSettings, at: number): number {
        const local = Temporal.Instant.fromEpochMilliseconds(at)
            .toZonedDateTimeISO(timeZoneOf(settings))
            .with({ minute: 0, second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 })
        const today = local.with({ hour: settings.hour }).epochMilliseconds
        return today <= at
            ? today
            : local.subtract({ days: 1 }).with({ hour: settings.hour }).epochMilliseconds
    }

    async function lastAutomaticAttempt(): Promise<number | null> {
        const events = await store.listEvents(200)
        return (
            events.find(
                event =>
                    (event.action === 'backup.created' || event.action === 'backup.failed') &&
                    event.payload.origin === 'automatic'
            )?.occurredAt ?? null
        )
    }

    /**
     * Makes the backup of the day if its hour has passed. A server that sleeps at night makes
     * it when it wakes up, and one that failed waits for the next day.
     */
    async function runDue(): Promise<void> {
        if (folder === null || activity !== null) return
        if (options.automaticAllowed?.() === false) return
        const settings = await store.readSettings()
        if (!settings.automatic) return
        const attempted = await lastAutomaticAttempt()
        if (attempted !== null && attempted >= lastPlanned(settings, now())) return
        if ((await options.inUse?.()) === false || activity !== null) return
        occupy({ kind: 'backup', origin: 'automatic', step: 'preparing' }, async update => {
            try {
                await make('automatic', nobody, update)
                await applyRetention(settings)
            } catch (error) {
                await keepFailure(error, 'automatic', nobody).catch(options.onError)
            }
        })
        await running
    }

    function plan(delay: number): void {
        clearTimeout(timer)
        if (!started) return
        timer = setTimeout(() => {
            void runDue()
                .catch(error => options.onError?.(error))
                .finally(() => plan(10 * minuteMs))
        }, delay)
        timer.unref?.()
    }

    async function readFailure(
        backups: readonly StoredBackup[]
    ): Promise<{ failure: BackupFailure | null; lastBackupAt: number | null }> {
        const lastBackupAt =
            backups.find(backup => backup.about !== null && !isUploaded(backup.name))?.createdAt ??
            null
        const last = await store.lastEvent('backup.failed', 'backup.created')
        if (last?.action !== 'backup.failed') return { failure: null, lastBackupAt }
        const { code, neededBytes, freeBytes } = last.payload as Partial<BackupFailure>
        return {
            lastBackupAt,
            failure: {
                at: last.occurredAt,
                code: code ?? 'failed',
                neededBytes: neededBytes ?? null,
                freeBytes: freeBytes ?? null,
            },
        }
    }

    return {
        available: folder !== null,
        activity: () => activity,

        async view() {
            const settings = await store.readSettings()
            if (folder === null) return { available: false as const }
            const backups = await folder.list()
            const room = await measure().catch(() => null)
            return {
                available: true as const,
                settings: { ...settings, timeZone: timeZoneOf(settings) },
                nextAutomaticAt: settings.automatic
                    ? lastPlanned(settings, now() + 24 * hourMs)
                    : null,
                activity,
                backups,
                mediaInBucket: options.mediaInBucket,
                disk: room,
                ...(await readFailure(backups)),
            }
        },

        async history(limit = 20): Promise<readonly InstallationEvent[]> {
            return store.listEvents(limit)
        },

        async saveSettings(
            settings: InstallationBackupSettings,
            actor: InstallationEventActor
        ): Promise<void> {
            requireFolder()
            await store.writeSettings(settings)
            await store.record({
                action: 'backup.settings_changed',
                actor,
                payload: { ...settings },
            })
            plan(1_000)
        },

        /** Starts a backup and answers at once; `activity` says how far it went. */
        async create(actor: InstallationEventActor): Promise<BackupActivity> {
            requireFolder()
            const room = await measure()
            if (!room.enough && activity === null)
                throw new BackupRefusedError(
                    'disk_full',
                    'There is not enough free space on the disk for a backup',
                    room
                )
            return occupy({ kind: 'backup', origin: 'manual', step: 'preparing' }, async update => {
                try {
                    await make('manual', actor, update)
                } catch (error) {
                    await keepFailure(error, 'manual', actor).catch(options.onError)
                }
            })
        },

        async remove(name: string, actor: InstallationEventActor): Promise<void> {
            const files = requireFolder()
            if ((await files.find(name)) === null)
                throw new BackupRefusedError('not_found', 'This backup does not exist')
            await files.remove(name)
            await store.record({ action: 'backup.deleted', actor, subject: name })
        },

        /** Resolves when what runs now has ended, for a caller that waits for the result. */
        async settled(): Promise<void> {
            await running?.catch(() => {})
        },

        runDue,

        async start(): Promise<void> {
            if (folder === null || started) return
            started = true
            await folder.sweep(now() - hourMs).catch(error => options.onError?.(error))
            plan(firstCheckMs)
        },

        async stop(): Promise<void> {
            started = false
            clearTimeout(timer)
            abort.abort()
            await running?.catch(() => {})
        },
    }
}

export type BackupService = ReturnType<typeof createBackupService>

/** Files somebody brought are theirs: the daily rule never removes them. */
export function isUploaded(name: string): boolean {
    return /-uploaded(?:-\d+)?\.tar$/.test(name)
}

const failureReasons: Partial<Record<BackupFailureCode, string>> & { readonly failed: string } = {
    disk_full: 'There is not enough free space on the disk for a backup.',
    not_allowed: 'Postdot is not allowed to write in its backups folder.',
    busy: 'Another backup was already running.',
    failed: 'The backup could not be made. The server log says why.',
}

function describeFailure(error: unknown): Omit<BackupFailure, 'at'> {
    if (error instanceof BackupRefusedError)
        return {
            code: error.code === 'disk_full' ? 'disk_full' : 'failed',
            neededBytes: error.neededBytes,
            freeBytes: error.freeBytes,
        }
    const failure: BackupJobError = describeBackupFailure(error)
    return { code: failure.code, neededBytes: null, freeBytes: null }
}

async function readDiskSpace(directory: string): Promise<DiskSpace> {
    // The folder appears with the first backup.
    const disk = await statfsNearestExisting(directory)
    return { freeBytes: disk.bavail * disk.bsize, totalBytes: disk.blocks * disk.bsize }
}
