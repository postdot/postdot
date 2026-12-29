import type { Command } from 'commander'

import { CliError, connection, output, positiveInteger, result, type Options } from './context'
import { resolveOptionalSecret } from './secret-input'

const channels = ['email', 'ntfy', 'telegram', 'mobile'] as const
type Channel = (typeof channels)[number]
const configChannels = ['ntfy', 'telegram'] as const
type ConfigChannel = (typeof configChannels)[number]
const events = ['approval_waiting', 'publication_failed', 'manual_due'] as const
type EventKind = (typeof events)[number]

/** Every kind of notice the inbox shows, in the API vocabulary. */
const inboxKinds = [
    'publication_published',
    'publication_failed',
    'webhook_paused',
    'publication_ambiguous',
    'approval_waiting',
    'manual_due',
    'client_review_decided',
] as const
type InboxKind = (typeof inboxKinds)[number]

/** Short words for the terminal, one per kind; the JSON keeps the API name. */
const kindWords: Record<InboxKind, string> = {
    publication_published: 'published',
    publication_failed: 'failed',
    webhook_paused: 'webhook paused',
    publication_ambiguous: 'needs review',
    approval_waiting: 'approval waiting',
    manual_due: 'due by hand',
    client_review_decided: 'client review',
}

function parseKind(value: string): InboxKind {
    if (!(inboxKinds as readonly string[]).includes(value)) {
        throw new CliError(`Kind must be one of ${inboxKinds.join(', ')}.`, 'invalid_input', 2)
    }
    return value as InboxKind
}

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

interface InboxOptions extends Options {
    readonly project?: string
    readonly all?: boolean
    readonly limit?: number
    readonly before?: string
}

interface InboxNotice {
    readonly id: string
    readonly kind: InboxKind
    readonly title: string
    readonly projectId: string | null
    readonly readAt: number | null
    readonly archivedAt: number | null
    readonly createdAt: number
    readonly context?: { readonly projectName?: string } | null
}

interface InboxPage {
    readonly notifications: readonly InboxNotice[]
    readonly unreadCount: number
    readonly totalUnreadCount: number
    readonly nextCursor: string | null
}

/**
 * The inbox as the person reads it in Studio: the personal one by default, or the one
 * project's when `--project` is given. A key limited to some projects may only use the
 * project-qualified route, so `--project` is what makes those commands work for it.
 */
async function readInbox(options: InboxOptions): Promise<InboxPage> {
    const client = connection(options)
    const query = {
        ...(options.all === true ? { view: 'all' as const } : {}),
        ...(options.limit === undefined ? {} : { limit: options.limit }),
        ...(options.before === undefined ? {} : { before: options.before }),
    }
    return (
        options.project === undefined
            ? await result(client.api.notifications.get({ query }))
            : await result(
                  client.api.projects({ projectId: options.project }).notifications.get({ query })
              )
    ) as InboxPage
}

const noticeState = (notice: InboxNotice) =>
    notice.archivedAt !== null ? 'archived' : notice.readAt === null ? 'unread' : 'read'

/** One line per notice, so a terminal reads like the Studio inbox panel. */
function summarizeInbox(page: InboxPage, onlyUnread: boolean): string {
    const notices = page.notifications
    if (notices.length === 0 && page.nextCursor === null)
        return onlyUnread ? 'No unread notices on this page.' : 'No notices.'
    const header = `${page.notifications.length} notices, ${page.totalUnreadCount} unread in total.`
    const rows = notices.map(notice => {
        const time = new Date(notice.createdAt).toISOString().slice(0, 16).replace('T', ' ')
        const project = notice.context?.projectName ?? notice.projectId ?? 'installation'
        const kind = kindWords[notice.kind] ?? notice.kind
        return `${time}  ${project}  ${kind}  [${noticeState(notice)}]  ${notice.title}`
    })
    const next =
        page.nextCursor === null
            ? ''
            : `\nMore notices follow. Repeat with --before ${page.nextCursor}.`
    return [header, ...rows].join('\n') + next
}

/**
 * Personal notification settings: the caller's own alert routing to e-mail,
 * ntfy or Telegram, and the inbox those alerts point at. Secrets are
 * write-only; the API never returns them.
 */
