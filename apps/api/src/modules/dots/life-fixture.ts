import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import { createManualChannelProfile } from '@postdot/core'
import {
    createAccessStore,
    createAssistantConnectionsStore,
    createAssistantMemoryStore,
    createAssistantPeopleStore,
    createAssistantUsageStore,
    createDotLifeStore,
    createDotStore,
    createManualStore,
    createMediaAssetStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createLocalMediaStore } from '@postdot/media'

import { createApp } from '../../app'
import type { AssistantRuntime } from '../assistant/runtime'
import { createAssistantSettingsService } from '../assistant/settings'
import { createPublisherRuntime } from '../publishers/runtime'
import type { DotLife } from './life'
import type { DotMemory } from './memory'
import type { DotComplete, DotWork } from './work'

/** The real application with a dot in it: only the model, the time and the phone are played. */

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const key = new Uint8Array(32).fill(7)

export interface Seen {
    /** The message that opened the turn. */
    readonly turn: string
    readonly system: string
    /** Every message of the request. */
    readonly all: string
    /** What the tools of this turn answered, in order. */
    readonly results: readonly string[]
    readonly tools: readonly string[]
}
export type Reply = string | { readonly call: string; readonly args?: Record<string, unknown> }
/** What the model does next, from what it reads. */
export type Mind = (seen: Seen) => Reply | Promise<Reply>

const textOf = (content: unknown): string =>
    typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content.map(part => (typeof part?.text === 'string' ? part.text : '')).join('')
          : ''

