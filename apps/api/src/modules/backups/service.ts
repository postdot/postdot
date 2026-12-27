import { mkdir } from 'node:fs/promises'

import {
    estimateBackupSize,
    type BackupOrigin,
    type InstallationBackupSettings,
    type InstallationBackupStore,
    type InstallationEventActor,
    type InstallationEvent,
} from '@postdot/db'
import { Value } from 'typebox/value'

import { statfsNearestExisting } from '../diagnostics/checks'
import {
    backupBucketSchema,
    BackupBucketError,
    createBackupBucket,
    describeBucketFailure,
    isSamePlace,
    type BackupBucket,
    type BackupBucketFailureCode,
    type BackupBucketSettings,
    type BucketBackup,
} from './bucket'
import {
    backupBaseName,
    backupsDirectory,
    createBackupFolder,
    freeBackupName,
    type BackupFolder,
    type StoredBackup,
} from './files'
import type { BackupJobRunner } from './jobs'
import {
    BackupRefusedError,
    describeProblem,
    hasEnoughDiskSpace,
    outOfSpace,
    requiredDiskBytes,
    type BackupActivity,
    type BackupFailure,
    type BackupProblemCode,
    type DiskSpace,
    type KnownBackup,
} from './problems'
import { createRestoreDesk } from './restore'
import { detectSupervision } from './supervision'
import { createBackupUploads } from './uploads'

const minuteMs = 60_000
const hourMs = 60 * minuteMs
/** The first look at the schedule waits for the server to settle. */
const firstCheckMs = 2 * minuteMs
/** How long what a bucket holds is taken for granted before it is read again. */
const copiesFreshMs = 5 * minuteMs
const ticketLifetimeMs = minuteMs
const nobody: InstallationEventActor = { userId: null, name: null }

export type BackupBucketInput = Omit<BackupBucketSettings, 'secretAccessKey'> & {
    /** Absent to keep the one that is saved. */
    readonly secretAccessKey?: string
}

export interface BackupServiceOptions {
    /** Null with PostgreSQL, which has its own tools: the service then only says so. */
    readonly databaseFilename: string | null
    readonly mediaInBucket: boolean
    readonly store: InstallationBackupStore
    /** Where the bucket and its keys are kept, encrypted as one record. */
    readonly bucketStore?: {
        read(): Promise<string | null>
        write(payload: string): Promise<void>
        remove(): Promise<void>
    }
    /** The bucket of the media, which the copies must not share a folder with. */
    readonly mediaBucket?: Parameters<typeof isSamePlace>[1]
    readonly runJob: BackupJobRunner
    /** False while a restored server waits for somebody to look at it. */
    readonly automaticAllowed?: () => boolean
    /** Whether anybody uses the installation yet; an empty one has nothing to save. */
    readonly inUse?: () => Promise<boolean>
    readonly onNotified?: (userIds: readonly string[]) => void
    readonly onError?: (error: unknown) => void
    /** Drains and ends this process; the next one finds the restore that waits for it. */
    readonly stopServer?: (reason: string) => void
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
    const supervision = detectSupervision()
    let started = false
    let bucket: { readonly settings: BackupBucketSettings; readonly client: BackupBucket } | null =
        null
    let bucketRead: Promise<void> | undefined
    let copies: {
        readonly at: number
        readonly items: readonly BucketBackup[]
        readonly failure: BackupBucketFailureCode | null
    } = { at: 0, items: [], failure: null }
    let copiesRead: Promise<void> | undefined

    function requireFolder(): BackupFolder {
        if (folder === null)
            throw new BackupRefusedError('unavailable', 'Backups need the SQLite database')
        return folder
    }

    function useBucket(settings: BackupBucketSettings | null): void {
        bucket = settings === null ? null : { settings, client: createBackupBucket(settings) }
        copies = { at: 0, items: [], failure: null }
        copiesRead = undefined
    }

    async function openBucket(): Promise<BackupBucket | null> {
        bucketRead ??= (async () => {
            const saved = (await options.bucketStore?.read()) ?? null
            const settings: unknown = saved === null ? null : JSON.parse(saved)
            if (settings !== null && !Value.Check(backupBucketSchema, settings))
                throw new Error('The stored backup bucket settings are invalid')
            useBucket(settings)
        })()
        await bucketRead
        return bucket?.client ?? null
    }