export function registerPersonalNotificationCommands(program: Command) {
    const notifications = program
        .command('notifications')
        .description('Read your notification inbox and choose which events alert you.')

    notifications
        .command('list')
        .description('Read your notification inbox, newest first.')
        .option('--project <id>', 'Only notices about this project')
        .option('--all', 'Include archived notices')
        .option('--limit <count>', 'Notices per page, 1 to 100', positiveInteger)
        .option('--before <cursor>', 'Continue after the cursor the previous page returned')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot notifications list --project proj-1\n  postdot notifications list --all --limit 20 --json'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<InboxOptions>()
            const page = await readInbox(options)
            output(page, summarizeInbox(page, false), options)
        })

    notifications
        .command('unread')
        .description('List unread notices on one inbox page.')
        .option('--before <cursor>', 'Continue after the cursor the previous page returned')
        .option('--project <id>', 'Only notices about this project')
        .option('--limit <count>', 'Notices per page, 1 to 100', positiveInteger)
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<InboxOptions>()
            const page = await readInbox(options)
            const unread = {
                ...page,
                notifications: page.notifications.filter(
                    notice => notice.readAt === null && notice.archivedAt === null
                ),
            }
            output(unread, summarizeInbox(unread, true), options)
        })

    notifications
        .command('read <notificationId>')
        .description('Mark one notice read.')
        .option('--project <id>', 'The project the notice belongs to')
        .action(async (notificationId: string, _local, command: Command) => {
            const options = command.optsWithGlobals<InboxOptions>()
            const client = connection(options)
            const body =
                options.project === undefined
                    ? await result(client.api.notifications({ notificationId }).read.post())
                    : await result(
                          client.api
                              .projects({ projectId: options.project })
                              .notifications({ notificationId })
                              .read.post()
                      )
            output(body, `Marked ${notificationId} read.`, options)
        })

    notifications
        .command('archive <notificationId>')
        .description('Move one notice out of the inbox.')
        .option('--project <id>', 'The project the notice belongs to')
        .action(async (notificationId: string, _local, command: Command) => {
            const options = command.optsWithGlobals<InboxOptions>()
            const client = connection(options)
            const body =
                options.project === undefined
                    ? await result(client.api.notifications({ notificationId }).archive.post())
                    : await result(
                          client.api
                              .projects({ projectId: options.project })
                              .notifications({ notificationId })
                              .archive.post()
                      )
            output(body, `Archived ${notificationId}.`, options)
        })

    notifications
        .command('preferences')
        .description('Show which kinds of notices appear in the inbox.')
        .option('--project <id>', 'Read this project’s inbox instead of your own')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<InboxOptions>()
            const client = connection(options)
            const body =
                options.project === undefined
                    ? await result(client.api['notification-preferences'].get())
                    : await result(
                          client.api
                              .projects({ projectId: options.project })
                              ['notification-preferences'].get()
                      )
            const lines = body.preferences.map(
                preference => `${preference.kind}\t${preference.inAppEnabled ? 'on' : 'off'}`
            )
            output(body, lines.join('\n'), options)
        })

    notifications
        .command('set-preference <kind> <state>')
        .description(`Turn one kind of inbox notice on or off. Kinds: ${inboxKinds.join(', ')}.`)
        .option('--project <id>', 'Change this project’s inbox instead of your own')
        .action(async (kind: string, state: string, _local, command: Command) => {
            const options = command.optsWithGlobals<InboxOptions>()
            const client = connection(options)
            const parsed = parseKind(kind)
            const enabled = parseEnabled(state)
            const body =
                options.project === undefined
                    ? await result(
                          client.api['notification-preferences']({ kind: parsed }).patch({
                              inAppEnabled: enabled,
                          })
                      )
                    : await result(
                          client.api
                              .projects({ projectId: options.project })
                              ['notification-preferences']({ kind: parsed })
                              .patch({ inAppEnabled: enabled })
                      )
            output(body, `${parsed} in the inbox is ${body.inAppEnabled ? 'on' : 'off'}.`, options)
        })

    notifications
        .command('language <locale>')
        .description('Set the language for personal alerts, or use default to reset it.')
        .action(async (locale: string, _local, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.user['notification-settings'].language.patch({
                    language: locale === 'default' ? null : locale,
                })
            )
            output(body, body.language ?? 'Default', options)
        })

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
