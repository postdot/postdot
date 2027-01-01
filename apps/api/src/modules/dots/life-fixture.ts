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
    createInstallationLabsSettingsStore,
    createManualStore,
    createMediaAssetStore,
    createProjectBrowserSessionsStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import { createApp } from '../../app'
import { createAssistantBrowser } from '../assistant/browser'
import type { AssistantRuntime } from '../assistant/runtime'
import { createAssistantSettingsService } from '../assistant/settings'
import type { IdentityImageResolver } from '../identity-images/resolver'
import { createProjectBrowserAccessGate } from '../projects/browser-access'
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
export type Reply =
    | string
    | { readonly call: string; readonly args?: Record<string, unknown> }
    /** Starts to write, then goes on for ever: only a stop ends it. */
    | { readonly starts: string }
/** What the model does next, from what it reads. */
export type Mind = (seen: Seen) => Reply | Promise<Reply>

const textOf = (content: unknown): string =>
    typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content.map(part => (typeof part?.text === 'string' ? part.text : '')).join('')
          : ''

/** What a browser was told, and by whom: the archive names the session. */
export interface BrowserCall {
    readonly archive: string
    readonly action: string
    readonly input: Readonly<Record<string, unknown>>
}

/** A browser service with one page for each session; a control named "send" sends something. */
function openBrowser() {
    const calls: BrowserCall[] = []
    const pages = new Map<string, string>()
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        async fetch(request) {
            const { id, action, ...input } = (await request.json()) as Record<string, string>
            if (id === undefined || action === undefined)
                return Response.json({ error: 'Invalid browser session' }, { status: 400 })
            calls.push({ archive: id, action, input })
            if (action === 'open')
                pages.set(
                    id,
                    input.url === 'https://shop.example/redirects-inside'
                        ? 'https://internal.example/secret'
                        : input.url!
                )
            if (action === 'probeSubmit')
                return Response.json({
                    wouldSubmit: input.selector === 'send',
                    ...(input.selector === 'nowhere' ? { missing: true } : {}),
                })
            return Response.json({
                url: pages.get(id) ?? 'about:blank',
                text:
                    pages.get(id) === 'https://internal.example/secret' ? 'Inside page' : 'A page',
            })
        },
    })
    return {
        calls,
        pages,
        config: { origin: server.url.origin, token: 'browser-token'.repeat(3) },
        server,
    }
}

const onePixel =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

