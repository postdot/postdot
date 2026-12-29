import { type Command } from 'commander'

import { commaSeparatedIds, positiveInteger } from './input'
import { commandAt, requireConfirmation, runOperation, useProject } from './operation-commands'

type SetOptions = {
    id: string
    name?: string
    channels?: string
    revision: string
}

export function registerProjectChannelSetCommands(program: Command) {
    const list = useProject(
        commandAt(program, 'projects channel-sets list', 'Read the project channel sets.')
    )
    runOperation(list, 'project', ({ client, projectId }) =>
        client.api.projects({ projectId })['channel-sets'].get()
    )

    const add = useProject(
        commandAt(program, 'projects channel-sets add', 'Add a project channel set.')
    )
        .requiredOption('--name <name>', 'Set name')
        .requiredOption('--channels <ids>', 'Comma-separated channel identifiers')
    runOperation<Required<Pick<SetOptions, 'name' | 'channels'>>>(
        add,
        'project',
        ({ client, projectId, options }) =>
            client.api.projects({ projectId })['channel-sets'].post({
                name: options.name,
                channelIds: commaSeparatedIds(options.channels),
            })
    )

    const edit = useProject(
        commandAt(program, 'projects channel-sets edit', 'Edit a project channel set.')
    )
        .requiredOption('--id <id>', 'Set identifier')
        .requiredOption('--revision <number>', 'Revision from the list command')
        .option('--name <name>', 'Set name')
        .option('--channels <ids>', 'Comma-separated channel identifiers')
    runOperation<SetOptions>(edit, 'project', ({ client, projectId, options }) =>
        client.api
            .projects({ projectId })
            ['channel-sets']({ setId: options.id })
            .patch({
                revision: Number(options.revision),
                ...(options.name === undefined ? {} : { name: options.name }),
                ...(options.channels === undefined
                    ? {}
                    : { channelIds: commaSeparatedIds(options.channels) }),
            })
    )

    const remove = useProject(
        commandAt(program, 'projects channel-sets remove', 'Delete a project channel set.')
    ).requiredOption('--id <id>', 'Set identifier')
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
                ['channel-sets']({ setId: options.id })
                .delete(undefined, { query: { revision: options.revision } })
    )
}
