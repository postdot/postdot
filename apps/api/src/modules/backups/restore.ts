import { mkdir } from 'node:fs/promises'

import {
    discardStagedRestore,
    forgetPendingRestore,
    readPendingRestore,
    requestPendingRestore,
    type BackupAbout,
    type InstallationBackupStore,
    type InstallationEventActor,
    type StagedRestore,
} from '@postdot/db'

import type { BackupBucket } from './bucket'
import type { BackupFolder } from './files'
import type { BackupJobRunner } from './jobs'
import {
    BackupRefusedError,
    computeDiskReserve,
    describeProblem,
    hasEnoughDiskSpace,
    outOfSpace,
    requiredDiskBytes,
    type BackupActivity,
    type BackupProblem,
    type DiskSpace,
    type KnownBackup,
} from './problems'

/** What was found in a backup somebody wants to restore, before anything changes. */
export interface RestoreCheck {
    readonly id: string
    readonly name: string
    readonly checkedAt: number
    /** Why it cannot be restored, or null when it can. */
    readonly problem: BackupProblem | null
    readonly about: BackupAbout | null
    /** Whether the accounts stay connected with the encryption key of this server. */
    readonly secrets: 'kept' | 'lost' | null
    /** What was done since this backup and would be lost. */
    readonly changes: {
        readonly postsCreated: number
        readonly postsChanged: number
        readonly postsPublished: number
    } | null
}

type Update = (change: Partial<BackupActivity>) => void

export interface RestoreDeskOptions {
    readonly databaseFilename: string
    readonly files: BackupFolder
    readonly store: InstallationBackupStore
    readonly runJob: BackupJobRunner
    readonly openBucket: () => Promise<BackupBucket | null>
    readonly readDisk: (directory: string) => Promise<DiskSpace>
    /** What a backup of the present state needs on the disk. */
    readonly measure: () => Promise<DiskSpace & { readonly neededBytes: number }>
    readonly saveBefore: (actor: InstallationEventActor, update: Update) => Promise<string>
    /** Drains and ends this process; the next one finds the restore that waits for it. */
    readonly stopServer: (reason: string) => void
    readonly onError: (error: unknown) => void
    readonly now: () => number
}

/** A checked backup stays ready this long, then its unpacked database leaves the disk. */
const checkLifetimeMs = 60 * 60_000
/** Long enough for the page that asked to read that the server stops. */
const stoppingNoticeMs = 1_500

