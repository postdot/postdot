import { createPostdotClient } from '@postdot/client'
import type { Command } from 'commander'

import { resolveConnection } from './configuration'
import {
    CliError,
    connection,
    output,
    positiveInteger,
    projectConnection,
    result,
    type Options,
} from './context'
import { readSecret, resolveOptionalSecret } from './secret-input'

type Args = Options & {
    sessionFile: string
    connection?: string
    shareWithProject?: boolean
    tokenStdin?: boolean
    page?: number
    cancel?: boolean
    clear?: boolean
}
const sharing =
    'Every project member and bot can read added repositories. Choose only the repositories to share. Grant read access to Contents and Issues only. Token permissions cannot always be verified.'

async function session(options: Args) {
    const { origin, project } = resolveConnection(options)
    if (!project) throw new CliError('Choose a project.', 'project_required', 2)
    const { value } = await resolveOptionalSecret(
        'session cookie',
        undefined,
        false,
        options.sessionFile,
        undefined,
        undefined
    )
    if (!value || /[\r\n]/.test(value))
        throw new CliError('A session cookie is required.', 'authentication_required', 3)
    const client = createPostdotClient(origin, {
        cookie: value,
        headers: { origin },
        parseDate: false,
        fetcher: (input, init) =>
            fetch(input, {
                ...init,
                redirect: 'error',
                signal: AbortSignal.timeout(options.timeoutMs),
            }),
    })
    return { api: client.api.projects({ projectId: project }).services.github }
}
function show(data: unknown, options: Args) {
    output(data, JSON.stringify(data, null, 2), options)
}
export function registerGitHubCommands(program: Command) {
    const github = program
        .command('github')
        .description(
            'Read selected GitHub.com repositories in a project. GitHub Enterprise addresses are unsupported.'
        )
    const project = (name: string) =>
        github.command(name).option('--project <id>', 'Project identifier')
    const human = (name: string) =>
        project(name).requiredOption(
            '--session-file <path>',
            'File containing your Postdot session cookie for this server'
        )
    github
        .command('settings [clientId]')
        .description('Read or set the public GitHub App client ID.')
        .option('--clear', 'Disable new device connections')
        .action(async (clientId: string | undefined, _local, command: Command) => {
            const options = command.optsWithGlobals<Args>()
            const api = connection(options).api.settings.github
            show(
                clientId === undefined && !options.clear
                    ? await result(api.get())
                    : await result(
                          api.put({ clientId: options.clear ? null : (clientId ?? null) })
                      ),
                options
            )
        })
    project('list')
        .description('Show connections and sharing terms.')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<Args>()
            const { client, projectId } = projectConnection(options)
            show(await result(client.api.projects({ projectId }).services.github.get()), options)
        })
    human('connect')
        .description(sharing)
        .option('--connection <id>', 'Reconnect in place and refresh the attached repositories')
        .requiredOption('--share-with-project', sharing)
        .option(
            '--token-stdin',
            'Read a fine-grained token from a pipe instead of requesting a device code'
        )
        .option('--token', 'Paste a fine-grained token at a hidden prompt')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<Args & { token?: boolean }>()
            const { api } = await session(options)
            const target = options.connection ? { connectionId: options.connection } : {}
            if (options.tokenStdin && process.stdin.isTTY)
                throw new CliError('Use --token for a hidden prompt.', 'invalid_input', 2)
            if (options.tokenStdin || options.token) {
                const token = await readSecret(!!options.tokenStdin, options.json)
                show(
                    await result(api.token.post({ shareWithProject: true, token, ...target })),
                    options
                )
                return
            }
            const start = await result(api.device.post({ shareWithProject: true, ...target }))
            output(
                start,
                `Open ${start.verificationUri} and enter ${start.userCode}. Run github poll ${start.flowId} with the same project and session file.`,
                options
            )
        })
    human('poll <flowId>')
        .description('Check a device code or cancel it.')
        .option('--cancel', 'Cancel this request')
        .action(async (flowId: string, _local, command: Command) => {
            const options = command.optsWithGlobals<Args>()
            show(
                await result(
                    (await session(options)).api
                        .device({ flowId })
                        .post({ cancel: !!options.cancel })
                ),
                options
            )
        })
    project('repositories <connectionId>')
        .description('List accessible repositories.')
        .option('--page <number>', 'Page number', positiveInteger, 1)
        .action(async (connectionId: string, _local, command: Command) => {
            const options = command.optsWithGlobals<Args>()
            const { client, projectId } = projectConnection(options)
            show(
                await result(
                    client.api
                        .projects({ projectId })
                        .services.github({ connectionId })
                        .repositories.get({ query: { page: options.page ?? 1 } })
                ),
                options
            )
        })
    project('add <connectionId> <repository>')
        .description('Share owner/repository with the entire project.')
        .action(async (connectionId: string, repository: string, _local, command: Command) => {
            const options = command.optsWithGlobals<Args>()
            const { client, projectId } = projectConnection(options)
            show(
                await result(
                    client.api
                        .projects({ projectId })
                        .services.github({ connectionId })
                        .sources.post({ repository })
                ),
                options
            )
        })
    project('remove <connectionId>')
        .description(
            'Erase the connection and its reading copies. Revoke the grant separately on GitHub.'
        )
        .action(async (connectionId: string, _local, command: Command) => {
            const options = command.optsWithGlobals<Args>()
            const { client, projectId } = projectConnection(options)
            show(
                await result(
                    client.api.projects({ projectId }).services.github({ connectionId }).delete()
                ),
                options
            )
        })
}
