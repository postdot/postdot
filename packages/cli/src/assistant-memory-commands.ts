import type { Command } from 'commander'

import { CliError, connection, output, result, type Options } from './context'
import { commaSeparatedIds } from './input'

const topics = [
    'language',
    'tone',
    'length',
    'format',
    'audience',
    'channels',
    'scheduling',
    'workflow',
    'other',
] as const
type Topic = (typeof topics)[number]

function parseTopic(value: string): Topic {
    if (!(topics as readonly string[]).includes(value))
        throw new CliError(`Topic must be one of ${topics.join(', ')}.`, 'invalid_input', 2)
    return value as Topic
}

interface MemoryLine {
    readonly id: string
    readonly projectId: string | null
    readonly projectName: string | null
    readonly topic: string
    readonly statement: string
    readonly channels: readonly { readonly name: string }[] | null
}

function line(entry: MemoryLine): string {
    const scope = entry.projectId === null ? 'all projects' : (entry.projectName ?? entry.projectId)
    const channels =
        entry.channels === null || entry.channels.length === 0
            ? ''
            : ` [${entry.channels.map(channel => channel.name).join(', ')}]`
    return `${entry.id}\t${scope}\t${entry.topic}${channels}\t${entry.statement}`
}

/**
 * Assistant memory (ADR-106 §10): the caller's own preferences, which the Assistant and agents
 * apply. API keys need `memory:read` or `memory:write` unless they allow every action.
 */
export function registerAssistantMemoryCommands(program: Command) {
    const assistant = program
        .command('assistant')
        .description('Search your Assistant conversations and manage saved preferences.')

    assistant
        .command('search <query>')
        .description('Search the titles and messages of your Assistant conversations.')
        .action(async (query: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.assistant.search.get({ query: { q: query } })
            )
            output(
                body,
                body.conversations
                    .map(row =>
                        [row.id, row.title, row.messageId ?? '', row.snippet ?? '']
                            .map(value => value.replace(/\p{Cc}/gu, ' '))
                            .join('\t')
                    )
                    .join('\n') || 'No matching conversations.',
                options
            )
        })

    const memory = assistant
        .command('memory')
        .description('List, add, change or delete the preferences the Assistant applies for you.')

    memory
        .command('list')
        .description(
            'List your saved preferences; with --project, the ones that apply there, in order.'
        )
        .option('--project <id>', 'Show what applies in this project')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { project?: string }>()
            const body = await result(
                connection(options).api.assistant.memories.get({
                    query: options.project === undefined ? {} : { project: options.project },
                })
            )
            output(
                body,
                [
                    ...(body.active ? [] : ['Memory is off: nothing is applied.']),
                    ...(body.memories.length === 0
                        ? ['No saved preferences.']
                        : body.memories.map(line)),
                ].join('\n'),
                options
            )
        })

    memory
        .command('add')
        .description('Save one preference, at most 200 characters.')
        .requiredOption('--statement <text>', 'The preference, for example "Keep posts short."')
        .requiredOption('--topic <topic>', `One of ${topics.join(', ')}`, parseTopic)
        .option('--project <id>', 'Only in this project; omit for all your projects')
        .option('--channels <ids>', 'Comma-separated channel ids of that project')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { statement: string; topic: Topic; project?: string; channels?: string }
            >()
            if (options.channels !== undefined && options.project === undefined)
                throw new CliError('--channels needs --project.', 'invalid_input', 2)
            const body = await result(
                connection(options).api.assistant.memories.post({
                    projectId: options.project ?? null,
                    topic: options.topic,
                    statement: options.statement,
                    ...(options.channels === undefined
                        ? {}
                        : { channelIds: commaSeparatedIds(options.channels) }),
                })
            )
            output(
                body,
                [
                    `Saved ${body.memory.id}.`,
                    ...body.replaced.map(entry => `Replaced ${entry.id}: ${entry.statement}`),
                ].join('\n'),
                options
            )
        })

    memory
        .command('edit')
        .description('Change the wording, topic or scope of one preference.')
        .argument('<id>', 'The preference id from list')
        .option('--statement <text>', 'New wording')
        .option('--topic <topic>', `One of ${topics.join(', ')}`, parseTopic)
        .option('--project <id>', 'Move it to this project')
        .option('--all-projects', 'Move it to all your projects')
        .action(async (id: string, _options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    statement?: string
                    topic?: Topic
                    project?: string
                    allProjects?: boolean
                }
            >()
            if (options.project !== undefined && options.allProjects)
                throw new CliError(
                    'Pass --project or --all-projects, not both.',
                    'invalid_input',
                    2
                )
            const body = await result(
                connection(options)
                    .api.assistant.memories({ memoryId: id })
                    .patch({
                        ...(options.statement === undefined
                            ? {}
                            : { statement: options.statement }),
                        ...(options.topic === undefined ? {} : { topic: options.topic }),
                        ...(options.allProjects
                            ? { projectId: null }
                            : options.project === undefined
                              ? {}
                              : { projectId: options.project }),
                    })
            )
            output(body, `Saved ${body.memory.id}: ${body.memory.statement}`, options)
        })

    memory
        .command('remove')
        .description('Delete one preference at once.')
        .argument('<id>', 'The preference id from list')
        .action(async (id: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.assistant.memories({ memoryId: id }).delete()
            )
            output(body, `Deleted ${id}.`, options)
        })

    memory
        .command('export')
        .description('Print every saved preference as JSON, with its scope and provenance.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.assistant.memories.export.get())
            output(body, JSON.stringify(body, null, 2), options)
        })

    memory
        .command('clear')
        .description('Delete all your saved preferences at once.')
        .requiredOption('--confirm', 'Confirm the deletion; it cannot be undone')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.assistant.memories.delete(undefined, {
                    query: { confirm: 'true' },
                })
            )
            output(body, `Deleted ${body.deleted} saved preferences.`, options)
        })

    memory
        .command('status')
        .description('Read your Assistant memory setting and whether it applies.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.assistant['memory-settings'].get())
            output(
                body,
                [
                    `Your setting: ${body.enabled ? 'on' : 'off'}`,
                    `Installation setting: ${body.installation.enabled ? 'on' : 'off'}`,
                    `Applies to your conversations: ${body.active ? 'yes' : 'no'}`,
                ].join('\n'),
                options
            )
        })

    for (const action of ['enable', 'disable'] as const) {
        memory
            .command(action)
            .description(
                action === 'enable'
                    ? 'Let the Assistant apply and propose your preferences.'
                    : 'Stop applying your preferences; they are kept.'
            )
            .action(async (_options, command: Command) => {
                const options = command.optsWithGlobals<Options>()
                const body = await result(
                    connection(options).api.assistant['memory-settings'].put({
                        enabled: action === 'enable',
                    })
                )
                output(
                    body,
                    body.active
                        ? 'Memory is on.'
                        : body.installation.enabled
                          ? 'Memory is off.'
                          : 'Memory is off: an administrator has not turned it on for this installation.',
                    options
                )
            })
    }
}
