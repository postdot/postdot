import { Option, type Command } from 'commander'

import { positiveInteger } from './input'
import { commandAt, requireConfirmation, runOperation } from './operation-commands'

/**
 * `postdot assistant conversation ...` (SPEC-021 step 4).
 *
 * These commands drive the shared Assistant conversation contract: the same routes, the same
 * stable cursors and the same key-authorized actions Studio uses. Every route needs the
 * `shared-assistant-conversations` Labs feature, live project access and a capability on the
 * API key, so a command never widens what the caller may do. Destructive commands require
 * `--confirm`, which is the noninteractive confirmation of an effect.
 */
export function registerAssistantConversationCommands(program: Command) {
    const list = commandAt(
        program,
        'assistant conversation list',
        'List shared Assistant conversations.'
    )
    list.addOption(new Option('--project <id>', 'Only conversations of this project'))
        .addOption(new Option('--channel <id>', 'Only conversations of this channel'))
        .addOption(new Option('--archived', 'Include archived conversations'))
    runOperation<{ project?: string; channel?: string; archived?: boolean }>(
        list,
        'instance',
        ({ client, options }) =>
            // A project-restricted key lists through its project-qualified route; the
            // unqualified list is refused for it. Without --project the plain list applies.
            options.project === undefined
                ? client.api.assistant.shared.conversations.get({
                      query: {
                          ...(options.channel === undefined ? {} : { channel: options.channel }),
                          ...(options.archived === undefined ? {} : { archived: options.archived }),
                      },
                  })
                : client.api
                      .projects({ projectId: options.project })
                      .assistant.shared.conversations.get({
                          query: {
                              ...(options.channel === undefined
                                  ? {}
                                  : { channel: options.channel }),
                              ...(options.archived === undefined
                                  ? {}
                                  : { archived: options.archived }),
                          },
                      })
    )

    const get = commandAt(program, 'assistant conversation get', 'Read one shared conversation.')
    get.addOption(
        new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
    )
    runOperation<{ conversation: string }>(get, 'instance', ({ client, options }) =>
        client.api.assistant.shared.conversations({ conversationId: options.conversation }).get()
    )

    const history = commandAt(
        program,
        'assistant conversation history',
        'Read committed messages after a stable cursor.'
    )
    history
        .addOption(
            new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
        )
        .addOption(
            new Option('--after <position>', 'Resume after this server order').argParser(Number)
        )
    runOperation<{ conversation: string; after?: number }>(
        history,
        'instance',
        ({ client, options }) =>
            client.api.assistant.shared
                .conversations({ conversationId: options.conversation })
                .messages.get({
                    query: options.after === undefined ? {} : { after: options.after },
                })
    )

    const status = commandAt(
        program,
        'assistant conversation status',
        'Read the running turn, the queue, the approval cards and the event cursor.'
    )
    status.addOption(
        new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
    )
    runOperation<{ conversation: string }>(status, 'instance', ({ client, options }) =>
        client.api.assistant.shared
            .conversations({ conversationId: options.conversation })
            .status.get()
    )

    const search = commandAt(
        program,
        'assistant conversation search',
        'Search shared titles and committed messages within your scope.'
    )
    search
        .addOption(new Option('--query <text>', 'Words to search for').makeOptionMandatory())
        .addOption(new Option('--project <id>', 'Only conversations of this project'))
        .addOption(new Option('--channel <id>', 'Only conversations of this channel'))
    runOperation<{ query: string; project?: string; channel?: string }>(
        search,
        'instance',
        ({ client, options }) =>
            options.project === undefined
                ? client.api.assistant.shared.search.get({
                      query: {
                          q: options.query,
                          ...(options.channel === undefined ? {} : { channel: options.channel }),
                      },
                  })
                : client.api.projects({ projectId: options.project }).assistant.shared.search.get({
                      query: {
                          q: options.query,
                          ...(options.channel === undefined ? {} : { channel: options.channel }),
                      },
                  })
    )

    const create = commandAt(
        program,
        'assistant conversation create',
        'Start a shared conversation in a project, a channel or a project set.'
    )
    create
        .addOption(new Option('--title <title>', 'Conversation title').makeOptionMandatory())
        .addOption(
            new Option(
                '--connection <id>',
                'Assistant connection identifier (default: installation default)'
            )
        )
        .addOption(
            new Option('--model <model>', 'Model identifier (default: installation default)')
        )
        .option('--reasoning-level <level>', 'Reasoning level supported by the model')
        .addOption(new Option('--project <id>', 'One project to share with'))
        .addOption(new Option('--channel <id>', 'Channel of --project to share with'))
        .addOption(new Option('--project-ids <ids>', 'Comma-separated projects to share with'))
    requireConfirmation(create)
    runOperation<{
        title: string
        connection?: string
        model?: string
        reasoningLevel?: string
        project?: string
        channel?: string
        projectIds?: string
    }>(create, 'instance', ({ client, options }) =>
        client.api.assistant.shared.conversations.post({
            title: options.title,
            ...(options.connection === undefined ? {} : { connectionId: options.connection }),
            ...(options.model === undefined ? {} : { model: options.model }),
            reasoningLevel: options.reasoningLevel === 'default' ? null : options.reasoningLevel,
            ...(options.project === undefined ? {} : { projectId: options.project }),
            ...(options.channel === undefined ? {} : { channelId: options.channel }),
            ...(options.projectIds === undefined
                ? {}
                : { projectIds: String(options.projectIds).split(',').filter(Boolean) }),
        })
    )

    const send = commandAt(
        program,
        'assistant conversation send',
        'Send one message. Reuse the send id to retry the same content.'
    )
    send.addOption(
        new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
    )
        .addOption(
            new Option('--send-id <id>', 'Client send identifier for retries').makeOptionMandatory()
        )
        .addOption(new Option('--message <text>', 'Message text').makeOptionMandatory())
    runOperation<{ conversation: string; sendId: string; message: string }>(
        send,
        'instance',
        ({ client, options }) =>
            client.api.assistant.shared
                .conversations({ conversationId: options.conversation })
                .messages.post({ sendId: options.sendId, content: options.message })
    )

    const update = commandAt(
        program,
        'assistant conversation update',
        'Rename, re-model or narrow the scope of a shared conversation.'
    )
    update
        .addOption(
            new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
        )
        .addOption(
            new Option('--revision <n>', 'Current revision').argParser(Number).makeOptionMandatory()
        )
        .option('--reasoning-level <level>', 'Model reasoning level, or default to reset it')
        .addOption(new Option('--title <title>', 'New title'))
        .addOption(new Option('--connection <id>', 'Assistant connection identifier'))
        .addOption(new Option('--model <model>', 'Model identifier'))
        .addOption(new Option('--project <id>', 'Narrow the scope to one project'))
        .addOption(new Option('--channel <id>', 'Narrow the scope to a channel of --project'))
        .addOption(
            new Option('--project-ids <ids>', 'Comma-separated projects to narrow the scope to')
        )
        .addOption(new Option('--private', 'Narrow the audience to you alone'))
    requireConfirmation(update)
    runOperation<{
        conversation: string
        revision: number
        title?: string
        connection?: string
        model?: string
        reasoningLevel?: string
        project?: string
        channel?: string
        projectIds?: string
        private?: boolean
    }>(update, 'instance', ({ client, options }) =>
        client.api.assistant.shared.conversations({ conversationId: options.conversation }).patch({
            revision: options.revision,
            ...(options.title === undefined ? {} : { title: options.title }),
            ...(options.connection === undefined ? {} : { connectionId: options.connection }),
            ...(options.model === undefined ? {} : { model: options.model }),
            reasoningLevel: options.reasoningLevel === 'default' ? null : options.reasoningLevel,
            ...(options.project === undefined ? {} : { projectId: options.project }),
            ...(options.channel === undefined ? {} : { channelId: options.channel }),
            ...(options.projectIds === undefined
                ? {}
                : { projectIds: String(options.projectIds).split(',').filter(Boolean) }),
            ...(options.private === undefined ? {} : { private: options.private }),
        })
    )

    const lifecycle = commandAt(
        program,
        'assistant conversation lifecycle',
        'Archive or restore a shared conversation.'
    )
    lifecycle
        .addOption(
            new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
        )
        .addOption(
            new Option('--revision <n>', 'Current revision').argParser(Number).makeOptionMandatory()
        )
        .addOption(new Option('--restore', 'Restore instead of archiving'))
    requireConfirmation(lifecycle)
    runOperation<{ conversation: string; revision: number; restore?: boolean }>(
        lifecycle,
        'instance',
        ({ client, options }) =>
            client.api.assistant.shared
                .conversations({ conversationId: options.conversation })
                .lifecycle.post({
                    revision: options.revision,
                    state: options.restore === true ? 'active' : 'archived',
                })
    )

    const stop = commandAt(
        program,
        'assistant conversation stop',
        'Stop an active answer or cancel a queued turn.'
    )
    stop.addOption(
        new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
    ).addOption(
        new Option('--position <n>', 'Turn position').argParser(Number).makeOptionMandatory()
    )
    requireConfirmation(stop)
    runOperation<{ conversation: string; position: number }>(
        stop,
        'instance',
        ({ client, options }) =>
            client.api.assistant.shared
                .conversations({ conversationId: options.conversation })
                .stop.post({ position: options.position })
    )

    const decide = commandAt(
        program,
        'assistant conversation decide',
        'Approve or decline a parked effect of your own turn.'
    )
    decide
        .addOption(
            new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
        )
        .addOption(
            new Option('--position <n>', 'Turn position').argParser(Number).makeOptionMandatory()
        )
        .addOption(new Option('--call-id <id>', 'Pinned tool call id').makeOptionMandatory())
        .addOption(new Option('--decline', 'Decline instead of approving'))
    requireConfirmation(decide)
    runOperation<{
        conversation: string
        position: number
        callId: string
        decline?: boolean
    }>(decide, 'instance', ({ client, options }) =>
        client.api.assistant.shared
            .conversations({ conversationId: options.conversation })
            .approvals({ callId: options.callId })({
                decision: options.decline === true ? 'decline' : 'approve',
            })
            .post({ position: options.position })
    )

    const join = commandAt(
        program,
        'assistant conversation join',
        'Join the participant roster of a shared conversation.'
    )
    join.addOption(
        new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
    )
    requireConfirmation(join)
    runOperation<{ conversation: string }>(join, 'instance', ({ client, options }) =>
        client.api.assistant.shared
            .conversations({ conversationId: options.conversation })
            .participants.post({})
    )

    const leave = commandAt(
        program,
        'assistant conversation leave',
        'Leave the participant roster of a shared conversation.'
    )
    leave.addOption(
        new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
    )
    requireConfirmation(leave)
    runOperation<{ conversation: string }>(leave, 'instance', ({ client, options }) =>
        client.api.assistant.shared
            .conversations({ conversationId: options.conversation })
            .participants.me.delete()
    )

    runOperation(
        commandAt(
            program,
            'assistant conversation models',
            'List the models a conversation can use.'
        ),
        'instance',
        ({ client }) => client.api.assistant.shared.models.get()
    )

    const mentions = commandAt(
        program,
        'assistant conversation mentions',
        'List the people you may mention in a conversation.'
    )
    mentions.addOption(
        new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
    )
    runOperation<{ conversation: string }>(mentions, 'instance', ({ client, options }) =>
        client.api.assistant.shared['mention-candidates'].get({
            query: { conversationId: options.conversation },
        })
    )

    const inbox = commandAt(program, 'assistant conversation inbox', 'Read your mention inbox.')
    inbox
        .addOption(new Option('--unread', 'Only unread notices'))
        .addOption(new Option('--limit <n>', 'Maximum notices').argParser(Number))
    runOperation<{ unread?: boolean; limit?: number }>(inbox, 'instance', ({ client, options }) =>
        client.api.assistant.shared.inbox.get({
            query: {
                ...(options.unread === undefined ? {} : { unread: options.unread }),
                ...(options.limit === undefined ? {} : { limit: options.limit }),
            },
        })
    )

    const read = commandAt(program, 'assistant conversation read', 'Mark one mention as read.')
        .requiredOption('--conversation <id>', 'Conversation identifier')
        .requiredOption('--position <n>', 'Position of the mention', positiveInteger)
    requireConfirmation(read)
    runOperation<{ conversation: string; position: number }>(
        read,
        'instance',
        ({ client, options }) =>
            client.api.assistant.shared.inbox.read.post({
                conversationId: options.conversation,
                position: options.position,
            })
    )
    const readAll = commandAt(
        program,
        'assistant conversation read-all',
        'Mark every readable mention as read.'
    )
    requireConfirmation(readAll)
    runOperation(readAll, 'instance', ({ client }) => client.api.assistant.shared.inbox.read.post())

    const remove = commandAt(
        program,
        'assistant conversation delete',
        'Permanently delete an archived shared conversation.'
    )
    remove
        .addOption(
            new Option('--conversation <id>', 'Conversation identifier').makeOptionMandatory()
        )
        .addOption(
            new Option('--revision <n>', 'Current revision').argParser(Number).makeOptionMandatory()
        )
    requireConfirmation(remove)
    runOperation<{ conversation: string; revision: number }>(
        remove,
        'instance',
        ({ client, options }) =>
            client.api.assistant.shared
                .conversations({ conversationId: options.conversation })
                .delete(
                    {},
                    { query: { revision: options.revision, confirm: options.conversation } }
                )
    )
}
