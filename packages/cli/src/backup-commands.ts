import type { Command } from 'commander'

import { CliError, connection, output, positiveInteger, result, type Options } from './context'

/**
 * Backups from a terminal: list them, make one, change the schedule, delete one. Restoring,
 * downloading and the bucket ask for a person's password, so they stay in Studio; on the server
 * itself, `postdot restore` reads the same files.
 */

interface ListedBackup {
    readonly name: string
    readonly size: number
    readonly createdAt: number
    readonly onServer: boolean
    readonly inBucket: boolean
    readonly contents: {
        readonly origin: string
        readonly madeBy: string | null
        readonly postdotVersion: string | null
    } | null
}

function formatSize(bytes: number): string {
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    let value = bytes
    let unit = 0
    while (value >= 1000 && unit < units.length - 1) {
        value /= 1000
        unit += 1
    }
    return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`
}

function describe(backup: ListedBackup): string {
    const places = [backup.onServer ? 'server' : null, backup.inBucket ? 'bucket' : null]
    return [
        backup.name,
        new Date(backup.createdAt).toISOString(),
        formatSize(backup.size),
        backup.contents === null
            ? 'unreadable'
            : (backup.contents.madeBy ?? backup.contents.origin.replace('_', ' ')),
        places.filter(Boolean).join('+'),
    ].join('  ')
}

function whichHour(value: string): number {
    const hour = Number(value)
    if (!Number.isInteger(hour) || hour < 0 || hour > 23)
        throw new CliError('--hour must be between 0 and 23.', 'invalid_input', 2)
    return hour
}

export function registerBackupCommands(program: Command) {
    const backups = program
        .command('backups')
        .description('List, make, schedule and delete backups of the installation (SQLite).')

    const read = async (options: Options) => result(connection(options).api.settings.backups.get())

    backups
        .command('list')
        .description('List the backups, newest first, and say whether the last one failed.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await read(options)
            const lines = body.backups.map(describe)
            if (!body.available)
                lines.push('PostgreSQL has its own tools: back it up with pg_dump.')
            else if (lines.length === 0) lines.push('No backup yet.')
            if (body.failure !== null)
                lines.push(
                    `Failing since ${new Date(body.failure.at).toISOString()}: ${body.failure.code}`
                )
            output(body, lines.join('\n'), options)
        })

    backups
        .command('create')
        .description('Back up the installation now.')
        .option('--wait', 'Wait until the backup is made')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot backups create --wait\n  postdot backups list'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { wait?: boolean }>()
            const started = await result(connection(options).api.settings.backups.post())
            if (options.wait !== true) {
                output(started, 'Backup started. Run postdot backups list to see it.', options)
                return
            }
            for (;;) {
                await new Promise(resolve => setTimeout(resolve, 1_000))
                const body = await read(options)
                if (body.activity?.id === started.id) continue
                if (body.failure !== null && body.failure.at >= started.startedAt)
                    throw new CliError(`The backup failed: ${body.failure.code}`, 'failed', 1)
                const made = body.backups.find(backup => backup.createdAt >= started.startedAt)
                if (made === undefined)
                    throw new CliError('The backup did not finish.', 'failed', 1)
                output(made, describe(made), options)
                return
            }
        })

    backups
        .command('schedule')
        .description('Show or change when backups are made and how many are kept.')
        .option('--automatic <state>', 'on or off')
        .option('--hour <hour>', 'Hour of the day, from 0 to 23', whichHour)
        .option('--time-zone <zone>', 'IANA time zone the hour is read in')
        .option('--keep <count>', 'Automatic backups to keep: 7, 14 or 30', positiveInteger)
        .addHelpText(
            'after',
            '\nExamples:\n  postdot backups schedule\n  postdot backups schedule --automatic on --hour 4 --time-zone Europe/Paris --keep 14'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    automatic?: string
                    hour?: number
                    timeZone?: string
                    keep?: number
                }
            >()
            const { settings } = await read(options)
            if (settings === null)
                throw new CliError(
                    'Backups need the SQLite database. Back up PostgreSQL with pg_dump.',
                    'unavailable',
                    1
                )
            if (options.automatic !== undefined && !['on', 'off'].includes(options.automatic))
                throw new CliError('--automatic must be on or off.', 'invalid_input', 2)
            const keepCount = options.keep ?? settings.keepCount
            if (keepCount !== 7 && keepCount !== 14 && keepCount !== 30)
                throw new CliError('--keep must be 7, 14 or 30.', 'invalid_input', 2)
            const wanted = {
                automatic:
                    options.automatic === undefined
                        ? settings.automatic
                        : options.automatic === 'on',
                hour: options.hour ?? settings.hour,
                timeZone: options.timeZone ?? settings.timeZone,
                keepCount,
            } as const
            const changes = [options.automatic, options.hour, options.timeZone, options.keep]
            const saved = changes.every(change => change === undefined)
                ? settings
                : await result(connection(options).api.settings.backups.put(wanted))
            output(
                saved,
                saved.automatic
                    ? `Every day at ${String(saved.hour).padStart(2, '0')}:00 (${saved.timeZone}); the last ${saved.keepCount} are kept.`
                    : 'Automatic backups are off.',
                options
            )
        })

    backups
        .command('delete')
        .description('Delete a backup, on the server and in the bucket.')
        .argument('<name>', 'File name shown by postdot backups list')
        .requiredOption('--confirm', 'Confirm the deletion; it cannot be undone')
        .action(async (name: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            await result(connection(options).api.settings.backups({ name }).delete())
            output({ deleted: name }, `Backup ${name} deleted.`, options)
        })

    backups
        .command('history')
        .description('Show who made, downloaded, restored or deleted backups.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.backups.history.get())
            output(
                body,
                body.events
                    .map(event =>
                        [
                            new Date(event.occurredAt).toISOString(),
                            event.action,
                            event.by ?? 'automatic',
                            event.subject ?? '',
                        ].join('  ')
                    )
                    .join('\n') || 'Nothing happened yet.',
                options
            )
        })
}
