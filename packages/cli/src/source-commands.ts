import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'

import type { Command } from 'commander'

import { CliError, output, projectConnection, result, type Options } from './context'

/**
 * Project sources: sites, pages, public repositories, media files, and notes
 * that the Assistant and project bots search for answers.
 */

type SourceOptions = Options & {
    project?: string
    source?: string
    document?: string
    kind?: string
    name?: string
    address?: string
    mediaAsset?: string
    text?: string
    off?: boolean
    file?: string
}

export function registerSourceCommands(program: Command) {
    const sources = program
        .command('sources')
        .description('Manage project knowledge sources for the Assistant and bots.')

    sources
        .command('list')
        .description('List the sources of a project with their state, document count, and size.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<SourceOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(client.api.projects({ projectId }).sources.get())) as {
                readonly sources: readonly {
                    readonly id: string
                    readonly kind: string
                    readonly name: string
                    readonly state: string
                    readonly documentCount: number
                    readonly totalBytes: number
                    readonly failureReason: string | null
                }[]
            }
            if (body.sources.length === 0) {
                output(body, 'No sources yet. Add one with postdot sources add.', options)
                return
            }
            const rows = body.sources.map(
                s =>
                    `${s.id}  [${s.kind}]  ${s.name}  ${s.state}  ${s.documentCount} docs  ${s.totalBytes} B${s.failureReason ? `  (${s.failureReason})` : ''}`
            )
            output(body, rows.join('\n'), options)
        })

    sources
        .command('add [address]')
        .description('Add an address, a file or a note. The address says what it is.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .option(
            '--kind <kind>',
            'site, page, repository, file or note (default: what the address leads to)'
        )
        .option('--name <text>', 'Display name for the source')
        .option('--address <url>', 'Public HTTPS address (for site, page, or repository)')
        .option('--file <path>', 'A text, Markdown, CSV or PDF file: only its text is kept')
        .option('--media-asset <id>', 'Media library asset id (for file)')
        .option('--text <text>', 'Written text (for note)')
        .action(async (typed: string | undefined, _local, command: Command) => {
            const options = command.optsWithGlobals<SourceOptions>()
            const { client, projectId } = projectConnection(options)
            const kind = options.kind ?? (options.file === undefined ? undefined : 'file')
            const address = options.address ?? typed
            if (kind === undefined && address === undefined)
                throw new CliError(
                    'Give an address, a --file or a --kind note.',
                    'invalid_input',
                    2
                )
            if (
                kind !== undefined &&
                kind !== 'site' &&
                kind !== 'page' &&
                kind !== 'repository' &&
                kind !== 'file' &&
                kind !== 'note'
            ) {
                throw new CliError(
                    'Invalid --kind. Use site, page, repository, file, or note.',
                    'invalid_input',
                    2
                )
            }
            const body = (await result(
                client.api.projects({ projectId }).sources.post({
                    ...(kind === undefined ? {} : { kind }),
                    ...(options.name === undefined ? {} : { name: options.name }),
                    ...(address === undefined ? {} : { address }),
                    ...(options.file === undefined
                        ? {}
                        : {
                              file: {
                                  name: basename(options.file),
                                  base64: (await readFile(options.file)).toString('base64'),
                              },
                          }),
                    ...(options.mediaAsset === undefined
                        ? {}
                        : { mediaAssetId: options.mediaAsset }),
                    ...(options.text === undefined ? {} : { text: options.text }),
                })
            )) as {
                readonly source: {
                    readonly id: string
                    readonly name: string
                    readonly state: string
                }
            }
            output(
                body,
                `Added source ${body.source.id} (${body.source.name}, ${body.source.state}).`,
                options
            )
        })

    sources
        .command('get')
        .description('Inspect one source, its state, and its indexed documents.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--source <id>', 'Source identifier')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<SourceOptions>()
            const { client, projectId } = projectConnection(options)
            if (options.source === undefined) throw new Error('--source is required')
            const body = (await result(
                client.api.projects({ projectId }).sources({ sourceId: options.source }).get()
            )) as {
                readonly source: {
                    readonly id: string
                    readonly name: string
                    readonly state: string
                    readonly documentCount: number
                }
            }
            output(
                body,
                `${body.source.id}  ${body.source.name}  ${body.source.state}  ${body.source.documentCount} docs`,
                options
            )
        })

    sources
        .command('read')
        .description('Read one document of a source, as it was last read.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--source <id>', 'Source identifier')
        .requiredOption('--document <id>', 'Document identifier, from sources get')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<SourceOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(
                client.api
                    .projects({ projectId })
                    .sources({ sourceId: options.source! })
                    .documents({ documentId: options.document! })
                    .get()
            )) as { readonly document: { readonly title: string; readonly body: string } }
            output(body, `${body.document.title}\n\n${body.document.body}`, options)
        })

    sources
        .command('rename')
        .description('Rename a source, change its address or update the text of a note.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--source <id>', 'Source identifier')
        .option('--name <text>', 'New display name')
        .option('--address <url>', 'New address: what was read of the old one is erased')
        .option('--text <text>', 'Updated note text (note sources only)')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<SourceOptions>()
            const { client, projectId } = projectConnection(options)
            if (options.source === undefined) throw new Error('--source is required')
            const body = (await result(
                client.api
                    .projects({ projectId })
                    .sources({ sourceId: options.source })
                    .patch({
                        ...(options.name === undefined ? {} : { name: options.name }),
                        ...(options.address === undefined ? {} : { address: options.address }),
                        ...(options.text === undefined ? {} : { text: options.text }),
                    })
            )) as { readonly source: { readonly id: string; readonly name: string } }
            output(body, `Updated source ${body.source.id} (${body.source.name}).`, options)
        })

    sources
        .command('refresh')
        .description('Queue an immediate refresh of a project source.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--source <id>', 'Source identifier')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<SourceOptions>()
            const { client, projectId } = projectConnection(options)
            if (options.source === undefined) throw new Error('--source is required')
            const body = (await result(
                client.api
                    .projects({ projectId })
                    .sources({ sourceId: options.source })
                    .refresh.post()
            )) as { readonly source: { readonly id: string; readonly state: string } }
            output(body, `Queued refresh for ${body.source.id} (${body.source.state}).`, options)
        })

    sources
        .command('remove')
        .description('Remove a source. It is erased a few seconds later, unless it is restored.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--source <id>', 'Source identifier')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<SourceOptions>()
            const { client, projectId } = projectConnection(options)
            if (options.source === undefined) throw new Error('--source is required')
            const body = await result(
                client.api.projects({ projectId }).sources({ sourceId: options.source }).delete()
            )
            output(body, `Removed source ${options.source}.`, options)
        })

    sources
        .command('restore')
        .description('Take back a source removed a few seconds ago.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--source <id>', 'Source identifier')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<SourceOptions>()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .sources({ sourceId: options.source! })
                    .restore.post()
            )
            output(body, `Restored source ${options.source}.`, options)
        })

    sources
        .command('ours')
        .description(
            'Say that your team writes everything in a source: a bot set to act alone may then read it and publish without asking.'
        )
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--source <id>', 'Source identifier')
        .option('--off', 'Take it back: bots ask again after reading it')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<SourceOptions>()
            const { client, projectId } = projectConnection(options)
            const ours = options.off !== true
            const body = await result(
                client.api
                    .projects({ projectId })
                    .sources({ sourceId: options.source! })
                    .ours.put({ ours })
            )
            output(
                body,
                ours
                    ? `Source ${options.source} is yours.`
                    : `Source ${options.source} is no longer marked as yours.`,
                options
            )
        })
}

export const sourceCommandOperationIds = [
    'listProjectSources',
    'createProjectSource',
    'getProjectSource',
    'getProjectSourceDocument',
    'updateProjectSource',
    'refreshProjectSource',
    'deleteProjectSource',
    'restoreProjectSource',
    'setProjectSourceOurs',
] as const
