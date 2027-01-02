import { setTimeout as delay } from 'node:timers/promises'

import { botFaces, botInitiatives, type BotInitiative } from '@postdot/core'
import { permissionLevels, type PermissionLevel } from '@postdot/core/assistant-permissions'
import { InvalidArgumentError, Option, type Command } from 'commander'

import { CliError, connection, output, positiveInteger, result, type Options } from './context'
import { commandAt, requireConfirmation, runOperation } from './operation-commands'

type Bot = { id: string }
type Settings = {
    name?: string
    face?: string
    project?: string[]
    allProjects?: boolean
    purpose?: string
    manner?: string
    initiative?: BotInitiative
    model?: string
    connectionId?: string
    quiet?: { from: number; to: number } | null
    timeZone?: string
}

function quietHours(value: string) {
    if (value === 'off') return null
    if (!/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(value))
        throw new InvalidArgumentError('Use HH:MM-HH:MM or off.')
    const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
    return { from: minutes(value.slice(0, 5)), to: minutes(value.slice(6)) }
}

function settings(command: Command) {
    return command
        .addOption(new Option('--face <name>', 'Drawn face').choices(botFaces))
        .option(
            '--project <id>',
            'Repeat for each project',
            (id: string, ids: string[]) => [...ids, id],
            []
        )
        .addOption(new Option('--all-projects', 'Include every project').conflicts('project'))
        .option('--purpose <text>', 'What the bot takes care of')
        .option('--manner <text>', 'How the bot should speak')
        .addOption(
            new Option('--initiative <level>', 'How often the bot takes the initiative').choices(
                botInitiatives
            )
        )
        .option('--quiet <hours>', 'Quiet hours, HH:MM-HH:MM or off', quietHours)
        .option('--time-zone <zone>', 'Time zone for quiet hours')
        .option('--model <name>', 'Model to use, or default')
        .option('--connection-id <id>', 'Connection for the model')
}

function changes(o: Settings) {
    return {
        ...(o.allProjects
            ? { projects: 'all' as const }
            : o.project?.length
              ? { projects: o.project }
              : {}),
        ...(o.name === undefined ? {} : { name: o.name }),
        ...(o.face === undefined ? {} : { face: o.face }),
        ...(o.purpose === undefined ? {} : { purpose: o.purpose }),
        ...(o.manner === undefined ? {} : { manner: o.manner }),
        ...(o.initiative === undefined ? {} : { initiative: o.initiative }),
        ...(o.quiet === undefined ? {} : { quiet: o.quiet }),
        ...(o.timeZone === undefined ? {} : { timeZone: o.timeZone }),
        ...(o.model === undefined ? {} : { model: o.model === 'default' ? null : o.model }),
        ...(o.connectionId === undefined ? {} : { connectionId: o.connectionId }),
    }
}

function payload<T>(value: T | Response): T {
    if (value instanceof Response) throw new CliError('Expected bot data.', 'invalid_response')
    return value
}

async function say(options: Options & Bot & { text: string; waitMs: number }) {
    const bot = connection(options).api.assistant.dots({ id: options.id })
    const { lineId } = payload(await result(bot.messages.post({ text: options.text })))
    const end = Date.now() + options.waitMs
    for (;;) {
        const state = payload(await result(bot.get()))
        if (state.seenLineId >= lineId && state.working === null) break
        if (Date.now() >= end)
            throw new CliError('Message sent. Check bots lines for the answer.', 'bot_timeout', 1, {
                lineId,
            })
        await delay(Math.min(750, end - Date.now()))
    }
    const { lines } = payload(await result(bot.lines.get({ query: { limit: '100' } })))
    const answer = lines
        .filter(line => line.id > lineId && line.author === 'dot' && line.kind === 'said')
        .map(line => line.text)
        .join('\n')
    const notice = lines.find(line => line.id > lineId && line.kind === 'notice')
    if (!answer && notice) throw new CliError(notice.text, 'bot_notice', 1, { lineId })
    output({ lineId, answer }, answer || 'The bot finished without a reply.', options)
}