export async function openDotWorld() {
    const { database } = await openTestDatabase()
    const directory = await mkdtemp(join(tmpdir(), 'postdot-dots-'))
    const world = {
        clock: Date.UTC(2027, 0, 4, 19),
        mind: (() => 'Hello.') as Mind,
        /** Answers the small questions; none by default, as when no model can. */
        small: (async () => ({ text: '' })) as DotComplete,
        seen: [] as Seen[],
        sent: [] as { line: number; at: number }[],
        errors: [] as unknown[],
        /** Resolves when the model is asked something. */
        asked: Promise.withResolvers<void>(),
    }
    const now = () => world.clock
    let calls = 0
    const provider = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        idleTimeout: 60,
        async fetch(request) {
            const { messages, tools } = (await request.json()) as {
                messages: { role: string; content: unknown }[]
                tools?: { function: { name: string } }[]
            }
            const opened = messages.findLastIndex(message => message.role === 'user')
            const seen: Seen = {
                turn: textOf(messages[opened]?.content),
                system: messages
                    .filter(message => ['system', 'developer'].includes(message.role))
                    .map(message => textOf(message.content))
                    .join('\n'),
                all: JSON.stringify(messages),
                results: messages
                    .slice(opened)
                    .filter(message => message.role === 'tool')
                    .map(message => textOf(message.content)),
                tools: (tools ?? []).map(tool => tool.function.name),
            }
            world.seen.push(seen)
            world.asked.resolve()
            const reply = await world.mind(seen)
            const chunk = (delta: object, reason: string | null) =>
                `data: ${JSON.stringify({
                    id: 'dot-fixture',
                    object: 'chat.completion.chunk',
                    model: 'fixture',
                    created: 1,
                    choices: [{ index: 0, delta, finish_reason: reason }],
                    ...(reason === null
                        ? {}
                        : {
                              usage: {
                                  prompt_tokens: 900,
                                  completion_tokens: 100,
                                  total_tokens: 1_000,
                              },
                          }),
                })}\n\n`
            const delta =
                typeof reply === 'string'
                    ? { role: 'assistant', content: reply }
                    : {
                          role: 'assistant',
                          tool_calls: [
                              {
                                  index: 0,
                                  id: `call-${++calls}`,
                                  type: 'function',
                                  function: {
                                      name: reply.call,
                                      arguments: JSON.stringify(reply.args ?? {}),
                                  },
                              },
                          ],
                      }
            return new Response(
                chunk(delta, null) +
                    chunk({}, typeof reply === 'string' ? 'stop' : 'tool_calls') +
                    'data: [DONE]\n\n',
                { headers: { 'content-type': 'text/event-stream' } }
            )
        },
    })
    const settings = await createAssistantSettingsService({
        connectionsStore: createAssistantConnectionsStore(
            database,
            createSecretCipher({ domain: 'postdot.installation-assistant', keyId: 'test-v1', key })
        ),
        memoryStore: createAssistantMemoryStore(database),
        initial: {
            provider: 'openai-compatible',
            model: 'fixture',
            baseUrl: `${provider.url}v1`,
            apiKey: 'test',
        },
    })
    const access = createAccessStore(database, { now })
    const auth = createAuth(database, { baseURL, secret, access, allowAdditionalSignups: true })

    /** One server on the database and the conversations. */
    function openServer(options: { readonly leads?: () => boolean } = {}) {
        let runtime: AssistantRuntime | undefined
        let parts: { life: DotLife; work: DotWork; memory: DotMemory } | undefined
        const app = createApp({
            auth,
            access,
            database,
            publisher: createPublisherRuntime(database, {
                apiOrigin: baseURL,
                webOrigin: 'http://localhost:5173',
                publisherEncryptionKey: key,
                publisherEncryptionKeyId: 'test-v1',
            }),
            manualStore: { now },
            media: createMediaAssetStore(
                database,
                createLocalMediaStore({
                    storeId: 'local-default',
                    rootDirectory: join(directory, 'media'),
                    maxObjectBytes: 2_000_000,
                }),
                { now }
            ),
            assistant: {
                settings,
                people: createAssistantPeopleStore(
                    database,
                    createSecretCipher({
                        domain: 'postdot.assistant-people',
                        keyId: 'test-v1',
                        key,
                    })
                ),
                directory,
                origin: baseURL,
                conversations: options.leads?.() !== false,
                onRuntime: value => {
                    runtime = value
                },
                onError: error => world.errors.push(error),
                dots: {
                    now,
                    complete: call => world.small(call),
                    reach: async (_dot, line, at) => {
                        world.sent.push({ line, at })
                    },
                    onReady: value => {
                        parts = value
                    },
                },
            },
        })
        const request = async (cookie: string, method: string, path: string, body?: unknown) => {
            const response = await app.handle(
                new Request(`${baseURL}${path}`, {
                    method,
                    headers: {
                        cookie,
                        origin: baseURL,
                        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
            )
            const text = await response.text()
            return { status: response.status, body: text === '' ? null : JSON.parse(text) }
        }
        return { app, request, runtime: () => runtime, ...parts! }
    }

    const server = openServer()
    async function signUp(name: string) {
        const response = await server.app.handle(
            new Request(`${baseURL}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    name,
                    email: `${name.toLowerCase()}@postdot.test`,
                    password: 'Password123!',
                }),
            })
        )
        const body = (await response.json()) as { user: { id: string } }
        return {
            id: body.user.id,
            cookie: response.headers
                .getSetCookie()
                .map(item => item.split(';')[0])
                .join('; '),
        }
    }
    const ada = await signUp('Ada')
    const manual = createManualStore(database, { now })

    async function project(name: string, person = ada) {
        const made = await server.request(person.cookie, 'POST', '/api/projects', {
            name,
            timeZone: 'Europe/Paris',
        })
        const id = made.body.project.id as string
        const channel = (await manual.createChannel({
            projectId: id,
            subjectId: person.id,
            name: `${name} News`,
            profile: createManualChannelProfile(),
        }))!
        return { id, channel: channel.id }
    }
    /** A post on a channel published by hand; its publication id. */
    async function post(
        at: { readonly id: string; readonly channel: string },
        text: string,
        state: 'draft' | 'planned' | 'published' = 'draft'
    ) {
        const made = (await manual.createPost({
            projectId: at.id,
            subjectId: ada.id,
            sourceContent: { body: { format: 'plain_text', text }, media: [] },
            publications: [{ channelId: at.channel, deliveryMode: 'manual' }],
        }))!
        const publicationId = made.publications[0]!.id
        if (state === 'draft') return publicationId
        const target = { projectId: at.id, publicationId, subjectId: ada.id }
        const editor = (await manual.getPublicationEditorState(at.id, publicationId, ada.id))!
        await manual.promotePublicationDraft({
            ...target,
            expectedRevision: editor.draft.revision,
            scheduledAt: world.clock + 86_400_000,
        })
        if (state === 'published') await manual.publishManualPublication(target)
        return publicationId
    }
    async function comment(at: { readonly id: string }, publicationId: string, text: string) {
        const id = `at://comment/${crypto.randomUUID()}`
        await database.sql
            .statement(
                `insert into project_inbox_comments (project_id, publication_id, comment_uri, depth,
                    author_handle, body, published_at, can_reply, fetched_at)
                 values (?1, ?2, ?3, 1, 'lea.test', ?4, ?5, 1, ?5)`
            )
            .run(at.id, publicationId, id, text, world.clock)
        return id
    }

    return Object.assign(world, {
        database,
        settings,
        server,
        openServer,
        signUp,
        ada,
        manual,
        project,
        post,
        comment,
        access,
        store: createDotStore(database),
        rows: createDotLifeStore(database),
        usage: createAssistantUsageStore(database, { now }),
        /** Time goes by, then the server looks around until nothing moves. */
        async later(ms: number, on: Pick<typeof server, 'life'> = server) {
            world.clock += ms
            await on.life.pass()
            await on.life.settled()
        },
        async close() {
            await server.runtime()?.close()
            await provider.stop(true)
            await closeTestDatabase(database)
            await rm(directory, { recursive: true, force: true })
        },
    })
}

export type DotWorld = Awaited<ReturnType<typeof openDotWorld>>
