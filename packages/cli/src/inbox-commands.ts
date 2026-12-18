import { Option, type Command } from 'commander'

import { positiveInteger, output, projectConnection, result, type Options } from './context'
import { nonnegativeInteger } from './input'

type InboxStatus = 'all' | 'unreplied' | 'replied'

type InboxOptions = Options & {
    project?: string
    channel?: string
    status?: InboxStatus
    search?: string
    limit?: number
    offset?: number
}

interface InboxPage {
    readonly comments: readonly {
        readonly id: string
        readonly channelName: string
        readonly authorHandle: string | null
        readonly body: string
        readonly publishedAt: number
        readonly replied: boolean
        readonly replyCount: number
    }[]
    readonly total: number
    readonly unrepliedCount: number
    readonly nextOffset: number | null
}

/** One line per comment, so a terminal reads like the Studio inbox. */
function summarize(page: InboxPage): string {
    const header = `${page.total} comments, ${page.unrepliedCount} unreplied.`
    const rows = page.comments.map(comment => {
        const state = comment.replied ? `replied (${comment.replyCount})` : 'unreplied'
        const author = comment.authorHandle ?? 'Unknown author'
        const date = new Date(comment.publishedAt).toISOString().slice(0, 16).replace('T', ' ')
        return `${date}  ${comment.channelName}  ${author}  [${state}]  ${comment.body.replace(/\s+/g, ' ')}`
    })
    const next =
        page.nextOffset === null
            ? ''
            : `\nMore comments follow. Repeat with --offset ${page.nextOffset}.`
    return [header, ...rows].join('\n') + next
}

export function registerInboxCommands(program: Command) {
    const inbox = program
        .command('inbox')
        .description('Read the project inbox: comments across published posts.')

    inbox
        .command('list')
        .description('List project comments from every channel, newest first.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .option('--channel <id>', 'Only comments on this channel')
        .addOption(
            new Option('--status <status>', 'Reply state to keep').choices([
                'all',
                'unreplied',
                'replied',
            ])
        )
        .option('--search <text>', 'Match the comment text or the author name')
        .option('--limit <count>', 'Comments per page, 1 to 100', positiveInteger)
        .option('--offset <count>', 'Comments to skip', nonnegativeInteger)
        .addHelpText(
            'after',
            '\nExamples:\n  postdot inbox list --project proj-1 --status unreplied\n  postdot inbox list --project proj-1 --search podcast --json'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<InboxOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(
                client.api.projects({ projectId }).inbox.get({
                    query: {
                        ...(options.channel === undefined ? {} : { channelId: options.channel }),
                        ...(options.status === undefined ? {} : { status: options.status }),
                        ...(options.search === undefined ? {} : { q: options.search }),
                        ...(options.limit === undefined ? {} : { limit: options.limit }),
                        ...(options.offset === undefined ? {} : { offset: options.offset }),
                    },
                })
            )) as InboxPage
            output(body, summarize(body), options)
        })
}