export function registerBotCommands(program: Command) {
    const one = (name: string, description: string) =>
        commandAt(program, 'bots ' + name, description).requiredOption(
            '--id <id>',
            'Bot identifier'
        )
    runOperation(commandAt(program, 'bots list', 'List your bots.'), 'instance', ({ client }) =>
        client.api.assistant.dots.get()
    )
    const create = settings(
        commandAt(program, 'bots create', 'Create a bot. Defaults to all projects.')
    ).requiredOption('--name <name>', 'Bot name')
    runOperation<Settings & { name: string }>(create, 'instance', ({ client, options }) =>
        client.api.assistant.dots.post({
            ...changes(options),
            name: options.name,
            face: options.face ?? 'moss',
        })
    )
    runOperation<Bot & { project: string; to: PermissionLevel }>(
        one('request-permissions', 'Apply tighter limits or request approval for more freedom.')
            .requiredOption('--project <id>', 'Project id or all current projects (all)')
            .addOption(
                new Option('--to <level>', 'When the bot should ask')
                    .choices(permissionLevels)
                    .makeOptionMandatory()
            ),
        'instance',
        ({ client, options }) =>
            client.api.assistant
                .dots({ id: options.id })
                .permissions.post({ project: options.project, to: options.to })
    )
    const edit = settings(one('edit', 'Change a bot.')).option('--name <name>', 'New name')
    runOperation<Bot & Settings>(edit, 'instance', ({ client, options }) =>
        client.api.assistant.dots({ id: options.id }).patch(changes(options))
    )
    for (const [name, description] of [
        ['show', 'Read a bot.'],
        ['pause', 'Pause a bot.'],
        ['resume', 'Resume a bot.'],
        ['remove', 'Remove a bot.'],
        ['cards', 'List cards waiting for an answer.'],
        ['memory', 'Read what a bot remembers.'],
        ['permissions', 'Read what a bot may do alone. Use request-permissions to change it.'],
        ['wakeups', 'List wake-ups and watches.'],
    ] as const) {
        const command = one(name, description)
        if (name === 'remove') requireConfirmation(command)
        runOperation<Bot>(command, 'instance', ({ client, options }) => {
            const bot = client.api.assistant.dots({ id: options.id })
            switch (name) {
                case 'show':
                    return bot.get()
                case 'pause':
                    return bot.pause.post()
                case 'resume':
                    return bot.resume.post()
                case 'remove':
                    return bot.delete()
                case 'wakeups':
                    return bot.waking.get()
                default:
                    return bot[name].get()
            }
        })
    }
    one('say', 'Send a message and wait for the answer. Requires bot:read and bot:write.')
        .requiredOption('--text <message>', 'Message to send')
        .option('--wait-ms <milliseconds>', 'How long to wait', positiveInteger, 120000)
        .action(async (_local, current: Command) =>
            say(current.optsWithGlobals<Parameters<typeof say>[0]>())
        )
    const lines = one('lines', 'Read the conversation.').option('--before <id>', 'Read older lines')
    runOperation<Bot & { before?: string }>(lines, 'instance', ({ client, options }) =>
        client.api.assistant
            .dots({ id: options.id })
            .lines.get({ query: options.before ? { before: options.before } : {} })
    )
    const search = one('search', 'Find words in the conversation.')
        .requiredOption('--text <words>', 'Words to find')
        .option('--limit <count>', 'Most results to show', positiveInteger, 50)
    runOperation<Bot & { text: string; limit: number }>(search, 'instance', ({ client, options }) =>
        client.api.assistant.dots({ id: options.id }).lines.search.get({
            query: { q: options.text, limit: String(options.limit) },
        })
    )
    const answer = one('answer', 'Accept or refuse a card once.')
        .requiredOption('--card <id>', 'Card identifier')
        .addOption(
            new Option('--decision <choice>', 'Your answer')
                .choices(['accept', 'refuse'])
                .makeOptionMandatory()
        )
        .option('--reason <text>', 'Reason for refusing')
        .option('--seen <value>', 'Value from the card for the draft you read')
    runOperation<Bot & { card: string; decision: string; reason?: string; seen?: string }>(
        answer,
        'instance',
        ({ client, options }) =>
            client.api.assistant
                .dots({ id: options.id })
                .cards({ card: options.card })
                .post({
                    allow: options.decision === 'accept',
                    ...(options.reason ? { reason: options.reason } : {}),
                    ...(options.seen ? { seen: options.seen } : {}),
                })
    )
    const entry = (name: string, description: string) =>
        commandAt(program, 'bots ' + name, description).requiredOption(
            '--entry <id>',
            'Memory entry identifier'
        )
    runOperation<Bot & { entry: string; statement: string }>(
        entry('memory correct', 'Correct a fact.').requiredOption(
            '--statement <text>',
            'Corrected fact'
        ),
        'instance',
        ({ client, options }) =>
            client.api.assistant
                .dots({ id: options.id })
                .memory({ entry: options.entry })
                .patch({ statement: options.statement })
    )
    runOperation<Bot & { entry: string }>(
        requireConfirmation(entry('memory erase', 'Erase a fact.')),
        'instance',
        ({ client, options }) =>
            client.api.assistant.dots({ id: options.id }).memory({ entry: options.entry }).delete()
    )
    runOperation<Bot & { waking: string }>(
        requireConfirmation(
            commandAt(program, 'bots wakeups stop', 'Stop a wake-up or watch.').requiredOption(
                '--waking <id>',
                'Wake-up or watch identifier'
            )
        ),
        'instance',
        ({ client, options }) =>
            client.api.assistant
                .dots({ id: options.id })
                .waking({ waking: options.waking })
                .delete()
    )
}
