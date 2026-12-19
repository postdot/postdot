import { writeFile } from 'node:fs/promises'

import type { Command } from 'commander'

import { connection, output, projectConnection, result } from './context'
import type { Options } from './context'

/**
 * Project archives from a terminal: start one, watch it, download it, and import
 * one into a new project. Same operations and same rules as the Studio settings
 * page, including the expiring download link.
 */

type ExportOptions = Options & {
    project?: string
    export?: string
    archive?: string
    workspace?: string
    name?: string
    out?: string
}

interface ExportState {
    readonly id: string
    readonly status: 'queued' | 'running' | 'ready' | 'failed'
    readonly bytes: number | null
    readonly error: string | null
    readonly downloadUrl: string | null
    readonly expiresAt: number
}

function describe(state: ExportState): string {
    const expires = new Date(state.expiresAt).toISOString().slice(0, 10)
    if (state.status === 'ready')
        return `${state.id}  ready  ${state.bytes ?? 0} bytes  link until ${expires}`
    if (state.status === 'failed') return `${state.id}  failed  ${state.error ?? ''}`
    return `${state.id}  ${state.status}`
}

export function registerExportCommands(program: Command) {
    const exports = program
        .command('exports')
        .description('Export a project as a zip archive, or import one.')

    exports
        .command('list')
        .description('List the archives requested for a project.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<ExportOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(client.api.projects({ projectId }).exports.get())) as {
                readonly exports: readonly ExportState[]
            }
            output(
                body,
                body.exports.length === 0
                    ? 'No archive requested yet.'
                    : body.exports.map(describe).join('\n'),
                options
            )
        })

    exports
        .command('start')
        .description('Start an export of a project.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot exports start --project proj-1\n  postdot exports list --json'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<ExportOptions>()
            const { client, projectId } = projectConnection(options)
            const body = (await result(
                client.api.projects({ projectId }).exports.post({})
            )) as ExportState
            output(
                body,
                `Archive ${body.id} queued. It is written in the background; run postdot exports get --export ${body.id} to watch it.`,
                options
            )
        })

    exports
        .command('get')
        .description('Read the state of one archive request.')
        .option('--project <id>', 'Project identifier (or profile default)')
        .requiredOption('--export <id>', 'Archive request identifier')
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<ExportOptions>()
            const { client, projectId } = projectConnection(options)
            if (options.export === undefined) throw new Error('--export is required')
            const body = (await result(
                client.api.projects({ projectId }).exports({ exportId: options.export }).get()
            )) as ExportState
            output(body, describe(body), options)
        })

    exports
        .command('download')
        .description('Download a ready archive to a file.')
        .requiredOption('--download-url <url>', 'The downloadUrl reported by exports get')
        .requiredOption('--out <path>', 'Where to write the zip')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot exports download --download-url /api/project-exports/pe_123 --out project.zip'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<ExportOptions>()
            const client = connection(options)
            const downloadUrl = (command.opts() as { downloadUrl: string }).downloadUrl
            if (options.out === undefined) throw new Error('--out is required')
            const response = (await result(
                client.api['project-exports']({ token: downloadUrl.split('/').pop() ?? '' }).get()
            )) as unknown
            const bytes =
                response instanceof Uint8Array
                    ? response
                    : response instanceof Blob
                      ? new Uint8Array(await response.arrayBuffer())
                      : null
            if (bytes === null) throw new Error('The server did not return an archive')
            await writeFile(options.out, bytes)
            output(
                { bytes: bytes.byteLength },
                `Wrote ${bytes.byteLength} bytes to ${options.out}.`,
                options
            )
        })

    exports
        .command('import')
        .description('Import a Postdot archive as a new project.')
        .requiredOption('--archive <path>', 'The zip to import')
        .option('--workspace <id>', 'Workspace to create the project in')
        .option('--name <text>', 'Name for the new project')
        .addHelpText(
            'after',
            '\nExamples:\n  postdot exports import --archive project.zip --workspace ws-1'
        )
        .action(async (_local, command: Command) => {
            const options = command.optsWithGlobals<ExportOptions>()
            const client = connection(options)
            if (options.archive === undefined) throw new Error('--archive is required')
            const bytes = new Uint8Array(await Bun.file(options.archive).arrayBuffer())
            const body = (await result(
                client.api.exports.import.post({
                    archive: Buffer.from(bytes).toString('base64'),
                    ...(options.workspace === undefined ? {} : { workspaceId: options.workspace }),
                    ...(options.name === undefined ? {} : { name: options.name }),
                })
            )) as { readonly projectId: string; readonly skipped: readonly string[] }
            const skipped =
                body.skipped.length === 0 ? '' : ` Not recreated: ${body.skipped.join(', ')}.`
            output(body, `Imported as project ${body.projectId}.${skipped}`, options)
        })
}

/** The CLI commands' choices, exported so the parity test names the same operations. */
export const exportCommandOperationIds = [
    'createProjectExport',
    'downloadProjectExport',
    'getProjectExport',
    'importProjectExport',
    'listProjectExports',
] as const
