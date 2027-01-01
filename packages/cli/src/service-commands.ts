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
const githubSharing =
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
    return { api: client.api.projects({ projectId: project }).services }
}
function show(data: unknown, options: Args) {
    output(data, JSON.stringify(data, null, 2), options)
}
export function registerServiceCommands(program: Command) {
    const github = program
        .command('github')
        .description(
            'Read selected GitHub.com repositories in a project. GitHub Enterprise addresses are unsupported.'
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

    const drive = program
        .command('google-drive')
        .description('Read selected Google Drive files in a project.')
    drive
        .command('settings [clientId]')
        .description('Read settings or set the Google client ID and secret.')
        .option('--clear', 'Remove the application')
        .option('--secret-stdin', 'Read the Google client secret from a pipe')
        .action(async (clientId: string | undefined, _local, command: Command) => {
            const options = command.optsWithGlobals<Args & { secretStdin?: boolean }>()
            const api = connection(options).api.settings['google-drive']
            if (options.clear)
                return show(await result(api.put({ clientId: null, clientSecret: null })), options)
            if (!clientId) return show(await result(api.get()), options)
            if (options.secretStdin && process.stdin.isTTY)
                throw new CliError('Use a pipe for the client secret.', 'invalid_input', 2)
            const clientSecret = await readSecret(
                !!options.secretStdin,
                options.json,
                'Google client secret',
                '--secret-stdin'
            )
            show(await result(api.put({ clientId, clientSecret })), options)
        })
    const notion = program.command('notion').description('Read selected Notion pages in a project.')
    const slack = program.command('slack').description('Read channels shared with a Slack bot.')
    for (const provider of ['slack', 'github', 'notion', 'google-drive'] as const) {
        const group =
            provider === 'slack'
                ? slack
                : provider === 'github'
                  ? github
                  : provider === 'notion'
                    ? notion
                    : drive
        const sharing =
            provider === 'slack'
                ? 'Editors can share any channel the bot belongs to with every project member and bot. Use a dedicated app.'
                : provider === 'github'
                  ? githubSharing
                  : provider === 'google-drive'
                    ? 'Google allows changes to chosen files. Postdot only reads them. Every project member and bot can read the files you add.'
                    : 'Notion MCP may grant access to everything you see. Every project member and bot can read selected pages and child pages. Use a read-only internal integration for narrower access.'
        const project = (name: string) =>
            group.command(name).option('--project <id>', 'Project identifier')
        const human = (name: string) =>
            project(name).requiredOption(
                '--session-file <path>',
                'File containing your Postdot session cookie for this server'
            )
        project('list')
            .description('Show connections and sharing terms.')
            .action(async (_local, command: Command) => {
                const options = command.optsWithGlobals<Args>()
                const { client, projectId } = projectConnection(options)
                show(await result(client.api.projects({ projectId }).services.get()), options)
            })
        const connect = human('connect')
            .description(sharing)
            .option('--connection <id>', 'Reconnect in place and refresh the attached sources')
            .requiredOption('--share-with-project', sharing)
        if (provider !== 'google-drive')
            connect
                .option('--token-stdin', 'Read a service token from a pipe')
                .option('--token', 'Paste a service token at a hidden prompt')
        connect.action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<Args & { token?: boolean }>()
            const { api } = await session(options)
            const target = options.connection ? { connectionId: options.connection } : {}
            if (options.tokenStdin && process.stdin.isTTY)
                throw new CliError('Use --token for a hidden prompt.', 'invalid_input', 2)
            if (provider !== 'google-drive' && (options.tokenStdin || options.token)) {
                const token = await readSecret(!!options.tokenStdin, options.json)
                show(
                    await result(
                        api[provider].token.post({ shareWithProject: true, token, ...target })
                    ),
                    options
                )
                return
            }
            if (provider === 'slack')
                throw new CliError('Use --token or --token-stdin.', 'invalid_input', 2)
            if (provider !== 'github') {
                const start = await result(
                    api[provider].authorize.post({ shareWithProject: true, ...target })
                )
                output(
                    start,
                    `Open ${start.authorizationUrl} in the browser signed in with the same Postdot session.`,
                    options
                )
                return
            }
            const start = await result(
                api.github.device.post({ shareWithProject: true, ...target })
            )
            output(
                start,
                `Open ${start.verificationUri} and enter ${start.userCode}. Run github poll ${start.flowId} with the same project and session file.`,
                options
            )
        })
        project('remove <connectionId>')
            .description(
                'Erase the connection and its reading copies. Revoke the grant separately at the service.'
            )
            .action(async (connectionId: string, _local, command: Command) => {
                const options = command.optsWithGlobals<Args>()
                const { client, projectId } = projectConnection(options)
                show(
                    await result(
                        client.api
                            .projects({ projectId })
                            .services[provider]({ connectionId })
                            .delete()
                    ),
                    options
                )
            })

        if (provider === 'slack') {
            project('channels <connectionId>')
                .option('--cursor <cursor>')
                .action(async (connectionId: string, _local, command: Command) => {
                    const options = command.optsWithGlobals<Args & { cursor?: string }>()
                    const { client, projectId } = projectConnection(options)
                    show(
                        await result(
                            client.api
                                .projects({ projectId })
                                .services.slack({ connectionId })
                                .channels.get({
                                    query: options.cursor ? { cursor: options.cursor } : {},
                                })
                        ),
                        options
                    )
                })
            project('add <connectionId> <channelId>').action(
                async (connectionId: string, channelId: string, _local, command: Command) => {
                    const options = command.optsWithGlobals<Args>()
                    const { client, projectId } = projectConnection(options)
                    show(
                        await result(
                            client.api
                                .projects({ projectId })
                                .services.slack({ connectionId })
                                .sources.post({ channelId })
                        ),
                        options
                    )
                }
            )
            continue
        }
        if (provider === 'google-drive') {
            human('files <connectionId>')
                .description('Show file IDs from your last Google Picker visit.')
                .action(async (connectionId: string, _local, command: Command) => {
                    const options = command.optsWithGlobals<Args>()
                    const { api } = await session(options)
                    show(await result(api[provider]({ connectionId }).files.get()), options)
                })
            human('add <connectionId> <fileId>')
                .description('Share a selected file with the project.')
                .action(async (connectionId: string, fileId: string, _local, command: Command) => {
                    const options = command.optsWithGlobals<Args>()
                    const { api } = await session(options)
                    show(
                        await result(api[provider]({ connectionId }).sources.post({ fileId })),
                        options
                    )
                })
            continue
        }
        if (provider === 'notion') {
            human('pages <connectionId> <query>')
                .description('Find Notion pages by title.')
                .option('--cursor <cursor>', 'Continue an internal integration search')
                .action(async (connectionId: string, query: string, _local, command: Command) => {
                    const options = command.optsWithGlobals<Args & { cursor?: string }>()
                    const { api } = await session(options)
                    show(
                        await result(
                            api.notion({ connectionId }).pages.get({
                                query: {
                                    query,
                                    ...(options.cursor ? { cursor: options.cursor } : {}),
                                },
                            })
                        ),
                        options
                    )
                })
            human('add <connectionId> <pageId>')
                .description('Share a page and its child pages with the project.')
                .action(async (connectionId: string, pageId: string, _local, command: Command) => {
                    const options = command.optsWithGlobals<Args>()
                    const { api } = await session(options)
                    show(
                        await result(api.notion({ connectionId }).sources.post({ pageId })),
                        options
                    )
                })
            continue
        }
        human('poll <flowId>')
            .description('Check a device code or cancel it.')
            .option('--cancel', 'Cancel this request')
            .action(async (flowId: string, _local, command: Command) => {
                const options = command.optsWithGlobals<Args>()
                show(
                    await result(
                        (await session(options)).api.github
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
    }
}
