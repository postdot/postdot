import type { Command } from 'commander'

import {
    CliError,
    output,
    positiveInteger,
    projectConnection,
    result,
    type Options,
} from './context'

const projectOption = [
    '--project <id>',
    'Project identifier (or POSTDOT_PROJECT / profile default)',
] as const

/** Project webhooks (SPEC-014): owners and API keys with `webhook:manage`. */
export function registerWebhookCommands(program: Command) {
    const webhooks = program
        .command('webhooks')
        .description('Send project events to your tools, signed and retried.')

    webhooks
        .command('list')
        .description('List the project webhooks.')
        .option(...projectOption)
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options>()
            const { client, projectId } = projectConnection(options)
            const body = await result(client.api.projects({ projectId }).webhooks.get())
            output(
                body,
                body.webhooks.length === 0
                    ? 'No webhook.'
                    : body.webhooks
                          .map(
                              webhook =>
                                  `${webhook.id}\t${webhook.state}\t${webhook.url}\t${webhook.events.join(',')}`
                          )
                          .join('\n'),
                options
            )
        })

    webhooks
        .command('create')
        .description('Add a webhook. Prints its signing secret once.')
        .option(...projectOption)
        .requiredOption('--url <url>', 'HTTPS endpoint that receives the events')
        .requiredOption(
            '--events <types>',
            'Comma-separated event types, for example publication.due,publication.published'
        )
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { url: string; events: string }>()
            const events = options.events
                .split(',')
                .map(value => value.trim())
                .filter(Boolean)
            if (events.length === 0)
                throw new CliError('--events needs at least one event type.', 'invalid_input', 2)
            const { client, projectId } = projectConnection(options)
            const route = client.api.projects({ projectId }).webhooks
            // The server checks the event names and answers with the accepted list.
            const body = await result(
                route.post({
                    url: options.url,
                    events: events as Parameters<typeof route.post>[0]['events'],
                })
            )
            output(
                body,
                `Created webhook ${body.webhook.id}. Signing secret (shown once):\n\n${body.secret}`,
                options
            )
        })

    for (const action of ['pause', 'resume'] as const) {
        const command = webhooks
            .command(action)
            .description(
                action === 'pause'
                    ? 'Stop sending events; they wait until you resume.'
                    : 'Send again, starting from the first event not delivered.'
            )
            .option(...projectOption)
            .requiredOption('--webhook <id>', 'Webhook identifier')
        if (action === 'pause') command.option('--reason <text>', 'Reason for pausing delivery')
        command.action(async (_options, current: Command) => {
            const options = current.optsWithGlobals<
                Options & { webhook: string; reason?: string }
            >()
            const { client, projectId } = projectConnection(options)
            const route = client.api.projects({ projectId }).webhooks({
                webhookId: options.webhook,
            })
            const body =
                action === 'pause'
                    ? await result(
                          route.pause.post(
                              options.reason === undefined ? undefined : { reason: options.reason }
                          )
                      )
                    : await result(route.resume.post())
            output(body, `Webhook ${options.webhook}: ${body.webhook.state}.`, options)
        })
    }

    webhooks
        .command('rotate-secret')
        .description('Replace the signing secret; the previous one works for 24 hours.')
        .option(...projectOption)
        .requiredOption('--webhook <id>', 'Webhook identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { webhook: string }>()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .webhooks({ webhookId: options.webhook })
                    ['rotate-secret'].post()
            )
            output(body, `New signing secret (shown once):\n\n${body.secret}`, options)
        })

    webhooks
        .command('delete')
        .description('Delete a webhook and its delivery log.')
        .option(...projectOption)
        .requiredOption('--webhook <id>', 'Webhook identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { webhook: string }>()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api.projects({ projectId }).webhooks({ webhookId: options.webhook }).delete()
            )
            output(body, `Deleted webhook ${options.webhook}.`, options)
        })

    webhooks
        .command('deliveries')
        .description('Show the last delivery attempts.')
        .option(...projectOption)
        .requiredOption('--webhook <id>', 'Webhook identifier')
        .option('--limit <n>', 'Number of delivery attempts', positiveInteger)
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { webhook: string; limit?: number }>()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .webhooks({ webhookId: options.webhook })
                    .deliveries.get({ query: { limit: options.limit } })
            )
            output(
                body,
                body.deliveries.length === 0
                    ? 'Nothing sent yet.'
                    : body.deliveries
                          .map(
                              delivery =>
                                  `${new Date(delivery.createdAt).toISOString()}\t${delivery.eventType}\t${delivery.status}\t${delivery.responseStatus ?? '-'}\t${delivery.id}`
                          )
                          .join('\n'),
                options
            )
        })

    webhooks
        .command('test')
        .description('Send a webhook.test event now and show the answer.')
        .option(...projectOption)
        .requiredOption('--webhook <id>', 'Webhook identifier')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<Options & { webhook: string }>()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .webhooks({ webhookId: options.webhook })
                    .test.post()
            )
            output(
                body,
                `Test event ${body.delivery.status} (HTTP ${body.delivery.responseStatus ?? '-'}).`,
                options
            )
        })

    webhooks
        .command('redeliver')
        .description('Send the event of an earlier delivery again.')
        .option(...projectOption)
        .requiredOption('--webhook <id>', 'Webhook identifier')
        .requiredOption('--delivery <id>', 'Delivery identifier from webhooks deliveries')
        .action(async (_options, command: Command) => {
            const options = command.optsWithGlobals<
                Options & { webhook: string; delivery: string }
            >()
            const { client, projectId } = projectConnection(options)
            const body = await result(
                client.api
                    .projects({ projectId })
                    .webhooks({ webhookId: options.webhook })
                    .deliveries({ deliveryId: options.delivery })
                    .redeliver.post()
            )
            output(
                body,
                `Redelivery ${body.delivery.status} (HTTP ${body.delivery.responseStatus ?? '-'}).`,
                options
            )
        })
}
