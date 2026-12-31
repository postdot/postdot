import type { PostdotClient, UserApiKeyCapability } from '@postdot/client'
import {
    agentAutonomyLevels,
    summarizeAutonomy,
    type AgentAutonomy,
    type AutonomySummary,
} from '@postdot/core/agent-autonomy'
import { InvalidArgumentError, Option, type Command } from 'commander'

import { resolveConnection } from './configuration'
import {
    CliError,
    connection,
    output,
    publicClient,
    resolveWebsiteOption,
    result,
    readIdentityImageFile,
    type Options,
} from './context'
import { commaSeparatedIds, nonnegativeInteger, readJsonObject } from './input'
import { resolveOptionalSecret } from './secret-input'

const allCapabilities = [
    'project:read',
    'project:manage',
    'project:permanently_delete',
    'publication:draft',
    'publication:manage',
    'publication:dispatch',
    'publication:record',
    'publication:delete',
    'publication:permanently_delete',
    'publication:remove_remote',
    'channel:manage',
    'channel:share',
    'media:manage',
    'analytics:refresh',
    'media:permanently_delete',
    'project:access_manage',
    'publication:approve',
    'webhook:manage',
    'workspace:manage',
    'api_key:manage',
    'instance:admin',
    'conversation:read',
    'conversation:write',
    'conversation:manage',
    'conversation:approve',
    'memory:read',
    'memory:write',
    'notifications:read',
    'notifications:write',
    'guidelines:read',
    'guidelines:write',
    'browser:read',
    'browser:write',
    'browser:manage',
    'browser:lend',
    'bot:read',
    'bot:write',
    'automation:read',
    'automation:write',
] as const satisfies readonly UserApiKeyCapability[]

const capabilitySet = new Set<string>(allCapabilities)

const autonomyWords = {
    read: 'read only',
    other: 'selected actions',
    drafts: 'drafts only',
    asks: 'prepares and asks',
    full: 'plans and publishes',
} as const satisfies Record<AutonomySummary['autonomy'], string>

/** What a key amounts to, in a few words. */
export function describeAutonomy(actionAccess: 'all' | readonly string[]): string {
    const { administration, autonomy } = summarizeAutonomy(actionAccess)
    return autonomyWords[autonomy] + (administration ? ', with administration' : '')
}

const autonomyOption = () =>
    new Option(
        '--autonomy <level>',
        'How far the key goes on its own: drafts (writes drafts), asks (also asks for approval, the default) or full (plans and publishes)'
    ).choices(agentAutonomyLevels)

function chosenRights(options: {
    readonly actions?: UserApiKeyCapability[]
    readonly allActions?: boolean
    readonly autonomy?: AgentAutonomy
    readonly administration?: boolean
}) {
    const ways = [options.actions, options.allActions, options.autonomy].filter(Boolean)
    if (ways.length > 1)
        throw new CliError('Use one of --autonomy, --actions or --all-actions.', 'invalid_input', 2)
    if (options.administration && options.autonomy === undefined)
        throw new CliError('Use --administration together with --autonomy.', 'invalid_input', 2)
    if (options.actions !== undefined) return { actionAccess: options.actions }
    if (options.allActions) return { actionAccess: null }
    if (options.autonomy === undefined) return {}
    return { autonomy: options.autonomy, administration: options.administration === true }
}

/** Keeps one TSV cell on one line, whatever a stored name or client contains. */
function sanitizeTsvCell(value: string): string {
    return value.replace(/[\t\r\n]+/gu, ' ')
}

function parseCapabilities(value: string): UserApiKeyCapability[] {
    const items = [...new Set(commaSeparatedIds(value))]
    for (const item of items) {
        if (!capabilitySet.has(item)) {
            throw new InvalidArgumentError(
                `Unknown capability "${item}". Valid capabilities: ${allCapabilities.join(', ')}`
            )
        }
    }
    return items as UserApiKeyCapability[]
}

