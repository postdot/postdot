import type { Command } from 'commander'

import { output, projectConnection, result, type Options } from './context'
import { writeDownloadedArchive } from './export-commands'
import { nonnegativeInteger, readJsonObject } from './input'
import { commandAt, parseBoolean, runOperation, useProject } from './operation-commands'

const CONTENT_HELP = `
The content is a JSON object with only what changes:
  {
    "title": "Field notes",
    "description": "A quarterly about coasts.",
    "links": [
      { "label": "Read the summer issue", "url": "https://example.com", "featured": true },
      { "label": "Write to us", "url": "mailto:hello@example.com" }
    ],
    "channelIds": ["channel-id"],
    "postCount": 6,
    "hiddenPostIds": [],
    "pinnedPostId": null,
    "appearance": "auto",
    "accent": "blue",
    "showCredit": true,
    "allowIndexing": false
  }
links are replaced as a whole. appearance is auto, light, dark or color; accent is ink, blue, violet,
pink, red, orange, green or teal; postCount is 0, 3, 6 or 9.`

export function registerLinksPageCommands(program: Command) {
    runOperation(
        useProject(commandAt(program, 'projects links-page get', 'Read the public page of links.')),
        'project',
        ({ client, projectId }) => client.api.projects({ projectId })['links-page'].get()
    )

    runOperation(
        useProject(
            commandAt(
                program,
                'projects links-page channels',
                'List the channels that can feed the page, and why the others cannot.'
            )
        ),
        'project',
        ({ client, projectId }) => client.api.projects({ projectId })['links-page'].channels.get()
    )

    const save = useProject(
        commandAt(
            program,
            'projects links-page save',
            'Change the public page of links, turn it on or off, or rename it.'
        )
    )
        .requiredOption('--revision <number>', 'Revision last read', nonnegativeInteger)
        .option('--content <file>', 'JSON file with what changes, or - for stdin')
        .option('--name <name>', 'What follows /l/ in the address (project owners)')
        .option(
            '--enabled <boolean>',
            'Whether anybody can open the page (project owners)',
            parseBoolean
        )
        .addHelpText('after', CONTENT_HELP)
    runOperation<{ revision: number; content?: string; name?: string; enabled?: boolean }>(
        save,
        'project',
        async ({ client, projectId, options }) =>
            client.api.projects({ projectId })['links-page'].put({
                revision: options.revision,
                ...(options.name === undefined ? {} : { name: options.name }),
                ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
                ...(options.content === undefined
                    ? {}
                    : { content: await readJsonObject<never>(options.content) }),
            })
    )

    useProject(
        commandAt(
            program,
            'projects links-page preview',
            'Write the page as it would be to an HTML file, without saving it.'
        )
    )
        .option('--content <file>', 'JSON file with what changes, or - for stdin')
        .requiredOption('-o, --output <file>', 'Where to write the page')
        .option('--force', 'Overwrite the file if it exists')
        .addHelpText('after', CONTENT_HELP)
        .action(async (_local, current: Command) => {
            const options = current.optsWithGlobals<
                Options & { content?: string; output: string; force?: boolean }
            >()
            const { client, projectId } = projectConnection(options)
            const content =
                options.content === undefined ? {} : await readJsonObject<never>(options.content)
            const { html, posts } = await result(
                client.api.projects({ projectId })['links-page'].preview.post({ content })
            )
            await writeDownloadedArchive(options.output, new TextEncoder().encode(html), {
                force: options.force === true,
            })
            output({ file: options.output, posts }, `Wrote ${options.output}.`, options)
        })
}
