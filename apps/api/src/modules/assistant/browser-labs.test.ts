import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PostdotAuth } from '@postdot/auth'
import {
    createAccessStore,
    createAssistantConversationStore,
    createInstallationLabsSettingsStore,
    type AssistantDueEvent,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../../modules/publishers/runtime'
import { isLabsFeatureEnabled } from '../labs/gate'
import { createAssistantDueRuntime } from './due-runtime'
import { createAssistantRoutes } from './routes'
import { createAssistantRuntime } from './runtime'
import { defaultAssistantLimits } from './settings'
import type { AssistantFrame } from './view'

/** A lease the tests never let expire, so a wake call owns its run. */
function dueLease() {
    return { owner: 'test-leader', until: Number.MAX_SAFE_INTEGER }
}

describe('assistant-browser Labs gate', () => {
    test('hides browser tools when off, offers them when on, and refuses in-flight calls when turned off', async () => {
        const { database } = await openTestDatabase()
        const directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-browser-labs-'))
        const requests: {
            readonly tools: readonly string[]
            readonly system: string
            readonly last: { role: string; content: string }
        }[] = []
        const browserCalls: {
            readonly userId: string
            readonly profile: string
            readonly actor: 'studio' | 'assistant'
            readonly action: string
            readonly input: Record<string, unknown>
        }[] = []
        const allowedToolResult = Promise.withResolvers<string>()
        const refusedToolResult = Promise.withResolvers<string>()
        const labs = createInstallationLabsSettingsStore(database)

        const provider = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            async fetch(request) {
                const body = (await request.json()) as {
                    messages: { role: string; content: string }[]
                    tools?: { function: { name: string } }[]
                }
                const last = body.messages.at(-1)!
                requests.push({
                    tools: (body.tools ?? []).map(tool => tool.function.name),
                    system: body.messages
                        .filter(message => message.role === 'system')
                        .map(message => message.content)
                        .join('\n'),
                    last,
                })
                let call: { id: string; name: string; args: object } | null = null
                if (last.role === 'user' && last.content.includes('Open allowed page')) {
                    call = {
                        id: 'call-open-allowed',
                        name: 'browser_open',
                        args: { url: 'https://blog.example/allowed' },
                    }
                } else if (last.role === 'user' && last.content.includes('Disable mid-flight')) {
                    // Simulate an administrator disabling the Labs switch after the model
                    // emits a browser tool call and before the tool executes.
                    await labs.write([{ id: 'assistant-browser', enabled: false }])
                    call = {
                        id: 'call-open-refused',
                        name: 'browser_open',
                        args: { url: 'https://blog.example/refused' },
                    }
                } else if (last.role === 'tool' && last.content.includes('blog.example/allowed')) {
                    allowedToolResult.resolve(last.content)
                } else if (
                    last.role === 'tool' &&
                    last.content.includes('experimental browser feature is turned off')
                ) {
                    refusedToolResult.resolve(last.content)
                }
                const chunk = (delta: object, reason: string | null) =>
                    `data: ${JSON.stringify({
                        id: 'browser-fixture',
                        object: 'chat.completion.chunk',
                        model: 'fixture',
                        created: 1,
                        choices: [{ index: 0, delta, finish_reason: reason }],
                    })}\n\n`
                const delta =
                    call === null
                        ? { role: 'assistant', content: 'Done.' }
                        : {
                              role: 'assistant',
                              tool_calls: [
                                  {
                                      index: 0,
                                      id: call.id,
                                      type: 'function',
                                      function: {
                                          name: call.name,
                                          arguments: JSON.stringify(call.args),
                                      },
                                  },
                              ],
                          }
                return new Response(
                    chunk(delta, null) +
                        chunk({}, call === null ? 'stop' : 'tool_calls') +
                        'data: [DONE]\n\n',
                    { headers: { 'content-type': 'text/event-stream' } }
                )
            },
        })

        let browserReady = false
        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    defaultConnectionId: 'local',
                    defaultModel: 'fixture',
                    connections: [
                        {
                            id: 'local',
                            provider: 'openai-compatible',
                            label: 'Fixture',
                            baseUrl: `${provider.url}v1`,
                            models: [{ id: 'fixture' }],
                            contextWindow: null,
                        },
                    ],
                    limits: defaultAssistantLimits,
                }),
            },
            conversations: createAssistantConversationStore(database),
            directory,
            origin: 'http://localhost',
            credentials: {
                ensure: async () => 'test-access',
                stored: async () => 'test-access',
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
            browserResolveHostname: async () => [{ address: '93.184.216.34', family: 4 as const }],
            browser: async (userId, profile, actor, action, input = {}) => {
                browserCalls.push({ userId, profile, actor, action, input })
                return { title: 'Allowed blog', url: input.url }
            },
            browserEnabled: () => isLabsFeatureEnabled(labs, 'assistant-browser'),
            browserReadiness: async () => ({
                state: browserReady ? 'connected' : 'not_configured',
                label: '',
                lastError: null,
                setupUrl: '',
            }),
            async dispatch(request) {
                const path = new URL(request.url).pathname
                if (`${request.method} ${path}` === 'GET /api/projects') {
                    return Response.json({
                        projects: [{ id: 'p1', name: 'Editorial', timeZone: 'UTC' }],
                    })
                }
                if (`${request.method} ${path}` === 'GET /api/projects/p1') {
                    return Response.json({
                        project: { id: 'p1', name: 'Editorial', timeZone: 'UTC' },
                    })
                }
                return new Response(null, { status: 404 })
            },
        })

        try {
            await database.sql
                .statement(
                    'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
                )
                .run('ada', 'ada@postdot.test')
            const auth = {
                api: { getSession: async () => ({ user: { id: 'ada' } }) },
            } as unknown as PostdotAuth
            const app = createAssistantRoutes({
                auth,
                runtime,
                browserEnabled: async () =>
                    browserReady && isLabsFeatureEnabled(labs, 'assistant-browser'),
            })
            const request = (path: string, body?: object) =>
                app.handle(
                    new Request(`http://localhost/api/assistant${path}`, {
                        method: body === undefined ? 'GET' : 'POST',
                        headers: { cookie: 'session=test', 'content-type': 'application/json' },
                        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                    })
                )

            const statusOff = (await (await request('')).json()) as { browserEnabled?: boolean }
            expect(statusOff.browserEnabled).toBeUndefined()

            const { id } = (await (await request('/conversations', {})).json()) as { id: string }
            const query = `?conversationId=${id}`
            const send = (text: string) => request(`/messages${query}`, { text, projectId: 'p1' })
            const stream = (await request(`/stream${query}`))
                .body!.pipeThrough(new TextDecoderStream())
                .getReader()
            let received = ''
            let running: boolean | undefined
            let answers = 0
            async function nextFrame(until: (frame: AssistantFrame) => boolean) {
                for (;;) {
                    const next = await stream.read()
                    if (next.done) throw new Error('The stream ended')
                    const lines = (received + next.value).split('\n')
                    received = lines.pop() ?? ''
                    for (const line of lines)
                        if (line.startsWith('data: ')) {
                            const frame = JSON.parse(line.slice(6)) as AssistantFrame
                            if (frame.running !== undefined) running = frame.running
                            answers +=
                                frame.entries?.filter(
                                    entry => entry.role === 'assistant' && entry.text === 'Done.'
                                ).length ?? 0
                            if (until(frame)) return frame
                        }
                }
            }
            const settled = (turn: number) => nextFrame(() => answers >= turn && running !== true)

            try {
                // Labs off: browser tools and browser prompt are omitted.
                expect((await send('Hello')).status).toBe(200)
                await settled(1)
                expect(requests[0]!.tools).not.toContain('browser_open')
                expect(requests[0]!.system).not.toContain('named browser session')

                // Labs on with no service: explain setup to the model without offering tools.
                await labs.write([{ id: 'assistant-browser', enabled: true }])
                expect((await send('Can you open my blog?')).status).toBe(200)
                await settled(2)
                const unavailableTurn = requests.find(item =>
                    item.last.content.includes('Can you open my blog?')
                )!
                expect(unavailableTurn.tools).not.toContain('browser_open')
                expect(unavailableTurn.system).toContain(
                    "browser service isn't set up on this installation"
                )
                expect(unavailableTurn.system).toContain(
                    'administrator needs to deploy postdot-browser'
                )
                expect(unavailableTurn.system).toContain(
                    'https://postdot.app/docs/installation#assistant-browser-sidecar-labs'
                )

                // The service comes online: status reports browserEnabled and calls succeed.
                browserReady = true
                const statusOn = (await (await request('')).json()) as { browserEnabled?: boolean }
                expect(statusOn.browserEnabled).toBe(true)

                expect((await send('Open allowed page')).status).toBe(200)
                expect(await allowedToolResult.promise).toContain('blog.example/allowed')
                const allowedTurn = requests.find(item =>
                    item.last.content.includes('Open allowed page')
                )!
                expect(allowedTurn.tools).toEqual(
                    expect.arrayContaining(['browser_open', 'browser_read', 'browser_screenshot'])
                )
                expect(allowedTurn.system).toContain('named browser session')
                expect(browserCalls.filter(call => call.action !== 'unlock')).toHaveLength(1)
                await settled(3)

                // Labs turned off while a browser tool call is in flight: execution is refused.
                expect((await send('Disable mid-flight')).status).toBe(200)
                expect(await refusedToolResult.promise).toContain(
                    'Not done: the experimental browser feature is turned off.'
                )
                expect(browserCalls.filter(call => call.action !== 'unlock')).toHaveLength(1)
                await settled(4)

                // Subsequent turn no longer offers browser tools or prompt.
                const before = requests.length
                expect((await send('After disable')).status).toBe(200)
                await settled(5)
                expect(requests[before]!.tools).not.toContain('browser_open')
                expect(requests[before]!.system).not.toContain('named browser session')
            } finally {
                await stream.cancel()
            }
        } finally {
            await runtime.close()
            await provider.stop(true)
            await rm(directory, { recursive: true, force: true })
            await closeTestDatabase(database)
        }
    }, 30_000)

    test('returns 403 labs_feature_disabled on browser and instruction routes when off, and allows them when on', async () => {
        const { database } = await openTestDatabase()
        const access = createAccessStore(database)
        const labs = createInstallationLabsSettingsStore(database)
        const browserCalls: { action: string; profile: string }[] = []
        const userId = 'admin-browser-user'

        await database.sql
            .statement(
                'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?2, ?3, 1, 100, 100)'
            )
            .run(userId, 'Browser Admin', 'browser-admin@postdot.test')
        await access.claimFirstAccount({ userId })

        const auth = {
            api: {
                getSession: async () => ({
                    user: {
                        id: userId,
                        name: 'Browser Admin',
                        email: 'browser-admin@postdot.test',
                    },
                    session: { id: 'session-1', userId },
                }),
            },
        } as unknown as PostdotAuth

        const publisher = createPublisherRuntime(database, {
            apiOrigin: 'http://localhost',
            webOrigin: 'http://localhost:5173',
            publisherEncryptionKey: new Uint8Array(32).fill(9),
            publisherEncryptionKeyId: 'test-v1',
        })
        const app = createApp({
            auth,
            database,
            access,
            publisher,
            labsSettings: labs,
            accountOrigins: ['http://localhost'],
            assistant: {
                settings: {
                    current: () => ({
                        defaultConnectionId: 'local',
                        defaultModel: 'fixture',
                        connections: [
                            {
                                id: 'local',
                                provider: 'openai-compatible',
                                label: 'Fixture',
                                baseUrl: 'http://127.0.0.1:1/v1',
                                models: [{ id: 'fixture' }],
                                contextWindow: null,
                            },
                        ],
                        limits: defaultAssistantLimits,
                    }),
                } as never,
                people: {} as never,
                directory: tmpdir(),
                origin: 'http://localhost',
                conversations: false,
                browser: async (_user, profile, _actor, action) => {
                    browserCalls.push({ action, profile })
                    return { ok: true }
                },
            },
        })

        try {
            const projectRes = await app.handle(
                new Request('http://localhost/api/projects', {
                    method: 'POST',
                    headers: {
                        cookie: 'session=test',
                        origin: 'http://localhost',
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ name: 'Browser Test Project', timeZone: 'UTC' }),
                })
            )
            expect(projectRes.status).toBe(201)
            const { project } = (await projectRes.json()) as { project: { id: string } }

            const channelRes = await app.handle(
                new Request(`http://localhost/api/projects/${project.id}/channels`, {
                    method: 'POST',
                    headers: {
                        cookie: 'session=test',
                        origin: 'http://localhost',
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ name: 'Personal Blog' }),
                })
            )
            expect(channelRes.status).toBe(201)
            const { channel } = (await channelRes.json()) as { channel: { id: string } }

            const instructionUrl = `http://localhost/api/projects/${project.id}/channels/${channel.id}/assistant-instruction`
            const callBrowser = () =>
                app.handle(
                    new Request('http://localhost/api/assistant/browser', {
                        method: 'POST',
                        headers: {
                            cookie: 'session=test',
                            origin: 'http://localhost',
                            'content-type': 'application/json',
                        },
                        body: JSON.stringify({
                            profile: 'my-blog',
                            projectId: project.id,
                            action: 'screenshot',
                        }),
                    })
                )

            // Default off: browser route and instruction routes return 403 labs_feature_disabled.
            const browserOff = await callBrowser()
            expect(browserOff.status).toBe(403)
            expect(await browserOff.json()).toMatchObject({
                error: { code: 'labs_feature_disabled', featureId: 'assistant-browser' },
            })
            expect(browserCalls).toHaveLength(0)

            const getOff = await app.handle(
                new Request(instructionUrl, { headers: { cookie: 'session=test' } })
            )
            expect(getOff.status).toBe(403)
            expect(await getOff.json()).toMatchObject({
                error: { code: 'labs_feature_disabled', featureId: 'assistant-browser' },
            })

            const putOff = await app.handle(
                new Request(instructionUrl, {
                    method: 'PUT',
                    headers: {
                        cookie: 'session=test',
                        origin: 'http://localhost',
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({
                        settings: { instruction: 'Publish on blog', browserProfile: 'my-blog' },
                    }),
                })
            )
            expect(putOff.status).toBe(403)
            expect(await putOff.json()).toMatchObject({
                error: { code: 'labs_feature_disabled', featureId: 'assistant-browser' },
            })

            // Enable assistant-browser through the Labs settings API.
            const enableRes = await app.handle(
                new Request('http://localhost/api/settings/labs', {
                    method: 'PUT',
                    headers: {
                        cookie: 'session=test',
                        origin: 'http://localhost',
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({
                        features: [{ id: 'assistant-browser', enabled: true }],
                    }),
                })
            )
            expect(enableRes.status).toBe(200)

            const browserOn = await callBrowser()
            expect(browserOn.status).toBe(200)
            expect(await browserOn.json()).toEqual({ ok: true })
            expect(browserCalls).toEqual([{ action: 'screenshot', profile: 'my-blog' }])

            // The shim must never sign a project out: deletion goes through
            // the confirm-gated sign-out route with its audit and purge
            // queue, not an unconfirmed editor command (review blocker).
            const deleteRes = await app.handle(
                new Request('http://localhost/api/assistant/browser', {
                    method: 'POST',
                    headers: {
                        cookie: 'session=test',
                        origin: 'http://localhost',
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({
                        profile: 'my-blog',
                        projectId: project.id,
                        action: 'delete',
                    }),
                })
            )
            expect(deleteRes.status).toBe(400)
            expect(browserCalls).toEqual([{ action: 'screenshot', profile: 'my-blog' }])

            const putOn = await app.handle(
                new Request(instructionUrl, {
                    method: 'PUT',
                    headers: {
                        cookie: 'session=test',
                        origin: 'http://localhost',
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({
                        settings: { instruction: 'Publish on blog', browserProfile: 'my-blog' },
                    }),
                })
            )
            expect(putOn.status).toBe(200)
            expect(await putOn.json()).toEqual({
                settings: {
                    instruction: 'Publish on blog',
                    browserProfile: 'my-blog',
                    autonomyMode: 'confirm',
                    allowedDomains: [],
                },
            })

            const getOn = await app.handle(
                new Request(instructionUrl, { headers: { cookie: 'session=test' } })
            )
            expect(getOn.status).toBe(200)
            expect(await getOn.json()).toEqual({
                settings: {
                    instruction: 'Publish on blog',
                    browserProfile: 'my-blog',
                    autonomyMode: 'confirm',
                    allowedDomains: [],
                },
            })

            // Disabling immediately blocks both routes again.
            const disableRes = await app.handle(
                new Request('http://localhost/api/settings/labs', {
                    method: 'PUT',
                    headers: {
                        cookie: 'session=test',
                        origin: 'http://localhost',
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({
                        features: [{ id: 'assistant-browser', enabled: false }],
                    }),
                })
            )
            expect(disableRes.status).toBe(200)

            expect((await callBrowser()).status).toBe(403)
            expect(
                (
                    await app.handle(
                        new Request(instructionUrl, { headers: { cookie: 'session=test' } })
                    )
                ).status
            ).toBe(403)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('due runtime skips scheduled browser runs while the Labs feature is off', async () => {
        const { database } = await openTestDatabase()
        const labs = createInstallationLabsSettingsStore(database)
        const woken: string[] = []
        const woke = Promise.withResolvers<void>()
        const event: AssistantDueEvent = {
            eventId: 'evt-1',
            projectId: 'proj-1',
            channelId: 'chan-1',
            publicationId: 'pub-1',
            targetRevisionId: 'rev-1',
            userId: 'user-1',
            instruction: 'Publish on blog',
            browserProfile: 'my-blog',
            updatedAt: 100,
            createdByApiKeyId: null,
            autonomyMode: 'confirm',
            allowedDomains: [],
        }
        const dueRuntime = createAssistantDueRuntime({
            store: {
                due: async () => [event],
                heartbeat: async () => {},
                recoverable: async () => [],
                expireLeases: async () => {},
            } as never,
            current: () =>
                ({
                    enabled: () => true,
                    wake: async (item: AssistantDueEvent) => {
                        woken.push(item.eventId)
                        woke.resolve()
                    },
                }) as never,
            enabled: () => isLabsFeatureEnabled(labs, 'assistant-browser'),
            onError: () => {
                throw new Error('unexpected due runtime error')
            },
        })

        try {
            dueRuntime.start()
            await dueRuntime.stop()
            expect(woken).toEqual([])

            await labs.write([{ id: 'assistant-browser', enabled: true }])
            dueRuntime.start()
            await woke.promise
            await dueRuntime.stop()
            expect(woken).toEqual(['evt-1'])
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('claims no scheduled browser run while the service is unreachable', async () => {
        const { database } = await openTestDatabase()
        const directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-due-readiness-'))
        const labs = createInstallationLabsSettingsStore(database)
        const claims: string[] = []
        let readiness: 'unreachable' | 'connected' = 'unreachable'
        const event: AssistantDueEvent = {
            eventId: 'evt-readiness',
            projectId: 'proj-1',
            channelId: 'chan-1',
            publicationId: 'pub-1',
            targetRevisionId: 'rev-1',
            userId: 'user-1',
            instruction: 'Publish on blog',
            browserProfile: 'my-blog',
            updatedAt: 100,
            createdByApiKeyId: null,
            autonomyMode: 'confirm',
            allowedDomains: [],
        }
        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    defaultConnectionId: 'local',
                    defaultModel: 'fixture',
                    connections: [],
                    limits: defaultAssistantLimits,
                }),
            },
            conversations: createAssistantConversationStore(database),
            directory,
            origin: 'http://localhost',
            credentials: {
                ensure: async () => 'test-access',
                stored: async () => 'test-access',
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
            browser: async () => ({}),
            browserEnabled: () => isLabsFeatureEnabled(labs, 'assistant-browser'),
            browserReadiness: async () => ({
                state: readiness,
                label: '',
                lastError: null,
                setupUrl: '',
            }),
            due: {
                claim: async (item: AssistantDueEvent) => {
                    claims.push(item.eventId)
                    return false
                },
            } as never,
            dispatch: async () => new Response(null, { status: 404 }),
        })

        try {
            // The gate under test is readiness, not the Labs switch: enable the feature first.
            await labs.write([{ id: 'assistant-browser', enabled: true }])
            await runtime.wake(event, dueLease())
            expect(claims).toEqual([])

            readiness = 'connected'
            await runtime.wake(event, dueLease())
            expect(claims).toEqual([event.eventId])
        } finally {
            await runtime.close()
            await rm(directory, { recursive: true, force: true })
            await closeTestDatabase(database)
        }
    })
})