export function registerAdminCommands(program: Command) {
    // --- Instance readiness and token-gated bootstrap ---
    const instance = program
        .command('instance')
        .description('Check setup readiness or bootstrap an installation.')

    instance
        .command('status')
        .description('Inspect public installation bootstrap readiness.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(publicClient(options).api.instance.status.get())
            output(
                body,
                `Setup available: ${body.setupAvailable} (mode: ${body.bootstrapMode}).`,
                options
            )
        })

    instance
        .command('bootstrap')
        .description('Claim an unclaimed installation and optionally issue an initial API key.')
        .requiredOption('--name <name>', 'Initial administrator display name')
        .requiredOption('--email <email>', 'Initial administrator email address')
        .option('--password <password>', 'Initial administrator password (avoid shared shells)')
        .option('--password-stdin', 'Read the initial administrator password from stdin')
        .option('--password-file <path>', 'Read the initial administrator password from a file')
        .option('--bootstrap-token <token>', 'One-time bootstrap token')
        .option('--bootstrap-token-stdin', 'Read the bootstrap token from stdin')
        .option('--bootstrap-token-file <path>', 'Read the bootstrap token from a file')
        .option('--issue-api-key', 'Mint an initial API key in the same bootstrap transaction')
        .option('--api-key-name <name>', 'Name for the minted API key')
        .option(
            '--projects <ids>',
            'Comma-separated project IDs for the minted key (default: all projects)',
            commaSeparatedIds
        )
        .option(
            '--actions <capabilities>',
            'Comma-separated capabilities for the minted key (default: all capabilities)',
            parseCapabilities
        )
        .option(
            '--expires-at <epochMs>',
            'Expiration epoch timestamp in milliseconds for the minted key',
            nonnegativeInteger
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    name: string
                    email: string
                    password?: string
                    passwordStdin?: boolean
                    passwordFile?: string
                    bootstrapToken?: string
                    bootstrapTokenStdin?: boolean
                    bootstrapTokenFile?: string
                    issueApiKey?: boolean
                    apiKeyName?: string
                    projects?: string[]
                    actions?: UserApiKeyCapability[]
                    expiresAt?: number
                }
            >()
            if (options.passwordStdin && options.bootstrapTokenStdin) {
                throw new CliError(
                    'Cannot read both password and bootstrap token from stdin; provide one via file or environment.',
                    'invalid_input',
                    2
                )
            }
            const bootstrapSecret = await resolveOptionalSecret(
                'bootstrap token',
                options.bootstrapToken,
                options.bootstrapTokenStdin,
                options.bootstrapTokenFile,
                process.env.POSTDOT_BOOTSTRAP_TOKEN,
                process.env.POSTDOT_BOOTSTRAP_TOKEN_FILE
            )
            const passwordSecret = await resolveOptionalSecret(
                'administrator password',
                options.password,
                options.passwordStdin,
                options.passwordFile,
                undefined,
                undefined
            )
            if (!passwordSecret.value) {
                throw new CliError(
                    'Provide an administrator password via --password-stdin, --password-file, or --password.',
                    'invalid_input',
                    2
                )
            }
            const headers = bootstrapSecret.value
                ? { 'x-postdot-bootstrap-token': bootstrapSecret.value }
                : undefined
            const includeKey =
                Boolean(options.issueApiKey) ||
                options.apiKeyName !== undefined ||
                options.projects !== undefined ||
                options.actions !== undefined ||
                options.expiresAt !== undefined
            const body = await result(
                publicClient(options).api.instance.bootstrap.post(
                    {
                        name: options.name,
                        email: options.email,
                        password: passwordSecret.value,
                        ...(includeKey
                            ? {
                                  apiKey: {
                                      ...(options.apiKeyName ? { name: options.apiKeyName } : {}),
                                      ...(options.projects ? { projectIds: options.projects } : {}),
                                      ...(options.actions ? { actionAccess: options.actions } : {}),
                                      ...(options.expiresAt !== undefined
                                          ? { expiresAt: options.expiresAt }
                                          : {}),
                                  },
                              }
                            : {}),
                    },
                    headers ? { headers } : undefined
                )
            )
            const human = body.apiKey
                ? `Bootstrapped ${body.user.email}. API key "${body.apiKey.key.name}" issued (shown once):\n\n${body.apiKey.token}`
                : `Bootstrapped ${body.user.email}.`
            output(body, human, options)
        })

    // --- Access summary, members, invitations ---
    const access = program
        .command('access')
        .description('Inspect and administer installation membership and invitations.')

    access
        .command('summary')
        .description('Check your installation membership and administrator status.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.access.get())
            output(
                body,
                `Installation ${body.instance.state}; role=${body.membership?.role ?? 'none'}; ` +
                    `admin=${body.isAdmin}.`,
                options
            )
        })

    const accessMembers = access.command('members').description('Manage installation members.')
    accessMembers
        .command('list')
        .description('List installation members.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.access.members.get())
            output(
                body,
                body.members
                    .map(
                        member =>
                            `${member.userId}\t${member.email ?? member.name ?? '-'}\t${member.role}\t${member.state}`
                    )
                    .join('\n') || 'No members.',
                options
            )
        })
    accessMembers
        .command('create')
        .description(
            'Provision an enabled user or agent account directly, optionally minting an initial API key.'
        )
        .requiredOption('--email <email>', 'Member or service account email address')
        .requiredOption('--name <name>', 'Display name')
        .addOption(new Option('--role <role>', 'Installation role').choices(['admin', 'member']))
        .option('--password <password>', 'Optional initial password')
        .option('--password-stdin', 'Read optional initial password from stdin')
        .option('--password-file <path>', 'Read optional initial password from a file')
        .option('--no-default-workspace', 'Do not attach the user to the default workspace')
        .option('--issue-api-key', 'Mint an initial API key for the created account')
        .option('--api-key-name <name>', 'Name for the minted API key')
        .option('--projects <ids>', 'Comma-separated project IDs for the key', commaSeparatedIds)
        .option(
            '--actions <capabilities>',
            'Comma-separated capabilities for the key',
            parseCapabilities
        )
        .option(
            '--expires-at <epochMs>',
            'Expiration timestamp in milliseconds',
            nonnegativeInteger
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    email: string
                    name: string
                    role?: 'admin' | 'member'
                    password?: string
                    passwordStdin?: boolean
                    passwordFile?: string
                    defaultWorkspace?: boolean
                    issueApiKey?: boolean
                    apiKeyName?: string
                    projects?: string[]
                    actions?: UserApiKeyCapability[]
                    expiresAt?: number
                }
            >()
            const passwordSecret = await resolveOptionalSecret(
                'member password',
                options.password,
                options.passwordStdin,
                options.passwordFile,
                undefined,
                undefined
            )
            const includeKey =
                Boolean(options.issueApiKey) ||
                options.apiKeyName !== undefined ||
                options.projects !== undefined ||
                options.actions !== undefined ||
                options.expiresAt !== undefined
            const body = await result(
                connection(options).api.access.members.post({
                    email: options.email,
                    name: options.name,
                    ...(options.role ? { role: options.role } : {}),
                    ...(passwordSecret.value ? { password: passwordSecret.value } : {}),
                    ...(options.defaultWorkspace === false ? { joinDefaultWorkspace: false } : {}),
                    ...(includeKey
                        ? {
                              apiKey: {
                                  ...(options.apiKeyName ? { name: options.apiKeyName } : {}),
                                  ...(options.projects ? { projectIds: options.projects } : {}),
                                  ...(options.actions ? { actionAccess: options.actions } : {}),
                                  ...(options.expiresAt !== undefined
                                      ? { expiresAt: options.expiresAt }
                                      : {}),
                              },
                          }
                        : {}),
                })
            )
            const human = body.apiKey
                ? `Created member ${body.membership.userId} (${body.membership.role}). API key "${body.apiKey.key.name}" issued (shown once):\n\n${body.apiKey.token}`
                : `Created member ${body.membership.userId} (${body.membership.role}).`
            output(body, human, options)
        })
    accessMembers
        .command('update')
        .description('Update an installation member role or enabled state.')
        .requiredOption('--user <id>', 'Target user identifier')
        .addOption(
            new Option('--role <role>', 'New installation role').choices(['admin', 'member'])
        )
        .addOption(
            new Option('--state <state>', 'New account state').choices(['enabled', 'disabled'])
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    user: string
                    role?: 'admin' | 'member'
                    state?: 'enabled' | 'disabled'
                }
            >()
            if (options.role === undefined && options.state === undefined) {
                throw new CliError('Provide --role and/or --state to update.', 'invalid_input', 2)
            }
            const body = await result(
                connection(options)
                    .api.access.members({ userId: options.user })
                    .patch({
                        ...(options.role ? { role: options.role } : {}),
                        ...(options.state ? { state: options.state } : {}),
                    })
            )
            output(
                body,
                `Updated member ${body.membership.userId}: role=${body.membership.role}, state=${body.membership.state}.`,
                options
            )
        })
    accessMembers
        .command('api-keys')
        .description('List API keys owned by an installation member.')
        .requiredOption('--user <id>', 'Target user identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { user: string }>()
            const body = await result(
                connection(options).api.access.members({ userId: options.user })['api-keys'].get()
            )
            output(
                body,
                body.keys.map(k => `${k.id}\t${k.name}\t${k.tokenPrefix}`).join('\n') ||
                    'No API keys.',
                options
            )
        })
    accessMembers
        .command('revoke-key')
        .description('Revoke an API key belonging to an installation member.')
        .requiredOption('--user <id>', 'Target user identifier')
        .requiredOption('--key <id>', 'API key identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { user: string; key: string }>()
            const body = await result(
                connection(options)
                    .api.access.members({ userId: options.user })
                    ['api-keys']({ keyId: options.key })
                    .delete()
            )
            output(body, `Revoked API key ${options.key}.`, options)
        })

    const accessInvitations = access
        .command('invitations')
        .description('Manage installation invitations.')
    accessInvitations
        .command('list')
        .description('List installation invitations.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.access.invitations.get())
            output(
                body,
                body.invitations
                    .map(inv => `${inv.id}\t${inv.targetEmail}\t${inv.state}`)
                    .join('\n') || 'No invitations.',
                options
            )
        })
    accessInvitations
        .command('create')
        .description('Create an installation invitation.')
        .requiredOption('--email <email>', 'Invited email address')
        .option(
            '--expires-at <epochMs>',
            'Expiration timestamp in milliseconds',
            nonnegativeInteger
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { email: string; expiresAt?: number }
            >()
            const body = await result(
                connection(options).api.access.invitations.post({
                    targetEmail: options.email,
                    ...(options.expiresAt !== undefined ? { expiresAt: options.expiresAt } : {}),
                })
            )
            output(
                body,
                `Created invitation ${body.invitation.id} for ${body.invitation.targetEmail}. Token:\n\n${body.token}`,
                options
            )
        })
    accessInvitations
        .command('revoke')
        .description('Revoke an installation invitation.')
        .requiredOption('--invitation <id>', 'Invitation identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { invitation: string }>()
            const settings = resolveConnection(options)
            if (!settings.token) {
                throw new CliError(
                    'No API key is available. Use auth login for a saved profile, or POSTDOT_API_KEY for automation.',
                    'authentication_required',
                    3
                )
            }
            let response: Response
            try {
                response = await fetch(
                    `${settings.origin}/api/access/invitations/${encodeURIComponent(options.invitation)}`,
                    {
                        method: 'DELETE',
                        headers: {
                            authorization: `Bearer ${settings.token}`,
                            accept: 'application/json',
                        },
                        redirect: 'error',
                        signal: AbortSignal.timeout(options.timeoutMs),
                    }
                )
            } catch {
                throw new CliError(
                    'No API response received. A submitted write may have succeeded; inspect its state before retrying.',
                    'transport_error'
                )
            }
            const body = (await response.json().catch(() => null)) as
                | { error?: { code?: string; message?: string } }
                | Record<string, unknown>
                | null
            if (!response.ok) {
                const err =
                    body && typeof body === 'object' && 'error' in body && body.error
                        ? (body.error as { code?: string; message?: string })
                        : undefined
                throw new CliError(
                    err?.message ?? `The server refused the request (HTTP ${response.status}).`,
                    err?.code ?? 'http_error',
                    response.status === 401 || response.status === 403 ? 3 : 1,
                    { status: response.status, ...(err === undefined ? {} : { server: err }) }
                )
            }
            output(body ?? { revoked: true }, `Revoked invitation ${options.invitation}.`, options)
        })

    // --- API keys ---
    const apiKeys = program
        .command('api-keys')
        .description('List, mint, update, and revoke your user-owned API keys.')

    apiKeys
        .command('list')
        .description('List your API keys.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api['api-keys'].get())
            output(
                body,
                body.keys
                    .map(
                        k =>
                            `${k.id}\t${sanitizeTsvCell(k.name)}\t${k.tokenPrefix}\t${k.projectAccess === 'all' ? 'all-projects' : k.projectAccess.join(',')}\t${sanitizeTsvCell(k.lastClient ?? '-')}\t${k.lastUsedAt === null ? 'never' : new Date(k.lastUsedAt).toISOString()}\t${describeAutonomy(k.actionAccess)}`
                    )
                    .join('\n') || 'No API keys.',
                options
            )
        })

    apiKeys
        .command('create')
        .description('Mint a new API key bounded by your current scope and capabilities.')
        .option('--name <name>', 'Key name')
        .option('--projects <ids>', 'Comma-separated project IDs', commaSeparatedIds)
        .option('--all-projects', 'Grant access across all accessible projects')
        .option('--actions <capabilities>', 'Comma-separated capabilities', parseCapabilities)
        .addOption(autonomyOption())
        .option(
            '--administration',
            'With --autonomy, also grant rights over people, API keys, workspaces, installation settings and deleting for good'
        )
        .option('--all-actions', 'Grant every action, administration included')
        .option(
            '--expires-at <epochMs>',
            'Expiration timestamp in milliseconds',
            nonnegativeInteger
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    name?: string
                    projects?: string[]
                    allProjects?: boolean
                    actions?: UserApiKeyCapability[]
                    allActions?: boolean
                    autonomy?: AgentAutonomy
                    administration?: boolean
                    expiresAt?: number
                }
            >()
            if (options.projects && options.allProjects) {
                throw new CliError(
                    'Use either --projects or --all-projects, not both.',
                    'invalid_input',
                    2
                )
            }
            const rights = chosenRights(options)
            const body = await result(
                connection(options).api['api-keys'].post({
                    ...(options.name ? { name: options.name } : {}),
                    projectIds: options.projects ?? null,
                    ...rights,
                    ...(options.expiresAt !== undefined ? { expiresAt: options.expiresAt } : {}),
                })
            )
            output(
                body,
                `Created API key "${body.key.name}" (${describeAutonomy(body.key.actionAccess)}). Copy it now; it will not be shown again:\n\n${body.token}`,
                options
            )
        })

    apiKeys
        .command('update')
        .description('Update API key name, expiry, project scope, or capability ceiling.')
        .requiredOption('--key-id <id>', 'API key identifier')
        .option('--name <name>', 'Updated key name')
        .option('--projects <ids>', 'Comma-separated project IDs', commaSeparatedIds)
        .option('--all-projects', 'Grant access across all accessible projects')
        .option('--actions <capabilities>', 'Comma-separated capabilities', parseCapabilities)
        .addOption(autonomyOption())
        .option(
            '--administration',
            'With --autonomy, also grant rights over people, API keys, workspaces, installation settings and deleting for good'
        )
        .option('--all-actions', 'Grant every action, administration included')
        .option(
            '--expires-at <epochMs>',
            'Expiration timestamp in milliseconds',
            nonnegativeInteger
        )
        .option('--no-expiry', 'Remove key expiration')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    keyId: string
                    name?: string
                    projects?: string[]
                    allProjects?: boolean
                    actions?: UserApiKeyCapability[]
                    allActions?: boolean
                    autonomy?: AgentAutonomy
                    administration?: boolean
                    expiresAt?: number
                    expiry?: boolean
                }
            >()
            if (options.projects && options.allProjects) {
                throw new CliError(
                    'Use either --projects or --all-projects, not both.',
                    'invalid_input',
                    2
                )
            }
            const rights = chosenRights(options)
            if (options.expiresAt !== undefined && options.expiry === false) {
                throw new CliError(
                    'Use either --expires-at or --no-expiry, not both.',
                    'invalid_input',
                    2
                )
            }
            type ApiKeyPatch = NonNullable<
                Parameters<ReturnType<PostdotClient['api']['api-keys']>['patch']>[0]
            >
            const patch: ApiKeyPatch = {
                ...(options.name !== undefined ? { name: options.name } : {}),
                ...(options.projects !== undefined
                    ? { projectIds: options.projects }
                    : options.allProjects
                      ? { projectIds: null }
                      : {}),
                ...rights,
                ...(options.expiresAt !== undefined
                    ? { expiresAt: options.expiresAt }
                    : options.expiry === false
                      ? { expiresAt: null }
                      : {}),
            }
            if (Object.keys(patch).length === 0) {
                throw new CliError('Specify at least one field to update.', 'invalid_input', 2)
            }
            const body = await result(
                connection(options).api['api-keys']({ keyId: options.keyId }).patch(patch)
            )
            output(
                body,
                `Updated API key ${body.key.id} (${describeAutonomy(body.key.actionAccess)}).`,
                options
            )
        })

    apiKeys
        .command('revoke')
        .description('Revoke one of your API keys.')
        .requiredOption('--key-id <id>', 'API key identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { keyId: string }>()
            const body = await result(
                connection(options).api['api-keys']({ keyId: options.keyId }).delete()
            )
            output(body, `Revoked API key ${options.keyId}.`, options)
        })

    // --- Workspaces & lifecycle & membership ---
    const workspaces = program
        .command('workspaces')
        .description('Create, inspect, and administer workspaces, teams, and lifecycle.')

    workspaces
        .command('list')
        .description('List accessible workspaces.')
        .option('--include-archived', 'Include archived workspaces')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { includeArchived?: boolean }>()
            const body = await result(
                connection(options).api.workspaces.get({
                    query: { includeArchived: options.includeArchived },
                })
            )
            output(
                body,
                body.workspaces.map(w => `${w.id}\t${w.name}`).join('\n') || 'No workspaces.',
                options
            )
        })

    workspaces
        .command('show')
        .description('Inspect workspace details, members, and teams.')
        .requiredOption('--workspace <id>', 'Workspace identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { workspace: string }>()
            const body = await result(
                connection(options).api.workspaces({ workspaceId: options.workspace }).get()
            )
            output(body, JSON.stringify(body, null, 2), options)
        })

    workspaces
        .command('create')
        .description('Create a new workspace.')
        .requiredOption('--name <name>', 'Workspace name')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { name: string }>()
            const body = await result(
                connection(options).api.workspaces.post({ name: options.name })
            )
            output(
                body,
                `Created workspace ${body.workspace.id} (${body.workspace.name}).`,
                options
            )
        })

    workspaces
        .command('impact')
        .description('Inspect combined workspace archive/deletion impact and fingerprint.')
        .requiredOption('--workspace <id>', 'Workspace identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { workspace: string }>()
            const body = await result(
                connection(options)
                    .api.workspaces({ workspaceId: options.workspace })
                    .lifecycle.get()
            )
            output(body, JSON.stringify(body, null, 2), options)
        })

    for (const action of ['archive', 'restore', 'delete'] as const) {
        const cmd = workspaces
            .command(action)
            .description(`${action[0]!.toUpperCase()}${action.slice(1)} a workspace.`)
            .requiredOption('--workspace <id>', 'Workspace identifier')
            .requiredOption(
                '--fingerprint <value>',
                'Lifecycle impact fingerprint from workspaces impact'
            )
            .option('--cancel-pending', 'Cancel pending scheduled work')
            .option('--acknowledge-uncertain', 'Acknowledge uncertain delivery outcomes')
            .option('--confirm-name <name>', 'Confirm workspace name when required')
            .option('--replacement-workspace <id>', 'Replacement default workspace identifier')
        cmd.action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    workspace: string
                    fingerprint: string
                    cancelPending?: boolean
                    acknowledgeUncertain?: boolean
                    confirmName?: string
                    replacementWorkspace?: string
                }
            >()
            const route = connection(options).api.workspaces({
                workspaceId: options.workspace,
            }).lifecycle
            const payload = {
                fingerprint: options.fingerprint,
                cancelPending: Boolean(options.cancelPending),
                acknowledgeUncertain: Boolean(options.acknowledgeUncertain),
                ...(options.confirmName ? { confirmName: options.confirmName } : {}),
                ...(options.replacementWorkspace
                    ? { replacementWorkspaceId: options.replacementWorkspace }
                    : {}),
            }
            const body =
                action === 'delete'
                    ? await result(route.delete(payload))
                    : action === 'archive'
                      ? await result(route.archive.post(payload))
                      : await result(route.restore.post(payload))
            output(body, JSON.stringify(body, null, 2), options)
        })
    }

    workspaces
        .command('rename')
        .description('Rename a workspace. Its identifier and links stay the same.')
        .requiredOption('--workspace <id>', 'Workspace identifier')
        .requiredOption('--name <name>', 'New workspace name')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { workspace: string; name: string }>()
            const body = await result(
                connection(options)
                    .api.workspaces({ workspaceId: options.workspace })
                    .name.put({ name: options.name })
            )
            output(
                body,
                `Renamed workspace ${body.workspace.id} to ${body.workspace.name}.`,
                options
            )
        })

    workspaces
        .command('set-website')
        .description(
            'Set or clear a workspace website URL and resolve its favicon when no custom image is set.'
        )
        .requiredOption('--workspace <id>', 'Workspace identifier')
        .option('--url <url>', 'Website HTTP(S) URL')
        .option('--clear', 'Clear the website URL')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { workspace: string; url?: string; clear?: boolean }
            >()
            const websiteUrl = resolveWebsiteOption(options)
            const body = await result(
                connection(options)
                    .api.workspaces({ workspaceId: options.workspace })
                    .website.put({ websiteUrl })
            )
            const human = websiteUrl
                ? `Workspace ${body.workspace.id} website: ${body.workspace.websiteUrl ?? websiteUrl}${body.warning ? ` (${body.warning})` : ''}.`
                : `Cleared website for workspace ${body.workspace.id}.`
            output(body, human, options)
        })

    workspaces
        .command('upload-image')
        .description('Upload a local image file as a workspace identity image.')
        .requiredOption('--workspace <id>', 'Workspace identifier')
        .requiredOption('--file <path>', 'Readable, nonempty local image file (maximum 2 MB)')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { workspace: string; file: string }>()
            const client = connection(options)
            const file = await readIdentityImageFile(options.file)
            const body = await result(
                client.api.workspaces({ workspaceId: options.workspace }).image.post(undefined, {
                    headers: { 'content-type': 'application/octet-stream' },
                    fetch: { body: file },
                })
            )
            output(
                body,
                `Uploaded image for workspace ${body.workspace.id}: ${body.workspace.imageUrl ?? ''}.`,
                options
            )
        })

    workspaces
        .command('import-image-url')
        .description('Set a workspace identity image from a remote HTTP(S) image URL.')
        .requiredOption('--workspace <id>', 'Workspace identifier')
        .requiredOption('--url <url>', 'Remote HTTP(S) image URL')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { workspace: string; url: string }>()
            const body = await result(
                connection(options)
                    .api.workspaces({ workspaceId: options.workspace })
                    .image.url.post({ url: options.url })
            )
            output(
                body,
                `Imported image for workspace ${body.workspace.id}: ${body.workspace.imageUrl ?? ''}.`,
                options
            )
        })

    workspaces
        .command('use-website-icon')
        .description('Resolve and use the workspace website favicon as its identity image.')
        .requiredOption('--workspace <id>', 'Workspace identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { workspace: string }>()
            const body = await result(
                connection(options)
                    .api.workspaces({ workspaceId: options.workspace })
                    .image.favicon.post()
            )
            output(
                body,
                `Updated workspace ${body.workspace.id} image from website icon: ${body.workspace.imageUrl ?? ''}.`,
                options
            )
        })

    workspaces
        .command('remove-image')
        .description('Remove a workspace identity image.')
        .requiredOption('--workspace <id>', 'Workspace identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { workspace: string }>()
            const body = await result(
                connection(options)
                    .api.workspaces({ workspaceId: options.workspace })
                    .image.delete()
            )
            output(body, `Removed image for workspace ${body.workspace.id}.`, options)
        })

    // --- Instance settings (email, recovery, provider applications) ---
    const settings = program
        .command('settings')
        .description(
            'Manage installation-level Studio error reporting, SMTP email, sign-in security, ' +
                'trash retention, media storage, Labs features, single sign-on, recovery, ' +
                'telemetry, and OAuth provider apps.'
        )

    const errorReporting = settings
        .command('error-reporting')
        .description('Inspect and configure optional Studio error reporting.')

    errorReporting
        .command('get')
        .description('Show the saved error reporting settings.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings['error-reporting'].get())
            output(body, JSON.stringify(body, null, 2), options)
        })

    errorReporting
        .command('save')
        .description('Replace the saved error reporting settings.')
        .requiredOption('--enabled <true|false>', 'Whether to send error reports')
        .option('--dsn <dsn>', 'Public tracker DSN. Omit to clear an unused DSN.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { enabled: string; dsn?: string }>()
            if (options.enabled !== 'true' && options.enabled !== 'false')
                throw new CliError('--enabled must be true or false.', 'invalid_input', 2)
            const body = await result(
                connection(options).api.settings['error-reporting'].put({
                    enabled: options.enabled === 'true',
                    dsn: options.dsn ?? null,
                })
            )
            output(body, 'Error reporting settings saved.', options)
        })

    const composerAssist = settings
        .command('composer-assist')
        .description('Inspect and configure composer writing help.')

    composerAssist
        .command('get')
        .description('Show the writing help switch and the per-action usage counters.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings['composer-assist'].get())
            output(body, JSON.stringify(body, null, 2), options)
        })

    composerAssist
        .command('save')
        .description('Turn composer writing help on or off for this installation.')
        .requiredOption('--enabled <true|false>', 'Whether the composer offers writing suggestions')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { enabled: string }>()
            if (options.enabled !== 'true' && options.enabled !== 'false')
                throw new CliError('--enabled must be true or false.', 'invalid_input', 2)
            const body = await result(
                connection(options).api.settings['composer-assist'].put({
                    enabled: options.enabled === 'true',
                })
            )
            output(body, 'Composer writing help settings saved.', options)
        })

    const email = settings
        .command('email')
        .description('Inspect and configure SMTP email settings.')
    email
        .command('get')
        .description('Inspect current SMTP configuration.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.email.get())
            output(body, JSON.stringify(body, null, 2), options)
        })
    email
        .command('save')
        .description('Update SMTP configuration from JSON input.')
        .requiredOption('--input <file|->', 'JSON object or stdin (-)')
        .option('--password-file <path>', 'Read SMTP password from a file and inject into payload')
        .option('--password-stdin', 'Read SMTP password from stdin and inject into payload')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { input: string; passwordFile?: string; passwordStdin?: boolean }
            >()
            if (options.input === '-' && options.passwordStdin) {
                throw new CliError(
                    'Cannot read both --input and --password-stdin from stdin.',
                    'invalid_input',
                    2
                )
            }
            const route = connection(options).api.settings.email
            const payload = await readJsonObject<Parameters<typeof route.put>[0]>(options.input)
            const pw = await resolveOptionalSecret(
                'SMTP password',
                undefined,
                options.passwordStdin,
                options.passwordFile,
                undefined,
                undefined
            )
            const body = await result(
                route.put(pw.value !== undefined ? { ...payload, password: pw.value } : payload)
            )
            output(body, 'Email settings saved.', options)
        })
    email
        .command('test')
        .description('Verify saved SMTP delivery settings.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.email.test.post())
            output(body, 'Test email dispatched.', options)
        })

    const security = settings
        .command('security')
        .description('Inspect and set the sign-in security policy.')
    security
        .command('get')
        .description('Show whether two-factor authentication is required for everyone.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.security.get())
            output(
                body,
                `Two-factor required for everyone: ${body.requireTwoFactor ? 'yes' : 'no'}`,
                options
            )
        })
    security
        .command('set')
        .description('Require two-factor authentication for everyone, or stop requiring it.')
        .option('--require-two-factor', 'Require two-factor for accounts with a password')
        .option('--no-require-two-factor', 'Keep two-factor optional')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { requireTwoFactor?: boolean }>()
            if (options.requireTwoFactor === undefined) {
                throw new CliError(
                    'Pass --require-two-factor or --no-require-two-factor.',
                    'invalid_input',
                    2
                )
            }
            const body = await result(
                connection(options).api.settings.security.put({
                    requireTwoFactor: options.requireTwoFactor,
                })
            )
            output(body, 'Sign-in security policy saved.', options)
        })

    const updates = settings
        .command('updates')
        .description('Inspect and set whether this server checks GitHub for a newer release.')
    updates
        .command('get')
        .description('Show whether this server checks for updates.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.updates.get())
            output(body, `Update notice: ${body.checkForUpdates ? 'on' : 'off'}`, options)
        })
    updates
        .command('latest')
        .description('Show the newest release this server checked for.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.updates.latest.get())
            output(
                body,
                body.latest === null
                    ? 'No release answer: the check is off, or GitHub could not be reached.'
                    : `Latest release: ${body.latest.version}`,
                options
            )
        })
    updates
        .command('set')
        .description('Turn the update notice on or off for the installation.')
        .option('--check-for-updates', 'Ask GitHub for the latest release every twelve hours')
        .option('--no-check-for-updates', 'Stop asking GitHub for the latest release')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { checkForUpdates?: boolean }>()
            if (options.checkForUpdates === undefined) {
                throw new CliError(
                    'Pass --check-for-updates or --no-check-for-updates.',
                    'invalid_input',
                    2
                )
            }
            const body = await result(
                connection(options).api.settings.updates.put({
                    checkForUpdates: options.checkForUpdates,
                })
            )
            output(body, 'Update notice setting saved.', options)
        })

    const usageTelemetry = settings
        .command('usage-telemetry')
        .description('Inspect and set the telemetry switch for this installation.')
    usageTelemetry
        .command('get')
        .description('Show the telemetry setting and the next pulse preview.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings['usage-telemetry'].get())
            output(body, JSON.stringify(body, null, 2), options)
        })
    usageTelemetry
        .command('save')
        .description('Turn telemetry on or off for this installation.')
        .requiredOption('--enabled <true|false>', 'Whether to send telemetry')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { enabled: string }>()
            if (options.enabled !== 'true' && options.enabled !== 'false')
                throw new CliError('--enabled must be true or false.', 'invalid_input', 2)
            const body = await result(
                connection(options).api.settings['usage-telemetry'].put({
                    enabled: options.enabled === 'true',
                })
            )
            output(body, 'Telemetry setting saved.', options)
        })

    const trash = settings
        .command('trash')
        .description('Inspect and set how long deleted posts stay in the trash.')
    trash
        .command('get')
        .description('Show how many days deleted posts stay in the trash.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.trash.get())
            output(
                body,
                `Deleted posts stay in the trash for ${body.postRetentionDays} days.`,
                options
            )
        })
    trash
        .command('set')
        .description('Set how many days deleted posts stay in the trash, for every project.')
        .requiredOption(
            '--post-retention-days <days>',
            'Days before a deleted post is deleted forever (1 to 3650)',
            nonnegativeInteger
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { postRetentionDays: number }>()
            const body = await result(
                connection(options).api.settings.trash.put({
                    postRetentionDays: options.postRetentionDays,
                })
            )
            output(
                body,
                `Deleted posts now stay in the trash for ${body.postRetentionDays} days.`,
                options
            )
        })

    const mediaSettings = settings
        .command('media')
        .description('Inspect and set the media budget and temporary video retention.')
    const describeMediaSettings = (body: {
        maxSourceBytes: number | null
        temporaryVideoRetentionDays: number
        drawDesigns: boolean
    }) =>
        `${body.maxSourceBytes === null ? 'No media budget' : `Media budget: ${body.maxSourceBytes} bytes`}. Temporary videos stay ${body.temporaryVideoRetentionDays} days after delivery. The server ${body.drawDesigns ? 'draws' : 'does not draw'} image designs.`
    mediaSettings
        .command('get')
        .description('Show the media budget and how long temporary videos stay after delivery.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.media.get())
            output(body, describeMediaSettings(body), options)
        })
    mediaSettings
        .command('set')
        .description(
            'Change the media budget or video retention; omitted options keep their current value.'
        )
        .option(
            '--max-source-bytes <bytes>',
            'Budget for original media across all projects, in bytes',
            nonnegativeInteger
        )
        .option('--no-budget', 'Remove the media budget')
        .option(
            '--video-retention-days <days>',
            'Days a temporary video stays after confirmed delivery (1 to 3650)',
            nonnegativeInteger
        )
        .option('--draw-designs', 'Draw image designs on the server, for agents and Assistant')
        .option('--no-draw-designs', 'Leave drawing to the image editor')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    drawDesigns?: boolean
                    maxSourceBytes?: number
                    budget: boolean
                    videoRetentionDays?: number
                }
            >()
            if (options.maxSourceBytes !== undefined && !options.budget)
                throw new CliError(
                    'Use either --max-source-bytes or --no-budget, not both.',
                    'invalid_input',
                    2
                )
            const route = connection(options).api.settings.media
            const current = await result(route.get())
            const body = await result(
                route.put({
                    maxSourceBytes: !options.budget
                        ? null
                        : (options.maxSourceBytes ?? current.maxSourceBytes),
                    temporaryVideoRetentionDays:
                        options.videoRetentionDays ?? current.temporaryVideoRetentionDays,
                    drawDesigns: options.drawDesigns ?? current.drawDesigns,
                })
            )
            output(body, describeMediaSettings(body), options)
        })

    const labsSettings = settings
        .command('labs')
        .description('Inspect and toggle experimental Labs features.')
    const describeLabsFeatures = (
        features: readonly {
            readonly id: string
            readonly name: string
            readonly enabled: boolean
        }[]
    ) =>
        features.length === 0
            ? 'No experimental features are available in this build.'
            : features
                  .map(
                      feature =>
                          `${feature.id}: ${feature.enabled ? 'on' : 'off'} (${feature.name})`
                  )
                  .join('\n')
    labsSettings
        .command('list')
        .alias('get')
        .description('List Labs switches and Assistant browser service readiness.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.labs.get())
            const readiness = body.browserReadiness
            const lines = [describeLabsFeatures(body.features)]
            if (readiness) {
                lines.push(`Assistant browser: ${readiness.label}`)
                if (readiness.lastError) lines.push(readiness.lastError.message)
                if (readiness.state !== 'connected') lines.push(`Setup: ${readiness.setupUrl}`)
            }
            output(body, lines.join('\n'), options)
        })
    labsSettings
        .command('enable <featureId>')
        .description('Turn an experimental Labs feature on for this installation.')
        .action(async (featureId: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.settings.labs.put({
                    features: [{ id: featureId, enabled: true }],
                })
            )
            output(body, `Labs feature ${featureId} is now on.`, options)
        })
    labsSettings
        .command('disable <featureId>')
        .description('Turn an experimental Labs feature off for this installation.')
        .action(async (featureId: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.settings.labs.put({
                    features: [{ id: featureId, enabled: false }],
                })
            )
            output(body, `Labs feature ${featureId} is now off.`, options)
        })

    const gifSettings = settings
        .command('gif')
        .description(
            'Inspect and configure the composer GIF picker: this installation own Klipy or GIPHY API key, its provider and switch.'
        )
    gifSettings
        .command('show')
        .alias('get')
        .description(
            'Show whether the GIF picker is on, which provider it searches with, and whether a key is stored.'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.gif.get())
            output(
                body,
                [
                    `GIF picker: ${body.enabled ? 'on' : 'off'}`,
                    `GIF provider: ${body.provider}`,
                    `API key: ${body.hasApiKey ? 'stored' : 'none'}`,
                    `Get a ${body.provider} key: ${body.attributionUrl}`,
                ].join('\n'),
                options
            )
        })
    gifSettings
        .command('enable')
        .description('Turn the GIF picker on. Needs a saved provider API key.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.gif.put({ enabled: true }))
            output(body, 'The GIF picker is on.', options)
        })
    gifSettings
        .command('disable')
        .description('Turn the GIF picker off and keep the stored key.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.gif.put({ enabled: false }))
            output(body, 'The GIF picker is off.', options)
        })
    gifSettings
        .command('key')
        .description(
            'Store your own GIF provider API key for this installation. Whoever registers the key accepts that provider terms.'
        )
        .addOption(
            new Option(
                '--provider <provider>',
                'Which service the key belongs to; the stored provider is kept when omitted'
            ).choices(['klipy', 'giphy'])
        )
        .option('--api-key-stdin', 'Read the provider API key from stdin')
        .option('--api-key-file <path>', 'Read the provider API key from a file')
        .option('--remove', 'Remove the stored key and turn the picker off')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    apiKeyFile?: string
                    apiKeyStdin?: boolean
                    provider?: 'klipy' | 'giphy'
                    remove?: boolean
                }
            >()
            const route = connection(options).api.settings.gif
            if (options.remove) {
                const body = await result(route.put({ enabled: false, apiKey: null }))
                output(body, 'The GIF provider key is removed and the GIF picker is off.', options)
                return
            }
            const secret = await resolveOptionalSecret(
                'GIF provider API key',
                undefined,
                options.apiKeyStdin,
                options.apiKeyFile,
                undefined,
                undefined
            )
            if (!secret.value) {
                throw new CliError(
                    'Provide the provider API key via --api-key-stdin or --api-key-file.',
                    'invalid_input',
                    2
                )
            }
            const current = await result(route.get())
            const body = await result(
                route.put({
                    enabled: current.enabled,
                    // Omitted means the key belongs to the provider already stored.
                    ...(options.provider === undefined ? {} : { provider: options.provider }),
                    apiKey: secret.value,
                })
            )
            output(
                body,
                body.hasApiKey ? `The ${body.provider} API key is stored.` : 'No key is stored.',
                options
            )
        })

    settings
        .command('browser-access [level]')
        .description(
            'Show or set who may open a project browser: editors (the default, admitting editors and owners) or owners.'
        )
        .action(async (level: string | undefined, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const route = connection(options).api.settings.labs
            if (level === undefined) {
                const body = await result(route.get())
                output(
                    { browserAccess: body.browserAccess },
                    `Project browser access: ${body.browserAccess.label}.`,
                    options
                )
                return
            }
            const normalized = level.trim().toLowerCase()
            const access =
                normalized === 'editors' || normalized === 'editors-and-owners'
                    ? ('editors' as const)
                    : normalized === 'owners' || normalized === 'owners-only'
                      ? ('owners' as const)
                      : null
            if (access === null) {
                throw new CliError(
                    'Choose editors or owners for Project browser access.',
                    'invalid_input',
                    2
                )
            }
            const body = await result(route.put({ features: [], browserAccess: access }))
            output(
                { browserAccess: body.browserAccess },
                `Project browser access: ${body.browserAccess.label}.`,
                options
            )
        })

    const singleSignOn = settings
        .command('single-sign-on')
        .description('Inspect and configure the identity provider (OIDC) used to sign in.')
    singleSignOn
        .command('get')
        .description('Show the identity provider settings and the callback URL to register.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings['single-sign-on'].get())
            output(
                body,
                [
                    `Enabled: ${body.enabled ? 'yes' : 'no'} (${body.source})`,
                    `Issuer: ${body.issuerUrl || '-'}`,
                    `Client ID: ${body.clientId || '-'}`,
                    `Client secret: ${body.hasClientSecret ? 'stored' : 'none'}`,
                    `Button label: ${body.buttonLabel || '-'}`,
                    `Automatic accounts: ${body.allowAutoCreate ? 'on' : 'off'}`,
                    `Callback URL: ${body.callbackUrl}`,
                ].join('\n'),
                options
            )
        })
    singleSignOn
        .command('set')
        .description(
            'Save identity provider settings; omitted options keep their current value. Takes effect at once.'
        )
        .option('--issuer <url>', 'Issuer URL of the provider')
        .option('--client-id <id>', 'Client ID registered in the provider')
        .option('--label <text>', 'Button label on the sign-in page, for example "Authentik"')
        .option('--client-secret-file <path>', 'Read the client secret from a file')
        .option('--client-secret-stdin', 'Read the client secret from stdin')
        .option('--remove-client-secret', 'Remove the stored client secret (public client)')
        .option('--auto-create', 'Create an account for provider users who have none')
        .option('--no-auto-create', 'Only let in people with an account or an invitation')
        .option('--enable', 'Offer the provider on the sign-in page')
        .option('--disable', 'Stop offering the provider')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    issuer?: string
                    clientId?: string
                    label?: string
                    clientSecretFile?: string
                    clientSecretStdin?: boolean
                    removeClientSecret?: boolean
                    autoCreate?: boolean
                    enable?: boolean
                    disable?: boolean
                }
            >()
            if (options.enable && options.disable) {
                throw new CliError('Pass --enable or --disable, not both.', 'invalid_input', 2)
            }
            const route = connection(options).api.settings['single-sign-on']
            const current = await result(route.get())
            const secret = await resolveOptionalSecret(
                'Client secret',
                undefined,
                options.clientSecretStdin,
                options.clientSecretFile,
                undefined,
                undefined
            )
            if (secret.value !== undefined && options.removeClientSecret) {
                throw new CliError(
                    'Pass a client secret or --remove-client-secret, not both.',
                    'invalid_input',
                    2
                )
            }
            const body = await result(
                route.put({
                    enabled: options.disable ? false : options.enable ? true : current.enabled,
                    issuerUrl: options.issuer ?? current.issuerUrl,
                    clientId: options.clientId ?? current.clientId,
                    buttonLabel: options.label ?? current.buttonLabel,
                    allowAutoCreate: options.autoCreate ?? current.allowAutoCreate,
                    ...(options.removeClientSecret
                        ? { clientSecret: null }
                        : secret.value === undefined
                          ? {}
                          : { clientSecret: secret.value }),
                })
            )
            output(
                body,
                `Identity provider settings saved. Callback URL: ${body.callbackUrl}`,
                options
            )
        })

    const assistant = settings
        .command('assistant')
        .description('Inspect and configure the Studio assistant: model provider and limits.')
    const providers = [
        'openai-compatible',
        'openai',
        'anthropic',
        'google',
        'openrouter',
        'opencode',
        'opencode-go',
        'mistral',
        'meta',
        'deepseek',
        'groq',
        'minimax',
        'moonshotai',
        'vercel-ai-gateway',
        'xai',
        'zai',
    ] as const
    type AssistantProvider = (typeof providers)[number]
    const parseProvider = (value: string): AssistantProvider => {
        if (!(providers as readonly string[]).includes(value))
            throw new CliError(
                `Provider must be one of ${providers.join(', ')}.`,
                'invalid_input',
                2
            )
        return value as AssistantProvider
    }
    const parseCount = (value: string): number => {
        const parsed = Number.parseInt(value, 10)
        if (!Number.isInteger(parsed) || parsed < 1)
            throw new CliError(`Expected a whole number, got ${value}.`, 'invalid_input', 2)
        return parsed
    }
    type AssistantOptions = Options & {
        defaultConnection?: string
        defaultModel?: string
        maxRunning?: number
        maxTurns?: number
        answerTimeout?: number
        retentionDays?: number
        enable?: boolean
        disable?: boolean
        memory?: 'on' | 'off'
        memoryEntriesAll?: number
        memoryEntriesProject?: number
        memoryCharactersAll?: number
        memoryCharactersProject?: number
    }
    const parseSwitch = (value: string): 'on' | 'off' => {
        if (value !== 'on' && value !== 'off')
            throw new CliError('Pass on or off.', 'invalid_input', 2)
        return value
    }
    const parseModelsJson = (raw: string): { id: string; note?: string; images?: boolean }[] => {
        let parsed: unknown
        try {
            parsed = JSON.parse(raw)
        } catch {
            throw new CliError('Pass a JSON array to --models.', 'invalid_input', 2)
        }
        if (!Array.isArray(parsed))
            throw new CliError('Pass a JSON array to --models.', 'invalid_input', 2)
        return parsed as { id: string; note?: string; images?: boolean }[]
    }
    const withAssistantOptions = (target: Command) =>
        target
            .option('--default-connection <id>', 'ID of the default provider connection')
            .option('--default-model <name>', 'Default model ID on the default provider connection')
            .option('--max-running <count>', 'Conversations answering at once', parseCount)
            .option('--max-turns <count>', 'Steps one answer may take', parseCount)
            .option('--answer-timeout <seconds>', 'Time limit of one model response', parseCount)
            .option('--retention-days <days>', 'Delete conversations unused this long', parseCount)
            .option('--enable', 'Offer the assistant in Studio')
            .option('--disable', 'Hide the assistant from Studio')
            .option('--memory <on|off>', 'Let members use Assistant memory', parseSwitch)
            .option(
                '--memory-entries-all <count>',
                'Entries per person for all projects (5-50)',
                parseCount
            )
            .option(
                '--memory-entries-project <count>',
                'Entries per person and project (5-50)',
                parseCount
            )
            .option(
                '--memory-characters-all <count>',
                'Characters per person for all projects (400-4000)',
                parseCount
            )
            .option(
                '--memory-characters-project <count>',
                'Characters per person and project (400-4000)',
                parseCount
            )
    async function assistantInput(options: AssistantOptions) {
        if (options.enable && options.disable)
            throw new CliError('Pass --enable or --disable, not both.', 'invalid_input', 2)
        const current = await result(connection(options).api.settings.assistant.get())
        const limits = {
            maxRunning: options.maxRunning ?? current.limits.maxRunning,
            maxTurns: options.maxTurns ?? current.limits.maxTurns,
            answerTimeoutSeconds: options.answerTimeout ?? current.limits.answerTimeoutSeconds,
            retentionDays: options.retentionDays ?? current.limits.retentionDays,
        }
        // Assistant memory for the installation (ADR-106 §8); omitted options keep their value.
        const memoryChanged =
            options.memory !== undefined ||
            options.memoryEntriesAll !== undefined ||
            options.memoryEntriesProject !== undefined ||
            options.memoryCharactersAll !== undefined ||
            options.memoryCharactersProject !== undefined
        const memory = memoryChanged
            ? {
                  memory: {
                      enabled:
                          options.memory === undefined
                              ? current.memory.enabled
                              : options.memory === 'on',
                      maxEntriesAllProjects:
                          options.memoryEntriesAll ?? current.memory.maxEntriesAllProjects,
                      maxEntriesPerProject:
                          options.memoryEntriesProject ?? current.memory.maxEntriesPerProject,
                      maxCharactersAllProjects:
                          options.memoryCharactersAll ?? current.memory.maxCharactersAllProjects,
                      maxCharactersPerProject:
                          options.memoryCharactersProject ?? current.memory.maxCharactersPerProject,
                  },
              }
            : {}
        return {
            enabled: options.disable ? false : options.enable ? true : current.enabled,
            defaultConnectionId: options.defaultConnection ?? current.defaultConnectionId,
            defaultModel: options.defaultModel ?? current.defaultModel,
            limits,
            ...memory,
        }
    }
    assistant
        .command('get')
        .description(
            'Show the assistant providers, default model and limits; API keys are never shown.'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.assistant.get())
            const connectionLines = (body.connections ?? []).flatMap(item => [
                `  [${item.id}] ${item.label || item.provider} (${item.provider}, ${item.enabled ? 'enabled' : 'disabled'}${item.id === body.defaultConnectionId ? ', default' : ''})`,
                ...(item.baseUrl ? [`    Server: ${item.baseUrl}`] : []),
                `    API key: ${item.hasApiKey ? 'stored' : 'none'}`,
                `    Conversations: ${item.conversationCount}`,
                ...item.models.map(
                    model =>
                        `    - ${model.id}${model.note ? ` (${model.note})` : ''}${model.images ? ' [images]' : ''}`
                ),
            ])
            output(
                body,
                [
                    `Enabled: ${body.enabled ? 'yes' : 'no'} (${body.source})`,
                    `Default model: ${body.defaultModel || body.model || '-'}${body.defaultConnectionId ? ` (${body.defaultConnectionId})` : ''}`,
                    ...(connectionLines.length > 0
                        ? ['Connections:', ...connectionLines]
                        : [
                              `Provider: ${body.provider}`,
                              ...(body.baseUrl ? [`Server: ${body.baseUrl}`] : []),
                              ...body.models.map(
                                  model =>
                                      `  ${model.id}${model.note ? ` (${model.note})` : ''}${model.images ? ' [images]' : ''}`
                              ),
                              `API key: ${body.hasApiKey ? 'stored' : 'none'}`,
                          ]),
                    `Conversations at once: ${body.limits.maxRunning}`,
                    `Steps per answer: ${body.limits.maxTurns}`,
                    `Answer time limit: ${body.limits.answerTimeoutSeconds} s`,
                    `Keep conversations: ${body.limits.retentionDays} days`,
                    `Memory: ${body.memory.enabled ? 'on' : 'off'} (${body.memory.entryCount} saved preferences; ${body.memory.maxEntriesAllProjects}/${body.memory.maxEntriesPerProject} entries, ${body.memory.maxCharactersAllProjects}/${body.memory.maxCharactersPerProject} characters for all projects/per project)`,
                ].join('\n'),
                options
            )
        })
    withAssistantOptions(
        assistant
            .command('set')
            .description(
                'Save assistant settings; omitted options keep their current value. Takes effect at once.'
            )
    ).action(async (_options, command: Command) => {
        const options = command.optsWithGlobals<AssistantOptions>()
        const body = await result(
            connection(options).api.settings.assistant.put(await assistantInput(options))
        )
        output(
            body,
            body.enabled
                ? `Assistant settings saved: ${body.defaultModel || body.model}.`
                : 'Assistant settings saved. The assistant is off.',
            options
        )
    })
    const assistantMemory = assistant
        .command('memory')
        .description('Count or erase members’ Assistant memory; administrators never see its text.')
    assistantMemory
        .command('counts')
        .description('Show how many preferences each member saved.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.assistant.memories.get())
            output(
                body,
                [
                    `Saved preferences: ${body.total}`,
                    ...body.members.map(member => `${member.userId}\t${member.count}`),
                ].join('\n'),
                options
            )
        })
    assistantMemory
        .command('erase')
        .description('Delete one member’s Assistant memory, or every member’s without --user.')
        .option('--user <id>', 'The member whose memory to delete')
        .requiredOption('--confirm', 'Confirm the deletion; it cannot be undone')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { user?: string }>()
            const body = await result(
                connection(options).api.settings.assistant.memories.delete(undefined, {
                    query: {
                        confirm: 'true',
                        ...(options.user === undefined ? {} : { userId: options.user }),
                    },
                })
            )
            output(body, `Deleted ${body.deleted} saved preferences.`, options)
        })

    const parseTokenCap = (value: string): number | 'none' => {
        if (value === 'none') return 'none'
        const parsed = nonnegativeInteger(value)
        if (parsed < 1)
            throw new InvalidArgumentError('Expected a token cap of at least 1, or none.')
        return parsed
    }
    const parseImageCap = (value: string): number | 'none' => {
        if (value === 'none') return 'none'
        const parsed = nonnegativeInteger(value)
        if (parsed < 1)
            throw new InvalidArgumentError(
                'Expected an image generation cap of at least 1, or none.'
            )
        return parsed
    }
    const parseBotsPerPerson = (value: string): number => {
        const parsed = nonnegativeInteger(value)
        if (parsed < 1 || parsed > 50)
            throw new InvalidArgumentError('Expected a number of bots from 1 to 50.')
        return parsed
    }
    const capText = (value: number | null) => (value === null ? 'unlimited' : `${value} tokens`)
    const imageCapText = (value: number | null) =>
        value === null ? 'unlimited' : `${value} images`
    const describeAssistantUsage = (body: {
        monthStart: number
        installation: {
            inputTokens: number
            outputTokens: number
            totalTokens: number
            events: number
        }
        perUser: readonly { userId: string; name?: string | null; totalTokens: number }[]
        budgets: {
            monthlyInstallationTokenCap: number | null
            monthlyUserTokenCap: number | null
            perRunTokenCap: number | null
            monthlyImageGenerationCap?: number | null
            automationsPaused: boolean
            /** Absent from a server older than this command. */
            botsPerPerson?: number
        }
        monthlyImageGenerationCount?: number
    }) =>
        [
            `Assistant usage since ${new Date(body.monthStart).toISOString().slice(0, 10)}: ${body.installation.totalTokens} tokens (${body.installation.inputTokens} in, ${body.installation.outputTokens} out, ${body.installation.events} events).`,
            `Monthly installation cap: ${capText(body.budgets.monthlyInstallationTokenCap)}`,
            `Monthly per-person cap: ${capText(body.budgets.monthlyUserTokenCap)}`,
            `Per-run cap: ${capText(body.budgets.perRunTokenCap)}`,
            ...(body.budgets.monthlyImageGenerationCap === undefined
                ? []
                : [
                      `Monthly image generation cap: ${imageCapText(body.budgets.monthlyImageGenerationCap)}`,
                  ]),
            ...(body.monthlyImageGenerationCount === undefined
                ? []
                : [`Image generations this month: ${body.monthlyImageGenerationCount}`]),
            `Automations: ${body.budgets.automationsPaused ? 'paused (kill switch on)' : 'active'}`,
            ...(body.budgets.botsPerPerson === undefined
                ? []
                : [`Bots per person: ${body.budgets.botsPerPerson}`]),
            ...body.perUser.map(
                user => `${user.name?.trim() || 'Former participant'}\t${user.totalTokens} tokens`
            ),
        ].join('\n')
    assistant
        .command('usage')
        .description(
            'Show this month’s assistant usage, image generations and budget caps (administrators only).'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.assistant.usage.get())
            output(body, describeAssistantUsage(body), options)
        })
    const assistantBudgets = assistant
        .command('budgets')
        .description('Set assistant budget caps and pause or resume automations.')
    assistantBudgets
        .command('set')
        .description(
            'Save budget caps or the automations kill switch; omitted flags keep their value. Pass none for a cap to make it unlimited.'
        )
        .requiredOption('--confirm', 'Confirm saving the budget caps')
        .option(
            '--monthly-installation-cap <tokens|none>',
            'Monthly installation token cap, or none for unlimited',
            parseTokenCap
        )
        .option(
            '--monthly-user-cap <tokens|none>',
            'Monthly per-person token cap, or none for unlimited',
            parseTokenCap
        )
        .option(
            '--per-run-cap <tokens|none>',
            'Per-run token cap, or none for unlimited',
            parseTokenCap
        )
        .option(
            '--monthly-image-cap <count|none>',
            'Monthly image generation cap, or none for unlimited',
            parseImageCap
        )
        .option(
            '--bots-per-person <count>',
            'The most bots one person may have, from 1 to 50',
            parseBotsPerPerson
        )
        .option('--pause-automations', 'Pause automations (kill switch on)')
        .option('--resume-automations', 'Resume automations (kill switch off)')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    monthlyInstallationCap?: number | 'none'
                    monthlyUserCap?: number | 'none'
                    perRunCap?: number | 'none'
                    monthlyImageCap?: number | 'none'
                    botsPerPerson?: number
                    pauseAutomations?: boolean
                    resumeAutomations?: boolean
                }
            >()
            if (options.pauseAutomations && options.resumeAutomations)
                throw new CliError(
                    'Pass --pause-automations or --resume-automations, not both.',
                    'invalid_input',
                    2
                )
            if (
                options.monthlyInstallationCap === undefined &&
                options.monthlyUserCap === undefined &&
                options.perRunCap === undefined &&
                options.monthlyImageCap === undefined &&
                options.botsPerPerson === undefined &&
                !options.pauseAutomations &&
                !options.resumeAutomations
            )
                throw new CliError(
                    'Pass a cap flag, --bots-per-person or --pause-automations/--resume-automations.',
                    'invalid_input',
                    2
                )
            const capValue = (value: number | 'none' | undefined) =>
                value === undefined ? undefined : value === 'none' ? null : value
            const body = await result(
                connection(options).api.settings.assistant.usage.budgets.put({
                    monthlyInstallationTokenCap: capValue(options.monthlyInstallationCap),
                    monthlyUserTokenCap: capValue(options.monthlyUserCap),
                    perRunTokenCap: capValue(options.perRunCap),
                    monthlyImageGenerationCap: capValue(options.monthlyImageCap),
                    botsPerPerson: options.botsPerPerson,
                    ...(options.pauseAutomations
                        ? { automationsPaused: true }
                        : options.resumeAutomations
                          ? { automationsPaused: false }
                          : {}),
                })
            )
            output(body, describeAssistantUsage(body), options)
        })
    assistant
        .command('models')
        .description('List the models Postdot knows for a provider, with their context window.')
        .requiredOption('--provider <name>', `One of ${providers.join(', ')}`, parseProvider)
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { provider: AssistantProvider }>()
            const body = await result(
                connection(options).api.settings.assistant.models.get({
                    query: { provider: options.provider },
                })
            )
            output(
                body,
                body.models.length === 0
                    ? 'No catalog for this provider: type the model name your server lists.'
                    : body.models
                          .map(model =>
                              [
                                  model.id,
                                  model.contextWindow,
                                  ...(model.reasoningLevels?.length
                                      ? [model.reasoningLevels.join(',')]
                                      : []),
                                  ...(model.free
                                      ? ['free']
                                      : model.price
                                        ? [`$${model.price.input}/$${model.price.output}`]
                                        : []),
                                  ...(model.trainsOnData ? ['may train on your data'] : []),
                                  ...(model.limitedRegions ? ['not in every country'] : []),
                              ].join('\t')
                          )
                          .join('\n'),
                options
            )
        })

    const connections = assistant
        .command('connections')
        .description('Manage assistant model provider connections.')
    type ConnectionCommandOptions = Options & {
        provider?: AssistantProvider
        label?: string
        serverUrl?: string
        model?: string
        models?: string
        defaultModel?: string
        contextWindow?: number
        defaultContextWindow?: boolean
        apiKeyFile?: string
        apiKeyStdin?: boolean
        removeApiKey?: boolean
        enable?: boolean
        disable?: boolean
    }
    connections
        .command('list')
        .description('List configured assistant provider connections; API keys are never shown.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.assistant.connections.get())
            output(
                body,
                body.connections.length === 0
                    ? 'No assistant provider connections configured.'
                    : body.connections
                          .map(item =>
                              [
                                  `${item.id}\t${item.label || item.provider}\t${item.provider}\t${item.enabled ? 'enabled' : 'disabled'}\t${item.models.length} models\tkey:${item.hasApiKey ? 'stored' : 'none'}\tconversations:${item.conversationCount}${item.id === body.defaultConnectionId ? `\tdefault:${body.defaultModel}` : ''}`,
                              ].join('')
                          )
                          .join('\n'),
                options
            )
        })
    connections
        .command('add')
        .description('Add a new assistant provider connection.')
        .requiredOption('--provider <name>', `One of ${providers.join(', ')}`, parseProvider)
        .option('--label <name>', 'Optional display label for this connection')
        .option(
            '--server-url <url>',
            'Address of an OpenAI-compatible server, ending in /v1, or the address in China of minimax, moonshotai or zai'
        )
        .option('--model <name>', 'Single model ID to enable when --models is not passed')
        .option(
            '--models <json>',
            'Enabled models as a JSON array of objects with id, optional note and optional images (true when an OpenAI-compatible model accepts images)'
        )
        .option('--default-model <name>', 'Make this model ID the installation default')
        .option('--context-window <tokens>', 'Context budget in tokens', parseCount)
        .option('--api-key-file <path>', 'Read the provider API key from a file')
        .option('--api-key-stdin', 'Read the provider API key from stdin')
        .option('--disable', 'Create this connection disabled')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<ConnectionCommandOptions>()
            const models =
                options.models !== undefined
                    ? parseModelsJson(options.models)
                    : options.model !== undefined
                      ? [{ id: options.model }]
                      : []
            if (models.length === 0 && !options.disable)
                throw new CliError('Pass --model or --models.', 'invalid_input', 2)
            const key = await resolveOptionalSecret(
                'API key',
                undefined,
                options.apiKeyStdin,
                options.apiKeyFile,
                undefined,
                undefined
            )
            const body = await result(
                connection(options).api.settings.assistant.connections.post({
                    provider: options.provider!,
                    ...(options.label === undefined ? {} : { label: options.label }),
                    ...(options.serverUrl === undefined ? {} : { baseUrl: options.serverUrl }),
                    enabled: !options.disable,
                    models,
                    ...(options.contextWindow === undefined
                        ? {}
                        : { contextWindow: options.contextWindow }),
                    ...(key.value === undefined ? {} : { apiKey: key.value }),
                    ...(options.defaultModel === undefined
                        ? {}
                        : { defaultModel: options.defaultModel }),
                })
            )
            output(
                body,
                `Added provider connection ${body.connection.id} (${body.connection.label || body.connection.provider}).`,
                options
            )
        })
    connections
        .command('update <id>')
        .description(
            'Update a provider connection; omitted options keep their current value. Key carries over only while provider and server origin stay unchanged.'
        )
        .option('--provider <name>', `One of ${providers.join(', ')}`, parseProvider)
        .option('--label <name>', 'Optional display label for this connection')
        .option(
            '--server-url <url>',
            'Address of an OpenAI-compatible server, ending in /v1, or the address in China of minimax, moonshotai or zai'
        )
        .option(
            '--models <json>',
            'Replace enabled models with a JSON array of objects with id, optional note and optional images (true when an OpenAI-compatible model accepts images)'
        )
        .option('--context-window <tokens>', 'Context budget in tokens', parseCount)
        .option('--default-context-window', 'Use the model’s own window (or 32,000)')
        .option('--api-key-file <path>', 'Read a new provider API key from a file')
        .option('--api-key-stdin', 'Read a new provider API key from stdin')
        .option('--remove-api-key', 'Remove the stored provider API key')
        .option('--enable', 'Enable this provider connection')
        .option('--disable', 'Disable this provider connection')
        .action(async (id: string, _options, command: Command) => {
            const options = command.optsWithGlobals<ConnectionCommandOptions>()
            if (options.enable && options.disable)
                throw new CliError('Pass --enable or --disable, not both.', 'invalid_input', 2)
            if (options.contextWindow !== undefined && options.defaultContextWindow)
                throw new CliError(
                    'Pass --context-window or --default-context-window, not both.',
                    'invalid_input',
                    2
                )
            const listed = await result(
                connection(options).api.settings.assistant.connections.get()
            )
            const current = listed.connections.find(item => item.id === id)
            if (!current) throw new CliError(`Provider connection ${id} not found.`, 'not_found', 1)
            const key = await resolveOptionalSecret(
                'API key',
                undefined,
                options.apiKeyStdin,
                options.apiKeyFile,
                undefined,
                undefined
            )
            if (key.value !== undefined && options.removeApiKey)
                throw new CliError(
                    'Pass an API key or --remove-api-key, not both.',
                    'invalid_input',
                    2
                )
            const body = await result(
                connection(options)
                    .api.settings.assistant.connections({ id })
                    .put({
                        provider: options.provider ?? current.provider,
                        label: options.label ?? current.label,
                        baseUrl:
                            options.serverUrl ??
                            ((options.provider ?? current.provider) === current.provider
                                ? current.baseUrl
                                : ''),
                        enabled: options.disable ? false : options.enable ? true : current.enabled,
                        models:
                            options.models === undefined
                                ? current.models
                                : parseModelsJson(options.models),
                        contextWindow: options.defaultContextWindow
                            ? null
                            : (options.contextWindow ?? current.contextWindow),
                        ...(options.removeApiKey
                            ? { apiKey: null }
                            : key.value === undefined
                              ? {}
                              : { apiKey: key.value }),
                    })
            )
            output(
                body,
                `Updated provider connection ${body.connection.id} (${body.connection.label || body.connection.provider}).`,
                options
            )
        })
    connections
        .command('test [id]')
        .description(
            'Check that a provider connection answers without saving. Pass an ID to test a saved connection.'
        )
        .option('--provider <name>', `One of ${providers.join(', ')}`, parseProvider)
        .option(
            '--server-url <url>',
            'Address of an OpenAI-compatible server, ending in /v1, or the address in China of minimax, moonshotai or zai'
        )
        .option('--model <name>', 'Model ID to test')
        .option('--context-window <tokens>', 'Context budget in tokens', parseCount)
        .option('--api-key-file <path>', 'Read the provider API key from a file')
        .option('--api-key-stdin', 'Read the provider API key from stdin')
        .option('--remove-api-key', 'Test without any stored API key')
        .action(async (id: string | undefined, _options, command: Command) => {
            const options = command.optsWithGlobals<ConnectionCommandOptions>()
            const key = await resolveOptionalSecret(
                'API key',
                undefined,
                options.apiKeyStdin,
                options.apiKeyFile,
                undefined,
                undefined
            )
            if (key.value !== undefined && options.removeApiKey)
                throw new CliError(
                    'Pass an API key or --remove-api-key, not both.',
                    'invalid_input',
                    2
                )
            let existing:
                | {
                      provider: AssistantProvider
                      baseUrl: string
                      models: { id: string }[]
                      contextWindow: number | null
                  }
                | undefined
            if (id !== undefined) {
                const listed = await result(
                    connection(options).api.settings.assistant.connections.get()
                )
                existing = listed.connections.find(item => item.id === id)
                if (!existing)
                    throw new CliError(`Provider connection ${id} not found.`, 'not_found', 1)
            }
            const provider = options.provider ?? existing?.provider
            const model = options.model ?? existing?.models[0]?.id
            if (!provider)
                throw new CliError('Pass --provider or a connection ID.', 'invalid_input', 2)
            if (!model) throw new CliError('Pass --model to test.', 'invalid_input', 2)
            const body = await result(
                connection(options).api.settings.assistant.connections.test.post({
                    ...(id === undefined ? {} : { connectionId: id }),
                    provider,
                    baseUrl:
                        options.serverUrl ??
                        (provider === existing?.provider ? existing.baseUrl : ''),
                    model,
                    ...(options.contextWindow === undefined
                        ? {}
                        : { contextWindow: options.contextWindow }),
                    ...(options.removeApiKey
                        ? { apiKey: null }
                        : key.value === undefined
                          ? {}
                          : { apiKey: key.value }),
                })
            )
            if (!body.ok)
                throw new CliError(
                    `The model did not answer: ${body.message}`,
                    'assistant_unreachable',
                    1
                )
            output(body, `The model ${body.model} answered in ${body.latencyMs} ms.`, options)
        })
    connections
        .command('remove <id>')
        .alias('delete')
        .description('Remove an assistant provider connection and its stored API key.')
        .action(async (id: string, _options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.settings.assistant.connections({ id }).delete()
            )
            output(
                body,
                body.affectedConversations > 0
                    ? `Removed provider connection ${body.deletedId}. ${body.affectedConversations} conversation(s) will ask to choose another model.`
                    : `Removed provider connection ${body.deletedId}.`,
                options
            )
        })

    const transcription = assistant
        .command('transcription')
        .description(
            'Inspect and configure dictation: the transcription model that turns recordings into text. Off by default.'
        )
    const transcriptionProviders = ['openai-compatible', 'openai', 'groq', 'mistral'] as const
    type TranscriptionProvider = (typeof transcriptionProviders)[number]
    type TranscriptionOptions = Options & {
        provider?: TranscriptionProvider
        serverUrl?: string
        model?: string
        maxSeconds?: number
        apiKeyFile?: string
        apiKeyStdin?: boolean
        removeApiKey?: boolean
        enable?: boolean
        disable?: boolean
    }
    const withTranscriptionOptions = (target: Command) =>
        target
            .option(
                '--provider <name>',
                `One of ${transcriptionProviders.join(', ')}`,
                (value: string): TranscriptionProvider => {
                    if (!(transcriptionProviders as readonly string[]).includes(value))
                        throw new CliError(
                            `Provider must be one of ${transcriptionProviders.join(', ')}.`,
                            'invalid_input',
                            2
                        )
                    return value as TranscriptionProvider
                }
            )
            .option(
                '--server-url <url>',
                'Address of an OpenAI-compatible transcription server, ending in /v1'
            )
            .option('--model <name>', 'Transcription model, for example whisper-1')
            .option('--max-seconds <seconds>', 'Longest recording, 10 to 600 seconds', parseCount)
            .option('--api-key-file <path>', 'Read the provider API key from a file')
            .option('--api-key-stdin', 'Read the provider API key from stdin')
            .option('--remove-api-key', 'Remove the stored provider API key')
            .option('--enable', 'Offer dictation in the assistant composer')
            .option('--disable', 'Hide dictation')
    async function transcriptionInput(options: TranscriptionOptions) {
        if (options.enable && options.disable)
            throw new CliError('Pass --enable or --disable, not both.', 'invalid_input', 2)
        const current = await result(connection(options).api.settings.assistant.transcription.get())
        const key = await resolveOptionalSecret(
            'API key',
            undefined,
            options.apiKeyStdin,
            options.apiKeyFile,
            undefined,
            undefined
        )
        if (key.value !== undefined && options.removeApiKey)
            throw new CliError('Pass an API key or --remove-api-key, not both.', 'invalid_input', 2)
        return {
            enabled: options.disable ? false : options.enable ? true : current.enabled,
            provider: options.provider ?? current.provider,
            baseUrl:
                options.serverUrl ??
                ((options.provider ?? current.provider) === current.provider
                    ? current.baseUrl
                    : ''),
            model: options.model ?? current.model,
            maxSeconds: options.maxSeconds ?? current.maxSeconds,
            ...(options.removeApiKey
                ? { apiKey: null }
                : key.value === undefined
                  ? {}
                  : { apiKey: key.value }),
        }
    }
    transcription
        .command('get')
        .description('Show the dictation settings; the API key is never shown.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.settings.assistant.transcription.get()
            )
            output(
                body,
                [
                    `Enabled: ${body.enabled ? 'yes' : 'no'} (${body.source})`,
                    `Provider: ${body.provider}`,
                    ...(body.baseUrl ? [`Server: ${body.baseUrl}`] : []),
                    `Model: ${body.model || '-'}`,
                    `API key: ${body.hasApiKey ? 'stored' : 'none'}`,
                    `Longest recording: ${body.maxSeconds} s`,
                ].join('\n'),
                options
            )
        })
    withTranscriptionOptions(
        transcription
            .command('set')
            .description(
                'Save dictation settings; omitted options keep their current value. Takes effect at once.'
            )
    ).action(async (_options, command: Command) => {
        const options = command.optsWithGlobals<TranscriptionOptions>()
        const body = await result(
            connection(options).api.settings.assistant.transcription.put(
                await transcriptionInput(options)
            )
        )
        output(
            body,
            body.enabled
                ? `Dictation settings saved: ${body.provider}, ${body.model}.`
                : 'Dictation settings saved. Dictation is off.',
            options
        )
    })
    withTranscriptionOptions(
        transcription
            .command('test')
            .description(
                'Send one second of silence to the transcription model with these settings; saves nothing.'
            )
    ).action(async (_options, command: Command) => {
        const options = command.optsWithGlobals<TranscriptionOptions>()
        const body = await result(
            connection(options).api.settings.assistant.transcription.test.post(
                await transcriptionInput(options)
            )
        )
        if (!body.ok)
            throw new CliError(
                `The transcription model did not answer: ${body.message}`,
                'transcription_unreachable',
                1
            )
        output(body, `The transcription model answered in ${body.latencyMs} ms.`, options)
    })
    withTranscriptionOptions(
        transcription
            .command('models')
            .description('List live models returned by the transcription provider; saves nothing.')
    ).action(async (_options, command: Command) => {
        const options = command.optsWithGlobals<TranscriptionOptions>()
        const input = await transcriptionInput(options)
        const body = await result(
            connection(options).api.settings.assistant.transcription.models.post({
                provider: input.provider,
                baseUrl: input.baseUrl,
                ...('apiKey' in input ? { apiKey: input.apiKey } : {}),
            })
        )
        if (!body.ok)
            throw new CliError(
                `Could not list transcription models: ${body.message}`,
                'transcription_unreachable',
                1
            )
        output(
            body,
            body.models.length === 0
                ? 'No models returned by this provider.'
                : body.models
                      .map(item => (item.recommended ? `${item.id}\trecommended` : item.id))
                      .join('\n'),
            options
        )
    })

    const webSearch = assistant
        .command('web-search')
        .description(
            'Inspect and configure web search for the assistant: TinyFish or a SearXNG server you run, and daily budgets. Needs the Labs feature assistant-web-search.'
        )
    const webSearchProviders = ['tinyfish', 'searxng'] as const
    type WebSearchProvider = (typeof webSearchProviders)[number]
    type WebSearchOptions = Options & {
        provider?: WebSearchProvider
        searxngUrl?: string
        apiKeyFile?: string
        apiKeyStdin?: boolean
        removeApiKey?: boolean
        searchesPerDay?: number
        pageReadsPerDay?: number
    }
    const withWebSearchOptions = (target: Command) =>
        target
            .option(
                '--provider <name>',
                `One of ${webSearchProviders.join(', ')}`,
                (value: string): WebSearchProvider => {
                    if (!(webSearchProviders as readonly string[]).includes(value))
                        throw new CliError(
                            `Provider must be one of ${webSearchProviders.join(', ')}.`,
                            'invalid_input',
                            2
                        )
                    return value as WebSearchProvider
                }
            )
            .option(
                '--searxng-url <url>',
                'Address of your SearXNG server, such as http://searxng:8080'
            )
            .option('--api-key-file <path>', 'Read the TinyFish API key from a file')
            .option('--api-key-stdin', 'Read the TinyFish API key from stdin')
            .option('--remove-api-key', 'Remove the stored TinyFish API key')
            .option(
                '--searches-per-day <n>',
                'Searches the assistant may send per UTC day',
                parseCount
            )
            .option(
                '--page-reads-per-day <n>',
                'Pages the assistant may read per UTC day',
                parseCount
            )
    async function webSearchInput(options: WebSearchOptions) {
        const current = await result(connection(options).api.settings.assistant['web-search'].get())
        const key = await resolveOptionalSecret(
            'API key',
            undefined,
            options.apiKeyStdin,
            options.apiKeyFile,
            undefined,
            undefined
        )
        if (key.value !== undefined && options.removeApiKey)
            throw new CliError('Pass an API key or --remove-api-key, not both.', 'invalid_input', 2)
        return {
            provider: options.provider ?? current.provider,
            searxngUrl: options.searxngUrl ?? current.searxngUrl,
            ...(options.searchesPerDay === undefined
                ? {}
                : { searchesPerDay: options.searchesPerDay }),
            ...(options.pageReadsPerDay === undefined
                ? {}
                : { pageReadsPerDay: options.pageReadsPerDay }),
            ...(options.removeApiKey
                ? { apiKey: null }
                : key.value === undefined
                  ? {}
                  : { apiKey: key.value }),
        }
    }
    webSearch
        .command('get')
        .description('Show the web search settings; the API key is never shown.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.settings.assistant['web-search'].get()
            )
            output(
                body,
                [
                    `Service: ${body.provider} (${body.source})`,
                    ...(body.searxngUrl ? [`SearXNG: ${body.searxngUrl}`] : []),
                    `TinyFish API key: ${body.hasApiKey ? 'stored' : 'none'}`,
                    `Daily budget: ${body.searchesPerDay} searches, ${body.pageReadsPerDay} page reads`,
                ].join('\n'),
                options
            )
        })
    withWebSearchOptions(
        webSearch
            .command('set')
            .description(
                'Save web search settings; omitted options keep their current value. Takes effect at once.'
            )
    ).action(async (_options, command: Command) => {
        const options = command.optsWithGlobals<WebSearchOptions>()
        const body = await result(
            connection(options).api.settings.assistant['web-search'].put(
                await webSearchInput(options)
            )
        )
        output(body, `Web search settings saved: ${body.provider}.`, options)
    })
    withWebSearchOptions(
        webSearch
            .command('test')
            .description('Send one fixed public query to the search service; saves nothing.')
    ).action(async (_options, command: Command) => {
        const options = command.optsWithGlobals<WebSearchOptions>()
        const body = await result(
            connection(options).api.settings.assistant['web-search'].test.post(
                await webSearchInput(options)
            )
        )
        if (!body.ok)
            throw new CliError(
                `The search service did not answer: ${body.message}`,
                'web_search_unreachable',
                1
            )
        output(
            body,
            `The search service answered in ${body.latencyMs} ms with ${body.results} result(s).`,
            options
        )
    })

    const recovery = settings
        .command('recovery')
        .description('Inspect and resume post-restore dispatch holds.')
    recovery
        .command('get')
        .description('Inspect current restore recovery hold state.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(connection(options).api.settings.recovery.get())
            output(body, JSON.stringify(body, null, 2), options)
        })
    recovery
        .command('resume')
        .description('Clear a post-restore hold and resume dispatch.')
        .requiredOption('--token <token>', 'Recovery hold token from settings recovery get')
        .requiredOption('--confirm', 'Explicitly confirm resuming scheduled dispatch')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { token: string }>()
            const body = await result(
                connection(options).api.settings.recovery.resume.post({
                    token: options.token,
                    confirm: true,
                })
            )
            output(body, 'Restore recovery hold cleared.', options)
        })

    const providerApps = settings
        .command('provider-applications')
        .description('Manage runtime OAuth provider application credentials.')
    providerApps
        .command('list')
        .description('List configured OAuth provider applications.')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const body = await result(
                connection(options).api.settings['provider-applications'].get()
            )
            output(body, JSON.stringify(body, null, 2), options)
        })
    providerApps
        .command('create')
        .description('Create an OAuth provider application configuration from JSON.')
        .requiredOption('--input <file|->', 'JSON object or stdin (-)')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { input: string }>()
            const route = connection(options).api.settings['provider-applications']
            const input = await readJsonObject<Parameters<typeof route.post>[0]>(options.input)
            const body = await result(route.post(input))
            output(body, `Created provider application ${body.application.id}.`, options)
        })
    providerApps
        .command('update')
        .description('Update an OAuth provider application configuration from JSON or options.')
        .requiredOption('--application <id>', 'Provider application identifier')
        .option('--input <file|->', 'JSON object or stdin (-)')
        .addOption(
            new Option(
                '--quote-posts <state>',
                'Native quote posts (X only; X grants them on some API plans only)'
            ).choices(['on', 'off'])
        )
        .addOption(
            new Option(
                '--metered-reads <state>',
                'Manual metered reads for an X application'
            ).choices(['on', 'off'])
        )
        .addOption(
            new Option(
                '--member-feed-read <state>',
                'Restricted member feed read grant for a LinkedIn application'
            ).choices(['on', 'off'])
        )
        .addOption(
            new Option(
                '--community-management <state>',
                'Community Management approval for a LinkedIn application'
            ).choices(['on', 'off'])
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    application: string
                    input?: string
                    quotePosts?: 'on' | 'off'
                    meteredReads?: 'on' | 'off'
                    communityManagement?: 'on' | 'off'
                    memberFeedRead?: 'on' | 'off'
                }
            >()
            if (
                options.input === undefined &&
                options.quotePosts === undefined &&
                options.meteredReads === undefined &&
                options.communityManagement === undefined &&
                options.memberFeedRead === undefined
            ) {
                throw new CliError(
                    'Pass --input or an application setting flag.',
                    'invalid_input',
                    2
                )
            }
            const route = connection(options).api.settings['provider-applications']({
                applicationId: options.application,
            })
            const input =
                options.input === undefined
                    ? {}
                    : await readJsonObject<Parameters<typeof route.patch>[0]>(options.input)
            const body = await result(
                route.patch({
                    ...input,
                    ...(options.quotePosts === undefined
                        ? {}
                        : { quotePostsEnabled: options.quotePosts === 'on' }),
                    ...(options.meteredReads === undefined
                        ? {}
                        : { meteredReadsEnabled: options.meteredReads === 'on' }),
                    ...(options.memberFeedRead === undefined
                        ? {}
                        : { memberFeedReadEnabled: options.memberFeedRead === 'on' }),
                    ...(options.communityManagement === undefined
                        ? {}
                        : { communityManagementEnabled: options.communityManagement === 'on' }),
                })
            )
            output(body, `Updated provider application ${body.application.id}.`, options)
        })
    providerApps
        .command('usage')
        .description('Show connected channel usage for an OAuth provider application.')
        .requiredOption('--application <id>', 'Provider application identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { application: string }>()
            const body = await result(
                connection(options)
                    .api.settings['provider-applications']({ applicationId: options.application })
                    .usage.get()
            )
            output(body, JSON.stringify(body, null, 2), options)
        })
}
