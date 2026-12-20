import { Option, type Command } from 'commander'

import { addSlotOptions, nonnegativeInteger, nonnegativeOrNone, type SlotOption } from './input'
import { commandAt, runOperation, requireConfirmation } from './operation-commands'

export function registerWorkspaceOperations(program: Command) {
    {
        const command = commandAt(
            program,
            'workspaces members update',
            'Update a workspace member role.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--member <value>', 'Member id')
        command.addOption(
            new Option('--role <value>', 'Role').choices(['admin', 'member']).makeOptionMandatory()
        )
        runOperation<{ workspace: string; member: string; role: 'admin' | 'member' }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .members({ memberId: options.member })
                    .patch({ role: options.role })
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces members remove',
            'Remove a member from a workspace.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--member <value>', 'Member id')
        runOperation<{ workspace: string; member: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .members({ memberId: options.member })
                    .delete()
        )
    }
    {
        const command = commandAt(program, 'workspaces teams create', 'Create a workspace group.')
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--name <value>', 'Name')
        runOperation<{ workspace: string; name: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .teams.post({ name: options.name })
        )
    }
    {
        const command = commandAt(program, 'workspaces teams rename', 'Rename a workspace group.')
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--team <value>', 'Team id')
        command.requiredOption('--name <value>', 'Name')
        runOperation<{ workspace: string; team: string; name: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .teams({ teamId: options.team })
                    .patch({ name: options.name })
        )
    }
    {
        const command = commandAt(program, 'workspaces teams delete', 'Delete a workspace group.')
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--team <value>', 'Team id')
        runOperation<{ workspace: string; team: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .teams({ teamId: options.team })
                    .delete()
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces teams members',
            'List members of a workspace group.'
        )
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--team <value>', 'Team id')
        runOperation<{ workspace: string; team: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .teams({ teamId: options.team })
                    .members.get()
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces teams add-member',
            'Add a member to a workspace group.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--team <value>', 'Team id')
        command.requiredOption('--user-id <value>', 'User id')
        runOperation<{ workspace: string; team: string; userId: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .teams({ teamId: options.team })
                    .members.post({ userId: options.userId })
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces teams remove-member',
            'Remove a member from a workspace group.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--team <value>', 'Team id')
        command.requiredOption('--user <value>', 'User id')
        runOperation<{ workspace: string; team: string; user: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .teams({ teamId: options.team })
                    .members({ userId: options.user })
                    .delete()
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces invitations list',
            'List pending workspace invitations.'
        )
        command.requiredOption('--workspace <value>', 'Workspace id')
        runOperation<{ workspace: string }>(command, 'instance', ({ client, options }) =>
            client.api.workspaces({ workspaceId: options.workspace }).invitations.get()
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces invitations create',
            'Invite a member to a workspace group.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--email <value>', 'Email')
        command.addOption(new Option('--role <value>', 'Role').choices(['admin', 'member']))
        command.option('--team-id <value>', 'Team id')
        command.option('--resend', 'Resend')
        runOperation<{
            workspace: string
            email: string
            role?: 'admin' | 'member'
            teamId?: string
            resend?: boolean
        }>(command, 'instance', ({ client, options }) =>
            client.api.workspaces({ workspaceId: options.workspace }).invitations.post({
                email: options.email,
                role: options.role,
                teamId: options.teamId,
                resend: options.resend,
            })
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces invitations cancel',
            'Cancel a workspace invitation.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--invitation <value>', 'Invitation id')
        runOperation<{ workspace: string; invitation: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .invitations({ invitationId: options.invitation })
                    .delete()
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces channels list',
            'List authorized workspace channels and visible project usage.'
        )
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.option('--include-archived', 'Include archived')
        runOperation<{ workspace: string; includeArchived?: boolean }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .channels.get({ query: { includeArchived: options.includeArchived } })
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces channels health',
            'Read every channel connection health in a workspace.'
        )
        command.requiredOption('--workspace <value>', 'Workspace id')
        runOperation<{ workspace: string }>(command, 'instance', ({ client, options }) =>
            client.api.workspaces({ workspaceId: options.workspace })['connection-health'].get()
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces channels attach',
            'Attach a workspace channel to an authorized project.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--project-id <value>', 'Project id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{
            workspace: string
            channel: string
            projectId: string
            expectedRevision: number
        }>(command, 'instance', ({ client, options }) =>
            client.api
                .workspaces({ workspaceId: options.workspace })
                .channels({ channelId: options.channel })
                .attachments.post({
                    projectId: options.projectId,
                    expectedRevision: options.expectedRevision,
                })
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces channels withdraw',
            'Withdraw a project from a workspace channel.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--channel <value>', 'Channel id')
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
        command.requiredOption('--project-id <value>', 'Project id')
        runOperation<{
            workspace: string
            channel: string
            expectedRevision: number
            lastAttachment?: 'archive'
            projectId: string
        }>(command, 'instance', ({ client, options }) =>
            client.api
                .workspaces({ workspaceId: options.workspace })
                .channels({ channelId: options.channel })
                .withdraw.post({
                    expectedRevision: options.expectedRevision,
                    lastAttachment: options.lastAttachment,
                    projectId: options.projectId,
                })
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces channels transfer',
            'Explicitly transfer or recover channel management.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--project-id <value>', 'Project id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{
            workspace: string
            channel: string
            projectId: string
            expectedRevision: number
        }>(command, 'instance', ({ client, options }) =>
            client.api
                .workspaces({ workspaceId: options.workspace })
                .channels({ channelId: options.channel })
                .management.post({
                    projectId: options.projectId,
                    expectedRevision: options.expectedRevision,
                })
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces channels cadence',
            'Read workspace channel cadence.'
        )
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--channel <value>', 'Channel id')
        runOperation<{ workspace: string; channel: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .channels({ channelId: options.channel })
                    .cadence.get()
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces channels set-cadence',
            'Configure workspace channel cadence.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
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
            workspace: string
            channel: string
            expectedRevision: number
            timeZone?: string
            dailyMax: number | 'none'
            weeklyMax: number | 'none'
            minimumIntervalMs: number | 'none'
            slot?: SlotOption[]
            clearSlots?: boolean
        }>(command, 'instance', ({ client, options }) =>
            client.api
                .workspaces({ workspaceId: options.workspace })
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
        const command = commandAt(
            program,
            'workspaces clients list',
            'List the clients of a workspace.'
        )
        command.requiredOption('--workspace <value>', 'Workspace id')
        runOperation<{ workspace: string }>(command, 'instance', ({ client, options }) =>
            client.api.workspaces({ workspaceId: options.workspace }).clients.get()
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces clients create',
            'Add a client to a workspace.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--name <value>', 'Name')
        command.option('--color <value>', 'Avatar hue, 0 to 359', nonnegativeInteger)
        runOperation<{ workspace: string; name: string; color?: number }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api.workspaces({ workspaceId: options.workspace }).clients.post({
                    name: options.name,
                    ...(options.color === undefined ? {} : { color: options.color }),
                })
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces clients rename',
            'Rename a workspace client or change its color.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--client <value>', 'Client id')
        command.option('--name <value>', 'Name')
        command.option('--color <value>', 'Avatar hue, 0 to 359, or none to clear')
        runOperation<{ workspace: string; client: string; name?: string; color?: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .clients({ clientId: options.client })
                    .patch({
                        ...(options.name === undefined ? {} : { name: options.name }),
                        ...(options.color === undefined
                            ? {}
                            : {
                                  color:
                                      options.color === 'none'
                                          ? null
                                          : nonnegativeInteger(options.color),
                              }),
                    })
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces clients delete',
            'Delete a workspace client. Its projects keep working with no client assigned.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--client <value>', 'Client id')
        runOperation<{ workspace: string; client: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .clients({ clientId: options.client })
                    .delete()
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces clients share-links list',
            'List the read-only share links of a workspace client.'
        )
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--client <value>', 'Client id')
        runOperation<{ workspace: string; client: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .clients({ clientId: options.client })
                    ['share-links'].get()
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces clients share-links create',
            'Share a client group calendar or branded report through a read-only public link. Requires a workspace owner or administrator role. The page never shows other clients or projects.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--client <value>', 'Client id')
        command.addOption(
            new Option('--kind <value>', 'calendar or report')
                .choices(['calendar', 'report'])
                .makeOptionMandatory()
        )
        command.requiredOption('--label <value>', 'Who the link is for, shown next to it in Studio')
        command.option(
            '--days <value>',
            'Days the link stays valid: 7, 30 or 90; omit for no expiry',
            nonnegativeInteger
        )
        command.option(
            '--period <value>',
            'Report period in days: 7, 30 or 90; required for a report',
            nonnegativeInteger
        )
        command.option('--include-drafts', 'Let undated drafts appear on a calendar page')
        runOperation<{
            workspace: string
            client: string
            kind: 'calendar' | 'report'
            label: string
            days?: number
            period?: number
            includeDrafts?: boolean
        }>(command, 'instance', ({ client, options }) =>
            client.api
                .workspaces({ workspaceId: options.workspace })
                .clients({ clientId: options.client })
                ['share-links'].post({
                    kind: options.kind,
                    label: options.label,
                    expiresInDays:
                        options.days === undefined ? null : (options.days as 7 | 30 | 90),
                    ...(options.period === undefined
                        ? {}
                        : { periodDays: options.period as 7 | 30 | 90 }),
                    ...(options.includeDrafts === true ? { includeDrafts: true } : {}),
                })
        )
    }
    {
        const command = commandAt(
            program,
            'workspaces clients share-links revoke',
            'Turn a client share link off so it stops opening the public page.'
        )
        requireConfirmation(command)
        command.requiredOption('--workspace <value>', 'Workspace id')
        command.requiredOption('--client <value>', 'Client id')
        command.requiredOption('--share-link <value>', 'Share link id')
        runOperation<{ workspace: string; client: string; shareLink: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .workspaces({ workspaceId: options.workspace })
                    .clients({ clientId: options.client })
                    ['share-links']({ shareLinkId: options.shareLink })
                    .delete()
        )
    }
}
