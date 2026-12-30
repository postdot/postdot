import { Option, type Command } from 'commander'

import { CliError } from './errors'
import {
    addSlotOptions,
    commaSeparatedIds,
    nonnegativeInteger,
    nonnegativeOrNone,
    positiveInteger,
    readJsonObject,
    textOrNone,
    type SlotOption,
} from './input'
import {
    commandAt,
    runOperation,
    useProject,
    requireConfirmation,
    requireText,
    requiredSecret,
    secretOptions,
} from './operation-commands'
import { resolveOptionalSecret } from './secret-input'

export function registerChannelOperations(program: Command) {
    {
        const command = useProject(
            commandAt(
                program,
                'channels connect-link',
                'Create a link that connects an account in any browser, without a Postdot session.'
            )
        )
        command.requiredOption('--channel <value>', 'Channel id')
        command.option(
            '--organization <id>',
            'LinkedIn organization to connect instead of the member account'
        )
        command.option('--handle <value>', 'Bluesky account handle')
        command.option('--instance-url <url>', 'Mastodon server address')
        command.option('--provider-application <value>', 'Saved provider application id')
        runOperation<{
            channel: string
            organization?: string
            handle?: string
            instanceUrl?: string
            providerApplication?: string
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                ['connection-links'].post({
                    ...(options.organization === undefined
                        ? {}
                        : {
                              destination: {
                                  type: 'organization' as const,
                                  id: options.organization,
                              },
                          }),
                    ...(options.handle === undefined ? {} : { handle: options.handle }),
                    ...(options.instanceUrl === undefined
                        ? {}
                        : { instanceUrl: options.instanceUrl }),
                    ...(options.providerApplication === undefined
                        ? {}
                        : { providerApplicationId: options.providerApplication }),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels connect-link-status',
                'Read whether a connection link was used.'
            )
        )
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--link <value>', 'Connection link id')
        runOperation<{ channel: string; link: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    ['connection-links']({ linkId: options.link })
                    .get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels composer-emoji',
                "List the custom emoji a channel's server accepts in post text."
            )
        )
        command.requiredOption('--channel <value>', 'Channel id')
        runOperation<{ channel: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .composer.emoji.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels composer-mentions',
                "Suggest accounts a mention can complete on a channel's server."
            )
        )
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--query <text>', 'Mention text (at least two characters)')
        command.option('--limit <value>', 'Maximum suggestions (1-20)', positiveInteger)
        runOperation<{ channel: string; query: string; limit?: number }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    .composer.mentions.get({
                        query: {
                            q: options.query,
                            ...(options.limit === undefined ? {} : { limit: options.limit }),
                        },
                    })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels assistant-instruction', 'Read the Assistant instruction.')
        )
        command.requiredOption('--channel <value>', 'Channel id')
        runOperation<{ channel: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                ['assistant-instruction'].get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels set-assistant-instruction',
                'Set the instruction the Assistant follows when a manual publication is due.'
            )
        )
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--instruction <text>', 'Instruction (use an empty string to clear)')
        command.option('--browser-session <name>', 'Named browser session', 'default')
        command.addOption(
            new Option(
                '--autonomy-mode <mode>',
                'confirm pauses before final submit; autonomous publishes without pausing'
            )
                .choices(['confirm', 'autonomous'])
                .default('confirm')
        )
        command.option(
            '--allowed-domain <domain>',
            'Allowed hostname for autonomous publishing (repeatable)',
            (value: string, previous: string[]) => [...previous, value],
            [] as string[]
        )
        runOperation<{
            channel: string
            instruction: string
            browserSession: string
            autonomyMode: 'confirm' | 'autonomous'
            allowedDomain: string[]
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                ['assistant-instruction'].put({
                    settings: options.instruction.trim()
                        ? {
                              instruction: options.instruction,
                              browserProfile: options.browserSession,
                              autonomyMode: options.autonomyMode,
                              ...(options.allowedDomain.length > 0
                                  ? { allowedDomains: options.allowedDomain }
                                  : {}),
                          }
                        : null,
                })
        )
    }
    {
        const command = commandAt(
            program,
            'channels presets',
            'List reusable built-in channel profile presets.'
        )

        runOperation(command, 'instance', ({ client }) =>
            client.api['channel-profile-presets'].get()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels cadence', 'Read optional channel cadence.')
        )
        command.requiredOption('--channel <value>', 'Channel id')
        runOperation<{ channel: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .cadence.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels best-time',
                'Read the best-time hint: the hours this channel own posts did best in.'
            )
        )
        command.requiredOption('--channel <value>', 'Channel id')
        runOperation<{ channel: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                ['best-time'].get()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels set-cadence', 'Configure optional channel cadence.')
        )
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        command.option('--time-zone <value>', 'Time zone')
        command.requiredOption(
            '--daily-max <value>',
            'Daily max (use none to clear)',
            nonnegativeOrNone
        )
        command.requiredOption(
            '--weekly-max <value>',
            'Weekly max (use none to clear)',
            nonnegativeOrNone
        )
        command.requiredOption(
            '--minimum-interval-ms <value>',
            'Minimum interval ms (use none to clear)',
            nonnegativeOrNone
        )
        addSlotOptions(command)
        runOperation<{
            channel: string
            expectedRevision: number
            timeZone?: string
            dailyMax: number | 'none'
            weeklyMax: number | 'none'
            minimumIntervalMs: number | 'none'
            slot?: SlotOption[]
            clearSlots?: boolean
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .cadence.put({
                    expectedRevision: options.expectedRevision,
                    timeZone: options.timeZone,
                    dailyMax: options.dailyMax === 'none' ? null : options.dailyMax,
                    weeklyMax: options.weeklyMax === 'none' ? null : options.weeklyMax,
                    minimumIntervalMs:
                        options.minimumIntervalMs === 'none' ? null : options.minimumIntervalMs,
                    ...(options.clearSlots
                        ? { slots: [] }
                        : options.slot !== undefined
                          ? { slots: options.slot }
                          : {}),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels find-slots',
                'Find the next free posting slots shared by channels.'
            )
        )
        command.requiredOption(
            '--channels <value>',
            'Comma-separated channel ids',
            commaSeparatedIds
        )
        command.option('--from <value>', 'ISO 8601 start time (defaults to now)')
        command.option('--count <value>', 'How many slots to return', positiveInteger)
        runOperation<{
            channels: string[]
            from?: string
            count?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).channels['find-slots'].post({
                channelIds: options.channels,
                from: options.from,
                count: options.count,
            })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels create', 'Create a channel in a project.')
        )
        command.requiredOption('--name <value>', 'Name')
        command.addOption(
            new Option(
                '--preset <value>',
                'Platform of the channel, such as mastodon, or manual-message (see channels presets)'
            ).conflicts('profileFile')
        )
        command.option(
            '--profile-file <path>',
            'JSON definition of a custom channel, such as a webhook (- for stdin)'
        )
        command.addOption(
            new Option(
                '--execution-mode <value>',
                'automatic, or manual to publish by hand with the platform profile'
            ).choices(['automatic', 'manual'])
        )
        runOperation<{
            name: string
            executionMode?: 'automatic' | 'manual'
            preset?: string
            profileFile?: string
        }>(command, 'project', async ({ client, projectId, options }) => {
            type NewChannel = Parameters<
                ReturnType<typeof client.api.projects>['channels']['post']
            >[0]
            // The server knows its platforms; a list kept here would miss the next one.
            const profile =
                options.profileFile === undefined
                    ? options.preset
                    : await readJsonObject(options.profileFile)
            return client.api.projects({ projectId }).channels.post({
                name: options.name,
                profile: profile as NonNullable<NewChannel>['profile'],
                executionMode: options.executionMode,
            })
        })
    }
    {
        const command = useProject(
            commandAt(program, 'channels rename', 'Rename a channel in a project.')
        )
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--name <value>', 'Name')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{ channel: string; name: string; expectedRevision: number }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    .patch({ name: options.name, expectedRevision: options.expectedRevision })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels delete', 'Delete an empty archived channel.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{ channel: string; expectedRevision: number }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    .delete({ expectedRevision: options.expectedRevision })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels archive', 'Archive a channel in a project.')
        )
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{ channel: string; expectedRevision: number }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    .archive.post({ expectedRevision: options.expectedRevision })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels restore', 'Restore an archived channel in a project.')
        )
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{ channel: string; expectedRevision: number }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    .restore.post({ expectedRevision: options.expectedRevision })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels occupancy',
                'List time taken on shared channels by other projects.'
            )
        )
        command.requiredOption('--from <value>', 'From', nonnegativeInteger)
        command.requiredOption('--to <value>', 'To', nonnegativeInteger)
        runOperation<{ from: number; to: number }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    ['channel-occupancy'].get({ query: { from: options.from, to: options.to } })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels sharing',
                'Read how a channel is shared with other projects.'
            )
        )
        command.requiredOption('--channel <value>', 'Channel id')
        runOperation<{ channel: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .sharing.get()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels attach', 'Let another project use a channel.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--target-project <value>', 'Project id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{ channel: string; targetProject: string; expectedRevision: number }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    .attachments.post({
                        projectId: options.targetProject,
                        expectedRevision: options.expectedRevision,
                    })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels withdraw', 'Withdraw a project from a channel.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--attached-project <value>', 'Attached project id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        command.addOption(
            new Option(
                '--last-attachment <action>',
                'Action for the final project attachment'
            ).choices(['archive'])
        )
        runOperation<{
            channel: string
            attachedProject: string
            expectedRevision: number
            lastAttachment?: 'archive'
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .attachments({ attachedProjectId: options.attachedProject })
                .withdraw.post({
                    expectedRevision: options.expectedRevision,
                    lastAttachment: options.lastAttachment,
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels transfer', 'Change the project that manages a channel.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--target-project <value>', 'Project id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{ channel: string; targetProject: string; expectedRevision: number }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    .management.post({
                        projectId: options.targetProject,
                        expectedRevision: options.expectedRevision,
                    })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels upgrade-profile',
                'Upgrade a channel to the current shipped profile preset, or give a channel published by hand a platform profile.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.addOption(
            new Option(
                '--preset <value>',
                'Platform profile preset for a channel published by hand with generic rules'
            ).choices([
                'linkedin',
                'bluesky',
                'mastodon',
                'discord',
                'telegram',
                'facebook',
                'instagram',
                'dailydev',
                'devto',
                'x',
                'youtube',
                'tiktok',
            ])
        )
        runOperation<{
            channel: string
            preset?:
                | 'linkedin'
                | 'bluesky'
                | 'mastodon'
                | 'discord'
                | 'telegram'
                | 'facebook'
                | 'instagram'
                | 'dailydev'
                | 'devto'
                | 'x'
                | 'youtube'
                | 'tiktok'
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .profile.upgrade.post(
                    options.preset === undefined ? undefined : { profile: options.preset }
                )
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels save-profile-draft',
                'Create or update a channel profile draft.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--profile-file <file>', 'Profile JSON file')
        command.option('--expected-revision <value>', 'Expected revision', nonnegativeInteger)
        runOperation<{ channel: string; profileFile: string; expectedRevision?: number }>(
            command,
            'project',
            async ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    ['profile-drafts'].post({
                        profile: await readJsonObject(options.profileFile),
                        expectedRevision: options.expectedRevision,
                    })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'channels preview-profile',
                'Preview the impact of activating a channel profile draft.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--profile-version <value>', 'Profile version id')
        runOperation<{ channel: string; profileVersion: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    ['profile-drafts']({ profileVersionId: options.profileVersion })
                    .preview.post(undefined)
        )
    }
    {
        const command = useProject(
            commandAt(program, 'channels activate-profile', 'Activate a channel profile draft.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--profile-version <value>', 'Profile version id')
        command.option('--expected-revision <value>', 'Expected revision', nonnegativeInteger)
        runOperation<{ channel: string; profileVersion: string; expectedRevision?: number }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    ['profile-drafts']({ profileVersionId: options.profileVersion })
                    .activate.post({ expectedRevision: options.expectedRevision })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-custom-http',
                'Create a custom HTTP publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--endpoint-url <value>', 'Endpoint url')
        command.addOption(
            new Option('--auth-kind <value>', 'Auth kind')
                .choices(['none', 'bearer', 'header', 'path'])
                .makeOptionMandatory()
        )
        command.option('--header-name <value>', 'Header name')
        command.option(
            '--external-account-name <value>',
            'External account name (use none to clear)',
            textOrNone
        )
        secretOptions(command, 'secret', 'secret')
        runOperation<{
            channel: string
            endpointUrl: string
            authKind: 'none' | 'bearer' | 'header' | 'path'
            headerName?: string
            externalAccountName?: string
            secretFile?: string
            secretStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher['custom-http'].connect.post({
                    endpointUrl: options.endpointUrl,
                    authentication:
                        options.authKind === 'header'
                            ? {
                                  kind: 'header',
                                  headerName: requireText(options.headerName, '--header-name'),
                              }
                            : { kind: options.authKind },
                    externalAccountName:
                        options.externalAccountName === undefined
                            ? undefined
                            : options.externalAccountName === 'none'
                              ? null
                              : options.externalAccountName,
                    secret: await requiredSecret('secret', options.secretFile, options.secretStdin),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-telegram',
                'Create a Telegram publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        secretOptions(command, 'bot-token', 'botToken')
        command.requiredOption('--chat-reference <value>', 'Chat reference')
        runOperation<{
            channel: string
            botTokenFile?: string
            botTokenStdin?: boolean
            chatReference: string
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.telegram.connect.post({
                    botToken: await requiredSecret(
                        'bot token',
                        options.botTokenFile,
                        options.botTokenStdin
                    ),
                    chatReference: options.chatReference,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers list-dailydev-squads',
                'List daily.dev squads available to an API token.'
            )
        )
        command.requiredOption('--channel <value>', 'Channel id')
        command.option('--cursor <value>', 'Pagination cursor')
        secretOptions(command, 'api-key', 'apiKey')
        runOperation<{
            channel: string
            cursor?: string
            apiKeyFile?: string
            apiKeyStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.dailydev.squads.post({
                    apiKey: await requiredSecret(
                        'api key',
                        options.apiKeyFile,
                        options.apiKeyStdin
                    ),
                    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-dailydev',
                'Create a daily.dev publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.option('--squad <id>', 'Optional daily.dev squad id')
        secretOptions(command, 'api-key', 'apiKey')
        runOperation<{
            channel: string
            squad?: string
            apiKeyFile?: string
            apiKeyStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.dailydev.connect.post({
                    apiKey: await requiredSecret(
                        'api key',
                        options.apiKeyFile,
                        options.apiKeyStdin
                    ),
                    ...(options.squad === undefined ? {} : { squadId: options.squad }),
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publishers connect-devto', 'Create a DEV.to publisher connection.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        secretOptions(command, 'api-key', 'apiKey')
        runOperation<{ channel: string; apiKeyFile?: string; apiKeyStdin?: boolean }>(
            command,
            'project',
            async ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .channels({ channelId: options.channel })
                    .publisher.devto.connect.post({
                        apiKey: await requiredSecret(
                            'api key',
                            options.apiKeyFile,
                            options.apiKeyStdin
                        ),
                    })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-discord',
                'Create a Discord publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        secretOptions(command, 'bot-token', 'botToken')
        command.requiredOption('--discord-channel <id>', 'Discord destination channel identifier')
        runOperation<{
            channel: string
            discordChannel: string
            botTokenFile?: string
            botTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.discord.connect.post({
                    botToken: await requiredSecret(
                        'bot token',
                        options.botTokenFile,
                        options.botTokenStdin
                    ),
                    channelId: options.discordChannel,
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publishers connect-ghost', 'Create a Ghost publisher connection.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--site-url <value>', 'Ghost site url')
        secretOptions(command, 'admin-api-key', 'adminApiKey')
        runOperation<{
            channel: string
            siteUrl: string
            adminApiKeyFile?: string
            adminApiKeyStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.ghost.connect.post({
                    siteUrl: options.siteUrl,
                    adminApiKey: await requiredSecret(
                        'admin API key',
                        options.adminApiKeyFile,
                        options.adminApiKeyStdin
                    ),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-hashnode',
                'Create a Hashnode publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--publication-host <value>', 'Hashnode publication host')
        secretOptions(command, 'access-token', 'accessToken')
        runOperation<{
            channel: string
            publicationHost: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.hashnode.connect.post({
                    publicationHost: options.publicationHost,
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-wordpress',
                'Create a WordPress publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--site-url <value>', 'WordPress site url')
        command.requiredOption('--username <value>', 'WordPress username')
        secretOptions(command, 'application-password', 'applicationPassword')
        runOperation<{
            channel: string
            siteUrl: string
            username: string
            applicationPasswordFile?: string
            applicationPasswordStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.wordpress.connect.post({
                    siteUrl: options.siteUrl,
                    username: options.username,
                    applicationPassword: await requiredSecret(
                        'application password',
                        options.applicationPasswordFile,
                        options.applicationPasswordStdin
                    ),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-misskey',
                'Create a Misskey publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--site-url <value>', 'Misskey site url')
        secretOptions(command, 'access-token', 'accessToken')
        runOperation<{
            channel: string
            siteUrl: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.misskey.connect.post({
                    siteUrl: options.siteUrl,
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publishers connect-reddit', 'Create a Reddit publisher connection.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--subreddit <name>', 'Reddit subreddit name')
        secretOptions(command, 'access-token', 'accessToken')
        runOperation<{
            channel: string
            subreddit: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.reddit.connect.post({
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                    subreddit: options.subreddit,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-pixelfed',
                'Create a Pixelfed publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--instance-url <value>', 'Pixelfed installation url')
        secretOptions(command, 'access-token', 'accessToken')
        runOperation<{
            channel: string
            instanceUrl: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.pixelfed.connect.post({
                    instanceUrl: options.instanceUrl,
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publishers connect-medium', 'Create a Medium publisher connection.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        secretOptions(command, 'access-token', 'accessToken')
        command.option('--publication-id <id>', 'Medium publication id')
        runOperation<{
            channel: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
            publicationId?: string
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.medium.connect.post({
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                    ...(options.publicationId === undefined
                        ? {}
                        : { publicationId: options.publicationId }),
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publishers connect-slack', 'Create a Slack publisher connection.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        secretOptions(command, 'bot-token', 'botToken')
        command.requiredOption('--slack-channel <id>', 'Slack destination channel identifier')
        runOperation<{
            channel: string
            slackChannel: string
            botTokenFile?: string
            botTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.slack.connect.post({
                    botToken: await requiredSecret(
                        'bot token',
                        options.botTokenFile,
                        options.botTokenStdin
                    ),
                    channelId: options.slackChannel,
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publishers connect-matrix', 'Create a Matrix publisher connection.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--homeserver-url <value>', 'Matrix homeserver url')
        command.requiredOption('--room-id <value>', 'Matrix room id')
        secretOptions(command, 'access-token', 'accessToken')
        runOperation<{
            channel: string
            homeserverUrl: string
            roomId: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.matrix.connect.post({
                    homeserverUrl: options.homeserverUrl,
                    roomId: options.roomId,
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-discourse',
                'Create a Discourse publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--site-url <value>', 'Discourse site url')
        command.requiredOption('--api-username <value>', 'Discourse API username')
        secretOptions(command, 'api-key', 'apiKey')
        command.option('--category-id <value>', 'Discourse category id', positiveInteger)
        runOperation<{
            channel: string
            siteUrl: string
            apiUsername: string
            apiKeyFile?: string
            apiKeyStdin?: boolean
            categoryId?: number
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.discourse.connect.post({
                    siteUrl: options.siteUrl,
                    apiUsername: options.apiUsername,
                    apiKey: await requiredSecret(
                        'API key',
                        options.apiKeyFile,
                        options.apiKeyStdin
                    ),
                    categoryId: options.categoryId,
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publishers connect-lemmy', 'Create a Lemmy publisher connection.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--instance-url <value>', 'Lemmy installation url')
        command.requiredOption('--community <value>', 'Lemmy community name')
        secretOptions(command, 'access-token', 'accessToken')
        runOperation<{
            channel: string
            instanceUrl: string
            community: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.lemmy.connect.post({
                    instanceUrl: options.instanceUrl,
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                    communityName: options.community,
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publishers connect-nostr', 'Create a Nostr publisher connection.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.option(
            '--relay <url>',
            'Relay address, such as wss://relay.damus.io (repeat for each relay)',
            (value: string, previous: string[]) => [...previous, value],
            [] as string[]
        )
        secretOptions(command, 'private-key', 'privateKey')
        runOperation<{
            channel: string
            relay: string[]
            privateKeyFile?: string
            privateKeyStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) => {
            if (options.relay.length === 0) {
                throw new CliError(
                    'Supply at least one --relay, such as wss://relay.damus.io.',
                    'invalid_input',
                    2
                )
            }
            return client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.nostr.connect.post({
                    privateKey: await requiredSecret(
                        'private key',
                        options.privateKeyFile,
                        options.privateKeyStdin
                    ),
                    relays: options.relay,
                })
        })
    }
    {
        const command = useProject(
            commandAt(program, 'publishers connect-tiktok', 'Create a TikTok publisher connection.')
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        secretOptions(command, 'access-token', 'accessToken')
        secretOptions(command, 'refresh-token', 'refreshToken')
        command.option('--client-key <value>', 'TikTok client key')
        secretOptions(command, 'client-secret', 'clientSecret')
        runOperation<{
            channel: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
            refreshTokenFile?: string
            refreshTokenStdin?: boolean
            clientKey?: string
            clientSecretFile?: string
            clientSecretStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) => {
            const refresh = await resolveOptionalSecret(
                'refresh token',
                undefined,
                options.refreshTokenStdin,
                options.refreshTokenFile,
                undefined,
                undefined
            )
            const clientSecret = await resolveOptionalSecret(
                'client secret',
                undefined,
                options.clientSecretStdin,
                options.clientSecretFile,
                undefined,
                undefined
            )
            return client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.tiktok.connect.post({
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                    ...(refresh.value === undefined ? {} : { refreshToken: refresh.value }),
                    ...(options.clientKey === undefined ? {} : { clientKey: options.clientKey }),
                    ...(clientSecret.value === undefined
                        ? {}
                        : { clientSecret: clientSecret.value }),
                })
        })
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-pinterest',
                'Create a Pinterest publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--board-id <value>', 'Pinterest board id')
        secretOptions(command, 'access-token', 'accessToken')
        runOperation<{
            channel: string
            boardId: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.pinterest.connect.post({
                    boardId: options.boardId,
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-micropub',
                'Create a Micropub publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--endpoint-url <value>', 'Micropub endpoint url')
        secretOptions(command, 'access-token', 'accessToken')
        runOperation<{
            channel: string
            endpointUrl: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.micropub.connect.post({
                    endpointUrl: options.endpointUrl,
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers connect-threads',
                'Create a Threads publisher connection.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        secretOptions(command, 'access-token', 'accessToken')
        runOperation<{
            channel: string
            accessTokenFile?: string
            accessTokenStdin?: boolean
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.threads.connect.post({
                    accessToken: await requiredSecret(
                        'access token',
                        options.accessTokenFile,
                        options.accessTokenStdin
                    ),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publishers disconnect',
                'Disconnect the publisher from a project channel.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--channel <value>', 'Channel id')
        runOperation<{ channel: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                .publisher.delete()
        )
    }
}
