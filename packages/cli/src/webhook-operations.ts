import { type Command } from 'commander'

import { CliError } from './context'
import { commaSeparatedIds } from './input'
import { commandAt, runOperation, useProject, requireConfirmation } from './operation-commands'

export function registerWebhookOperations(program: Command) {
    {
        const command = useProject(
            commandAt(program, 'webhooks show', 'Get a project webhook subscription.')
        )
        command.requiredOption('--webhook <value>', 'Webhook id')
        runOperation<{ webhook: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api.projects({ projectId }).webhooks({ webhookId: options.webhook }).get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'webhooks update',
                'Update a project webhook subscription URL or subscribed events.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--webhook <value>', 'Webhook id')
        command.option('--url <value>', 'HTTPS destination URL')
        command.option('--events <value>', 'Comma-separated event types', commaSeparatedIds)
        runOperation<{ webhook: string; url?: string; events?: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) => {
                if (options.url === undefined && options.events === undefined)
                    throw new CliError('Supply --url or --events.', 'invalid_input', 2)
                const route = client.api
                    .projects({ projectId })
                    .webhooks({ webhookId: options.webhook })
                return route.patch({
                    url: options.url,
                    events: options.events as NonNullable<
                        Parameters<typeof route.patch>[0]
                    >['events'],
                })
            }
        )
    }
}
