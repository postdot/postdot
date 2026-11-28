import { Option, type Command } from 'commander'

import {
    CliError,
    connection,
    output,
    projectConnection,
    publicClient,
    result,
    type Options,
} from './context'
import { resolveOptionalSecret } from './secret-input'

export function commandAt(program: Command, path: string, description: string) {
    const words = path.split(' ')
    const name = words.pop()!
    const parent = words.reduce(
        (group, word) =>
            group.commands.find(command => command.name() === word) ?? group.command(word),
        program
    )
    return parent.command(name).description(description)
}

export function useProject(command: Command) {
    return command.option('--project <id>', 'Project identifier (or profile default)')
}

export function runOperation<T extends object>(
    command: Command,
    scope: 'project' | 'instance' | 'public',
    call: (
        context: Pick<ReturnType<typeof projectConnection>, 'client' | 'projectId'> & {
            options: Options & T
        }
    ) => Parameters<typeof result>[0] | Promise<Awaited<Parameters<typeof result>[0]>>
) {
    command.action(async (_local, current: Command) => {
        const options = current.optsWithGlobals<Options & T>()
        const context =
            scope === 'project'
                ? projectConnection(options)
                : {
                      client: scope === 'public' ? publicClient(options) : connection(options),
                      projectId: '',
                  }
        const body = await result(call({ ...context, options }), true)
        output(body, JSON.stringify(body, null, 2), options)
    })
}

export function requireConfirmation(command: Command) {
    return command.addOption(
        new Option('--confirm', 'Acknowledge the effect of this operation').makeOptionMandatory()
    )
}

export function secretOptions(command: Command, flag: string, attribute: string) {
    return command
        .addOption(
            new Option(`--${flag}-file <path>`, 'Read the secret from a file').conflicts(
                `${attribute}Stdin`
            )
        )
        .option(`--${flag}-stdin`, 'Read the secret from stdin')
}

export async function requiredSecret(
    label: string,
    file: string | undefined,
    stdin: boolean | undefined
) {
    const { value } = await resolveOptionalSecret(
        label,
        undefined,
        stdin,
        file,
        undefined,
        undefined
    )
    if (value === undefined)
        throw new CliError(`Supply the ${label} from a file or stdin.`, 'invalid_input', 2)
    return value
}

export function parseBoolean(value: string) {
    if (value === 'true') return true
    if (value === 'false') return false
    throw new CliError('Expected true or false.', 'invalid_input', 2)
}

export function requireText(value: string | undefined, flag: string) {
    if (!value?.trim()) throw new CliError(`Supply ${flag}.`, 'invalid_input', 2)
    return value
}
