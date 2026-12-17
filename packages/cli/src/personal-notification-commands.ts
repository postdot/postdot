import type { Command } from 'commander'

import { CliError, connection, output, result, type Options } from './context'
import { resolveOptionalSecret } from './secret-input'

const channels = ['email', 'ntfy', 'telegram', 'mobile'] as const
type Channel = (typeof channels)[number]
const configChannels = ['ntfy', 'telegram'] as const
type ConfigChannel = (typeof configChannels)[number]
const events = ['approval_waiting', 'publication_failed', 'manual_due'] as const
type EventKind = (typeof events)[number]

function parseChannel(value: string): Channel {
    if (!(channels as readonly string[]).includes(value)) {
        throw new CliError(`Channel must be one of ${channels.join(', ')}.`, 'invalid_input', 2)
    }
    return value as Channel
}

function parseConfigChannel(value: string): ConfigChannel {
    if (!(configChannels as readonly string[]).includes(value)) {
        throw new CliError(`Channel must be ntfy or telegram.`, 'invalid_input', 2)
    }
    return value as ConfigChannel
}

function parseEvent(value: string): EventKind {
    if (!(events as readonly string[]).includes(value)) {
        throw new CliError(`Event must be one of ${events.join(', ')}.`, 'invalid_input', 2)
    }
    return value as EventKind
}

function parseEnabled(value: string): boolean {
    if (value === 'on' || value === 'true') return true
    if (value === 'off' || value === 'false') return false
    throw new CliError('State must be on or off.', 'invalid_input', 2)
}

interface SecretOptions {
    readonly tokenStdin?: boolean
    readonly tokenFile?: string
}

async function secretValue(options: SecretOptions): Promise<string | undefined> {
    const secret = await resolveOptionalSecret(
        'notification token',
        undefined,
        options.tokenStdin,
        options.tokenFile,
        undefined,
        undefined
    )
    return secret.value
}

/**
 * Personal notification settings: the caller's own alert routing to e-mail,
 * ntfy or Telegram. Secrets are write-only; the API never returns them.
 */
