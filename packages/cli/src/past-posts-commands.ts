import { Option, type Command } from 'commander'

import { positiveInteger } from './input'
import { commandAt, requireConfirmation, runOperation, useProject } from './operation-commands'

const RANGES = { '3-months': '3_months', '1-year': '1_year', all: 'all' } as const

export function registerPastPostsCommands(program: Command) {
    const at = (name: string, description: string) =>
        useProject(commandAt(program, `channels past-posts ${name}`, description)).requiredOption(
            '-c, --channel <id>',
            'Channel ID'
        )

    runOperation(
        useProject(
            commandAt(
                program,
                'channels past-posts list',
                'List the channels whose past posts were brought, or are on their way.'
            )
        ),
        'project',
        ({ client, projectId }) => client.api.projects({ projectId })['past-posts'].get()
    )

    runOperation<{ channel: string }>(
        at('get', 'Tell what can be brought from the network, and where an import stands.'),
        'project',
        ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                ['past-posts'].get()
    )

    runOperation<{
        channel: string
        range: keyof typeof RANGES
        pictures: boolean
        maximum?: number
    }>(
        at('bring', 'Bring what the account already published. Runs on the server.')
            .addOption(
                new Option('--range <range>', 'How far back')
                    .choices(Object.keys(RANGES))
                    .default('3-months')
            )
            .option('--no-pictures', 'Leave the pictures on the network')
            .option(
                '--maximum <number>',
                'Posts read at most; required where the network bills each one',
                positiveInteger
            ),
        'project',
        ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                ['past-posts'].post({
                    range: RANGES[options.range],
                    copyPictures: options.pictures,
                    ...(options.maximum === undefined ? {} : { maximum: options.maximum }),
                })
    )

    runOperation<{ channel: string }>(
        at('stop', 'Stop an import. What arrived stays.'),
        'project',
        ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                ['past-posts'].stop.post()
    )

    runOperation<{ channel: string }>(
        requireConfirmation(
            at(
                'remove',
                'Remove the imported posts nobody worked on from Postdot. Nothing leaves the network.'
            )
        ),
        'project',
        ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .channels({ channelId: options.channel })
                ['past-posts'].delete()
    )
}
