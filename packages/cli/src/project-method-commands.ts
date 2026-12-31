import { libraryMethodKeys, type LibraryMethodKey } from '@postdot/core'
import { Option, type Command } from 'commander'

import { positiveInteger } from './input'
import { commandAt, requireConfirmation, runOperation, useProject } from './operation-commands'

const collect = (value: string, before: string[]) => [...before, value]

/** The methods a project writes with (ADR-122). Proposing one belongs to a conversation. */
export function registerProjectMethodCommands(program: Command) {
    const list = useProject(
        commandAt(
            program,
            'projects methods list',
            'Read the methods a project writes with, and those of Postdot.'
        )
    ).option('--language <code>', 'Language of the methods of Postdot, such as fr')
    runOperation<{ language?: string }>(list, 'project', ({ client, projectId, options }) =>
        client.api.projects({ projectId }).methods.get({
            query: options.language === undefined ? {} : { language: options.language },
        })
    )

    const add = useProject(commandAt(program, 'projects methods add', 'Use a method in a project.'))
        .addOption(new Option('--key <key>', 'A method of Postdot').choices(libraryMethodKeys))
        .option('--name <name>', 'Name of a method in your own words')
        .option('--line <text>', 'One line of it. Repeat for each line', collect, [])
    runOperation<{ key?: LibraryMethodKey; name?: string; line: string[] }>(
        add,
        'project',
        ({ client, projectId, options }) => {
            if ((options.key === undefined) === (options.name === undefined))
                throw new Error('Give --key, or --name with --line.')
            return client.api
                .projects({ projectId })
                .methods.post(
                    options.key === undefined
                        ? { name: options.name!, lines: options.line }
                        : { key: options.key }
                )
        }
    )

    const edit = useProject(
        commandAt(program, 'projects methods edit', 'Correct the words of a method.')
    )
        .requiredOption('--id <id>', 'Method identifier')
        .requiredOption('--name <name>', 'Name of the method')
        .requiredOption('--line <text>', 'One line of it. Repeat for each line', collect, [])
        .option('--revision <number>', 'Correct only if this revision is current', positiveInteger)
    runOperation<{ id: string; name: string; line: string[]; revision?: number }>(
        edit,
        'project',
        ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .methods({ methodId: options.id })
                .patch({
                    name: options.name,
                    lines: options.line,
                    ...(options.revision === undefined ? {} : { revision: options.revision }),
                })
    )

    const remove = useProject(
        commandAt(program, 'projects methods remove', 'Stop using a method in a project.')
    ).requiredOption('--id <id>', 'Method identifier')
    requireConfirmation(remove)
    runOperation<{ id: string }>(remove, 'project', ({ client, projectId, options }) =>
        client.api.projects({ projectId }).methods({ methodId: options.id }).delete()
    )
}