export function registerPersonalNotificationCommands(program: Command) {
    const notifications = program
        .command('notifications')
        .description('Choose which events alert you by e-mail, ntfy or Telegram.')

    notifications
        .command('settings')
        .description('Show your notification preferences and channel setups.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.user['notification-settings'].get())
            const lines = body.preferences.map(
                preference =>
                    `${preference.eventKind}\t${preference.channel}\t${preference.enabled ? 'on' : 'off'}`
            )
            for (const channel of body.channels) {
                lines.push(
                    `${channel.channel}\t${channel.configured ? 'set up' : 'not set up'}\tsecret ${channel.secretSet ? 'saved' : 'not saved'}`
                )
            }
            lines.push(
                `e-mail account\t${body.email.verified ? 'verified' : 'not verified'}\t${body.email.available ? 'delivery available' : 'delivery not configured'}`
            )
            lines.push(`language\t${body.language ?? 'not set'}`)
            if (body.digest !== undefined) {
                const schedule = body.digest.schedule
                lines.push(
                    `weekly digest\tday ${schedule.weekday} at ${String(schedule.hour).padStart(2, '0')}:00\t${schedule.timeZone}\tnext ${new Date(body.digest.nextRunAt).toISOString()}`
                )
            }
            output(body, lines.join('\n'), options)
        })

    notifications
        .command('preference <event> <channel> <state>')
        .description(
            'Turn one event alert on a channel on or off. Events: approval_waiting, publication_failed, manual_due.'
        )
        .action(
            async (event: string, channel: string, state: string, _options, command: Command) => {
                const options = command.optsWithGlobals<Options>()
                const body = await result(
                    connection(options).api.user['notification-settings'].preferences.patch({
                        eventKind: parseEvent(event),
                        channel: parseChannel(channel),
                        enabled: parseEnabled(state),
                    })
                )
                output(
                    body,
                    `${body.eventKind} by ${body.channel} is ${body.enabled ? 'on' : 'off'}.`,
                    options
                )
            }
        )

    const digest = notifications
        .command('digest')
        .description('Show when the weekly digest arrives.')

    digest.action(async (_options, command: Command) => {
        const options = command.optsWithGlobals<Options>()
        const body = await result(connection(options).api.user['notification-settings'].get())
        if (body.digest === undefined) {
            throw new CliError('This installation does not offer a weekly digest.', 'not_found', 1)
        }
        const schedule = body.digest.schedule
        output(
            body.digest,
            [
                `day\t${schedule.weekday}`,
                `hour\t${String(schedule.hour).padStart(2, '0')}:00`,
                `time zone\t${schedule.timeZone}`,
                `chosen\t${body.digest.chosen ? 'yes' : 'default'}`,
                `next\t${new Date(body.digest.nextRunAt).toISOString()}`,
            ].join('\n'),
            options
        )
    })

    digest
        .command('set')
        .description(
            'Choose the weekday and hour the weekly digest arrives, in your own time zone.'
        )
        .requiredOption('--weekday <0-6>', '0 is Sunday, 1 is Monday')
        .requiredOption('--hour <0-23>', 'Hour of the day, in the time zone you give')
        .requiredOption('--time-zone <zone>', 'IANA time zone, such as Europe/Paris')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { weekday: string; hour: string; timeZone: string }
            >()
            const weekday = Number(options.weekday)
            const hour = Number(options.hour)
            if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
                throw new CliError('Weekday must be 0 to 6.', 'invalid_input', 2)
            }
            if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
                throw new CliError('Hour must be 0 to 23.', 'invalid_input', 2)
            }
            const body = await result(
                connection(options).api.user['notification-settings'].digest.patch({
                    weekday,
                    hour,
                    timeZone: options.timeZone,
                })
            )
            output(
                body,
                `Weekly digest on weekday ${body.schedule.weekday} at ${String(body.schedule.hour).padStart(2, '0')}:00 ${body.schedule.timeZone}.`,
                options
            )
        })

    digest
        .command('preview <channel>')
        .description('Send one weekly digest to a channel now, to see what it looks like.')
        .option('--project <projectId>', 'Project to summarize (default: your first project)')
        .action(async (channel: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options & { project?: string }>()
            const parsed = parseChannel(channel)
            const body = await result(
                connection(options)
                    .api.user['notification-settings'].channels({ channel: parsed })
                    ['digest-preview'].post(
                        options.project === undefined ? {} : { projectId: options.project }
                    )
            )
            output(body, `Digest preview sent to ${parsed}, for ${body.projectName}.`, options)
        })

    const channelCommand = notifications
        .command('channel')
        .description('Set up a notification channel.')

    channelCommand
        .command('set <channel>')
        .description(
            'Save a channel setup: ntfy needs --topic, telegram needs --chat-id and a bot token.'
        )
        .option('--topic <topic>', 'ntfy topic to subscribe to')
        .option('--server-url <url>', 'ntfy server URL (default https://ntfy.sh)')
        .option('--chat-id <id>', 'Telegram chat id to send alerts to')
        .option('--token-stdin', 'Read the token from stdin')
        .option('--token-file <path>', 'Read the token from a file')
        .action(async (channel: string, _options, command: Command) => {
            const options = command.optsWithGlobals<
                Options &
                    SecretOptions & {
                        topic?: string
                        serverUrl?: string
                        chatId?: string
                    }
            >()
            const parsed = parseConfigChannel(channel)
            const secret = await secretValue(options)
            const route = connection(options).api.user['notification-settings'].channels({
                channel: parsed,
            })
            if (parsed === 'ntfy') {
                if (options.topic === undefined) {
                    throw new CliError('Pass --topic for ntfy.', 'invalid_input', 2)
                }
                const body = await result(
                    route.put({
                        configuration: {
                            topic: options.topic,
                            ...(options.serverUrl === undefined
                                ? {}
                                : { serverUrl: options.serverUrl }),
                        },
                        ...(secret === undefined ? {} : { secret }),
                    })
                )
                output(body, `ntfy topic ${options.topic} saved.`, options)
                return
            }
            if (options.chatId === undefined) {
                throw new CliError('Pass --chat-id for telegram.', 'invalid_input', 2)
            }
            if (secret === undefined) {
                throw new CliError(
                    'Pass the bot token through --token-stdin or --token-file.',
                    'invalid_input',
                    2
                )
            }
            const body = await result(
                route.put({ configuration: { chatId: options.chatId }, secret })
            )
            output(body, `Telegram chat ${options.chatId} saved.`, options)
        })

    channelCommand
        .command('clear <channel>')
        .description('Remove a channel setup and its stored secret.')
        .action(async (channel: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options)
                    .api.user['notification-settings'].channels({
                        channel: parseConfigChannel(channel),
                    })
                    .delete()
            )
            output(body, `${channel} removed.`, options)
        })

    notifications
        .command('test <channel>')
        .description(
            'Send a test alert to a channel. Unsaved values can be passed to test them first.'
        )
        .option('--topic <topic>', 'ntfy topic (test only)')
        .option('--server-url <url>', 'ntfy server URL (test only)')
        .option('--chat-id <id>', 'Telegram chat id (test only)')
        .option('--token-stdin', 'Read the token from stdin (test only)')
        .option('--token-file <path>', 'Read the token from a file (test only)')
        .action(async (channel: string, _options, command: Command) => {
            const options = command.optsWithGlobals<
                Options &
                    SecretOptions & {
                        topic?: string
                        serverUrl?: string
                        chatId?: string
                    }
            >()
            const parsed = parseChannel(channel)
            const secret = await secretValue(options)
            const configuration: Record<string, string> = {}
            if (options.topic !== undefined) configuration.topic = options.topic
            if (options.serverUrl !== undefined) configuration.serverUrl = options.serverUrl
            if (options.chatId !== undefined) configuration.chatId = options.chatId
            const body = await result(
                connection(options)
                    .api.user['notification-settings'].channels({ channel: parsed })
                    .test.post({
                        ...(Object.keys(configuration).length === 0 ? {} : { configuration }),
                        ...(secret === undefined ? {} : { secret }),
                    })
            )
            output(body, `Test alert sent to ${parsed}.`, options)
        })

    // Mobile push devices (ADR-115): the app registers itself, these
    // commands list and remove registrations from the terminal.
    notifications
        .command('devices')
        .description('List your registered mobile push devices.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.user['push-devices'].get())
            const lines = body.devices.map(
                device =>
                    `${device.id}\t${device.platform}\tseen ${new Date(device.lastSeenAt).toISOString()}`
            )
            output(body, lines.join('\n') || 'No mobile devices registered.', options)
        })

    notifications
        .command('rotate-push-key')
        .description('Rotate the installation push signing key (installation administrators).')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.instance['push-identity'].rotate.post()
            )
            output(body, 'Push installation key rotated.', options)
        })

    notifications
        .command('remove-device <deviceId>')
        .description('Remove one registered mobile push device.')
        .action(async (deviceId: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.user['push-devices']({ deviceId }).delete()
            )
            output(body, `Device ${deviceId} removed.`, options)
        })
}
