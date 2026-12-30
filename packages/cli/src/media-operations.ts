import { Option, type Command } from 'commander'

import { commaSeparatedIds, nonnegativeInteger } from './input'
import { commandAt, runOperation, useProject, requireConfirmation } from './operation-commands'

export function registerMediaOperations(program: Command) {
    {
        const command = useProject(
            commandAt(program, 'media sources', 'List configured project media import sources.')
        )

        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).media.sources.get()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'media usage', 'Describe project media usage.')
        )
        command.requiredOption('--asset <value>', 'Asset id')
        runOperation<{ asset: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).media({ assetId: options.asset }).usage.get()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'media delete', 'Archive a project media asset for deletion.')
        )
        command.requiredOption('--asset <value>', 'Asset id')
        runOperation<{ asset: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).media({ assetId: options.asset }).delete()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'media delete-many', 'Archive project media assets for deletion.')
        )
        command.requiredOption('--asset-ids <value>', 'Asset ids', commaSeparatedIds)
        runOperation<{ assetIds: string[] }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .media['deletion-requests'].post({ assetIds: options.assetIds })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'media purge', 'Permanently delete a trashed project media asset.')
        )
        requireConfirmation(command)
        command.requiredOption('--asset <value>', 'Asset id')
        runOperation<{ asset: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .media({ assetId: options.asset })
                .permanent.post(undefined)
        )
    }
    {
        const command = useProject(
            commandAt(program, 'media restore', 'Restore a project media asset from the trash.')
        )
        command.requiredOption('--asset <value>', 'Asset id')
        runOperation<{ asset: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .media({ assetId: options.asset })
                .restore.post(undefined)
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'media project-retention get',
                'Show the project automatic video retention setting (off by default).'
            )
        )
        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).media.retention.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'media project-retention set',
                'Enable or disable automatic video retention for a project.'
            )
        )
        command.option(
            '--days <days>',
            'Move published videos to the media trash after this many days (1 to 3650)',
            nonnegativeInteger
        )
        command.option('--off', 'Turn off automatic video retention for the project')
        runOperation<{ days?: number; off?: boolean }>(
            command,
            'project',
            ({ client, projectId, options }) => {
                if ((options.days === undefined) === !options.off) {
                    throw new Error('Specify either --days <days> or --off.')
                }
                return client.api.projects({ projectId }).media.retention.put({
                    videoRetentionDays: options.off ? null : (options.days ?? null),
                })
            }
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'media retention get',
                'Show whether a video moves to the trash after confirmed delivery.'
            )
        )
        command.requiredOption('--asset <value>', 'Asset id')
        runOperation<{ asset: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).media({ assetId: options.asset }).retention.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'media retention set',
                'Choose whether a video moves to the trash after confirmed delivery.'
            )
        )
        command.requiredOption('--asset <value>', 'Asset id')
        command.addOption(
            new Option(
                '--temporary <state>',
                'Move the video to the trash after the retention period that follows delivery'
            )
                .choices(['on', 'off'])
                .makeOptionMandatory()
        )
        runOperation<{ asset: string; temporary: 'on' | 'off' }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .media({ assetId: options.asset })
                    .retention.put({ temporary: options.temporary === 'on' })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'analytics project', 'Read provider-neutral publication analytics.')
        )
        command.option('--days <value>', 'Days', nonnegativeInteger)
        command.option('--from <value>', 'From', nonnegativeInteger)
        command.option('--to <value>', 'To', nonnegativeInteger)
        command.option('--channel-id <value>', 'Channel id')
        command.option('--campaign <id>', 'Campaign identifier')
        command.option('--provider <value>', 'Provider')
        command.addOption(
            new Option('--delivery-mode <value>', 'Delivery mode').choices(['manual', 'automatic'])
        )
        runOperation<{
            days?: number
            from?: number
            to?: number
            channelId?: string
            campaign?: string
            provider?: string
            deliveryMode?: 'manual' | 'automatic'
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).analytics.get({
                query: {
                    days: options.days,
                    from: options.from,
                    to: options.to,
                    channelId: options.channelId,
                    campaignId: options.campaign,
                    provider: options.provider,
                    deliveryMode: options.deliveryMode,
                },
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics bluesky history',
                'Read persisted Bluesky provider observations.'
            )
        )
        command.option('--from <value>', 'From', nonnegativeInteger)
        command.option('--to <value>', 'To', nonnegativeInteger)
        command.option('--metric-name <value>', 'Metric name')
        command.addOption(
            new Option('--postdot-entity-type <value>', 'Postdot entity type').choices([
                'channel',
                'publication',
            ])
        )
        command.option('--cursor <value>', 'Cursor')
        command.addOption(
            new Option('--subject-type <value>', 'Subject type').choices(['account', 'content'])
        )
        command.option('--provider-subject-id <value>', 'Provider subject id')
        command.option('--postdot-entity-id <value>', 'Postdot entity id')
        command.option('--limit <value>', 'Limit', nonnegativeInteger)
        runOperation<{
            from?: number
            to?: number
            metricName?: string
            postdotEntityType?: 'channel' | 'publication'
            cursor?: string
            subjectType?: 'account' | 'content'
            providerSubjectId?: string
            postdotEntityId?: string
            limit?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).analytics.provider.bluesky.get({
                query: {
                    from: options.from,
                    to: options.to,
                    metricName: options.metricName,
                    postdotEntityType: options.postdotEntityType,
                    cursor: options.cursor,
                    subjectType: options.subjectType,
                    providerSubjectId: options.providerSubjectId,
                    postdotEntityId: options.postdotEntityId,
                    limit: options.limit,
                },
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics bluesky latest',
                'Read the latest persisted Bluesky observation per publication metric.'
            )
        )
        command.requiredOption('--publication-ids <value>', 'Publication ids', commaSeparatedIds)
        runOperation<{ publicationIds: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.bluesky.latest.get({
                    query: { publicationIds: options.publicationIds },
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics bluesky collect',
                'Collect a bounded Bluesky provider observation snapshot.'
            )
        )
        command.requiredOption('--channel-id <value>', 'Channel id')
        command.option('--publication-ids <value>', 'Publication ids', commaSeparatedIds)
        runOperation<{ channelId: string; publicationIds?: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.bluesky.collect.post({
                    channelId: options.channelId,
                    publicationIds: options.publicationIds,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics dailydev history',
                'Read persisted daily.dev provider observations.'
            )
        )
        command.option('--from <value>', 'From', nonnegativeInteger)
        command.option('--to <value>', 'To', nonnegativeInteger)
        command.option('--metric-name <value>', 'Metric name')
        command.addOption(
            new Option('--postdot-entity-type <value>', 'Postdot entity type').choices([
                'channel',
                'publication',
            ])
        )
        command.option('--cursor <value>', 'Cursor')
        command.addOption(
            new Option('--subject-type <value>', 'Subject type').choices(['account', 'content'])
        )
        command.option('--provider-subject-id <value>', 'Provider subject id')
        command.option('--postdot-entity-id <value>', 'Postdot entity id')
        command.option('--limit <value>', 'Limit', nonnegativeInteger)
        runOperation<{
            from?: number
            to?: number
            metricName?: string
            postdotEntityType?: 'channel' | 'publication'
            cursor?: string
            subjectType?: 'account' | 'content'
            providerSubjectId?: string
            postdotEntityId?: string
            limit?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).analytics.provider.dailydev.get({
                query: {
                    from: options.from,
                    to: options.to,
                    metricName: options.metricName,
                    postdotEntityType: options.postdotEntityType,
                    cursor: options.cursor,
                    subjectType: options.subjectType,
                    providerSubjectId: options.providerSubjectId,
                    postdotEntityId: options.postdotEntityId,
                    limit: options.limit,
                },
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics dailydev latest',
                'Read the latest persisted daily.dev observation per publication metric.'
            )
        )
        command.requiredOption('--publication-ids <value>', 'Publication ids', commaSeparatedIds)
        runOperation<{ publicationIds: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.dailydev.latest.get({
                    query: { publicationIds: options.publicationIds },
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics dailydev collect',
                'Collect one bounded daily.dev publication snapshot.'
            )
        )
        command.requiredOption('--channel-id <value>', 'Channel id')
        command.requiredOption('--publication-id <value>', 'Publication id')
        runOperation<{ channelId: string; publicationId: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.dailydev.collect.post({
                    channelId: options.channelId,
                    publicationId: options.publicationId,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics devto history',
                'Read persisted DEV.to provider observations.'
            )
        )
        command.option('--from <value>', 'From', nonnegativeInteger)
        command.option('--to <value>', 'To', nonnegativeInteger)
        command.option('--metric-name <value>', 'Metric name')
        command.addOption(
            new Option('--postdot-entity-type <value>', 'Postdot entity type').choices([
                'channel',
                'publication',
            ])
        )
        command.option('--cursor <value>', 'Cursor')
        command.addOption(
            new Option('--subject-type <value>', 'Subject type').choices(['account', 'content'])
        )
        command.option('--provider-subject-id <value>', 'Provider subject id')
        command.option('--postdot-entity-id <value>', 'Postdot entity id')
        command.option('--limit <value>', 'Limit', nonnegativeInteger)
        runOperation<{
            from?: number
            to?: number
            metricName?: string
            postdotEntityType?: 'channel' | 'publication'
            cursor?: string
            subjectType?: 'account' | 'content'
            providerSubjectId?: string
            postdotEntityId?: string
            limit?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).analytics.provider.devto.get({
                query: {
                    from: options.from,
                    to: options.to,
                    metricName: options.metricName,
                    postdotEntityType: options.postdotEntityType,
                    cursor: options.cursor,
                    subjectType: options.subjectType,
                    providerSubjectId: options.providerSubjectId,
                    postdotEntityId: options.postdotEntityId,
                    limit: options.limit,
                },
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics devto latest',
                'Read the latest persisted DEV.to observation per publication metric.'
            )
        )
        command.requiredOption('--publication-ids <value>', 'Publication ids', commaSeparatedIds)
        runOperation<{ publicationIds: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.devto.latest.get({
                    query: { publicationIds: options.publicationIds },
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics devto collect',
                'Collect one bounded DEV.to publication snapshot.'
            )
        )
        command.requiredOption('--channel-id <value>', 'Channel id')
        command.requiredOption('--publication-id <value>', 'Publication id')
        runOperation<{ channelId: string; publicationId: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.devto.collect.post({
                    channelId: options.channelId,
                    publicationId: options.publicationId,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics mastodon history',
                'Read persisted Mastodon provider observations.'
            )
        )
        command.option('--from <value>', 'From', nonnegativeInteger)
        command.option('--to <value>', 'To', nonnegativeInteger)
        command.option('--metric-name <value>', 'Metric name')
        command.addOption(
            new Option('--postdot-entity-type <value>', 'Postdot entity type').choices([
                'channel',
                'publication',
            ])
        )
        command.option('--cursor <value>', 'Cursor')
        command.addOption(
            new Option('--subject-type <value>', 'Subject type').choices(['account', 'content'])
        )
        command.option('--provider-subject-id <value>', 'Provider subject id')
        command.option('--postdot-entity-id <value>', 'Postdot entity id')
        command.option('--limit <value>', 'Limit', nonnegativeInteger)
        runOperation<{
            from?: number
            to?: number
            metricName?: string
            postdotEntityType?: 'channel' | 'publication'
            cursor?: string
            subjectType?: 'account' | 'content'
            providerSubjectId?: string
            postdotEntityId?: string
            limit?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).analytics.provider.mastodon.get({
                query: {
                    from: options.from,
                    to: options.to,
                    metricName: options.metricName,
                    postdotEntityType: options.postdotEntityType,
                    cursor: options.cursor,
                    subjectType: options.subjectType,
                    providerSubjectId: options.providerSubjectId,
                    postdotEntityId: options.postdotEntityId,
                    limit: options.limit,
                },
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics mastodon latest',
                'Read the latest persisted Mastodon observation per publication metric.'
            )
        )
        command.requiredOption('--publication-ids <value>', 'Publication ids', commaSeparatedIds)
        runOperation<{ publicationIds: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.mastodon.latest.get({
                    query: { publicationIds: options.publicationIds },
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics mastodon collect',
                'Collect a bounded Mastodon publication or account snapshot.'
            )
        )
        command.requiredOption('--channel-id <value>', 'Channel id')
        command.option('--publication-id <value>', 'Publication id (omit for account metrics)')
        runOperation<{ channelId: string; publicationId?: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.mastodon.collect.post({
                    channelId: options.channelId,
                    ...(options.publicationId === undefined
                        ? {}
                        : { publicationId: options.publicationId }),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics facebook history',
                'Read persisted Facebook Page provider observations.'
            )
        )
        command.option('--from <value>', 'From', nonnegativeInteger)
        command.option('--to <value>', 'To', nonnegativeInteger)
        command.option('--metric-name <value>', 'Metric name')
        command.addOption(
            new Option('--postdot-entity-type <value>', 'Postdot entity type').choices([
                'channel',
                'publication',
            ])
        )
        command.option('--cursor <value>', 'Cursor')
        command.addOption(
            new Option('--subject-type <value>', 'Subject type').choices(['account', 'content'])
        )
        command.option('--provider-subject-id <value>', 'Provider subject id')
        command.option('--postdot-entity-id <value>', 'Postdot entity id')
        command.option('--limit <value>', 'Limit', nonnegativeInteger)
        runOperation<{
            from?: number
            to?: number
            metricName?: string
            postdotEntityType?: 'channel' | 'publication'
            cursor?: string
            subjectType?: 'account' | 'content'
            providerSubjectId?: string
            postdotEntityId?: string
            limit?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).analytics.provider.facebook.get({
                query: {
                    from: options.from,
                    to: options.to,
                    metricName: options.metricName,
                    postdotEntityType: options.postdotEntityType,
                    cursor: options.cursor,
                    subjectType: options.subjectType,
                    providerSubjectId: options.providerSubjectId,
                    postdotEntityId: options.postdotEntityId,
                    limit: options.limit,
                },
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics facebook latest',
                'Read the latest persisted Facebook Page observation per publication metric.'
            )
        )
        command.requiredOption('--publication-ids <value>', 'Publication ids', commaSeparatedIds)
        runOperation<{ publicationIds: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.facebook.latest.get({
                    query: { publicationIds: options.publicationIds },
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics facebook collect',
                'Collect a bounded Facebook Page post or account insights snapshot.'
            )
        )
        command.requiredOption('--channel-id <value>', 'Channel id')
        command.option('--publication-id <value>', 'Publication id (omit for Page insights)')
        runOperation<{ channelId: string; publicationId?: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.facebook.collect.post({
                    channelId: options.channelId,
                    ...(options.publicationId === undefined
                        ? {}
                        : { publicationId: options.publicationId }),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics instagram history',
                'Read persisted Instagram provider observations.'
            )
        )
        command.option('--from <value>', 'From', nonnegativeInteger)
        command.option('--to <value>', 'To', nonnegativeInteger)
        command.option('--metric-name <value>', 'Metric name')
        command.addOption(
            new Option('--postdot-entity-type <value>', 'Postdot entity type').choices([
                'channel',
                'publication',
            ])
        )
        command.option('--cursor <value>', 'Cursor')
        command.addOption(
            new Option('--subject-type <value>', 'Subject type').choices(['account', 'content'])
        )
        command.option('--provider-subject-id <value>', 'Provider subject id')
        command.option('--postdot-entity-id <value>', 'Postdot entity id')
        command.option('--limit <value>', 'Limit', nonnegativeInteger)
        runOperation<{
            from?: number
            to?: number
            metricName?: string
            postdotEntityType?: 'channel' | 'publication'
            cursor?: string
            subjectType?: 'account' | 'content'
            providerSubjectId?: string
            postdotEntityId?: string
            limit?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).analytics.provider.instagram.get({
                query: {
                    from: options.from,
                    to: options.to,
                    metricName: options.metricName,
                    postdotEntityType: options.postdotEntityType,
                    cursor: options.cursor,
                    subjectType: options.subjectType,
                    providerSubjectId: options.providerSubjectId,
                    postdotEntityId: options.postdotEntityId,
                    limit: options.limit,
                },
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics instagram latest',
                'Read the latest persisted Instagram observation per publication metric.'
            )
        )
        command.requiredOption('--publication-ids <value>', 'Publication ids', commaSeparatedIds)
        runOperation<{ publicationIds: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.instagram.latest.get({
                    query: { publicationIds: options.publicationIds },
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics instagram collect',
                'Collect a bounded Instagram media or account insights snapshot.'
            )
        )
        command.requiredOption('--channel-id <value>', 'Channel id')
        command.option('--publication-id <value>', 'Publication id (omit for account insights)')
        runOperation<{ channelId: string; publicationId?: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.instagram.collect.post({
                    channelId: options.channelId,
                    ...(options.publicationId === undefined
                        ? {}
                        : { publicationId: options.publicationId }),
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'analytics x history', 'Read persisted X provider observations.')
        )
        command.option('--from <value>', 'From', nonnegativeInteger)
        command.option('--to <value>', 'To', nonnegativeInteger)
        command.option('--metric-name <value>', 'Metric name')
        command.addOption(
            new Option('--postdot-entity-type <value>', 'Postdot entity type').choices([
                'channel',
                'publication',
            ])
        )
        command.option('--cursor <value>', 'Cursor')
        command.addOption(
            new Option('--subject-type <value>', 'Subject type').choices(['account', 'content'])
        )
        command.option('--provider-subject-id <value>', 'Provider subject id')
        command.option('--postdot-entity-id <value>', 'Postdot entity id')
        command.option('--limit <value>', 'Limit', nonnegativeInteger)
        runOperation<{
            from?: number
            to?: number
            metricName?: string
            postdotEntityType?: 'channel' | 'publication'
            cursor?: string
            subjectType?: 'account' | 'content'
            providerSubjectId?: string
            postdotEntityId?: string
            limit?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).analytics.provider.x.get({
                query: {
                    from: options.from,
                    to: options.to,
                    metricName: options.metricName,
                    postdotEntityType: options.postdotEntityType,
                    cursor: options.cursor,
                    subjectType: options.subjectType,
                    providerSubjectId: options.providerSubjectId,
                    postdotEntityId: options.postdotEntityId,
                    limit: options.limit,
                },
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics x latest',
                'Read the latest persisted X observation per publication metric.'
            )
        )
        command.requiredOption('--publication-ids <value>', 'Publication ids', commaSeparatedIds)
        runOperation<{ publicationIds: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.x.latest.get({
                    query: { publicationIds: options.publicationIds },
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics x collect',
                'Collect a bounded X media or account insights snapshot.'
            )
        )
        command.requiredOption('--channel-id <value>', 'Channel id')
        command.option('--publication-id <value>', 'Publication id (omit for account insights)')
        runOperation<{ channelId: string; publicationId?: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.x.collect.post({
                    channelId: options.channelId,
                    ...(options.publicationId === undefined
                        ? {}
                        : { publicationId: options.publicationId }),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics linkedin history',
                'Read persisted LinkedIn provider observations.'
            )
        )
        command.option('--from <value>', 'From', nonnegativeInteger)
        command.option('--to <value>', 'To', nonnegativeInteger)
        command.option('--metric-name <value>', 'Metric name')
        command.addOption(
            new Option('--postdot-entity-type <value>', 'Postdot entity type').choices([
                'channel',
                'publication',
            ])
        )
        command.option('--cursor <value>', 'Cursor')
        command.addOption(
            new Option('--subject-type <value>', 'Subject type').choices(['account', 'content'])
        )
        command.option('--provider-subject-id <value>', 'Provider subject id')
        command.option('--postdot-entity-id <value>', 'Postdot entity id')
        command.option('--limit <value>', 'Limit', nonnegativeInteger)
        runOperation<{
            from?: number
            to?: number
            metricName?: string
            postdotEntityType?: 'channel' | 'publication'
            cursor?: string
            subjectType?: 'account' | 'content'
            providerSubjectId?: string
            postdotEntityId?: string
            limit?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).analytics.provider.linkedin.get({
                query: {
                    from: options.from,
                    to: options.to,
                    metricName: options.metricName,
                    postdotEntityType: options.postdotEntityType,
                    cursor: options.cursor,
                    subjectType: options.subjectType,
                    providerSubjectId: options.providerSubjectId,
                    postdotEntityId: options.postdotEntityId,
                    limit: options.limit,
                },
            })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics linkedin latest',
                'Read the latest persisted LinkedIn observation per publication metric.'
            )
        )
        command.requiredOption('--publication-ids <value>', 'Publication ids', commaSeparatedIds)
        runOperation<{ publicationIds: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.linkedin.latest.get({
                    query: { publicationIds: options.publicationIds },
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'analytics linkedin collect',
                'Collect a bounded LinkedIn media or account insights snapshot.'
            )
        )
        command.requiredOption('--channel-id <value>', 'Channel id')
        command.option('--publication-id <value>', 'Publication id (omit for account insights)')
        runOperation<{ channelId: string; publicationId?: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api.projects({ projectId }).analytics.provider.linkedin.collect.post({
                    channelId: options.channelId,
                    ...(options.publicationId === undefined
                        ? {}
                        : { publicationId: options.publicationId }),
                })
        )
    }
}
