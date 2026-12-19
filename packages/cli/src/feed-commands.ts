import type { Command } from 'commander'

import { connection, output, positiveInteger, projectConnection, result } from './context'
import type { Options } from './context'

/**
 * Feeds a project follows: RSS and Atom sources the server polls itself and turns
 * into draft posts for a person to review. Nothing here schedules or publishes.
 */

type FeedOptions = Options & {
    project?: string
    feed?: string
    url?: string
    title?: string
    channelSet?: string
    limit?: number
    enable?: boolean
    disable?: boolean
}

function state(options: FeedOptions): 'on' | 'off' | null {
    if (options.enable === true && options.disable === true)
        throw new Error('Pass either --enable or --disable, not both')
    if (options.enable === true) return 'on'
    if (options.disable === true) return 'off'
    return null
}

function day(value: number): string {
    return new Date(value).toISOString().slice(0, 10)
}

export function registerFeedCommands(program: Command) {
    const feeds = program
        .command('feeds')
        .description('Follow RSS and Atom feeds, which become draft posts to review.')

    feeds
        .command('list')
        .description('List the feeds of a project with their state and last failure.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot feeds list --project proj-1\n  postdot feeds list --json'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<FeedOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(client.api.projects({ projectId }).feeds.get())) as {
                readonly enabled: boolean
                readonly feeds: readonly {
                    readonly id: string
                    readonly url: string
                    readonly title: string | null
                    readonly enabled: boolean
                    readonly lastPolledAt: number | null
                    readonly consecutiveFailures: number
                    readonly lastError: string | null
                }[]
            }
            if (body.feeds.length === 0) {
                output(
                    body,
                    body.enabled
                        ? 'No feed yet. Add one with postdot feeds add --url <url>.'
                        : 'No feed yet. Feed polling is off for this project.',
                    options
                )
                return
            }
            const rows = body.feeds.map(feed => {
                const title = feed.title ?? feed.url
                const polled = feed.lastPolledAt === null ? 'never' : day(feed.lastPolledAt)
                const failure =
                    feed.lastError === null
                        ? ''
                        : `  ${feed.consecutiveFailures} failed  ${feed.lastError}`
                const pause = feed.enabled ? '' : '  paused'
                return `${feed.id}  ${title}  polled ${polled}${pause}${failure}`
            })
            output(
                body,
                [
                    `Feeds ${body.enabled ? 'on' : 'off'} for this project. ${body.feeds.length} added.`,
                    ...rows,
                ].join('\n'),
                options
            )
        })

    feeds
        .command('add')
        .description('Add a feed. Its new items become draft posts.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--url <url>', 'RSS or Atom feed URL')
        .option('--title <text>', 'Name to show instead of the feed title')
        .option('--channel-set <id>', 'Default channel set recorded on the draft')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot feeds add --project proj-1 --url https://example.com/feed.xml\n  postdot feeds add --url https://example.com/blog/atom.xml --title "Blog" --channel-set set-1'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<FeedOptions>()
            const { client, projectId } = projectConnection(options)
            if (options.url === undefined) throw new Error('--url is required')
            const body = (await result(
                client.api.projects({ projectId }).feeds.post({
                    url: options.url,
                    ...(options.title === undefined ? {} : { title: options.title }),
                    ...(options.channelSet === undefined
                        ? {}
                        : { channelSetId: options.channelSet }),
                })
            )) as { readonly id: string; readonly url: string; readonly title: string | null }
            output(
                body,
                `Added ${body.title ?? body.url} as ${body.id}. New items arrive as drafts once polling is on.`,
                options
            )
        })

    feeds
        .command('pause')
        .description('Pause one feed; stored items and drafts stay.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--feed <id>', 'Feed identifier')
        .action(async (_local, command: Command) => {
            await setFeedEnabled(command, false)
        })

    feeds
        .command('resume')
        .description('Resume one paused feed.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--feed <id>', 'Feed identifier')
        .action(async (_local, command: Command) => {
            await setFeedEnabled(command, true)
        })

    feeds
        .command('remove')
        .description('Remove a feed and stop polling it.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--feed <id>', 'Feed identifier')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<FeedOptions>()
            const { client, projectId } = projectConnection(options)
            if (options.feed === undefined) throw new Error('--feed is required')
            await result(
                client.api.projects({ projectId }).feeds({ feedId: options.feed }).delete()
            )
            output({ deleted: true }, `Removed feed ${options.feed}.`, options)
        })

    feeds
        .command('items')
        .description('Read what the feeds brought in, newest first.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .option('--feed <id>', 'Only items of this feed')
        .option('--limit <count>', 'Rows to return, 1 to 100', positiveInteger)
        .addHelpText(
            'after',
            '\nExamples:\n  postdot feeds items --project proj-1 --limit 10\n  postdot feeds items --feed <id> --json'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<FeedOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(
                client.api.projects({ projectId }).feeds.items.get({
                    query: {
                        ...(options.feed === undefined ? {} : { feedId: options.feed }),
                        ...(options.limit === undefined ? {} : { limit: options.limit }),
                    },
                })
            )) as {
                readonly items: readonly {
                    readonly id: string
                    readonly title: string
                    readonly link: string
                    readonly publishedAt: number | null
                    readonly postId: string | null
                }[]
            }
            if (body.items.length === 0) {
                output(body, 'No item collected yet.', options)
                return
            }
            const rows = body.items.map(item => {
                const published = item.publishedAt === null ? 'undated' : day(item.publishedAt)
                const draft = item.postId === null ? 'no draft' : `draft ${item.postId}`
                return `${published}  ${draft}  ${item.title}  ${item.link}`
            })
            output(body, rows.join('\n'), options)
        })

    feeds
        .command('switch')
        .description('Turn feed polling on or off for one project.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .option('--enable', 'Turn polling on for this project')
        .option('--disable', 'Turn polling off for this project')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot feeds switch --project proj-1 --enable\n  postdot feeds switch --disable'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<FeedOptions>()
            const { client, projectId } = projectConnection(options)
            const wanted = state(options)
            if (wanted === null) throw new Error('Pass --enable or --disable')
            const body = (await result(
                client.api.projects({ projectId }).feeds.settings.put({ enabled: wanted === 'on' })
            )) as { readonly enabled: boolean }
            output(body, `Feed polling ${body.enabled ? 'on' : 'off'} for this project.`, options)
        })

    const installation = feeds
        .command('installation')
        .description('Read or change the installation-wide feed switch.')

    installation
        .command('get')
        .description('Show whether feeds are polled anywhere on this installation.')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<FeedOptions>()
            const client = connection(options)
            const body = (await result(client.api.settings.feeds.get())) as {
                readonly enabled: boolean
            }
            output(body, `Feeds ${body.enabled ? 'on' : 'off'} for this installation.`, options)
        })

    installation
        .command('set')
        .description('Turn feed polling on or off for this installation.')
        .option('--enable', 'Poll the feeds of every project that enabled them')
        .option('--disable', 'Stop polling every feed')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot feeds installation set --enable\n  postdot feeds installation set --disable'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<FeedOptions>()
            const client = connection(options)
            const wanted = state(options)
            if (wanted === null) throw new Error('Pass --enable or --disable')
            const body = (await result(
                client.api.settings.feeds.put({ enabled: wanted === 'on' })
            )) as { readonly enabled: boolean }
            output(body, `Feeds ${body.enabled ? 'on' : 'off'} for this installation.`, options)
        })
}

async function setFeedEnabled(command: Command, enabled: boolean) {
    const options = command.optsWithGlobals<FeedOptions>()
    const { client, projectId } = projectConnection(options)
    if (options.feed === undefined) throw new Error('--feed is required')
    const body = (await result(
        client.api.projects({ projectId }).feeds({ feedId: options.feed }).patch({ enabled })
    )) as { readonly id: string; readonly enabled: boolean }
    output(body, `Feed ${body.id} ${body.enabled ? 'resumed' : 'paused'}.`, options)
}

/** The CLI commands' choices, exported so the parity test names the same operations. */
export const feedCommandOperationIds = [
    'createProjectFeed',
    'deleteProjectFeed',
    'getFeedSettings',
    'listProjectFeedItems',
    'listProjectFeeds',
    'saveFeedSettings',
    'saveProjectFeedSettings',
    'updateProjectFeed',
] as const
