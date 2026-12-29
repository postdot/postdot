import { exportProjectPerformanceCsv } from '@postdot/client'
import { Option, type Command } from 'commander'

import { connection, output, positiveInteger, projectConnection, result } from './context'
import type { Options } from './context'
import { writeCsvDownload } from './csv-download'
import { nonnegativeInteger } from './input'

/**
 * The Performance reads and the settings that drive scheduled engagement collection.
 * Same server operations the Studio page calls, so a terminal answer and a panel answer
 * cannot disagree.
 */

type AnalyticsOptions = Options & {
    project?: string
    workspace?: string
    channel?: string
    tag?: string
    client?: string
    days?: number
    from?: number
    to?: number
    limit?: number
    bucketHours?: number
    steps?: number[]
    enable?: boolean
    disable?: boolean
}

function period(options: AnalyticsOptions) {
    return {
        ...(options.days === undefined ? {} : { days: options.days }),
        ...(options.from === undefined ? {} : { from: options.from }),
        ...(options.to === undefined ? {} : { to: options.to }),
    }
}

interface TopPublications {
    readonly measured: number
    readonly unmeasured: number
    readonly lastCollectedAt: number | null
    readonly publications: readonly {
        readonly publicationId: string
        readonly channelName: string
        readonly title: string | null
        readonly publishedAt: number
        readonly signal: { readonly label: string; readonly value: number }
    }[]
}

interface BestTimeMatrix {
    readonly status: 'ok' | 'insufficient'
    readonly bucketHours: number
    readonly sampleSize: number
    readonly cells: readonly {
        readonly weekday: number
        readonly hour: number
        readonly score: number
        readonly sampleSize: number
    }[]
    readonly bestSlots: readonly {
        readonly weekday: number
        readonly hour: number
        readonly score: number
        readonly sampleSize: number
    }[]
}

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function day(value: number) {
    return new Date(value).toISOString().slice(0, 10)
}

function two(value: number) {
    return String(value).padStart(2, '0')
}

