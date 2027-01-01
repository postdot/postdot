import { openAsBlob } from 'node:fs'

import type { Command } from 'commander'

import { CliError, projectConnection, output, result, type Options } from './context'
import { writeDownloadedArchive } from './export-commands'
import { nonnegativeInteger, readJsonArray } from './input'
import { commandAt, runOperation, useProject, requireConfirmation } from './operation-commands'

type ImageFormat = 'png' | 'jpeg' | 'webp'

/** The bytes of a file the server answers with, or its own explanation. */
async function downloaded(request: Promise<Response>): Promise<Uint8Array> {
    const response = await request.catch(() => {
        throw new CliError('Could not reach the server.', 'transport_error')
    })
    return result(
        (async () => ({
            data: response.ok ? await response.bytes() : null,
            error: response.ok ? null : { value: await response.json().catch(() => undefined) },
            status: response.status,
            response,
        }))()
    )
}

const CHANGES_HELP = `
The changes are a JSON array, applied in order, all or none:
  [
    { "do": "page", "width": 1200, "height": 600, "color": "#0b3d3a" },
    { "do": "add", "layer": { "kind": "text", "text": "Low tide", "color": "#ffffff" },
      "place": { "x": "center", "y": "middle" } }
  ]
do is add, set, place, remove, order, group, ungroup, split or page. split takes a vector layer
apart into shapes and paths. A layer takes a name, and so does a
group, which can hold other groups. A wrong value is explained and nothing is changed.`

function changesOption(command: Command) {
    return command
        .requiredOption('--changes <file>', 'JSON file with the changes, or - for stdin')
        .addHelpText('after', CHANGES_HELP)
}

