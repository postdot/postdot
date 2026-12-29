import { type Command } from 'commander'

import { CliError } from './errors'
import { positiveInteger } from './input'
import { commandAt, requireConfirmation, runOperation, useProject } from './operation-commands'

type SignatureOptions = {
    id: string
    text?: string
    default?: boolean
    revision: string
}

export function registerProjectSignatureCommands(program: Command) {
    const list = useProject(
        commandAt(program, 'projects signatures list', 'Read the project signatures.')
    )
    runOperation(list, 'project', ({ client, projectId }) =>
        client.api.projects({ projectId }).signatures.get()
    )

    const add = useProject(
        commandAt(program, 'projects signatures add', 'Add a project signature.')
    )
        .requiredOption('--text <text>', 'Signature text')
        .option('--default', 'Make this signature the default of the project')
    runOperation<{ text: string; default?: boolean }>(
        add,
        'project',
        ({ client, projectId, options }) =>
            client.api.projects({ projectId }).signatures.post({
                text: options.text,
                ...(options.default === undefined ? {} : { isDefault: options.default }),
            })
    )

    const edit = useProject(
        commandAt(program, 'projects signatures edit', 'Edit a project signature.')
    )
        .requiredOption('--id <id>', 'Signature identifier')
        .requiredOption('--revision <number>', 'Revision from the list command')
        .option('--text <text>', 'Signature text')
        .option('--default <boolean>', 'Whether this signature is the default', value => {
            if (value === 'true') return true
            if (value === 'false') return false
            throw new CliError('--default takes true or false', 'invalid_input', 2)
        })
    runOperation<SignatureOptions>(edit, 'project', ({ client, projectId, options }) =>
        client.api
            .projects({ projectId })
            .signatures({ signatureId: options.id })
            .patch({
                revision: Number(options.revision),
                ...(options.text === undefined ? {} : { text: options.text }),
                ...(options.default === undefined ? {} : { isDefault: options.default }),
            })
    )

    const remove = useProject(
        commandAt(program, 'projects signatures remove', 'Delete a project signature.')
    ).requiredOption('--id <id>', 'Signature identifier')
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
                .signatures({ signatureId: options.id })
                .delete(undefined, { query: { revision: options.revision } })
    )
}