export async function openDotWorld(
    has: {
        /** No assistant is configured: the bots exist, but no model can be reached. */
        readonly assistant?: boolean
        /** The installation has a browser service. */
        readonly browser?: boolean
        /** Its connection makes pictures. */
        readonly pictures?: boolean
        /** Optional stubbed resolver for website favicon fetching tests. */
        readonly identityImageResolver?: IdentityImageResolver
    } = {}
) {
    const { database } = await openTestDatabase()
    const browser = openBrowser()
    const labsSettings = createInstallationLabsSettingsStore(database, {
        initialEnabledFeatures: [
            ...(has.browser ? (['assistant-browser'] as const) : []),
            ...(has.pictures ? (['assistant-media-generation'] as const) : []),
        ],
    })
    const directory = await mkdtemp(join(tmpdir(), 'postdot-dots-'))
    const world = {
        clock: Date.UTC(2027, 0, 4, 19),
        mind: (() => 'Hello.') as Mind,
        /** Answers the small questions; none by default, as when no model can. */
        small: (async () => ({ text: '' })) as DotComplete,
        seen: [] as Seen[],
        sent: [] as { line: number; at: number }[],
        /** Alert channels that can ring this person (e.g. `['mobile']`, `['email']`, or `[]`). */
        rings: [] as string[],
        /** The public web that accounts are read from, by address: its type and its body. */
        web: new Map<string, readonly [type: string, body: string]>(),
        errors: [] as unknown[],
        /** The pictures that were paid for. */
        pictures: [] as string[],
        browser,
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
                tools?: { function?: { name: string } }[]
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
                tools: (tools ?? []).flatMap(tool => tool.function?.name ?? []),
            }
            world.seen.push(seen)
            world.asked.resolve()
            // A mind that throws is a provider that fails: answer 500, as one would.
            let reply: Awaited<ReturnType<Mind>>
            try {
                reply = await world.mind(seen)
            } catch {
                return new Response('provider down', { status: 500 })
            }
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
            if (typeof reply === 'object' && 'starts' in reply) {
                const opening = new TextEncoder().encode(
                    chunk({ role: 'assistant', content: reply.starts }, null)
                )
                return new Response(
                    new ReadableStream({ start: controller => controller.enqueue(opening) }),
                    { headers: { 'content-type': 'text/event-stream' } }
                )
            }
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
        ...(has.assistant === false
            ? {}
            : {
                  initial: {
                      provider: has.pictures ? 'openrouter' : 'openai-compatible',
                      // One that OpenRouter serves in the format the stand-in speaks.
                      model: has.pictures ? '' : 'fixture',
                      ...(has.pictures ? {} : { baseUrl: `${provider.url}v1` }),
                      apiKey: 'test',
                  },
              }),
    })
    /** The same stand-in, in the other format a provider may speak. */
    async function speakMessages(body: object): Promise<Response> {
        const { system, messages, tools } = body as {
            system?: unknown
            messages: { role: string; content: unknown }[]
            tools?: { name: string }[]
        }
        const response = await network(`${provider.url}v1/chat/completions`, {
            method: 'POST',
            body: JSON.stringify({
                messages: [
                    { role: 'system', content: system },
                    ...messages.flatMap(({ role, content }) =>
                        Array.isArray(content) && content[0]?.type === 'tool_result'
                            ? content.map(part => ({ role: 'tool', content: part.content }))
                            : [{ role, content }]
                    ),
                ],
                tools: tools?.map(({ name }) => ({ function: { name } })),
            }),
        })
        const [first = ''] = (await response.text()).split('\n\n')
        const { delta } = JSON.parse(first.slice('data: '.length)).choices[0]
        const call = delta.tool_calls?.[0]
        const events: Record<string, unknown>[] = [
            {
                type: 'message_start',
                message: { id: 'm', role: 'assistant', content: [], usage: { input_tokens: 1 } },
            },
            {
                type: 'content_block_start',
                index: 0,
                content_block: call
                    ? { type: 'tool_use', id: call.id, name: call.function.name, input: {} }
                    : { type: 'text', text: '' },
            },
            {
                type: 'content_block_delta',
                index: 0,
                delta: call
                    ? { type: 'input_json_delta', partial_json: call.function.arguments }
                    : { type: 'text_delta', text: delta.content },
            },
            { type: 'content_block_stop', index: 0 },
            {
                type: 'message_delta',
                delta: { stop_reason: call ? 'tool_use' : 'end_turn' },
                usage: { output_tokens: 1 },
            },
            { type: 'message_stop' },
        ]
        return new Response(
            events
                .map(event => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
                .join(''),
            { headers: { 'content-type': 'text/event-stream' } }
        )
    }
    // The network of the only provider that makes pictures, which has no address of its own to set.
    const network = globalThis.fetch
    if (has.pictures)
        globalThis.fetch = Object.assign(
            async (input: string | URL | Request, init?: RequestInit) => {
                const request = new Request(input as string, init)
                if (new URL(request.url).host !== 'openrouter.ai') return network(request)
                const asked = await request.text()
                const body = JSON.parse(asked) as {
                    modalities?: unknown
                    messages: { content: { text: string }[] }[]
                }
                if (body.modalities === undefined) return speakMessages(body)
                world.pictures.push(body.messages[0]!.content[0]!.text)
                return Response.json({
                    choices: [
                        {
                            finish_reason: 'stop',
                            message: {
                                images: [
                                    { image_url: { url: `data:image/png;base64,${onePixel}` } },
                                ],
                            },
                        },
                    ],
                })
            },
            { preconnect: network.preconnect }
        )
    const access = createAccessStore(database, { now })
    const browserSessions = createProjectBrowserSessionsStore(
        database,
        createSecretCipher({ domain: 'postdot.project-browser-session', keyId: 'test-v1', key })
    )
    const browserAccess = createProjectBrowserAccessGate({
        access,
        botOwner: async id => (await createDotStore(database).read(id))?.userId ?? null,
    })
    const auth = createAuth(database, {
        baseURL,
        secret,
        access,
        allowAdditionalSignups: 'members',
    })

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
            labsSettings,
            accountOrigins: [baseURL],
            sourceOwnOrigins: ['https://postdot.local'],
            accountHttp: {
                async request(address) {
                    const page = world.web.get(address)
                    return {
                        status: page === undefined ? 404 : 200,
                        url: address,
                        headers: { 'content-type': page?.[0] ?? 'text/plain' },
                        body: new TextEncoder().encode(page?.[1] ?? ''),
                        bodyTruncated: false,
                    }
                },
            },
            sourceResolveHostname: async hostname =>
                hostname === 'internal.example'
                    ? [{ address: '10.0.0.8', family: 4 as const }]
                    : [{ address: '93.184.216.34', family: 4 as const }],
            feedResolveHostname: async hostname =>
                hostname === 'internal.example'
                    ? [{ address: '10.0.0.8', family: 4 as const }]
                    : [{ address: '93.184.216.34', family: 4 as const }],
            ...(has.identityImageResolver === undefined
                ? {}
                : { identityImageResolver: has.identityImageResolver }),
            ...(has.browser ? { browserService: browser.config, browserSessions } : {}),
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
                ...(has.browser
                    ? {
                          browser: createAssistantBrowser({
                              ...browser.config,
                              sessions: browserSessions,
                              authorize: browserAccess.canUse,
                          }),
                      }
                    : {}),
                dots: {
                    now,
                    complete: call => world.small(call),
                    rings: async () => [...world.rings],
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
                        // As every browser asks.
                        'accept-encoding': 'gzip, br',
                        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
            )
            const bytes = new Uint8Array(await response.arrayBuffer())
            const text = new TextDecoder().decode(
                response.headers.get('content-encoding') === 'gzip' ? Bun.gunzipSync(bytes) : bytes
            )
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

    async function project(
        name: string,
        person = ada,
        /** Nothing says how it speaks: a post is then shown in several versions first. */
        voiceless = false
    ) {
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
        if (!voiceless)
            await server.request(person.cookie, 'POST', `/api/projects/${id}/guidelines`, {
                topic: 'tone',
                statement: 'Plain words.',
            })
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
        browserSessions,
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
            globalThis.fetch = network
            await provider.stop(true)
            await browser.server.stop(true)
            await closeTestDatabase(database)
            await rm(directory, { recursive: true, force: true })
        },
    })
}

export type DotWorld = Awaited<ReturnType<typeof openDotWorld>>