/** Checking a backup and handing its restore to the next process (SPEC-029). */
export function createRestoreDesk(options: RestoreDeskOptions) {
    const { databaseFilename, files, store, now } = options
    let check: { readonly view: RestoreCheck; readonly staged: StagedRestore | null } | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let restoring = false

    async function forget(): Promise<void> {
        clearTimeout(timer)
        const prepared = check?.staged != null
        check = null
        if (prepared) await discardStagedRestore(databaseFilename)
    }

    async function bringBack(
        backup: KnownBackup,
        update: Update,
        signal: AbortSignal
    ): Promise<void> {
        const disk = await options.readDisk(files.directory)
        const neededBytes = requiredDiskBytes(backup.size, disk)
        if (!hasEnoughDiskSpace(disk, neededBytes)) throw outOfSpace({ ...disk, neededBytes })
        const bucket = await options.openBucket()
        if (bucket === null)
            throw new BackupRefusedError('not_found', 'This backup is in a bucket no longer used')
        await mkdir(files.directory, { recursive: true, mode: 0o700 })
        let doneBytes = 0
        update({ step: 'fetching', totalBytes: backup.size })
        await bucket.fetch(
            backup.name,
            files.path(backup.name),
            bytes => {
                doneBytes += bytes
                update({ doneBytes })
            },
            signal
        )
    }

    async function prepare(
        backup: KnownBackup,
        update: Update,
        signal: AbortSignal
    ): Promise<StagedRestore> {
        if (!backup.onServer) await bringBack(backup, update, signal)
        update({ step: 'checking', doneBytes: 0, totalBytes: backup.size })
        const disk = await options.readDisk(files.directory)
        const reserve = computeDiskReserve(disk)
        const staged = await options.runJob(
            {
                kind: 'stage',
                archiveFilename: files.path(backup.name),
                maximumDatabaseBytes: Number.isFinite(disk.freeBytes)
                    ? Math.max(0, disk.freeBytes - reserve)
                    : 0,
            },
            progress => update({ ...progress, step: 'checking' }),
            signal
        )
        if (staged.kind !== 'stage') throw new Error('Unexpected answer of the check')
        // Still to come: a backup of the present state, and the media that are no longer here.
        const room = await options.measure()
        const neededBytes = room.neededBytes + staged.missingMediaBytes
        if (!hasEnoughDiskSpace(room, neededBytes)) {
            await discardStagedRestore(databaseFilename)
            throw outOfSpace({ ...room, neededBytes })
        }
        return staged
    }

    return {
        view: () => check?.view ?? null,

        /** True from the moment the present state is saved: later changes would be lost. */
        restoring: () => restoring,

        async inspect(backup: KnownBackup, update: Update, signal: AbortSignal): Promise<void> {
            await forget()
            const found = { id: crypto.randomUUID(), name: backup.name }
            try {
                const staged = await prepare(backup, update, signal)
                check = {
                    staged,
                    view: {
                        ...found,
                        checkedAt: now(),
                        problem: null,
                        about: staged.about,
                        secrets: staged.secrets,
                        changes: await store.changesSince(staged.about.createdAt),
                    },
                }
                timer = setTimeout(() => void forget().catch(options.onError), checkLifetimeMs)
                timer.unref?.()
            } catch (error) {
                const problem = describeProblem(error)
                if (problem.code === 'stopped') return
                if (problem.code === 'failed') options.onError(error)
                check = {
                    staged: null,
                    view: {
                        ...found,
                        checkedAt: now(),
                        problem,
                        about: backup.about,
                        secrets: null,
                        changes: null,
                    },
                }
            }
        },

        forget: async () => {
            if (!restoring) await forget()
        },

        /** The backup that was checked, or a refusal when that was too long ago. */
        checked(checkId: string): string {
            if (check?.staged == null || check.view.id !== checkId)
                throw new BackupRefusedError('expired', 'Check this backup again to restore it')
            return check.view.name
        },

        /**
         * Replaces everything with the backup that was checked: saves the present state, writes
         * what the next process has to do, and stops this one.
         */
        async restore(actor: InstallationEventActor, update: Update): Promise<void> {
            const ready = check
            if (ready?.staged == null) throw new Error('Nothing was checked')
            clearTimeout(timer)
            restoring = true
            const { name } = ready.view
            try {
                await store.record({ action: 'restore.requested', actor, subject: name })
                const safetyBackupName = await options.saveBefore(actor, update)
                requestPendingRestore({
                    databaseFilename,
                    archiveFilename: files.path(name),
                    staged: ready.staged,
                    requestedBy: actor,
                    backupName: name,
                    safetyBackupName,
                    now,
                })
            } catch (error) {
                options.onError(error)
                restoring = false
                check = {
                    staged: null,
                    view: { ...ready.view, problem: describeProblem(error) },
                }
                await discardStagedRestore(databaseFilename)
                return
            }
            update({ step: 'stopping' })
            await Bun.sleep(stoppingNoticeMs)
            options.stopServer(`restoring ${name}`)
        },

        /** Writes down how the restore ended, once this server runs on its database. */
        async conclude(): Promise<void> {
            const plan = readPendingRestore(databaseFilename)
            if (plan === null) {
                await discardStagedRestore(databaseFilename)
                return
            }
            await store.record({
                id: plan.id,
                action: plan.stage === 'replaced' ? 'restore.completed' : 'restore.failed',
                actor: plan.requestedBy,
                subject: plan.backupName,
                payload: {
                    backupCreatedAt: plan.backupCreatedAt,
                    safetyBackupName: plan.safetyBackupName,
                    secrets: plan.secrets,
                    ...(plan.failure === null ? {} : { failure: plan.failure }),
                },
            })
            await forgetPendingRestore(databaseFilename)
        },
    }
}

export type RestoreDesk = ReturnType<typeof createRestoreDesk>
