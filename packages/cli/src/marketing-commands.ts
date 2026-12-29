import type { Command } from 'commander'

import { CliError, result } from './context'
import { nonnegativeInteger } from './input'
import { commandAt, requireConfirmation, runOperation, useProject } from './operation-commands'

/**
 * Marketing tools: an opt-in mode per project that adds link tracking and
 * campaigns. Off by default; while it is off the campaign commands answer not
 * found, exactly like the API routes they call.
 */
export function registerMarketingCommands(program: Command) {
    {
        const command = useProject(
            commandAt(
                program,
                'projects marketing show',
                'Read whether marketing tools (link tracking and campaigns) are on for a project.'
            )
        )
        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).marketing.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects marketing set',
                'Turn marketing tools on or off for a project. When on, links in published posts carry utm_source (the destination provider), utm_medium=social and utm_campaign (the post campaign name), composed at publish time and never stored. Needs an editor project role or a manager of the project workspace.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--enabled <value>', 'on or off', value => {
            const normalized = value.trim().toLowerCase()
            if (normalized !== 'on' && normalized !== 'off') {
                throw new CliError('--enabled accepts on or off', 'invalid_input', 2)
            }
            return normalized === 'on'
        })
        runOperation<{ enabled: boolean }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).marketing.patch({ enabled: options.enabled })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects campaigns list',
                'List the campaigns of a project. Answers not found while marketing tools are off.'
            )
        )
        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).campaigns.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects campaigns create',
                'Create a campaign: a lightweight label on posts (name unique per project, optional color and date range) whose name feeds utm_campaign at publish time. Answers not found while marketing tools are off.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--name <value>', 'Campaign name, unique per project')
        command.option('--color <value>', 'A #rrggbb hex color')
        command.option(
            '--starts-at <value>',
            'Range start as epoch milliseconds',
            nonnegativeInteger
        )
        command.option('--ends-at <value>', 'Range end as epoch milliseconds', nonnegativeInteger)
        runOperation<{
            name: string
            color?: string
            startsAt?: number
            endsAt?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).campaigns.post({
                name: options.name,
                ...(options.color === undefined ? {} : { color: options.color }),
                ...(options.startsAt === undefined ? {} : { startsAt: options.startsAt }),
                ...(options.endsAt === undefined ? {} : { endsAt: options.endsAt }),
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects campaigns update',
                'Update a campaign name, color or date range. Omitted options keep their current value. Answers not found while marketing tools are off.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--campaign <value>', 'Campaign id')
        command.option('--name <value>', 'New campaign name')
        command.option('--color <value>', 'A #rrggbb hex color, or none to clear')
        command.option(
            '--starts-at <value>',
            'Range start as epoch milliseconds, or none to clear',
            value => {
                if (value.trim().toLowerCase() === 'none') return null
                return nonnegativeInteger(value)
            }
        )
        command.option(
            '--ends-at <value>',
            'Range end as epoch milliseconds, or none to clear',
            value => {
                if (value.trim().toLowerCase() === 'none') return null
                return nonnegativeInteger(value)
            }
        )
        runOperation<{
            campaign: string
            name?: string
            color?: string
            startsAt?: number | null
            endsAt?: number | null
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .campaigns({ campaignId: options.campaign })
                .patch({
                    ...(options.name === undefined ? {} : { name: options.name }),
                    ...(options.color === undefined
                        ? {}
                        : { color: options.color === 'none' ? null : options.color }),
                    ...(options.startsAt === undefined ? {} : { startsAt: options.startsAt }),
                    ...(options.endsAt === undefined ? {} : { endsAt: options.endsAt }),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects campaigns delete',
                'Delete a campaign. Its posts are unassigned, not deleted. Answers not found while marketing tools are off.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--campaign <value>', 'Campaign id')
        runOperation<{ campaign: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).campaigns({ campaignId: options.campaign }).delete()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects posts marketing show',
                'Read the campaign and link-tracking opt-out of a post. Answers not found while marketing tools are off.'
            )
        )
        command.requiredOption('--post <value>', 'Post id')
        runOperation<{ post: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).posts({ postId: options.post }).marketing.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects posts marketing set',
                'Assign a post to a campaign and set its opt-out from link tracking. Options not passed keep their current value. Answers not found while marketing tools are off.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--post <value>', 'Post id')
        command.option('--campaign <value>', 'Campaign id, or none to unassign')
        command.option('--utm-opt-out <value>', 'on or off', value => {
            const normalized = value.trim().toLowerCase()
            if (normalized !== 'on' && normalized !== 'off') {
                throw new CliError('--utm-opt-out accepts on or off', 'invalid_input', 2)
            }
            return normalized === 'on'
        })
        runOperation<{ post: string; campaign?: string; utmOptOut?: boolean }>(
            command,
            'project',
            async ({ client, projectId, options }) => {
                if (options.campaign === undefined && options.utmOptOut === undefined) {
                    throw new CliError('Pass --campaign, --utm-opt-out or both', 'invalid_input', 2)
                }
                const project = client.api.projects({ projectId })
                const current = await result(
                    project.posts({ postId: options.post }).marketing.get()
                )
                return await project.posts({ postId: options.post }).marketing.patch({
                    campaignId:
                        options.campaign === undefined
                            ? current.marketing.campaignId
                            : options.campaign === 'none'
                              ? null
                              : options.campaign,
                    utmOptOut: options.utmOptOut ?? current.marketing.utmOptOut,
                })
            }
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'projects utm-preview',
                'Preview the tracked form of one link for a channel: the URL as it would leave at publish time. tracked is false when the link already carries utm_* parameters, is not http(s), or the post opted out. Answers not found while marketing tools are off.'
            )
        )
        command.requiredOption('--channel <value>', 'Channel id')
        command.requiredOption('--url <value>', 'The link to preview')
        command.option('--post <value>', 'Post id, to apply its campaign and opt-out')
        runOperation<{ channel: string; url: string; post?: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId })['utm-preview'].post({
                    channelId: options.channel,
                    url: options.url,
                    ...(options.post === undefined ? {} : { postId: options.post }),
                })
        )
    }
}
