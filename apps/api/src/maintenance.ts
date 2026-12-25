import { statSync } from 'node:fs'

import {
    acquireRuntimeQuiescenceLock,
    createBackupArchive,
    looksLikeBackupArchive,
    restoreBackupArchive,
    type StoredSecretKeySource,
    createDatabase,
    closeDatabase,
    createMediaAssetStore,
    createRecoveryHold,
    readPendingRestore,
    readRecoveryHold,
    releaseRecoveryHold,
    backupDatabase,
    backupWithMedia,
    restoreDatabase,
    restoreWithMedia,
} from '@postdot/db'
import type { MediaStore } from '@postdot/media'

import { runLocalAccountBootstrap } from './local-account-bootstrap'
import {
    runLocalAccountPasswordRecovery,
    runLocalAccountTwoFactorReset,
} from './local-account-recovery'
import { readReleaseInfo } from './release'
import { transferUsage } from './transfer'

const maintenanceUsage = {
    'secret-keys': `Usage: postdot secret-keys verify
       postdot secret-keys rotate --to <key-id> [--max-batches <count>]

Stop every Postdot server first. Load extra keys from POSTDOT_SECRET_KEYRING_FILE.
Verify authenticates every stored secret and counts groups outside the active key.
Repeat rotate with the same key ID to resume.`,
    backup: `Usage: postdot backup --output <file.tar> [--database <path>]
       postdot backup --output <path> [--media] [--database <path>]

A name ending in .tar creates the one-file backup Studio makes and restores: the
database and the media, or the database alone when the media are kept in a bucket.
Any other name creates a copy of the database, or a folder with the media too with --media.
The output path must not already exist. Backups may run while the server is running.
Retain deployment secrets separately; the backup does not include them.`,
    restore: `Usage: postdot restore --input <file.tar> [--database <path>]
       postdot restore --input <path> [--media] [--database <path>]

Restore a one-file backup, a copy of the database, or a folder made with --media.
Stop the server first. Restoration enables recovery hold; review before resuming.`,
    recovery: `Usage: postdot recovery <hold|status|resume> [--database <path>] [--confirm]

Inspect recovery hold with status. Stop the server before hold or resume.
Offline resume requires --confirm after reviewing outstanding work.`,
    'media-previews': `Usage: postdot media-previews [--project <id>] [--dry-run] [--database <path>]

Generate missing image previews against an existing offline database.
Stop the server first. --dry-run reports work without generating previews.`,
    account: `Usage: postdot account bootstrap (--database <path> | --database-url <postgres-url>) --input <private-json-file> [--issue-api-key] [--api-key-name <name>] [--api-key-output <path>] [--json]
       postdot account recover-password --database <path>
       postdot account recover-password --database-url <postgres-url>
       postdot account reset-two-factor --email <address> --database <path>
       postdot account reset-two-factor --email <address> --database-url <postgres-url>

Bootstrap creates the first administrator offline from a private JSON file with
name, email and password, and optionally issues an unrestricted API key.
Stop the SQLite server before running; existing installations are refused.
Password recovery and two-factor reset change an existing account and require
an interactive terminal.`,
} as const

export function printMaintenanceHelp(args: readonly string[]): boolean {
    if (args[0] === '--help' || args[0] === '-h') {
        console.log(`Usage: postdot [command] [options]

Without a command, start the Postdot server using its environment configuration.

Commands:
  backup          Back up the database and optionally media
  restore         Restore a backup while the server is stopped
  recovery        Inspect, enable or resume recovery hold
  media-previews  Generate missing image previews offline
  secret-keys     Verify or rotate stored encryption keys offline
  account         Bootstrap an administrator or recover an account offline
  export          Export the database to an engine-neutral directory
  import          Import an export into an empty database
  media transfer  Copy media to another store and point the database at it

Use --version [--json] for packaged release identification.
Use <command> --help for its options and operating requirements.`)
        return true
    }
    const command = args[0]
    const usage: Readonly<Record<string, string>> = { ...maintenanceUsage, ...transferUsage }
    if (command === undefined || !Object.hasOwn(usage, command)) return false
    if (!args.includes('--help') && !args.includes('-h')) return false
    console.log(usage[command])
    return true
}

