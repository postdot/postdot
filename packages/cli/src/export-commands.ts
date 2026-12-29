import { openAsBlob } from 'node:fs'
import { stat, writeFile } from 'node:fs/promises'

import type { Command } from 'commander'

import { resolveConnection } from './configuration'
import { CliError, connection, output, projectConnection, result } from './context'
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

/** The one import ceiling the server enforces for a binary archive upload. */
export const projectArchiveImportLimitBytes = 128 * 1024 * 1024

/** Refuses an archive the server would reject, before any of it is sent. */
export function checkImportArchiveSize(size: number): void {
    if (size > projectArchiveImportLimitBytes)
        throw new CliError(
            `The archive is ${size} bytes, above the 128 MiB import limit. ` +
                'Import a smaller archive; the limit is 134217728 bytes.',
            'invalid_input',
            2
        )
}

/**
 * Writes a downloaded archive without clobbering a file the person already
 * has: a plain write creates the file (`wx`), and only an explicit force
 * overwrites.
 */
export async function writeDownloadedArchive(
    path: string,
    bytes: Uint8Array,
    options: { readonly force?: boolean } = {}
): Promise<void> {
    try {
        await writeFile(path, bytes, { flag: options.force === true ? 'w' : 'wx' })
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST')
            throw new CliError(
                `Refusing to overwrite the existing file ${path}. Pass --force to overwrite it.`,
                'invalid_input',
                2
            )
        throw error
    }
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
        .option('--force', 'Overwrite the output file if it already exists')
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
            await writeDownloadedArchive(options.out, bytes, {
                force: (command.opts() as { force?: boolean }).force === true,
            })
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
            if (options.archive === undefined) throw new Error('--archive is required')
            const settings = resolveConnection(options)
            if (!settings.token)
                throw new CliError(
                    'No API key is available. Use auth login for a saved profile, or POSTDOT_API_KEY for automation.',
                    'authentication_required',
                    3
                )
            let size: number
            try {
                size = (await stat(options.archive)).size
            } catch {
                throw new CliError(
                    `Cannot read the archive at ${options.archive}.`,
                    'invalid_input',
                    2
                )
            }
            checkImportArchiveSize(size)
            const url = new URL('/api/exports/import', settings.origin)
            if (options.workspace !== undefined)
                url.searchParams.set('workspaceId', options.workspace)
            if (options.name !== undefined) url.searchParams.set('name', options.name)
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${settings.token}`,
                    'content-type': 'application/zip',
                },
                body: await openAsBlob(options.archive),
                signal: AbortSignal.timeout(options.timeoutMs),
                redirect: 'error',
            })
            if (!response.ok) {
                const failure = (await response.json().catch(() => null)) as {
                    readonly error?: { readonly code?: string; readonly message?: string }
                } | null
                throw new CliError(
                    failure?.error?.message ??
                        `The server refused the request (HTTP ${response.status}).`,
                    failure?.error?.code ?? 'http_error',
                    response.status === 401 || response.status === 403 ? 3 : 1,
                    { status: response.status }
                )
            }
            const body = (await response.json()) as {
                readonly projectId: string
                readonly skipped: readonly string[]
            }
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