export function registerAnalyticsCommands(program: Command) {
    const analytics = program
        .command('analytics')
        .description('Read Performance data: what worked, when, and across a workspace.')

    analytics
        .command('engagement')
        .description('Read engagement totals and daily readings by channel.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .option('--days <count>', 'Period length in days, 1 to 366', positiveInteger)
        .option('--from <epoch-ms>', 'Period start in epoch milliseconds', nonnegativeInteger)
        .option('--to <epoch-ms>', 'Period end in epoch milliseconds', nonnegativeInteger)
        .option('--channel <id>', 'Only this channel')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AnalyticsOptions>()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .analytics.engagement.get({
                        query: { ...period(options), channelId: options.channel },
                    })
            )
            output(body, JSON.stringify(body, null, 2), options)
        })

    analytics
        .command('top-publications')
        .description('Rank the publications of a period by their strongest shared signal.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .option('--days <count>', 'Period length in days, 1 to 366', positiveInteger)
        .option('--from <epoch-ms>', 'Period start in epoch milliseconds', nonnegativeInteger)
        .option('--to <epoch-ms>', 'Period end in epoch milliseconds', nonnegativeInteger)
        .option('--channel <id>', 'Only publications on this channel')
        .option('--tag <id>', 'Only publications carrying this tag')
        .option('--limit <count>', 'Rows to return, 1 to 50', positiveInteger)
        .addHelpText(
            'after',
            '\nExamples:\n  postdot analytics top-publications --project proj-1 --days 30\n  postdot analytics top-publications --days 7 --channel chan-1 --limit 5 --json'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AnalyticsOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(
                client.api.projects({ projectId }).analytics['top-publications'].get({
                    query: {
                        ...period(options),
                        ...(options.channel === undefined ? {} : { channelId: options.channel }),
                        ...(options.tag === undefined ? {} : { tagId: options.tag }),
                        ...(options.limit === undefined ? {} : { limit: options.limit }),
                    },
                })
            )) as TopPublications
            const rows = body.publications.map((entry, index) => {
                const title = entry.title ?? '(untitled)'
                return `${String(index + 1).padStart(2)}  ${entry.signal.label} ${entry.signal.value}  ${entry.channelName}  ${day(entry.publishedAt)}  ${title}`
            })
            const collected =
                body.lastCollectedAt === null
                    ? 'No engagement collected yet.'
                    : `Collected ${day(body.lastCollectedAt)}.`
            output(
                body,
                [
                    `${body.measured} measured, ${body.unmeasured} without a collected signal. ${collected}`,
                    ...rows,
                ].join('\n'),
                options
            )
        })

    analytics
        .command('export-csv')
        .description('Export the collected engagement numbers, one CSV row per metric.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .option(
            '--from <epoch-ms>',
            'Published at or after, epoch milliseconds',
            nonnegativeInteger
        )
        .option('--to <epoch-ms>', 'Published at or before, epoch milliseconds', nonnegativeInteger)
        .option('--channel <id>', 'Only publications on this channel')
        .option('--tag <id...>', 'Only publications carrying every one of these tags')
        .option('-o, --output <file>', 'Write the CSV to a file instead of stdout')
        .addHelpText(
            'after',
            '\nExample:\n  postdot analytics export-csv --project proj-1 --output performance.csv\nA metric that was never collected has a row with the availability not_collected and no value. Timestamps are UTC.'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<
                Omit<AnalyticsOptions, 'tag'> & { tag?: string[]; output?: string }
            >()
            const { client, projectId } = projectConnection(options)
            const download = await result(
                exportProjectPerformanceCsv(client, projectId, {
                    from: options.from,
                    to: options.to,
                    channelId: options.channel,
                    tagIds: options.tag,
                })
            )
            writeCsvDownload(
                download,
                options,
                (target, bytes) => `Performance exported to ${target} (${bytes} bytes).`
            )
        })

    analytics
        .command('best-time-matrix')
        .description('Read the weekday x hour response matrix for one channel.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--channel <id>', 'Channel to score')
        .option('--bucket-hours <count>', 'Hours pooled per column, 1 to 3', positiveInteger)
        .addHelpText(
            'after',
            '\nExamples:\n  postdot analytics best-time-matrix --project proj-1 --channel chan-1\n  postdot analytics best-time-matrix --channel chan-1 --bucket-hours 1 --json'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AnalyticsOptions>()
            const { client, projectId } = projectConnection(options)
            const channelId = options.channel
            if (channelId === undefined) {
                throw new Error('--channel is required')
            }
            const body = (await result(
                client.api
                    .projects({ projectId })
                    .channels({ channelId })
                    ['best-time'].matrix.get({
                        query:
                            options.bucketHours === undefined
                                ? {}
                                : { bucketHours: options.bucketHours },
                    })
            )) as BestTimeMatrix
            if (body.status === 'insufficient') {
                output(
                    body,
                    `Not enough measured posts yet: ${body.sampleSize}. Refresh publications to collect engagement.`,
                    options
                )
                return
            }
            const slots = body.bestSlots.map(slot => {
                const band = `${two(slot.hour)}–${two((slot.hour + body.bucketHours) % 24)}`
                return `${weekdays[slot.weekday]} ${band}  ${slot.score.toFixed(1)}x  ${slot.sampleSize} posts`
            })
            const grid = body.cells.map(
                cell =>
                    `${weekdays[cell.weekday]} ${two(cell.hour)}  ${cell.score.toFixed(2)}  ${cell.sampleSize}`
            )
            output(
                body,
                [
                    `${body.sampleSize} measured posts, ${body.bucketHours}h bands, ${body.cells.length} scored cells.`,
                    ...slots,
                    '',
                    ...grid,
                ].join('\n'),
                options
            )
        })

    analytics
        .command('workspace')
        .description('Roll a workspace up per project for a period.')
        .requiredOption('--workspace <id>', 'Workspace identifier')
        .option('--days <count>', 'Period length in days, 1 to 366', positiveInteger)
        .option('--from <epoch-ms>', 'Period start in epoch milliseconds', nonnegativeInteger)
        .option('--to <epoch-ms>', 'Period end in epoch milliseconds', nonnegativeInteger)
        .option('--client <id>', 'Only projects labelled with this client')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot analytics workspace --workspace ws-1 --days 30\n  postdot analytics workspace --workspace ws-1 --client client-1 --json'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AnalyticsOptions>()
            const client = connection(options)
            const workspaceId = options.workspace
            if (workspaceId === undefined) {
                throw new Error('--workspace is required')
            }
            const body = (await result(
                client.api.workspaces({ workspaceId }).analytics.get({
                    query: {
                        ...period(options),
                        ...(options.client === undefined ? {} : { clientId: options.client }),
                    },
                })
            )) as {
                readonly projects: readonly {
                    readonly projectName: string
                    readonly clientName: string | null
                    readonly published: number
                    readonly failed: number
                    readonly interactions: number
                    readonly measuredPublications: number
                }[]
                readonly totals: {
                    readonly published: number
                    readonly failed: number
                    readonly interactions: number
                }
            }
            const rows = body.projects.map(project => {
                const label = project.clientName === null ? '' : `[${project.clientName}] `
                return `${label}${project.projectName}  published ${project.published}  failed ${project.failed}  interactions ${project.interactions}  measured ${project.measuredPublications}`
            })
            output(
                body,
                [
                    `Total published ${body.totals.published}, failed ${body.totals.failed}, interactions ${body.totals.interactions}.`,
                    ...rows,
                ].join('\n'),
                options
            )
        })

    analytics
        .command('provider-metrics')
        .description('List the engagement metrics each provider reports, and the gaps.')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot analytics provider-metrics\n  postdot analytics provider-metrics --json'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AnalyticsOptions>()
            const client = connection(options)
            const body = (await result(client.api.analytics['provider-metrics'].get())) as {
                readonly providers: readonly {
                    readonly name: string
                    readonly publicationMetrics: readonly { readonly role: string }[]
                    readonly accountMetrics: readonly { readonly role: string }[]
                    readonly missingRoles: readonly string[]
                }[]
            }
            const rows = body.providers.map(provider => {
                const present = [
                    ...new Set([
                        ...provider.publicationMetrics.map(entry => entry.role),
                        ...provider.accountMetrics.map(entry => entry.role),
                    ]),
                ]
                const missing =
                    provider.missingRoles.length === 0
                        ? 'nothing missing'
                        : `not reported: ${provider.missingRoles.join(', ')}`
                return `${provider.name}  ${present.join(', ')}  (${missing})`
            })
            output(body, rows.join('\n'), options)
        })

    const settings = analytics
        .command('settings')
        .description('Read or change scheduled engagement collection for this installation.')

    settings
        .command('get')
        .description('Show the collection ladder, the switch and every channel opt-out.')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AnalyticsOptions>()
            const client = connection(options)
            const body = (await result(client.api.settings.analytics.get())) as {
                readonly enabled: boolean
                readonly stepsHours: readonly number[]
                readonly channels: readonly {
                    readonly channelId: string
                    readonly enabled: boolean
                }[]
            }
            const state = body.enabled ? 'on' : 'off'
            const optOuts =
                body.channels.length === 0
                    ? 'No channel opted out.'
                    : `Opted out: ${body.channels
                          .filter(channel => !channel.enabled)
                          .map(channel => channel.channelId)
                          .join(', ')}.`
            output(
                body,
                `Collection ${state}. Hours after publish: ${body.stepsHours.join(', ')}. ${optOuts}`,
                options
            )
        })

    settings
        .command('set')
        .description('Turn collection on or off and set the ladder of hours after publish.')
        .addOption(new Option('--enable', 'Turn scheduled collection on').conflicts('disable'))
        .option('--disable', 'Turn scheduled collection off')
        .option('--steps <hours>', 'Comma-separated hours after publish, 1 to 24 steps', value =>
            value.split(',').map(step => positiveInteger(step.trim()))
        )
        .addHelpText(
            'after',
            '\nExamples:\n  postdot analytics settings set --disable\n  postdot analytics settings set --enable --steps 1,6,24,72,168,720'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<AnalyticsOptions>()
            const client = connection(options)
            const steps = options.steps
            const body = (await result(
                client.api.settings.analytics.put({
                    ...(options.enable === true ? { enabled: true } : {}),
                    ...(options.disable === true ? { enabled: false } : {}),
                    ...(steps === undefined ? {} : { stepsHours: steps }),
                })
            )) as { readonly enabled: boolean; readonly stepsHours: readonly number[] }
            output(
                body,
                `Collection ${body.enabled ? 'on' : 'off'}. Hours after publish: ${body.stepsHours.join(', ')}.`,
                options
            )
        })
}

/** The CLI commands' choices, exported so the parity test names the same operations. */
export const analyticsCommandOperationIds = [
    'getAnalyticsSettings',
    'getProjectEngagement',
    'getChannelBestTimeMatrix',
    'getWorkspaceAnalytics',
    'listAnalyticsProviderMetrics',
    'listProjectTopPublications',
    'saveAnalyticsSettings',
] as const
