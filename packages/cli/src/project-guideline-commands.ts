import { Option, type Command } from 'commander'

import { commaSeparatedIds, positiveInteger } from './input'
import { commandAt, requireConfirmation, runOperation, useProject } from './operation-commands'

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
    'emoji',
    'vocabulary',
] as const
type Topic = (typeof topics)[number]
type GuidelineOptions = {
    id: string
    topic?: Topic
    statement?: string
    channels?: string
    revision: string
}

export function registerProjectGuidelineCommands(program: Command) {
    const list = useProject(
        commandAt(program, 'projects guidelines list', 'Read the project guidelines.')
    )
    list.option('--conversation <id>', 'Only guidelines recorded in this conversation')
    runOperation<{ conversation?: string }>(list, 'project', ({ client, projectId, options }) =>
        client.api
            .projects({ projectId })
            .guidelines.get({ query: { conversationId: options.conversation } })
    )

    const add = useProject(
        commandAt(program, 'projects guidelines add', 'Add a project guideline.')
    )
        .addOption(
            new Option('--topic <topic>', 'Guideline topic').choices(topics).makeOptionMandatory()
        )
        .requiredOption('--statement <text>', 'Guideline text')
        .option('--channels <ids>', 'Comma-separated channel identifiers')
    runOperation<Required<Pick<GuidelineOptions, 'topic' | 'statement'>> & { channels?: string }>(
        add,
        'project',
        ({ client, projectId, options }) =>
            client.api.projects({ projectId }).guidelines.post({
                topic: options.topic,
                statement: options.statement,
                ...(options.channels === undefined
                    ? {}
                    : { channelIds: commaSeparatedIds(options.channels) }),
            })
    )

    const edit = useProject(
        commandAt(program, 'projects guidelines edit', 'Edit a project guideline.')
    )
        .requiredOption('--id <id>', 'Guideline identifier')
        .requiredOption('--revision <number>', 'Revision from the list command')
        .addOption(new Option('--topic <topic>', 'Guideline topic').choices(topics))
        .option('--statement <text>', 'Guideline text')
        .option(
            '--channels <ids>',
            'Comma-separated channel identifiers, or an empty string for all channels'
        )
    runOperation<GuidelineOptions>(edit, 'project', ({ client, projectId, options }) =>
        client.api
            .projects({ projectId })
            .guidelines({ guidelineId: options.id })
            .patch({
                revision: Number(options.revision),
                ...(options.topic === undefined ? {} : { topic: options.topic }),
                ...(options.statement === undefined ? {} : { statement: options.statement }),
                ...(options.channels === undefined
                    ? {}
                    : {
                          channelIds:
                              options.channels === '' ? null : commaSeparatedIds(options.channels),
                      }),
            })
    )

    const remove = useProject(
        commandAt(program, 'projects guidelines remove', 'Delete a project guideline.')
    ).requiredOption('--id <id>', 'Guideline identifier')
    remove.option(
        '--revision <number>',
        'Delete only if this revision is still current',
        positiveInteger
    )
    requireConfirmation(remove)
    runOperation<{ id: string; revision?: number }>(
        remove,
        'project',
        ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .guidelines({ guidelineId: options.id })
                .delete(undefined, { query: { revision: options.revision } })
    )

    const getLimits = commandAt(
        program,
        'settings assistant guideline-limits get',
        'Read the project guideline limits.'
    )
    runOperation(getLimits, 'instance', ({ client }) =>
        client.api.settings.assistant['guideline-limits'].get()
    )

    const setLimits = commandAt(
        program,
        'settings assistant guideline-limits set',
        'Set the project guideline limits.'
    )
        .requiredOption('--entries <number>', 'Maximum guidelines per project')
        .requiredOption('--characters <number>', 'Maximum guideline text per project')
    runOperation<{ entries: string; characters: string }>(
        setLimits,
        'instance',
        ({ client, options }) =>
            client.api.settings.assistant['guideline-limits'].put({
                maxEntries: Number(options.entries),
                maxCharacters: Number(options.characters),
            })
    )
}