export async function runMaintenanceCommand(
    args: readonly string[],
    options: {
        readonly databaseFileName?: string
        readonly mediaStore?: MediaStore
        /** The media are in a bucket: a one-file backup then holds the database alone. */
        readonly mediaInBucket?: boolean
        readonly migrationsDirectory?: string
        /** Read only when a one-file backup is restored. */
        readonly secretKeys?: () => StoredSecretKeySource | undefined
    } = {}
) {
    if (printMaintenanceHelp(args)) return true
    const command = args[0]
    if (command === 'account') {
        if (args[1] === 'bootstrap') await runLocalAccountBootstrap(args)
        else if (args[1] === 'reset-two-factor') await runLocalAccountTwoFactorReset(args)
        else await runLocalAccountPasswordRecovery(args)
        return true
    }
    if (!['backup', 'restore', 'recovery', 'media-previews'].includes(command ?? '')) return false

    const databaseFilename = optionValue(args, '--database') ?? options.databaseFileName
    if (databaseFilename === undefined) {
        throw new Error('A database path must be configured or passed with --database')
    }

    if (command === 'media-previews') {
        const mediaStore = requireMediaStore(options)
        const projectId = args.includes('--project') ? requiredOption(args, '--project') : undefined
        if (!statSync(databaseFilename).isFile())
            throw new Error('An existing database file is required')
        const lock = acquireRuntimeQuiescenceLock(databaseFilename, 'recovery')
        let released = false
        try {
            const database = createDatabase(databaseFilename)
            try {
                const report = await createMediaAssetStore(
                    database,
                    mediaStore
                ).generateMissingImagePreviews({
                    projectId,
                    dryRun: args.includes('--dry-run'),
                })
                console.log(JSON.stringify({ dryRun: args.includes('--dry-run'), ...report }))
                if (report.failed > 0)
                    throw new Error(
                        'Some image previews could not be generated; originals were preserved'
                    )
            } finally {
                closeDatabase(database)
            }
        } finally {
            released = lock.release()
            if (!released)
                console.error('[postdot-maintenance] media preview runtime lock was retained')
        }
        if (!released) throw new Error('Media preview runtime lock was retained')
        return true
    }

    if (command === 'recovery') {
        if (args[1] === 'status') {
            console.log(JSON.stringify(readRecoveryHold(databaseFilename)))
            return true
        }
        if (!['hold', 'resume'].includes(args[1] ?? ''))
            throw new Error('Use recovery hold, status or resume --confirm')
        if (args[1] === 'resume' && !args.includes('--confirm'))
            throw new Error(
                'Offline resumption requires --confirm after reviewing outstanding work'
            )
        const lock = acquireRuntimeQuiescenceLock(databaseFilename, 'recovery')
        let released = false
        try {
            if (args[1] === 'resume') {
                const hold = readRecoveryHold(databaseFilename)
                if (!hold) throw new Error('No recovery hold exists')
                releaseRecoveryHold(databaseFilename, hold.token)
                console.log(
                    'Recovery hold released. The next startup resumes delivery and cleanup.'
                )
            } else {
                createRecoveryHold(databaseFilename, 'external_restore')
                console.log(
                    'Recovery hold enabled. Start Postdot to inspect and resume from administration.'
                )
            }
        } finally {
            released = lock.release()
            if (!released) console.error('[postdot-maintenance] recovery runtime lock was retained')
        }
        if (!released) throw new Error('Recovery runtime lock was retained')
        return true
    }

    if (command === 'backup') {
        const output = requiredOption(args, '--output')
        if (output.endsWith('.tar')) {
            const created = await createBackupArchive({
                databaseFilename,
                destinationFilename: output,
                ...(options.mediaInBucket ? {} : { mediaStore: requireMediaStore(options) }),
                origin: 'command',
                postdotVersion: readReleaseInfo().version,
            })
            console.log(
                options.mediaInBucket
                    ? 'Database backup created. The media stay in their bucket.'
                    : 'Complete backup created.'
            )
            const { missingMediaFiles } = created.about.counts
            if (missingMediaFiles + created.damagedMediaFiles > 0)
                console.warn(
                    `[postdot-maintenance] ${missingMediaFiles} media files are missing and ` +
                        `${created.damagedMediaFiles} differ from what the database remembers`
                )
        } else if (args.includes('--media')) {
            await backupWithMedia({
                databaseFilename,
                destinationDirectory: output,
                mediaStore: requireMediaStore(options),
            })
            console.log('Complete media backup created.')
        } else {
            backupDatabase(databaseFilename, output)
            console.log('Database backup created.')
        }
        return true
    }

    const input = requiredOption(args, '--input')
    if (readPendingRestore(databaseFilename) !== null)
        throw new Error(
            'A restore asked in Studio is waiting. Start Postdot once so that it ends, then try again.'
        )
    if (await looksLikeBackupArchive(input)) {
        const secretKeys = options.secretKeys?.()
        const restored = await restoreBackupArchive({
            archiveFilename: input,
            databaseFilename,
            mediaStore: requireMediaStore(options),
            ...(options.migrationsDirectory === undefined
                ? {}
                : { migrationsFolder: options.migrationsDirectory }),
            ...(secretKeys === undefined ? {} : { secretKeys }),
        })
        console.log('Backup restored.')
        if (restored.secrets === 'lost')
            console.warn(
                '[postdot-maintenance] this server has another encryption key than the backup: ' +
                    'connect the accounts again'
            )
    } else if (args.includes('--media')) {
        await restoreWithMedia({
            sourceDirectory: input,
            databaseFilename,
            mediaStore: requireMediaStore(options),
        })
        console.log('Complete media backup restored.')
    } else {
        restoreDatabase(input, databaseFilename)
        console.log('Database restored.')
    }
    return true
}

function requireMediaStore(options: { readonly mediaStore?: MediaStore }): MediaStore {
    if (options.mediaStore === undefined) {
        throw new Error('A configured media store is required for this command')
    }
    return options.mediaStore
}

function optionValue(args: readonly string[], name: string) {
    const index = args.indexOf(name)
    const value = index === -1 ? undefined : args[index + 1]
    return value === undefined || value.startsWith('--') ? undefined : value
}

function requiredOption(args: readonly string[], name: string) {
    const value = optionValue(args, name)
    if (!value) throw new Error(`Missing required option ${name}`)
    return value
}