    /** Reads the bucket again. A bucket that does not answer keeps what was known of it. */
    function refreshCopies(): Promise<void> {
        copiesRead ??= (async () => {
            const client = await openBucket()
            if (client === null) return
            const read = await client.list().then(
                items => ({ items, failure: null }),
                (error: unknown) => ({
                    items: copies.items,
                    failure: describeBucketFailure(error).code,
                })
            )
            if (bucket?.client === client) copies = { at: now(), ...read }
        })().finally(() => {
            copiesRead = undefined
        })
        return copiesRead
    }

    /** Every backup, on this server, in the bucket or in both, newest first. */
    async function listKnown(): Promise<readonly KnownBackup[]> {
        const here = await requireFolder().list()
        if ((await openBucket()) !== null && now() - copies.at > copiesFreshMs) {
            // The page never waits long for somebody else's server.
            await Promise.race([refreshCopies(), Bun.sleep(copies.at === 0 ? 4_000 : 0)])
        }
        const there = new Map(copies.items.map(copy => [copy.name, copy]))
        const known: KnownBackup[] = here.map(backup => ({
            ...backup,
            onServer: true,
            inBucket: there.delete(backup.name),
            uploaded: isUploaded(backup.name),
        }))
        for (const copy of there.values())
            known.push({
                ...copy,
                onServer: false,
                inBucket: true,
                uploaded: isUploaded(copy.name),
            })
        return known.sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name))
    }

    const timeZoneOf = (settings: InstallationBackupSettings) => settings.timeZone ?? serverTimeZone

    /** Holds the only place there is for a backup or a restore while `work` runs. */
    function occupy(
        first: Pick<BackupActivity, 'kind' | 'name' | 'step'>,
        work: (update: (change: Partial<BackupActivity>) => void) => Promise<void>
    ): BackupActivity {
        if (activity !== null || desk?.restoring())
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
        const neededBytes = requiredDiskBytes(size.databaseBytes * 2 + size.mediaBytes, disk)
        return {
            ...disk,
            neededBytes,
            estimatedBytes: size.databaseBytes + size.mediaBytes,
            enough: hasEnoughDiskSpace(disk, neededBytes),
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
        if (!room.enough) throw outOfSpace(room)
        const taken = new Set((await listKnown()).map(backup => backup.name))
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
                    if (progress.step !== 'checking')
                        update({
                            ...progress,
                            step: origin === 'before_restore' ? 'saving' : progress.step,
                        })
                },
                abort.signal
            )
            .catch(async (error: unknown) => {
                await store.releaseFence(ownerId)
                throw error
            })
        if (made.kind !== 'create') throw new Error('Unexpected answer of the backup')
        // The server is about to stop: nobody waits for a bucket first.
        const client = origin === 'before_restore' ? null : await openBucket()
        if (client !== null) {
            let sentBytes = 0
            update({ step: 'sending', doneBytes: 0, totalBytes: made.size })
            try {
                await client.send(files.path(name), name, bytes => {
                    sentBytes += bytes
                    update({ doneBytes: sentBytes })
                })
            } finally {
                await refreshCopies()
            }
        }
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
        const failure = describeProblem(error)
        // Stopping the server is not a failure of the backup: it starts again with the server.
        if (failure.code === 'stopped') return
        options.onError?.(error)
        const { notified } = await store.recordFailure({
            actor,
            reason: failure.code.startsWith('bucket_')
                ? 'The backup was made, but its copy did not reach the bucket.'
                : (failureReasons[failure.code] ?? failureReasons.failed),
            payload: { origin, ...failure },
        })
        options.onNotified?.(notified)
    }

    async function applyRetention(settings: InstallationBackupSettings): Promise<void> {
        const automatic = (await listKnown()).filter(
            backup => backup.about?.origin === 'automatic' && !backup.uploaded
        )
        const ended = automatic.slice(settings.keepCount)
        for (const backup of ended) await erase(backup)
        if (ended.some(backup => backup.inBucket)) await refreshCopies()
    }

    /** The copy goes first: if the bucket refuses, the backup is still listed here. */
    async function erase(backup: KnownBackup): Promise<void> {
        if (backup.inBucket) await (await openBucket())?.remove(backup.name)
        if (backup.onServer) await requireFolder().remove(backup.name)
    }

    function plannedTimes(settings: InstallationBackupSettings, at: number) {
        const timeZone = timeZoneOf(settings)
        const date = Temporal.Instant.fromEpochMilliseconds(at)
            .toZonedDateTimeISO(timeZone)
            .toPlainDate()
        // Resolve each calendar date independently. A repeated hour runs at its first
        // occurrence and a skipped hour moves forward by the gap.
        const onDay = (days: number) =>
            date.add({ days }).toZonedDateTime({
                timeZone,
                plainTime: { hour: settings.hour },
            }).epochMilliseconds
        const today = onDay(0)
        return today <= at ? { last: today, next: onDay(1) } : { last: onDay(-1), next: today }
    }

    const { lastAutomaticAttempt } = store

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
        if (attempted !== null && attempted >= plannedTimes(settings, now()).last) return
        if ((await options.inUse?.()) === false || activity !== null) return
        occupy({ kind: 'backup', name: null, step: 'preparing' }, async update => {
            try {
                await make('automatic', nobody, update)
                await applyRetention(settings)
            } catch (error) {
                await keepFailure(error, 'automatic', nobody).catch(options.onError)
            }
        })
        await running
    }

    const desk =
        databaseFilename === null || folder === null
            ? null
            : createRestoreDesk({
                  databaseFilename,
                  files: folder,
                  store,
                  runJob: options.runJob,
                  openBucket,
                  readDisk,
                  measure,
                  saveBefore: async (actor, update) =>
                      (await make('before_restore', actor, update)).name,
                  stopServer: reason => options.stopServer?.(reason),
                  onError: error => options.onError?.(error),
                  now,
              })

    const uploads =
        folder === null
            ? null
            : createBackupUploads({
                  files: folder,
                  readDisk,
                  now,
                  timeZone: async () => timeZoneOf(await store.readSettings()),
              })
    const tickets = new Map<
        string,
        { readonly name: string; readonly sessionId: string; readonly expiresAt: number }
    >()

    async function requireKnown(name: string): Promise<KnownBackup> {
        requireFolder()
        const backup = (await listKnown()).find(item => item.name === name)
        if (backup === undefined)
            throw new BackupRefusedError('not_found', 'This backup does not exist')
        return backup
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
        backups: readonly KnownBackup[]
    ): Promise<{ failure: BackupFailure | null; lastBackupAt: number | null }> {
        const lastBackupAt =
            backups.find(backup => backup.about !== null && !backup.uploaded)?.createdAt ?? null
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
            const backups = await listKnown()
            const room = await measure().catch(() => null)
            return {
                available: true as const,
                settings: { ...settings, timeZone: timeZoneOf(settings) },
                nextAutomaticAt: settings.automatic ? plannedTimes(settings, now()).next : null,
                activity,
                check: desk?.view() ?? null,
                restart: supervision,
                backups,
                mediaInBucket: options.mediaInBucket,
                bucket: bucket === null ? null : bucketView(bucket.settings, copies.failure),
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

        /** Saves where the copies go, once the place has shown that it works. */
        async saveBucket(input: BackupBucketInput, actor: InstallationEventActor): Promise<void> {
            requireFolder()
            await openBucket()
            const saved = bucket?.settings
            const sameDestination =
                saved !== undefined &&
                saved.endpoint.replace(/\/$/, '').toLowerCase() ===
                    input.endpoint.replace(/\/$/, '').toLowerCase() &&
                saved.accessKeyId === input.accessKeyId
            const secretAccessKey =
                input.secretAccessKey ?? (sameDestination ? saved.secretAccessKey : undefined)
            const settings = { ...input, secretAccessKey }
            if (!Value.Check(backupBucketSchema, settings))
                throw new BackupRefusedError('invalid', 'The bucket settings are incomplete')
            if (options.mediaBucket !== undefined && isSamePlace(settings, options.mediaBucket))
                throw new BackupBucketError(
                    'same_as_media',
                    'The media are kept in this folder of this bucket'
                )
            await createBackupBucket(settings).check()
            await options.bucketStore?.write(JSON.stringify(settings))
            useBucket(settings)
            await store.record({
                action: 'backup.bucket_changed',
                actor,
                payload: { bucket: settings.bucket, prefix: settings.prefix },
            })
            await refreshCopies()
        },

        /** Stops sending copies. Those already sent stay where they are. */
        async removeBucket(actor: InstallationEventActor): Promise<void> {
            await openBucket()
            if (bucket === null) return
            const { bucket: name, prefix } = bucket.settings
            await options.bucketStore?.remove()
            useBucket(null)
            await store.record({
                action: 'backup.bucket_removed',
                actor,
                payload: { bucket: name, prefix },
            })
        },

        /** Starts a backup and answers at once; `activity` says how far it went. */
        async create(actor: InstallationEventActor): Promise<BackupActivity> {
            requireFolder()
            const room = await measure()
            if (!room.enough && activity === null) throw outOfSpace(room)
            return occupy({ kind: 'backup', name: null, step: 'preparing' }, async update => {
                try {
                    await make('manual', actor, update)
                } catch (error) {
                    await keepFailure(error, 'manual', actor).catch(options.onError)
                }
            })
        },

        async remove(name: string, actor: InstallationEventActor): Promise<void> {
            const backup = await requireKnown(name)
            if (activity?.name === name || desk?.view()?.name === name) {
                if (activity !== null)
                    throw new BackupRefusedError('busy', 'This backup is being used')
                await desk?.forget()
            }
            await erase(backup)
            if (backup.inBucket) await refreshCopies()
            await store.record({ action: 'backup.deleted', actor, subject: name })
        },

        /**
         * Reads a backup from end to end and prepares what a restore needs, while the server
         * goes on. `check` in the view says what was found.
         */
        async inspect(name: string): Promise<BackupActivity> {
            const backup = await requireKnown(name)
            return occupy({ kind: 'check', name, step: 'preparing' }, update =>
                desk!.inspect(backup, update, abort.signal)
            )
        },

        /** Nobody wants the check any more. One that still runs is stopped. */
        async forgetCheck(): Promise<void> {
            if (activity?.kind === 'check') {
                abort.abort()
                await running?.catch(() => {})
            }
            await desk?.forget()
        },

        /** Starts replacing everything with the backup that was checked. */
        restore(checkId: string, actor: InstallationEventActor): BackupActivity {
            requireFolder()
            const name = desk!.checked(checkId)
            return occupy({ kind: 'restore', name, step: 'saving' }, update =>
                desk!.restore(actor, update)
            )
        },

        get uploads() {
            requireFolder()
            return uploads!
        },

        async uploaded(name: string, actor: InstallationEventActor): Promise<void> {
            await store.record({ action: 'backup.uploaded', actor, subject: name })
        },

        /** A download address: it works once, for a minute, in the session that asked. */
        async issueDownload(name: string, sessionId: string, actor: InstallationEventActor) {
            const backup = await requireKnown(name)
            for (const [id, ticket] of tickets) if (ticket.expiresAt < now()) tickets.delete(id)
            const id = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
            const expiresAt = now() + ticketLifetimeMs
            tickets.set(id, { name: backup.name, sessionId, expiresAt })
            await store.record({ action: 'backup.downloaded', actor, subject: name })
            return { id, expiresAt }
        },

        async redeemDownload(id: string, sessionId: string) {
            const ticket = tickets.get(id)
            if (ticket === undefined || ticket.sessionId !== sessionId) return null
            tickets.delete(id)
            if (ticket.expiresAt < now()) return null
            const backup = await requireKnown(ticket.name)
            const content = backup.onServer
                ? Bun.file(requireFolder().path(backup.name))
                : await (await openBucket())?.open(backup.name)
            return content == null ? null : { name: backup.name, size: backup.size, content }
        },

        lastRestore: () => store.lastEvent('restore.completed', 'restore.failed'),

        restoring: () => desk?.restoring() ?? false,
        concludeRestore: async () => desk?.conclude(),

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
function isUploaded(name: string): boolean {
    return /-uploaded(?:-\d+)?\.tar$/.test(name)
}

function bucketView(settings: BackupBucketSettings, failure: BackupBucketFailureCode | null) {
    const { secretAccessKey, ...visible } = settings
    return { ...visible, hasSecret: secretAccessKey !== '', failure }
}

const failureReasons: Partial<Record<BackupProblemCode, string>> & { readonly failed: string } = {
    disk_full: 'There is not enough free space on the disk for a backup.',
    not_allowed: 'Postdot is not allowed to write in its backups folder.',
    busy: 'Another backup was already running.',
    failed: 'The backup could not be made. The server log says why.',
}

async function readDiskSpace(directory: string): Promise<DiskSpace> {
    // The folder appears with the first backup.
    const disk = await statfsNearestExisting(directory)
    const freeBytes = Number(disk.bavail) * Number(disk.bsize)
    const totalBytes = Number(disk.blocks) * Number(disk.bsize)
    if (!Number.isFinite(freeBytes) || freeBytes < 0) {
        throw new Error('Invalid disk space measurement')
    }
    return {
        freeBytes,
        totalBytes: Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : 0,
    }
}
