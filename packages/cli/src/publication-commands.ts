import {
    downloadPostImportTemplateCsv,
    exportProjectPublicationsCsv,
    type PublicationCsvExportStatus,
} from '@postdot/client'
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
import { writeCsvDownload } from './csv-download'
import {
    commaSeparatedIds,
    nonnegativeInteger,
    readCsvInput,
    readJsonObject,
    signedInteger,
} from './input'

type PublicationOptions = Options & { publication: string }

const structuredTextHelp =
    "Write a thread as its first message plus targetContent.thread, a reply as the first comment\n(publications first-comment set) and a quote from another account as a separate post on\nthat account's channel. Each thread message may carry its own media in its own media list.\nKeep intentional lists and labels in single-post text."

/** Human output names the channels whose text still holds thread markers. */
function structureNotice(warnings: readonly { channelId: string }[] | undefined): string {
    if (!warnings?.length) return ''
    const channels = [...new Set(warnings.map(warning => warning.channelId))].join(', ')
    return `\nThe text may contain structure markers for channel ${channels}. Run with --json to read the proposed split in structureWarnings.`
}

export function registerPublicationCommands(program: Command) {
    const posts = program
        .command('posts')
        .description('Create and edit source posts and channel drafts.')
    posts
        .command('create')
        .description('Create a source post and its destination publications from JSON.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--input <file|->', 'JSON object from a file or stdin, at most 1 MiB')
        .addHelpText(
            'after',
            `
Example:
  postdot posts create --input post.json --json

post.json, a draft for one channel:
  {
    "sourceContent": {
      "body": { "format": "plain_text", "text": "Hello" },
      "media": []
    },
    "publications": [{ "channelId": "<channel id>" }]
  }

Each channel starts with the text and media of the post, in the form its network expects.
Add targetContent to a publication only to write something else there, in the shape that
channels profile gives for this channel; add scheduledAt (milliseconds) to schedule it.
${structuredTextHelp}`
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { input: string }>()
            const { client, projectId } = projectConnection(options)
            const route = client.api.projects({ projectId }).posts
            const input = await readJsonObject<Parameters<typeof route.post>[0]>(options.input)
            const body = await result(route.post(input))
            output(
                body,
                `Post ${body.post.id} created with ${body.publications.length} publications.${structureNotice(body.structureWarnings)}`,
                options
            )
        })

    posts
        .command('import-csv')
        .description(
            'Import many posts from a CSV file as drafts or scheduled posts. Use --dry-run to preview first.'
        )
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--file <path>', 'CSV file or stdin (-), at most 512 KiB')
        .option('--dry-run', 'Validate every row and create nothing')
        .option('--confirm', 'Create the valid rows. Required without --dry-run')
        .option(
            '--default-channel <ids>',
            'Comma-separated channel identifiers for rows without a channels value',
            commaSeparatedIds
        )
        .option(
            '--preset <id>',
            'Known export preset (hootsuite, metricool) that pre-fills the column mapping'
        )
        .option(
            '--date-format <format>',
            'Date format of the scheduled column: iso, us or eu (default: iso)'
        )
        .option(
            '--map <field=column>',
            'Map a source column to a Postdot field (text, scheduledAt, title, channels, mediaUrl, link, tags). Repeatable.',
            (value: string, previous: string[] = []) => [...previous, value]
        )
        .option(
            '--time-column <header>',
            'Separate time column for mapped dates, or an empty string to ignore the preset time column'
        )
        .option('--time-zone <zone>', 'IANA time zone for mapped dates without an offset')
        .option('--expected-user <id>', 'Import only as this user')
        .option(
            '--channel-map <name=id>',
            'Map a CSV channel name to a channel id. Repeat for each name',
            (entry: string, previous: Record<string, string> = {}) => {
                const split = entry.lastIndexOf('=')
                const name = entry.slice(0, split).trim()
                const id = entry.slice(split + 1).trim()
                if (split < 1 || !name || !id)
                    throw new CliError('Use --channel-map name=id.', 'invalid_input', 2)
                return { ...previous, [name]: id }
            }
        )
        .option(
            '--import-id <id>',
            'Stable id for this import attempt. Resending the same file with the same id retries safely after a lost response instead of duplicating posts. Use a fresh id to import the same file again on purpose.'
        )
        .addHelpText(
            'after',
            '\nExample:\n  postdot posts import-csv --file posts.csv --dry-run\n  postdot posts import-csv --file posts.csv --confirm\n  postdot posts import-csv --file export.csv --preset hootsuite --dry-run\n  postdot posts import-csv --file export.csv --map text=Message --map scheduledAt=Date --date-format us --dry-run\nThe CSV needs a text header. Optional headers: channels, scheduled_at and title. At most 100 rows. A failed row does not stop the other rows.'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    file: string
                    dryRun?: boolean
                    confirm?: boolean
                    defaultChannel?: string[]
                    preset?: string
                    dateFormat?: string
                    map?: string[]
                    importId?: string
                    timeColumn?: string
                    timeZone?: string
                    expectedUser?: string
                    channelMap?: Record<string, string>
                }
            >()
            const dryRun = options.dryRun ?? false
            if (!dryRun && options.confirm !== true)
                throw new CliError(
                    'Importing creates posts. Preview with --dry-run, then pass --confirm.',
                    'confirmation_required',
                    2
                )

            // Build the column mapping from --map flags.
            let mapping: Record<string, string | null> | undefined
            if (options.map !== undefined && options.map.length > 0) {
                mapping = {
                    text: null,
                    scheduledAt: null,
                    title: null,
                    channels: null,
                    mediaUrl: null,
                    link: null,
                    tags: null,
                }
                for (const entry of options.map) {
                    const eq = entry.indexOf('=')
                    if (eq <= 0) {
                        throw new CliError(
                            `--map expects field=column, got "${entry}".`,
                            'invalid_input',
                            2
                        )
                    }
                    const field = entry.slice(0, eq).trim()
                    const column = entry.slice(eq + 1).trim()
                    if (!(field in mapping)) {
                        throw new CliError(
                            `Unknown mapping field "${field}". Use text, scheduledAt, title, channels, mediaUrl, link or tags.`,
                            'invalid_input',
                            2
                        )
                    }
                    mapping[field] = column === '' ? null : column
                }
            }

            let dateFormat: 'iso' | 'us' | 'eu' | undefined
            if (options.dateFormat !== undefined) {
                if (!['iso', 'us', 'eu'].includes(options.dateFormat)) {
                    throw new CliError(
                        `--date-format must be iso, us or eu, got "${options.dateFormat}".`,
                        'invalid_input',
                        2
                    )
                }
                dateFormat = options.dateFormat as 'iso' | 'us' | 'eu'
            }

            const { client, projectId } = projectConnection(options)
            const csv = await readCsvInput(options.file)
            const body = await result(
                client.api.projects({ projectId }).posts['import-csv'].post({
                    csv,
                    dryRun,
                    defaultChannelIds: options.defaultChannel,
                    preset: options.preset,
                    mapping: mapping as never,
                    dateFormat,
                    importId: options.importId,
                    timeColumn: options.timeColumn === '' ? null : options.timeColumn,
                    timeZone: options.timeZone,
                    expectedUserId: options.expectedUser,
                    channelNameToId: options.channelMap,
                })
            )
            const failed = body.rows
                .filter(row => row.status === 'error' || row.status === 'in_progress')
                .map(
                    row =>
                        `Row ${row.rowNumber}: ${row.error ?? (row.status === 'in_progress' ? 'still being imported by another request' : 'invalid')}`
                )
            const replayedCount = body.rows.filter(
                row => (row as { replayed?: boolean }).replayed === true
            ).length
            const replayNote =
                !dryRun && replayedCount > 0
                    ? ` ${replayedCount} row(s) replayed from the earlier attempt with this import id; no duplicate created.`
                    : ''
            const summary =
                (dryRun
                    ? `${body.rows.length - body.failedCount} valid rows, ${body.failedCount} with errors. Nothing was created.`
                    : `${body.createdCount} posts imported, ${body.failedCount} rows failed.`) +
                replayNote
            output(body, failed.length > 0 ? `${summary}\n${failed.join('\n')}` : summary, options)
        })

    posts
        .command('import-template')
        .description('Download the CSV template that posts import-csv reads.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .option('-o, --output <file>', 'Write the CSV to a file instead of stdout')
        .addHelpText(
            'after',
            '\nExample:\n  postdot posts import-template --output posts.csv\nThe file carries the text, channels, scheduled_at and title headers and one draft example row. Edit the rows, then run posts import-csv --file posts.csv --dry-run.'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { output?: string }>()
            const { client, projectId } = projectConnection(options)
            const download = await result(downloadPostImportTemplateCsv(client, projectId))
            writeCsvDownload(
                download,
                options,
                (target, bytes) => `Template written to ${target} (${bytes} bytes).`
            )
        })

    posts
        .command('compose')
        .description('Save post text and channel drafts atomically without promotion.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .requiredOption(
            '--input <file|->',
            'JSON composition with expected source and draft revisions'
        )
        .addHelpText('after', `\n${structuredTextHelp}`)
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { post: string; input: string }>()
            const { client, projectId } = projectConnection(options)
            const route = client.api
                .projects({ projectId })
                .posts({ postId: options.post }).composition
            const input = await readJsonObject<Parameters<typeof route.put>[0]>(options.input)
            const body = await result(route.put(input))
            output(
                body,
                `Post ${body.post.id} saved at source revision ${body.post.sourceRevision}.${structureNotice(body.structureWarnings)}`,
                options
            )
        })

    posts
        .command('cancel')
        .description(
            'Cancel every scheduled channel of a post at once; drafts and history are kept.'
        )
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .option(
            '--expected-publications <ids>',
            'Comma-separated scheduled publication identifiers you reviewed; refuses if they changed',
            commaSeparatedIds
        )
        .addHelpText(
            'after',
            '\nExample:\n  postdot posts cancel --post <id>\nPublished, failed and draft channels are left as they are.'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { post: string; expectedPublications?: string[] }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    .cancel.post({ expectedPublicationIds: options.expectedPublications })
            )
            output(
                body,
                body.publications.length === 0
                    ? 'Nothing to cancel: no channel of this post is scheduled.'
                    : `${body.publications.length} scheduled ${
                          body.publications.length === 1 ? 'channel' : 'channels'
                      } cancelled.`,
                options
            )
        })

    posts
        .command('duplicate')
        .description('Start a new post with unscheduled drafts from an existing post.')
        .option('--locale <code>', 'Language of the copy marker in the title')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { post: string; locale?: string }>()
            const { client, projectId } = projectConnection(options)
            const route = client.api
                .projects({ projectId })
                .posts({ postId: options.post }).duplicate
            const body = await result(
                route.post(
                    options.locale === undefined
                        ? undefined
                        : ({ locale: options.locale } as Parameters<typeof route.post>[0])
                )
            )
            output(
                body,
                `Post ${body.post.id} created with ${body.publications.length} drafts.`,
                options
            )
        })

    posts
        .command('delete')
        .description(
            'Move a post to the trash; scheduled channels are cancelled. Published posts stay on the platform.'
        )
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .option(
            '--expected-published <ids>',
            'Comma-separated published publication identifiers you reviewed; refuses if they changed',
            commaSeparatedIds
        )
        .addHelpText(
            'after',
            '\nExample:\n  postdot posts delete --post <id>\nThe post stays in the trash for the retention period; restore it with posts restore.\nRemoving a post from Postdot never removes it from the platform it was published on.'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { post: string; expectedPublished?: string[] }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    .delete(
                        options.expectedPublished === undefined
                            ? {}
                            : { expectedPublishedPublicationIds: options.expectedPublished }
                    )
            )
            output(
                body,
                `Post ${body.post.id} moved to the trash until ${new Date(body.post.purgeAt).toISOString()}.`,
                options
            )
        })

    posts
        .command('restore')
        .description('Restore a post from the trash; cancelled channels stay cancelled.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { post: string }>()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api.projects({ projectId }).posts({ postId: options.post }).restore.post()
            )
            output(body, `Post ${options.post} restored.`, options)
        })

    posts
        .command('purge')
        .description(
            'Delete a post in the trash forever. Project owners only; it cannot be undone.'
        )
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .addOption(
            new Option('--confirm', 'Acknowledge that this cannot be undone').makeOptionMandatory()
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { post: string }>()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api.projects({ projectId }).posts({ postId: options.post }).purge.post()
            )
            output(body, `Post ${options.post} deleted forever.`, options)
        })

    posts
        .command('trash')
        .description('List the posts in the trash with when they will be deleted forever.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const { client, projectId } = projectConnection(options)
            const body = await result(client.api.projects({ projectId }).trash.posts.get())
            output(
                body,
                body.posts.length === 0
                    ? 'The trash is empty.'
                    : body.posts
                          .map(
                              post =>
                                  `${post.id}  ${post.title ?? post.sourceExcerpt ?? ''}  deleted ${new Date(post.deletedAt).toISOString()}, forever on ${new Date(post.purgeAt).toISOString()}`
                          )
                          .join('\n'),
                options
            )
        })

    posts
        .command('comments-list')
        .description('List the comment thread on a post, oldest first.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .option('--publication <id>', 'Only comments on this channel version')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { post: string; publication?: string }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    .comments.get({
                        query: options.publication ? { publicationId: options.publication } : {},
                    })
            )
            output(
                body,
                body.comments.length === 0
                    ? 'No comments yet.'
                    : body.comments
                          .map(
                              comment =>
                                  `${comment.id}  ${actedBy(comment.authorName, comment.authorVia)}${comment.authorKind === 'external' ? ' (external)' : ''}${comment.resolvedAt !== null ? '  [resolved]' : ''}\n  ${comment.body}`
                          )
                          .join('\n'),
                options
            )
        })

    posts
        .command('comments-add')
        .description('Add a comment to a post thread, optionally mentioning members.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .requiredOption('--body <text>', 'Comment text')
        .option('--publication <id>', 'Comment on this channel version')
        .option(
            '--mentions <userIds>',
            'Comma-separated member user ids to mention',
            commaSeparatedIds
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    post: string
                    body: string
                    publication?: string
                    mentions?: string[]
                }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    .comments.post({
                        body: options.body,
                        publicationId: options.publication ?? null,
                        mentionUserIds: options.mentions,
                    })
            )
            output(body, `Comment ${body.comment.id} added.`, options)
        })

    posts
        .command('comments-edit')
        .description('Edit your own comment on a post.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .requiredOption('--comment <id>', 'Comment identifier')
        .requiredOption('--body <text>', 'New comment text')
        .option(
            '--mentions <userIds>',
            'Comma-separated member user ids to mention',
            commaSeparatedIds
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    post: string
                    comment: string
                    body: string
                    mentions?: string[]
                }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    .comments({ commentId: options.comment })
                    .patch({ body: options.body, mentionUserIds: options.mentions })
            )
            output(body, `Comment ${body.comment.id} updated.`, options)
        })

    posts
        .command('comments-delete')
        .description('Delete your own comment on a post forever.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .requiredOption('--comment <id>', 'Comment identifier')
        .addOption(
            new Option('--confirm', 'Acknowledge that this cannot be undone').makeOptionMandatory()
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { post: string; comment: string }>()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    .comments({ commentId: options.comment })
                    .delete()
            )
            output(body, `Comment ${body.comment.id} deleted.`, options)
        })

    for (const [name, resolved, label] of [
        ['comments-resolve', true, 'resolved'],
        ['comments-reopen', false, 'reopened'],
    ] as const) {
        posts
            .command(name)
            .description(
                resolved ? 'Resolve a comment on a post.' : 'Reopen a resolved comment on a post.'
            )
            .option('--project <id>', 'Project identifier (or profile default)')
            .requiredOption('--post <id>', 'Post identifier')
            .requiredOption('--comment <id>', 'Comment identifier')
            .action(async (_options, command: Command) => {
                const options = command.optsWithGlobals<
                    Options & { post: string; comment: string }
                >()
                const { client, projectId } = projectConnection(options)
                const body = await result(
                    client.api
                        .projects({ projectId })
                        .posts({ postId: options.post })
                        .comments({ commentId: options.comment })
                        .resolution.post({ resolved })
                )
                output(body, `Comment ${body.comment.id} ${label}.`, options)
            })
    }

    posts
        .command('assign')
        .description('Assign a post to a project member, or clear the assignment.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--post <id>', 'Post identifier')
        .option('--user <userId>', 'Member user id to assign. Omit with --clear to unassign.')
        .option('--clear', 'Remove the current assignee')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { post: string; user?: string; clear?: boolean }
            >()
            if (options.user === undefined && options.clear !== true) {
                throw new CliError(
                    'Give --user <userId> to assign, or --clear to unassign.',
                    'invalid_input',
                    2
                )
            }
            if (options.user !== undefined && options.clear === true) {
                throw new CliError('Give either --user or --clear, not both.', 'invalid_input', 2)
            }
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    .assignee.put({ assigneeUserId: options.user ?? null })
            )
            output(
                body,
                body.post.assigneeUserId === null
                    ? `Post ${body.post.id} unassigned.`
                    : `Post ${body.post.id} assigned to ${body.post.assigneeUserId}.`,
                options
            )
        })

    posts
        .command('ideas-list')
        .description('List the project ideas: posts with no channels and no date yet.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const { client, projectId } = projectConnection(options)
            const body = await result(client.api.projects({ projectId }).ideas.get())
            output(
                body,
                body.ideas.length === 0
                    ? 'No ideas yet.'
                    : body.ideas
                          .map(
                              idea =>
                                  `${idea.post.id}  ${idea.post.title ?? '(untitled)'}${idea.tagIds.length > 0 ? `  [tags: ${idea.tagIds.join(', ')}]` : ''}`
                          )
                          .join('\n'),
                options
            )
        })

    posts
        .command('ideas-add')
        .description('Capture an idea: a post with text, no channels and no date.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--text <text>', 'The idea text')
        .option('--title <title>', 'Optional idea title')
        .option('--tags <ids>', 'Comma-separated project tag identifiers', commaSeparatedIds)
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { text: string; title?: string; tags?: string[] }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api.projects({ projectId }).ideas.post({
                    title: options.title ?? null,
                    sourceContent: {
                        body: { text: options.text, format: 'plain_text' as const },
                        media: [],
                    },
                    tagIds: options.tags,
                })
            )
            output(body, `Idea ${body.post.id} captured.`, options)
        })

    const publications = program
        .command('publications')
        .description('Inspect, prepare and control destination publications.')
    const scoped = (name: string, description: string) =>
        publications
            .command(name)
            .description(description)
            .option('--project <id>', 'Project identifier (or profile default)')
    const single = (name: string, description: string) =>
        scoped(name, description).requiredOption('--publication <id>', 'Publication identifier')

    scoped('list', 'List one publication page with its continuation cursor.')
        .option('--cursor <cursor>', 'Next-page cursor')
        .option('--limit <n>', 'Page size', positiveInteger, 100)
        .option('--channel <id>', 'Channel identifier')
        .option('--no-summary', 'Skip summary counts for this page')
        .option('--post <id>', 'Source post identifier')
        .option('--campaign <id>', 'Campaign identifier')
        .option('--assignee <userId|me>', 'Only posts assigned to this member, or to you')
        .option('--tags <ids>', 'Comma-separated tag identifiers', commaSeparatedIds)
        .option('--from <epoch-ms>', 'Start of the schedule range', nonnegativeInteger)
        .option('--to <epoch-ms>', 'End of the schedule range', nonnegativeInteger)
        .addOption(
            new Option('--sort <order>', 'Publication sort order').choices([
                'queue',
                'updated_desc',
                'updated_asc',
                'created_desc',
                'created_asc',
                'scheduled_desc',
                'scheduled_asc',
            ])
        )
        .addOption(
            new Option('--state <state>', 'Filter by publication state').choices([
                'draft',
                'planned',
                'scheduled',
                'published',
                'failed',
                'ambiguous',
                'cancelled',
            ])
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    cursor?: string
                    state?:
                        | 'draft'
                        | 'planned'
                        | 'scheduled'
                        | 'published'
                        | 'failed'
                        | 'ambiguous'
                        | 'cancelled'
                    limit: number
                    channel?: string
                    post?: string
                    summary: boolean
                    assignee?: string
                    campaign?: string
                    tags?: string[]
                    from?: number
                    to?: number
                    sort?:
                        | 'queue'
                        | 'updated_desc'
                        | 'updated_asc'
                        | 'created_desc'
                        | 'created_asc'
                        | 'scheduled_desc'
                        | 'scheduled_asc'
                }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api.projects({ projectId }).publications.get({
                    query: {
                        limit: options.limit,
                        cursor: options.cursor,
                        state: options.state,
                        channelId: options.channel,
                        postId: options.post,
                        assignee: options.assignee,
                        campaignId: options.campaign,
                        tagIds: options.tags,
                        from: options.from,
                        to: options.to,
                        sort: options.sort,
                        includeSummary: options.summary ? undefined : false,
                    },
                })
            )
            output(body, JSON.stringify(body, null, 2), options)
        })

    scoped('export-csv', 'Download the publications of the project as a CSV file.')
        .addOption(
            new Option('--status <state>', 'Only publications in this state').choices([
                'draft',
                'planned',
                'scheduled',
                'ready',
                'publishing',
                'published',
                'failed',
                'ambiguous',
                'cancelled',
            ])
        )
        .option('--channel <id>', 'Channel identifier')
        .option('--from <date>', 'ISO 8601 start of the due range, inclusive')
        .option('--to <date>', 'ISO 8601 end of the due range, exclusive')
        .option('--limit <n>', 'Rows to export, at most 5000 (default 1000)', positiveInteger)
        .option('-o, --output <file>', 'Write the CSV to a file instead of stdout')
        .addHelpText(
            'after',
            '\nExample:\n  postdot publications export-csv --project "$PROJECT_ID" --status published --output published.csv\n  postdot publications export-csv --from 2026-01-01 --to 2026-02-01 --json\nThe range bounds the time a publication is due: its scheduled time, or its publish time when it has no schedule. Timestamps are UTC. A cell a spreadsheet could read as a formula arrives as plain text.'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & {
                    status?: string
                    channel?: string
                    from?: string
                    to?: string
                    limit?: number
                    output?: string
                }
            >()
            if (options.limit !== undefined && options.limit > 5000) {
                throw new CliError('--limit must be between 1 and 5000.', 'invalid_input', 2)
            }
            const { client, projectId } = projectConnection(options)
            const download = await result(
                exportProjectPublicationsCsv(client, projectId, {
                    // Commander validated the value against the choices above.
                    status: options.status as PublicationCsvExportStatus | undefined,
                    channelId: options.channel,
                    from: options.from,
                    to: options.to,
                    limit: options.limit,
                })
            )
            writeCsvDownload(
                download,
                options,
                (target, bytes) => `Publications exported to ${target} (${bytes} bytes).`
            )
        })
    single('show', 'Inspect the publication, draft revision and source/destination context.')
        .option('--expected-user <id>', 'Require the current key owner identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                PublicationOptions & { expectedUser?: string }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .editor.get({ query: { expectedUserId: options.expectedUser } })
            )
            output(body, JSON.stringify(body, null, 2), options)
        })
    single('save', 'Save a destination draft using its expected revision.')
        .requiredOption(
            '--input <file|->',
            'JSON object including expectedRevision and targetContent'
        )
        .option('--quote-url <url>', 'Quote this post (HTTPS link) on channels that support it')
        .addOption(
            new Option(
                '--quote-approval <policy>',
                'Who may quote the new post (Mastodon)'
            ).choices(['public', 'followers', 'nobody'])
        )
        .addHelpText(
            'after',
            '\nRead publications show first; use its editor.draft.revision as expectedRevision.\nA revision conflict requires inspection rather than automatic retry.\nPromotion checks with the platform that a quoted post can be quoted.'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                PublicationOptions & { input: string; quoteUrl?: string; quoteApproval?: string }
            >()
            const { client, projectId } = projectConnection(options)
            const route = client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication }).draft
            const input = await readJsonObject<Parameters<typeof route.patch>[0]>(options.input)
            if (options.quoteUrl !== undefined || options.quoteApproval !== undefined) {
                // targetContent replaces the whole channel version: start from the saved draft
                // when the input omits it, so a quote option never drops the existing text.
                const current =
                    input.targetContent ??
                    (
                        await result(
                            client.api
                                .projects({ projectId })
                                .publications({ publicationId: options.publication })
                                .editor.get({ query: {} })
                        )
                    ).editor.draft.content
                input.targetContent = {
                    ...current,
                    ...(options.quoteUrl === undefined ? {} : { quoteUrl: options.quoteUrl }),
                    ...(options.quoteApproval === undefined
                        ? {}
                        : { quoteApprovalPolicy: options.quoteApproval }),
                }
            }
            const body = await result(route.patch(input))
            output(body, `Draft saved at revision ${body.editor.draft.revision}.`, options)
        })
    single('promote', 'Promote the expected draft revision and choose its delivery timing.')
        .requiredOption('--expected-revision <n>', 'Expected draft revision', positiveInteger)
        .option('--at <epoch-ms>', 'Scheduled Unix time in milliseconds', nonnegativeInteger)
        .addOption(new Option('--unscheduled', 'Promote without setting a time').conflicts('at'))
        .addOption(
            new Option(
                '--planned',
                'Give the publication a planned time instead of scheduling it'
            ).conflicts('unscheduled')
        )
        .addOption(
            new Option(
                '--confirm-planned',
                'Confirm a planned publication to Scheduled at its planned time'
            )
                .conflicts('at')
                .conflicts('unscheduled')
                .conflicts('planned')
        )
        .addOption(
            new Option('--delivery-mode <mode>', 'Delivery mode').choices(['manual', 'automatic'])
        )
        .option(
            '--expected-publication-updated-at <epoch-ms>',
            'Current publication update timestamp',
            nonnegativeInteger
        )
        .option('--expected-user <id>', 'Require the current key owner identifier')
        .option(
            '--cadence-confirmation <value>',
            'Explicit confirmation returned by a cadence conflict'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                PublicationOptions & {
                    expectedRevision: number
                    at?: number
                    unscheduled?: boolean
                    planned?: boolean
                    confirmPlanned?: boolean
                    deliveryMode?: 'manual' | 'automatic'
                    expectedPublicationUpdatedAt?: number
                    expectedUser?: string
                    cadenceConfirmation?: string
                }
            >()
            if (options.at === undefined && !options.unscheduled && !options.confirmPlanned)
                throw new CliError(
                    'Supply --at, --unscheduled, or --confirm-planned.',
                    'invalid_input',
                    2
                )
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .draft.promote.post({
                        expectedRevision: options.expectedRevision,
                        scheduledAt: options.unscheduled
                            ? null
                            : options.confirmPlanned
                              ? undefined
                              : options.at,
                        planned: options.planned === true ? true : undefined,
                        deliveryMode: options.deliveryMode,
                        expectedPublicationUpdatedAt: options.expectedPublicationUpdatedAt,
                        expectedUserId: options.expectedUser,
                        cadenceConfirmation: options.cadenceConfirmation,
                    })
            )
            output(
                body,
                options.unscheduled
                    ? 'Draft promoted without a scheduled time.'
                    : options.confirmPlanned
                      ? 'Planned publication confirmed and scheduled.'
                      : options.planned
                        ? 'Draft promoted and planned.'
                        : 'Draft promoted and scheduled.',
                options
            )
        })
    for (const action of ['schedule', 'cancel'] as const) {
        const command = scoped(
            action,
            action === 'schedule'
                ? 'Reschedule selected publications.'
                : 'Cancel selected pending publications.'
        ).requiredOption(
            '--publications <ids>',
            'Comma-separated publication identifiers',
            commaSeparatedIds
        )
        if (action === 'schedule')
            command
                .requiredOption(
                    '--at <epoch-ms>',
                    'Scheduled Unix time in milliseconds',
                    nonnegativeInteger
                )
                .option(
                    '--times-file <path>',
                    'JSON map of publication identifiers to individual times'
                )
                .option(
                    '--expected-publication-updated-at <epoch-ms>',
                    'Current publication update timestamp',
                    nonnegativeInteger
                )
                .option('--expected-user <id>', 'Require the current key owner identifier')
                .addOption(
                    new Option(
                        '--recurrence-scope <scope>',
                        'For a recurring publication: move only this occurrence, or this and the following ones'
                    ).choices(['occurrence', 'following'])
                )
                .option(
                    '--cadence-confirmation <value>',
                    'Explicit confirmation returned by a cadence conflict'
                )
        command.action(async (_options, current: Command) => {
            const options = current.optsWithGlobals<
                Options & {
                    publications: string[]
                    at: number
                    cadenceConfirmation?: string
                    expectedUser?: string
                    expectedPublicationUpdatedAt?: number
                    timesFile?: string
                    recurrenceScope?: 'occurrence' | 'following'
                }
            >()
            const { client, projectId } = projectConnection(options)
            const route = client.api.projects({ projectId }).publications
            const body =
                action === 'schedule'
                    ? await result(
                          route.schedule.patch({
                              publicationIds: options.publications,
                              scheduledAt: options.at,
                              expectedUserId: options.expectedUser,
                              expectedPublicationUpdatedAt: options.expectedPublicationUpdatedAt,
                              scheduledTimes:
                                  options.timesFile === undefined
                                      ? undefined
                                      : await readJsonObject(options.timesFile),
                              cadenceConfirmation: options.cadenceConfirmation,
                              recurrenceScope: options.recurrenceScope,
                          })
                      )
                    : await result(route.cancel.patch({ publicationIds: options.publications }))
            output(
                body,
                action === 'schedule' ? 'Publications rescheduled.' : 'Publications cancelled.',
                options
            )
        })
    }
    scoped('restore', 'Put cancelled publications back in drafts, without their former time.')
        .requiredOption(
            '--publications <ids>',
            'Comma-separated publication identifiers',
            commaSeparatedIds
        )
        .action(async (_options, current: Command) => {
            const options = current.optsWithGlobals<Options & { publications: string[] }>()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .publications.restore.patch({ publicationIds: options.publications })
            )
            output(
                body,
                'Publications restored as drafts. Schedule them again to publish.',
                options
            )
        })
    scoped(
        'bulk-edit',
        'Edit tags, channels and times across posts; each post applies or is refused with its reason.'
    )
        .requiredOption('--posts <ids>', 'Comma-separated post identifiers', commaSeparatedIds)
        .option('--add-tags <ids>', 'Comma-separated tag identifiers to add', commaSeparatedIds)
        .option(
            '--remove-tags <ids>',
            'Comma-separated tag identifiers to remove',
            commaSeparatedIds
        )
        .option(
            '--add-channels <ids>',
            'Comma-separated channel identifiers to add',
            commaSeparatedIds
        )
        .option(
            '--remove-channels <ids>',
            'Comma-separated channel identifiers to remove',
            commaSeparatedIds
        )
        .option(
            '--shift-hours <n>',
            'Shift every scheduled time by this many hours (signed, e.g. --shift-hours=-3)',
            signedInteger
        )
        .option(
            '--shift-days <n>',
            'Shift every scheduled time by this many days in the project time zone (signed)',
            signedInteger
        )
        .option('--expected-user <id>', 'Require the current key owner identifier')
        .action(async (_options, current: Command) => {
            const options = current.optsWithGlobals<
                Options & {
                    posts: string[]
                    addTags?: string[]
                    removeTags?: string[]
                    addChannels?: string[]
                    removeChannels?: string[]
                    shiftHours?: number
                    shiftDays?: number
                    expectedUser?: string
                }
            >()
            if (options.shiftHours !== undefined && options.shiftDays !== undefined)
                throw new CliError(
                    'Give only one of --shift-hours and --shift-days.',
                    'invalid_input',
                    2
                )
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api.projects({ projectId }).publications['bulk-edit'].patch({
                    postIds: options.posts,
                    addTagIds: options.addTags,
                    removeTagIds: options.removeTags,
                    addChannelIds: options.addChannels,
                    removeChannelIds: options.removeChannels,
                    shift:
                        options.shiftHours !== undefined
                            ? { amount: options.shiftHours, unit: 'hours' }
                            : options.shiftDays !== undefined
                              ? { amount: options.shiftDays, unit: 'days' }
                              : undefined,
                    expectedUserId: options.expectedUser,
                })
            )
            const applied = (body as { appliedPostIds?: string[] }).appliedPostIds?.length ?? 0
            const refused = (body as { refused?: unknown[] }).refused?.length ?? 0
            output(body, `Bulk edit applied to ${applied} post(s); ${refused} refused.`, options)
        })
    single(
        'retry',
        'Request a retry when the server permits it; uncertain delivery requires reconciliation.'
    )
        .option(
            '--cadence-confirmation <value>',
            'Explicit confirmation returned by a cadence conflict'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                PublicationOptions & { cadenceConfirmation?: string }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .retry.post({ cadenceConfirmation: options.cadenceConfirmation })
            )
            output(body, 'Publication retry requested.', options)
        })
    scoped('due', 'List manual publications awaiting publication.').action(
        async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const { client, projectId } = projectConnection(options)
            const body = await result(client.api.projects({ projectId }).publications.due.get())
            output(body, JSON.stringify(body, null, 2), options)
        }
    )
    single(
        'publish',
        'Mark a manual publication as published; this does not send content to a provider.'
    )
        .option('--external-url <url>', 'URL of the published content')
        .option('--external-id <id>', 'Identifier of the published content')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                PublicationOptions & { externalUrl?: string; externalId?: string }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .publish.post({
                        externalUrl: options.externalUrl,
                        externalId: options.externalId,
                    })
            )
            output(body, 'Manual publication marked as published.', options)
        })
    single(
        'undo-publish',
        'Undo a mistaken "published" record on a manual publication; it becomes due by hand again.'
    ).action(async (_options, command: Command) => {
        const options = command.optsWithGlobals<PublicationOptions>()
        const { client, projectId } = projectConnection(options)
        const body = await result(
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                .publish.undo.post()
        )
        output(body, 'Manual publication is due again.', options)
    })
    single(
        'move',
        'Move future work using the current revisions and destination from publications show.'
    )
        .requiredOption(
            '--input <file|->',
            'JSON object with the new destination and expected revisions'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<PublicationOptions & { input: string }>()
            const { client, projectId } = projectConnection(options)
            const route = client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication }).move
            const input = await readJsonObject<Parameters<typeof route.post>[0]>(options.input)
            const body = await result(route.post(input))
            output(body, JSON.stringify(body, null, 2), options)
        })
    for (const action of ['cadence', 'override-cadence'] as const) {
        const command = single(
            action,
            action === 'cadence'
                ? 'Inspect dispatch timing, or null when no timing applies.'
                : 'Explicitly override one interval using the server confirmation.'
        )
        if (action === 'override-cadence')
            command.requiredOption(
                '--confirmation <value>',
                'Confirmation returned by cadence inspection'
            )
        command.action(async (_options, current: Command) => {
            const options = current.optsWithGlobals<PublicationOptions & { confirmation: string }>()
            const { client, projectId } = projectConnection(options)
            const route = client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
            const body =
                action === 'cadence'
                    ? await result(route.cadence.get(), true)
                    : await result(
                          route['cadence-override'].post({ confirmation: options.confirmation }),
                          true
                      )
            output(body, JSON.stringify(body, null, 2), options)
        })
    }
    const recurrence = publications
        .command('recurrence')
        .description('Control automatic evergreen repetition of a publication.')
    recurrence
        .command('set')
        .description(
            'Repeat a publication on a cadence (every N days, or weekly on one weekday), with optional run cap, end date, pause, and rotating text variants.'
        )
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--publication <id>', 'Publication identifier')
        .option('--every-days <n>', 'Repeat every N days (7 to 365)', positiveInteger)
        .option(
            '--weekday <day>',
            'Repeat weekly on sun, mon, tue, wed, thu, fri or sat (or 0 to 6, 0 is Sunday)'
        )
        .option(
            '--time <HH:MM>',
            'Weekly slot time in the project time zone (default 09:00 with --weekday)'
        )
        .option(
            '--max-runs <n>',
            'Maximum total occurrences. Omit for unlimited when setting a new cadence.',
            positiveInteger
        )
        .option(
            '--ends-at <date>',
            'Stop after this ISO date (YYYY-MM-DD runs to the end of that day) or datetime'
        )
        .option('--pause', 'Pause repetition without disabling it')
        .option('--resume', 'Resume a paused repetition')
        .option(
            '--variant <text>',
            'One alternative text for the rotation (repeatable, 2 to 5). The current text is the first version',
            (value: string, previous: string[] | undefined) => [...(previous ?? []), value]
        )
        .option('--rotation <mode>', 'Variant rotation order: ordered or shuffle', 'ordered')
        .option('--disable', 'Disable automatic repetition for this publication')
        .option('--confirm', 'Apply the change. Required.')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot publications recurrence set --publication <id> --every-days 30 --confirm\n  postdot publications recurrence set --publication <id> --weekday mon --time 09:00 --confirm\n  postdot publications recurrence set --publication <id> --pause --confirm\n  postdot publications recurrence set --publication <id> --disable --confirm\nEach published occurrence schedules the next one on the cadence. Disabling stops future occurrences; the current one still publishes. Omitting the cadence options keeps the stored cadence, so --pause and --resume work alone.'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                {
                    everyDays?: number
                    weekday?: string
                    time?: string
                    maxRuns?: number
                    endsAt?: string
                    pause?: boolean
                    resume?: boolean
                    variant?: string[]
                    rotation?: string
                    disable?: boolean
                    confirm?: boolean
                } & PublicationOptions
            >()
            if (options.confirm !== true)
                throw new CliError(
                    'Changing recurrence requires confirmation. Pass --confirm.',
                    'confirmation_required',
                    2
                )
            const disable = options.disable === true
            if (options.pause === true && options.resume === true)
                throw new CliError('Pass either --pause or --resume, not both.', 'invalid_input', 2)
            if (
                options.rotation !== undefined &&
                options.rotation !== 'ordered' &&
                options.rotation !== 'shuffle'
            )
                throw new CliError('Rotation must be ordered or shuffle.', 'invalid_input', 2)
            if (
                options.variant !== undefined &&
                (options.variant.length < 2 || options.variant.length > 5)
            )
                throw new CliError('Pass between 2 and 5 --variant texts.', 'invalid_input', 2)
            if (options.weekday !== undefined && options.everyDays !== undefined)
                throw new CliError(
                    'Pass either --every-days or --weekday, not both.',
                    'invalid_input',
                    2
                )
            const weekdayNames: Record<string, number> = {
                sun: 0,
                mon: 1,
                tue: 2,
                wed: 3,
                thu: 4,
                fri: 5,
                sat: 6,
            }
            let weekday: number | undefined
            if (options.weekday !== undefined) {
                const raw = options.weekday.trim().toLowerCase()
                weekday = /^\d$/.test(raw) && Number(raw) <= 6 ? Number(raw) : weekdayNames[raw]
                if (weekday === undefined)
                    throw new CliError(
                        'Weekday must be sun, mon, tue, wed, thu, fri, sat or 0 to 6.',
                        'invalid_input',
                        2
                    )
            }
            if (options.time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(options.time))
                throw new CliError('Time must be HH:MM in 24-hour form.', 'invalid_input', 2)
            let endsAt: number | undefined
            if (options.endsAt !== undefined) {
                const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(options.endsAt)
                const parsed = Date.parse(options.endsAt)
                if (Number.isNaN(parsed))
                    throw new CliError(
                        'Ends-at must be an ISO date or datetime.',
                        'invalid_input',
                        2
                    )
                endsAt = dateOnly ? parsed + 86_399_999 : parsed
            }
            const cadenceGiven = options.everyDays !== undefined || weekday !== undefined
            if (
                disable &&
                (cadenceGiven ||
                    options.maxRuns !== undefined ||
                    options.pause === true ||
                    options.resume === true ||
                    options.variant !== undefined)
            )
                throw new CliError(
                    'Pass --disable without cadence, cap, pause or variant options.',
                    'invalid_input',
                    2
                )
            const { client, projectId } = projectConnection(options)
            const route = client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
            if (disable) {
                const body = await result(route.recurrence.put({ enabled: false }))
                output(
                    body,
                    `Automatic repetition disabled for publication ${options.publication}.`,
                    options
                )
                return
            }
            // Pause-only and variant-only updates keep the stored cadence: the
            // server keeps omitted fields and rejects enabling with no cadence.
            if (
                !cadenceGiven &&
                options.pause !== true &&
                options.resume !== true &&
                options.variant === undefined &&
                options.maxRuns === undefined &&
                endsAt === undefined
            )
                throw new CliError(
                    'Pass --every-days <n> or --weekday <day> to enable repetition, --pause or --resume to hold it, or --disable to turn it off.',
                    'invalid_input',
                    2
                )
            const putBody: {
                enabled: true
                intervalDays?: number
                cadenceKind?: 'interval' | 'weekday'
                weekday?: number
                time?: string
                maxRuns?: number | null
                endsAt?: number | null
                paused?: boolean
                variants?: string[]
                rotation?: 'ordered' | 'shuffle'
            } = { enabled: true }
            if (options.everyDays !== undefined) {
                putBody.intervalDays = options.everyDays
                putBody.maxRuns = options.maxRuns ?? null
                putBody.endsAt = endsAt ?? null
            } else if (weekday !== undefined) {
                putBody.cadenceKind = 'weekday'
                putBody.weekday = weekday
                putBody.time = options.time ?? '09:00'
                putBody.maxRuns = options.maxRuns ?? null
                putBody.endsAt = endsAt ?? null
            } else {
                if (options.maxRuns !== undefined) putBody.maxRuns = options.maxRuns
                if (endsAt !== undefined) putBody.endsAt = endsAt
            }
            if (options.pause === true) putBody.paused = true
            else if (options.resume === true) putBody.paused = false
            if (options.variant !== undefined) {
                putBody.variants = options.variant
                putBody.rotation = options.rotation === 'shuffle' ? 'shuffle' : 'ordered'
            }
            const body = await result(route.recurrence.put(putBody))
            const recurrenceSummary = body.publication.recurrence
            const cadenceText =
                recurrenceSummary?.cadence.kind === 'weekday'
                    ? `weekly on weekday ${recurrenceSummary.cadence.weekday} at ${recurrenceSummary.cadence.time}`
                    : recurrenceSummary?.cadence.kind === 'interval'
                      ? `every ${recurrenceSummary.cadence.intervalDays} days`
                      : 'on its cadence'
            output(
                body,
                recurrenceSummary == null
                    ? `Automatic repetition disabled for publication ${options.publication}.`
                    : `Publication ${options.publication} repeats ${cadenceText}` +
                          (recurrenceSummary.maxRuns === null
                              ? ' without a maximum.'
                              : `, up to ${recurrenceSummary.maxRuns} total runs.`) +
                          (recurrenceSummary.paused ? ' It is paused.' : ''),
                options
            )
        })
    single('reconcile', 'Record an explicitly verified outcome after uncertain delivery.')
        .addOption(
            new Option('--resolution <outcome>', 'Verified delivery outcome')
                .choices(['published', 'failed'])
                .makeOptionMandatory()
        )
        .addOption(
            new Option(
                '--external-id <id>',
                'Required when the verified outcome is published'
            ).conflicts('errorMessage')
        )
        .option(
            '--thread-message-position <n>',
            'Position of the message in the thread, starting at zero',
            nonnegativeInteger
        )
        .option('--external-cid <cid>', 'Content identifier of the verified thread message')
        .option('--external-url <url>', 'URL of the verified published content')
        .option('--error-message <text>', 'Required when the verified outcome is failed')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                PublicationOptions & {
                    resolution: 'published' | 'failed'
                    threadMessagePosition?: number
                    externalCid?: string
                    externalId?: string
                    externalUrl?: string
                    errorMessage?: string
                }
            >()
            const input =
                options.resolution === 'published'
                    ? {
                          resolution: 'published' as const,
                          externalId: requiredValue(options.externalId, '--external-id'),
                          externalUrl: options.externalUrl,
                      }
                    : {
                          resolution: 'failed' as const,
                          errorMessage: requiredValue(options.errorMessage, '--error-message'),
                      }
            const { client, projectId } = projectConnection(options)
            const route = client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication }).reconcile
            const body = await result(
                route.post({
                    ...input,
                    threadMessagePosition: options.threadMessagePosition,
                    externalCid: options.externalCid,
                })
            )
            output(body, `Publication reconciled as ${options.resolution}.`, options)
        })
}

function requiredValue(value: string | undefined, option: string) {
    if (!value) throw new CliError(`${option} is required for this resolution.`, 'invalid_input', 2)
    return value
}
