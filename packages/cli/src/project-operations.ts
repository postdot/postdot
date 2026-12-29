import { Option, type Command } from 'commander'

import {
    actedBy,
    CliError,
    output,
    positiveInteger,
    projectConnection,
    result,
    type Options,
} from './context'
import { nonnegativeInteger, textOrNone } from './input'
import {
    commandAt,
    parseBoolean,
    runOperation,
    useProject,
    requireConfirmation,
} from './operation-commands'

export function registerProjectOperations(program: Command) {
    {
        const command = commandAt(program, 'instance recovery-status', 'getRecoveryStatus.')

        runOperation(command, 'public', ({ client }) => client.api.recovery.status.get())
    }
    {
        const command = commandAt(
            program,
            'instance version',
            'Identify the packaged application release.'
        )

        runOperation(command, 'public', ({ client }) => client.api.version.get())
    }
    {
        const command = commandAt(program, 'instance health', 'Check API liveness.')

        runOperation(command, 'public', ({ client }) => client.health.get())
    }
    {
        const command = commandAt(program, 'instance readiness', 'Check runtime readiness.')

        runOperation(command, 'public', ({ client }) => client.ready.get())
    }
    {
        const command = commandAt(
            program,
            'instance retirements',
            'List manageable archived resources and removal receipts.'
        )

        runOperation(command, 'instance', ({ client }) => client.api['resource-removals'].get())
    }
    {
        const command = useProject(
            commandAt(program, 'projects lifecycle', 'Read project activity state.')
        )

        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).lifecycle.state.get()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects impact', 'Preview project retirement impact.')
        )

        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).lifecycle.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects delete',
                'Permanently delete owned data and queue media cleanup.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--fingerprint <value>', 'Fingerprint')
        command.option('--cancel-pending', 'Cancel pending')
        command.option('--confirm-name <value>', 'Confirm name')
        command.option('--acknowledge-uncertain', 'Acknowledge uncertain')
        command.option('--replacement-workspace-id <value>', 'Replacement workspace id')
        runOperation<{
            fingerprint: string
            cancelPending?: boolean
            confirmName?: string
            acknowledgeUncertain?: boolean
            replacementWorkspaceId?: string
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).lifecycle.delete({
                fingerprint: options.fingerprint,
                cancelPending: options.cancelPending,
                confirmName: options.confirmName,
                acknowledgeUncertain: options.acknowledgeUncertain,
                replacementWorkspaceId: options.replacementWorkspaceId,
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects archive',
                'Archive a project with explicit pending-work cancellation.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--fingerprint <value>', 'Fingerprint')
        command.option('--cancel-pending', 'Cancel pending')
        command.option('--confirm-name <value>', 'Confirm name')
        command.option('--acknowledge-uncertain', 'Acknowledge uncertain')
        command.option('--replacement-workspace-id <value>', 'Replacement workspace id')
        runOperation<{
            fingerprint: string
            cancelPending?: boolean
            confirmName?: string
            acknowledgeUncertain?: boolean
            replacementWorkspaceId?: string
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).lifecycle.archive.post({
                fingerprint: options.fingerprint,
                cancelPending: options.cancelPending,
                confirmName: options.confirmName,
                acknowledgeUncertain: options.acknowledgeUncertain,
                replacementWorkspaceId: options.replacementWorkspaceId,
            })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects restore', 'Restore a project without rescheduling work.')
        )
        requireConfirmation(command)
        command.requiredOption('--fingerprint <value>', 'Fingerprint')
        command.option('--cancel-pending', 'Cancel pending')
        command.option('--confirm-name <value>', 'Confirm name')
        command.option('--acknowledge-uncertain', 'Acknowledge uncertain')
        command.option('--replacement-workspace-id <value>', 'Replacement workspace id')
        runOperation<{
            fingerprint: string
            cancelPending?: boolean
            confirmName?: string
            acknowledgeUncertain?: boolean
            replacementWorkspaceId?: string
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).lifecycle.restore.post({
                fingerprint: options.fingerprint,
                cancelPending: options.cancelPending,
                confirmName: options.confirmName,
                acknowledgeUncertain: options.acknowledgeUncertain,
                replacementWorkspaceId: options.replacementWorkspaceId,
            })
        )
    }
    {
        const command = commandAt(program, 'projects create', 'Create a project.')
        command.requiredOption('--name <value>', 'Name')
        command.option('--time-zone <value>', 'Time zone')
        command.option('--workspace-id <value>', 'Workspace id')
        command.option('--client-id <value>', 'Client id of the workspace, assigned at creation')
        runOperation<{
            name: string
            timeZone?: string
            workspaceId?: string
            clientId?: string
        }>(command, 'instance', ({ client, options }) =>
            client.api.projects.post({
                name: options.name,
                timeZone: options.timeZone,
                workspaceId: options.workspaceId,
                clientId: options.clientId,
            })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects set-time-zone', 'Update the project scheduling timezone.')
        )
        command.requiredOption('--time-zone <value>', 'Time zone')
        runOperation<{ timeZone: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).patch({ timeZone: options.timeZone })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects policy get',
                'Read the project policy and what you may do under it.'
            )
        )
        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).policy.get()
        )
    }
    {
        const command = requireConfirmation(
            useProject(
                commandAt(
                    program,
                    'projects policy set',
                    'Change the project policy: how late a planned post may still leave, and whether editors remove published posts from Postdot.'
                )
            )
        )
        command.addOption(
            new Option(
                '--editors-remove-published <state>',
                'Whether editors can remove posts with a published channel from Postdot'
            ).choices(['on', 'off'])
        )
        command.option(
            '--late-limit <minutes|always>',
            'How many minutes after its time a post may still leave; later it waits for a person. always publishes it however late it is',
            (value: string) => (value === 'always' ? value : positiveInteger(value))
        )
        runOperation<{ editorsRemovePublished?: 'on' | 'off'; lateLimit?: number | 'always' }>(
            command,
            'project',
            ({ client, projectId, options }) => {
                if (options.editorsRemovePublished === undefined && options.lateLimit === undefined)
                    throw new CliError(
                        'Specify --late-limit or --editors-remove-published.',
                        'invalid_input',
                        2
                    )
                return client.api.projects({ projectId }).policy.put({
                    ...(options.editorsRemovePublished === undefined
                        ? {}
                        : {
                              editorsCanRemovePublishedPosts:
                                  options.editorsRemovePublished === 'on',
                          }),
                    ...(options.lateLimit === undefined
                        ? {}
                        : {
                              latePostLimitMinutes:
                                  options.lateLimit === 'always' ? null : options.lateLimit,
                          }),
                })
            }
        )
    }
    {
        const command = commandAt(
            program,
            'search',
            'Search source posts, channels, media, projects and visible people.'
        )
        command.requiredOption('--query <value>', 'Search text')
        command.option('--references', 'References')
        command.option('--project <value>', 'Project id')
        command.addOption(
            new Option('--kind <value>', 'Only people or only content').choices([
                'person',
                'content',
            ])
        )
        runOperation<{
            query: string
            references?: boolean
            project?: string
            kind?: 'person' | 'content'
        }>(command, 'instance', ({ client, options }) =>
            client.api.search.get({
                query: {
                    q: options.query,
                    references: options.references,
                    projectId: options.project,
                    kind: options.kind,
                },
            })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects membership', 'Read the current user project membership.')
        )

        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).membership.get()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects members list', 'List effective members of a project.')
        )

        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).members.get()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects invitations list', 'List project access invitations.')
        )

        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).invitations.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects invitations create',
                'Invite a member to a project workspace.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--email <value>', 'Email')
        command.addOption(
            new Option('--role <value>', 'Role').choices(['editor', 'viewer']).makeOptionMandatory()
        )
        runOperation<{ email: string; role: 'editor' | 'viewer' }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .invitations.post({ email: options.email, role: options.role })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects invitations cancel', 'Cancel a project access invitation.')
        )
        requireConfirmation(command)
        command.requiredOption('--invitation <value>', 'Invitation id')
        runOperation<{ invitation: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .invitations({ invitationId: options.invitation })
                .delete()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects invitations resend', 'Resend a project access invitation.')
        )
        requireConfirmation(command)
        command.requiredOption('--invitation <value>', 'Invitation id')
        runOperation<{ invitation: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .invitations({ invitationId: options.invitation })
                .resend.post(undefined)
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects members update',
                'Update a direct project member grant: its role, or whether the member can approve other requests and whether their publications need approval.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--member <value>', 'Member id')
        command.addOption(new Option('--role <value>', 'Role').choices(['editor', 'viewer']))
        command.addOption(
            new Option(
                '--can-approve <true|false>',
                'Whether the member may decide other members’ approval requests'
            ).choices(['true', 'false'])
        )
        command.addOption(
            new Option(
                '--requires-approval <true|false>',
                'Whether the member’s publications need someone else’s approval before they are scheduled'
            ).choices(['true', 'false'])
        )
        runOperation<{
            member: string
            role?: 'editor' | 'viewer'
            canApprove?: string
            requiresApproval?: string
        }>(command, 'project', ({ client, projectId, options }) => {
            if (
                options.role === undefined &&
                options.canApprove === undefined &&
                options.requiresApproval === undefined
            ) {
                throw new Error(
                    'Pass --role, --can-approve or --requires-approval to change a member.'
                )
            }
            return client.api
                .projects({ projectId })
                .members({ memberId: options.member })
                .patch({
                    ...(options.role === undefined ? {} : { role: options.role }),
                    ...(options.canApprove === undefined
                        ? {}
                        : { canApprove: options.canApprove === 'true' }),
                    ...(options.requiresApproval === undefined
                        ? {}
                        : { requiresApproval: options.requiresApproval === 'true' }),
                })
        })
    }
    {
        const command = useProject(
            commandAt(program, 'projects members remove', 'Remove direct project access.')
        )
        requireConfirmation(command)
        command.requiredOption('--member <value>', 'Member id')
        runOperation<{ member: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).members({ memberId: options.member }).delete()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects user-grants list',
                'List direct user grants for a project.'
            )
        )

        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId })['user-grants'].get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects user-grants create',
                'Grant a Postdot user access to a project.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--user-id <value>', 'User id')
        command.addOption(
            new Option('--role <value>', 'Role').choices(['editor', 'viewer']).makeOptionMandatory()
        )
        runOperation<{ userId: string; role: 'editor' | 'viewer' }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    ['user-grants'].post({ userId: options.userId, role: options.role })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects user-grants update', 'Update a direct project user grant.')
        )
        requireConfirmation(command)
        command.requiredOption('--user <value>', 'User id')
        command.addOption(
            new Option('--role <value>', 'Role').choices(['editor', 'viewer']).makeOptionMandatory()
        )
        command.option(
            '--can-approve <true|false>',
            'Allow this user to decide approval requests',
            parseBoolean
        )
        command.option(
            '--requires-approval <true|false>',
            'Require approval before scheduling',
            parseBoolean
        )
        runOperation<{
            user: string
            role: 'editor' | 'viewer'
            canApprove?: boolean
            requiresApproval?: boolean
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                ['user-grants']({ userId: options.user })
                .patch({
                    role: options.role,
                    canApprove: options.canApprove,
                    requiresApproval: options.requiresApproval,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects user-grants remove',
                'Remove a direct user grant from a project.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--user <value>', 'User id')
        runOperation<{ user: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId })['user-grants']({ userId: options.user }).delete()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects team-grants list',
                'List workspace groups granted access to a project.'
            )
        )

        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId })['team-grants'].get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects team-grants create',
                'Grant a workspace group access to a project.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--team-id <value>', 'Team id')
        command.addOption(
            new Option('--role <value>', 'Role').choices(['editor', 'viewer']).makeOptionMandatory()
        )
        runOperation<{ teamId: string; role: 'editor' | 'viewer' }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    ['team-grants'].post({ teamId: options.teamId, role: options.role })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects team-grants update',
                'Update a project group access grant.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--team <value>', 'Team id')
        command.addOption(
            new Option('--role <value>', 'Role').choices(['editor', 'viewer']).makeOptionMandatory()
        )
        runOperation<{ team: string; role: 'editor' | 'viewer' }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    ['team-grants']({ teamId: options.team })
                    .patch({ role: options.role })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects team-grants remove',
                'Remove a workspace group from a project.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--team <value>', 'Team id')
        runOperation<{ team: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId })['team-grants']({ teamId: options.team }).delete()
        )
    }
    {
        const command = commandAt(
            program,
            'categories list',
            'List project categories for this installation.'
        )
        command.option('--include-archived', 'Include archived')
        runOperation<{ includeArchived?: boolean }>(command, 'instance', ({ client, options }) =>
            client.api.categories.get({
                query: { includeArchived: options.includeArchived },
            })
        )
    }
    {
        const command = commandAt(
            program,
            'categories create',
            'Create an installation project category.'
        )
        command.requiredOption('--name <value>', 'Name')
        runOperation<{ name: string }>(command, 'instance', ({ client, options }) =>
            client.api.categories.post({ name: options.name })
        )
    }
    {
        const command = commandAt(
            program,
            'categories rename',
            'Rename an installation project category.'
        )
        command.requiredOption('--category <value>', 'Category id')
        command.requiredOption('--name <value>', 'Name')
        runOperation<{ category: string; name: string }>(
            command,
            'instance',
            ({ client, options }) =>
                client.api
                    .categories({ categoryId: options.category })
                    .patch({ name: options.name })
        )
    }
    {
        const command = commandAt(
            program,
            'categories archive',
            'Archive an installation project category.'
        )
        command.requiredOption('--category <value>', 'Category id')
        runOperation<{ category: string }>(command, 'instance', ({ client, options }) =>
            client.api.categories({ categoryId: options.category }).archive.post(undefined)
        )
    }
    {
        const command = commandAt(
            program,
            'categories restore',
            'Restore an archived installation project category.'
        )
        command.requiredOption('--category <value>', 'Category id')
        runOperation<{ category: string }>(command, 'instance', ({ client, options }) =>
            client.api.categories({ categoryId: options.category }).restore.post(undefined)
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects set-category', 'Set or clear a project primary category.')
        )
        command.requiredOption(
            '--category-id <value>',
            'Category id (use none to clear)',
            textOrNone
        )
        runOperation<{ categoryId: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).category.patch({
                categoryId: options.categoryId === 'none' ? null : options.categoryId,
            })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects set-client', 'Set or clear a project client.')
        )
        command.requiredOption(
            '--client-id <value>',
            'Client id of the project workspace (use none to clear)',
            textOrNone
        )
        runOperation<{ clientId: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).client.patch({
                clientId: options.clientId === 'none' ? null : options.clientId,
            })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'tags list', 'List project-scoped publication tags.')
        )
        command.option('--include-archived', 'Include archived')
        runOperation<{ includeArchived?: boolean }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .tags.get({ query: { includeArchived: options.includeArchived } })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'tags create', 'Create a project-scoped publication tag.')
        )
        command.requiredOption('--name <value>', 'Name')
        runOperation<{ name: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).tags.post({ name: options.name })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'tags rename', 'Rename a project-scoped publication tag.')
        )
        command.requiredOption('--tag <value>', 'Tag id')
        command.requiredOption('--name <value>', 'Name')
        runOperation<{ tag: string; name: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .tags({ tagId: options.tag })
                    .patch({ name: options.name })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'tags archive', 'Archive a project-scoped publication tag.')
        )
        command.requiredOption('--tag <value>', 'Tag id')
        runOperation<{ tag: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).tags({ tagId: options.tag }).archive.post(undefined)
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'tags restore',
                'Restore an archived project-scoped publication tag.'
            )
        )
        command.requiredOption('--tag <value>', 'Tag id')
        runOperation<{ tag: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).tags({ tagId: options.tag }).restore.post(undefined)
        )
    }
    {
        const command = useProject(
            commandAt(program, 'projects audit', 'Read the project audit events, newest first.')
        )
        command.option('--limit <n>', 'Events to return, 1 to 100', positiveInteger, 100)
        command.action(async (_local, current: Command) => {
            const options = current.optsWithGlobals<Options & { limit: number }>()
            if (options.limit > 100)
                throw new CliError('--limit must be between 1 and 100.', 'invalid_input', 2)
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api.projects({ projectId })['audit-events'].get({
                    query: { limit: options.limit },
                })
            )
            const lines = body.events.map(
                event =>
                    `${new Date(event.createdAt).toISOString()} ${event.actorId} ${event.action} ${event.entityType} ${event.entityId}`
            )
            output(body, lines.join('\n') || 'No audit events.', options)
        })
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects activity',
                'Read the named project activity feed, newest first.'
            )
        )
        command.option('--limit <n>', 'Entries to return, 1 to 100', positiveInteger, 100)
        command.option('--cursor <cursor>', 'Read older entries, from the nextCursor of a page')
        command.option('--person <userId>', 'Only entries by this project member')
        command.addOption(
            new Option('--kind <kind>', 'Only this kind of activity').choices([
                'post',
                'publication',
                'comment',
                'approval',
                'channel',
            ])
        )
        command.action(async (_local, current: Command) => {
            const options = current.optsWithGlobals<
                Options & {
                    limit: number
                    cursor?: string
                    person?: string
                    kind?: 'post' | 'publication' | 'comment' | 'approval' | 'channel'
                }
            >()
            if (options.limit > 100)
                throw new CliError('--limit must be between 1 and 100.', 'invalid_input', 2)
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api.projects({ projectId }).activity.get({
                    query: {
                        limit: options.limit,
                        cursor: options.cursor,
                        personUserId: options.person,
                        kind: options.kind,
                    },
                })
            )
            const lines = body.entries.map(entry =>
                [
                    new Date(entry.createdAt).toISOString(),
                    actedBy(entry.actorName, entry.via),
                    entry.action,
                    entry.postTitle ?? entry.postId ?? '',
                    entry.channelName ?? '',
                ]
                    .filter(part => part !== '')
                    .join('  ')
            )
            output(body, lines.join('\n') || 'No activity yet.', options)
        })
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects share-links list',
                'List the read-only share links of a project.'
            )
        )
        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId })['share-links'].get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects share-links create',
                'Share a project planning calendar through a read-only public link. The page shows planned and scheduled posts, never other projects, and dies when revoked, when it expires, or when the creator no longer holds the editor right.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--label <value>', 'Who the link is for, shown next to it in Studio')
        command.option(
            '--days <value>',
            'Days the link stays valid: 7, 30 or 90; omit for no expiry',
            nonnegativeInteger
        )
        command.option('--include-drafts', 'Let undated drafts appear on the page')
        runOperation<{ label: string; days?: number; includeDrafts?: boolean }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId })['share-links'].post({
                    label: options.label,
                    expiresInDays:
                        options.days === undefined ? null : (options.days as 7 | 30 | 90),
                    ...(options.includeDrafts === true ? { includeDrafts: true } : {}),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects share-links revoke',
                'Turn a project share link off so it stops opening the public calendar.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--share-link <value>', 'Share link id')
        runOperation<{ shareLink: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                ['share-links']({ shareLinkId: options.shareLink })
                .delete()
        )
    }
}