export function registerDesignOperations(program: Command) {
    runOperation(
        useProject(commandAt(program, 'designs list', 'List the designs of the image editor.')),
        'project',
        ({ client, projectId }) => client.api.projects({ projectId })['image-designs'].get()
    )

    const get = useProject(
        commandAt(program, 'designs get', 'Read a design: its page and its layers.')
    ).requiredOption('--design <id>', 'Design id')
    runOperation<{ design: string }>(get, 'project', ({ client, projectId, options }) =>
        client.api.projects({ projectId })['image-designs']({ designId: options.design }).get()
    )

    const compose = changesOption(
        useProject(
            commandAt(program, 'designs compose', 'Begin a design from changes to an empty page.')
        )
            .requiredOption('--name <name>', 'Name of the design')
            .option('--from <id>', 'Begin from this design or template instead')
    )
    runOperation<{ name: string; from?: string; changes: string }>(
        compose,
        'project',
        async ({ client, projectId, options }) =>
            client.api.projects({ projectId })['image-designs'].compose.post({
                name: options.name,
                ...(options.from === undefined ? {} : { from: options.from }),
                changes: await readJsonArray<never>(options.changes),
            })
    )

    const change = changesOption(
        useProject(commandAt(program, 'designs change', 'Change the layers or page of a design.'))
            .requiredOption('--design <id>', 'Design id')
            .requiredOption('--revision <number>', 'Revision last read', nonnegativeInteger)
    )
    runOperation<{ design: string; revision: number; changes: string }>(
        change,
        'project',
        async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                ['image-designs']({ designId: options.design })
                .changes.post({
                    revision: options.revision,
                    changes: await readJsonArray<never>(options.changes),
                })
    )

    const undo = useProject(
        commandAt(program, 'designs undo', 'Bring back a design as it was before its last change.')
    )
        .requiredOption('--design <id>', 'Design id')
        .requiredOption('--revision <number>', 'Revision last read', nonnegativeInteger)
    runOperation<{ design: string; revision: number }>(
        undo,
        'project',
        ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                ['image-designs']({ designId: options.design })
                .undo.post({ revision: options.revision })
    )

    useProject(
        commandAt(program, 'designs see', 'Draw a design on the server and save the picture.')
    )
        .requiredOption('--design <id>', 'Design id')
        .requiredOption('-o, --output <file>', 'Where to write the picture')
        .option('--edge <pixels>', 'Longest side of the picture (default 512)', nonnegativeInteger)
        .option('--format <format>', 'png, jpeg, webp or svg', 'png')
        .option('--force', 'Overwrite the file if it exists')
        .action(async (_local, current: Command) => {
            const options = current.optsWithGlobals<
                Options & {
                    design: string
                    output: string
                    edge?: number
                    format: ImageFormat | 'svg'
                    force?: boolean
                }
            >()
            const { projectId, fetchStream } = projectConnection(options)
            const query = new URLSearchParams({ format: options.format })
            if (options.edge !== undefined) query.set('edge', String(options.edge))
            const bytes = await downloaded(
                fetchStream(
                    `/api/projects/${encodeURIComponent(projectId)}/image-designs/${encodeURIComponent(options.design)}/picture`,
                    query
                )
            )
            await writeDownloadedArchive(options.output, bytes, { force: options.force === true })
            output(
                { file: options.output, bytes: bytes.byteLength },
                `Wrote ${options.output}, ${bytes.byteLength} bytes.`,
                options
            )
        })

    useProject(
        commandAt(
            program,
            'designs download',
            'Save a design and its pictures as one .postdot file.'
        )
    )
        .requiredOption('--design <id>', 'Design id')
        .requiredOption('-o, --output <file>', 'Where to write the file')
        .option('--force', 'Overwrite the file if it exists')
        .action(async (_local, current: Command) => {
            const options = current.optsWithGlobals<
                Options & { design: string; output: string; force?: boolean }
            >()
            const { projectId, fetchStream } = projectConnection(options)
            const bytes = await downloaded(
                fetchStream(
                    `/api/projects/${encodeURIComponent(projectId)}/image-designs/${encodeURIComponent(options.design)}/file`
                )
            )
            await writeDownloadedArchive(options.output, bytes, { force: options.force === true })
            output(
                { file: options.output, bytes: bytes.byteLength },
                `Wrote ${options.output}, ${bytes.byteLength} bytes.`,
                options
            )
        })

    useProject(
        commandAt(program, 'designs open', 'Add the design of a .postdot file to the project.')
    )
        .requiredOption('--file <file>', 'The .postdot file')
        .action(async (_local, current: Command) => {
            const options = current.optsWithGlobals<Options & { file: string }>()
            const { projectId, client } = projectConnection(options)
            const file = await openAsBlob(options.file).catch(() => {
                throw new CliError(`Cannot read ${options.file}.`, 'invalid_input', 2)
            })
            const design = await result(
                client.api.projects({ projectId })['image-designs'].file.post(undefined, {
                    headers: { 'content-type': 'application/octet-stream' },
                    fetch: { body: file },
                })
            )
            output(design, `Added ${design.name}, id ${design.id}.`, options)
        })

    const exported = useProject(
        commandAt(program, 'designs export', 'Add a design to the media library as a picture.')
    )
        .requiredOption('--design <id>', 'Design id')
        .option('--format <format>', 'png, jpeg or webp', 'png')
        .option('--edge <pixels>', 'Longest side, when smaller than the page', nonnegativeInteger)
    runOperation<{ design: string; format: ImageFormat; edge?: number }>(
        exported,
        'project',
        ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                ['image-designs']({ designId: options.design })
                .export.post({
                    format: options.format,
                    ...(options.edge === undefined ? {} : { edge: options.edge }),
                })
    )

    const update = useProject(
        commandAt(program, 'designs update', 'Rename a design, or make it a template.')
    )
        .requiredOption('--design <id>', 'Design id')
        .requiredOption('--revision <number>', 'Revision last read', nonnegativeInteger)
        .option('--name <name>', 'New name')
        .option('--template', 'Offer it to begin others from')
        .option('--no-template', 'Stop offering it as a template')
    runOperation<{ design: string; revision: number; name?: string; template?: boolean }>(
        update,
        'project',
        ({ client, projectId, options }) => {
            if (options.name === undefined && options.template === undefined)
                throw new Error('Give --name, --template or --no-template.')
            return client.api
                .projects({ projectId })
                ['image-designs']({ designId: options.design })
                .patch({
                    revision: options.revision,
                    ...(options.name === undefined ? {} : { name: options.name }),
                    ...(options.template === undefined ? {} : { isTemplate: options.template }),
                })
        }
    )

    const remove = requireConfirmation(
        useProject(
            commandAt(program, 'designs delete', 'Delete a design; its exported pictures stay.')
        ).requiredOption('--design <id>', 'Design id')
    )
    runOperation<{ design: string }>(remove, 'project', ({ client, projectId, options }) =>
        client.api.projects({ projectId })['image-designs']({ designId: options.design }).delete()
    )
}
