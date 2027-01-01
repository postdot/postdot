import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PostdotAuth } from '@postdot/auth'
import {
    createAccessStore,
    createAssistantConversationStore,
    createAssistantDueStore,
    createInstallationLabsSettingsStore,
    createMediaAssetStore,
    createWorkflowStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import { createApp } from '../../app'
import { permissionsForCapabilities } from '../projects/api-key-permissions'
import { createPublisherRuntime } from '../publishers/runtime'
import { AssistantBrowserError, type AssistantBrowserCommandOptions } from './browser'
import { createAssistantDueRuntime } from './due-runtime'
import { createAssistantRuntime as createRuntime } from './runtime'

/** Every name these tests open resolves to one public address. */
const createAssistantRuntime: typeof createRuntime = options =>
    createRuntime({
        ...options,
        browserResolveHostname:
            options.browserResolveHostname ??
            (async () => [{ address: '93.184.216.34', family: 4 as const }]),
    })
import { defaultAssistantLimits } from './settings'

/** The server driving the runs in these tests, so its lease is the one they hold. */
const dueOwner = 'test-leader'

/** A lease the tests never let expire, so a wake call owns its run. */
function dueLease() {
    return { owner: dueOwner, until: Number.MAX_SAFE_INTEGER }
}
import type { AssistantFrame } from './view'

async function waitForFrame(
    runtime: ReturnType<typeof createAssistantRuntime>,
    userId: string,
    conversationId: string,
    until: (frame: AssistantFrame) => boolean
): Promise<AssistantFrame[]> {
    const frames: AssistantFrame[] = []
    const controller = new AbortController()
    const done = Promise.withResolvers<AssistantFrame[]>()
    await runtime.watch(
        userId,
        conversationId,
        frame => {
            frames.push(frame)
            if (until(frame)) {
                controller.abort()
                done.resolve(frames)
            }
        },
        controller.signal,
        () => {}
    )
    return done.promise
}

/**
 * Reads a durable state until it changes. Only a turn that ends settles its run
 * after the last frame, so this waits out the runtime's own commit; no product
 * timer is involved, and the bound only tolerates a loaded test machine.
 */
async function until<T>(
    read: () => Promise<T | undefined>,
    accept: (value: T) => boolean
): Promise<T> {
    const deadline = Date.now() + 10_000
    for (;;) {
        const value = await read()
        if (value !== undefined && accept(value)) return value
        if (Date.now() > deadline) throw new Error('The run did not reach the expected state')
        await Bun.sleep(5)
    }
}

async function waitForAssistantText(
    runtime: ReturnType<typeof createAssistantRuntime>,
    userId: string,
    conversationId: string,
    expectedText: string
): Promise<AssistantFrame[]> {
    return waitForFrame(runtime, userId, conversationId, frame =>
        (frame.entries ?? []).some(
            entry => entry.role === 'assistant' && entry.text.includes(expectedText)
        )
    )
}

async function setupProjectAndDuePublication(options: {
    readonly autonomyMode: 'confirm' | 'autonomous'
    readonly allowedDomains?: readonly string[]
    readonly channelWebsiteUrl?: string | null
    readonly attachMedia?: boolean
}) {
    const { database } = await openTestDatabase()
    const directory = await mkdtemp(join(tmpdir(), 'postdot-browser-autonomy-'))
    const mediaStorage = createLocalMediaStore({
        storeId: 'local-test',
        rootDirectory: join(directory, 'media'),
        maxObjectBytes: 10 * 1024 * 1024,
    })
    const labs = createInstallationLabsSettingsStore(database)
    await labs.write([{ id: 'assistant-browser', enabled: true }])

    const access = createAccessStore(database)
    const userId = 'user-autonomy-owner'
    await database.sql
        .statement<void, [string, string, string, number, number]>(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values (?1, ?2, ?3, 1, ?4, ?5)`
        )
        .run(userId, 'Owner', 'owner@example.test', Date.now(), Date.now())
    await access.claimFirstAccount({ userId })

    const auth = {
        api: {
            getSession: async ({ headers }: { headers: Headers }) =>
                headers.get('cookie')
                    ? {
                          user: { id: userId, name: 'Owner', email: 'owner@example.test' },
                          session: { id: 'session-autonomy', userId },
                      }
                    : null,
            verifyApiKey: async ({ body }: { body: { key: string } }) =>
                body.key === 'postdot_pat_assistant_test_token'
                    ? {
                          valid: true,
                          key: {
                              id: 'key-assistant-test',
                              referenceId: userId,
                              enabled: true,
                              expiresAt: null,
                              metadata: {
                                  postdotApiKeyVersion: 2,
                                  postdotProjectAccess: 'all',
                              },
                              permissions: permissionsForCapabilities([
                                  'project:read',
                                  'publication:manage',
                                  'publication:dispatch',
                              ]),
                          },
                      }
                    : { valid: false, key: null },
        },
    } as unknown as PostdotAuth

    const publisher = createPublisherRuntime(database, {
        apiOrigin: 'http://localhost',
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'test-v1',
    })

    const media = createMediaAssetStore(database, mediaStorage)
    const app = createApp({
        auth,
        database,
        access,
        publisher,
        media,
        mediaStore: mediaStorage,
        labsSettings: labs,
        accountOrigins: ['http://localhost'],
    })

    const cookie = 'session=test'
    const token = 'postdot_pat_assistant_test_token'

    const request = async (
        method: string,
        path: string,
        cookieHeader?: string,
        body?: unknown,
        headers?: Record<string, string>
    ) => {
        const initHeaders: Record<string, string> = {
            origin: 'http://localhost',
            ...headers,
        }
        if (cookieHeader) initHeaders.cookie = cookieHeader
        let requestBody: string | Uint8Array | undefined
        if (body instanceof Uint8Array) {
            requestBody = new Uint8Array(body)
        } else if (body !== undefined) {
            initHeaders['content-type'] = 'application/json'
            requestBody = JSON.stringify(body)
        }
        return app.handle(
            new Request(`http://localhost${path}`, {
                method,
                headers: initHeaders,
                body: requestBody,
            })
        )
    }

    const projectRes = await request('POST', '/api/projects', cookie, {
        name: 'Blog Project',
        timeZone: 'UTC',
    })
    expect(projectRes.status).toBe(201)
    const { project } = (await projectRes.json()) as { project: { id: string } }

    const channelRes = await request('POST', `/api/projects/${project.id}/channels`, cookie, {
        name: 'My Blog',
        executionMode: 'manual',
    })
    expect(channelRes.status).toBe(201)
    const { channel } = (await channelRes.json()) as { channel: { id: string } }

    if (options.channelWebsiteUrl) {
        await database.sql
            .statement<void, [string, string]>(`update channels set website_url = ?1 where id = ?2`)
            .run(options.channelWebsiteUrl, channel.id)
    }

    const uploadMedia = async (filename: string, bytes: Uint8Array) => {
        const reserve = await request('POST', `/api/projects/${project.id}/media/uploads`, cookie, {
            originalFilename: filename,
            defaultAccessibilityText: 'Cover',
            expectedSize: bytes.byteLength,
            contentType: 'image/png',
        })
        expect(reserve.status).toBe(201)
        const { intent, asset } = (await reserve.json()) as {
            intent: { id: string }
            asset: { id: string }
        }
        const put = await request(
            'PUT',
            `/api/projects/${project.id}/media/uploads/${intent.id}`,
            cookie,
            bytes,
            { 'content-type': 'image/png' }
        )
        expect(put.status).toBe(200)
        const fin = await request(
            'POST',
            `/api/projects/${project.id}/media/uploads/${intent.id}/finalize`,
            cookie
        )
        expect(fin.status).toBe(200)
        return asset.id
    }

    // Minimal valid 1x1 PNG bytes with a distinct marker in an ancillary text chunk.
    const pngHeader = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90,
        0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8,
        0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00,
        0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ])
    const secretPayload = new TextEncoder().encode('TOP_SECRET_MEDIA_CONTENT_NEVER_LOG')
    const attachedBytes = new Uint8Array(pngHeader.length + secretPayload.length)
    attachedBytes.set(pngHeader, 0)
    attachedBytes.set(secretPayload, pngHeader.length)

    let attachedMediaId: string | undefined
    let unattachedMediaId: string | undefined
    if (options.attachMedia) {
        attachedMediaId = await uploadMedia('cover.png', attachedBytes)
        unattachedMediaId = await uploadMedia('private-other.png', pngHeader)
    }

    const instructionRes = await request(
        'PUT',
        `/api/projects/${project.id}/channels/${channel.id}/assistant-instruction`,
        cookie,
        {
            settings: {
                instruction: 'Publish on blog.example.com and record the URL.',
                browserProfile: 'my-blog',
                autonomyMode: options.autonomyMode,
                ...(options.allowedDomains ? { allowedDomains: [...options.allowedDomains] } : {}),
            },
        }
    )
    expect(instructionRes.status).toBe(200)

    const scheduledAt = Date.now() + 60_000
    const postRes = await request('POST', `/api/projects/${project.id}/posts`, cookie, {
        title: 'Launch post',
        sourceContent: {
            body: { text: 'Hello blog world', format: 'plain_text' },
            media: attachedMediaId
                ? [{ assetId: attachedMediaId, accessibilityText: 'Cover' }]
                : [],
        },
        publications: [
            {
                channelId: channel.id,
                deliveryMode: 'manual',
                scheduledAt,
            },
        ],
    })
    expect(postRes.status).toBe(201)
    const createdPost = (await postRes.json()) as {
        publications: { id: string }[]
    }
    const publicationId = createdPost.publications[0]!.id

    // Mark the scheduled manual publication due so AssistantDueStore sees it.
    const workflowStore = createWorkflowStore(database)
    await workflowStore.recordDueManualPublications({
        projectId: project.id,
        now: scheduledAt + 1000,
    })

    const dueStore = createAssistantDueStore(database)
    const dueEvents = await dueStore.due()
    expect(dueEvents).toHaveLength(1)

    return {
        database,
        directory,
        app,
        cookie,
        userId,
        projectId: project.id,
        channelId: channel.id,
        publicationId,
        attachedMediaId,
        unattachedMediaId,
        dueStore,
        dueEvent: dueEvents[0]!,
        token,
        request,
        cleanup: async () => {
            await closeTestDatabase(database)
            await rm(directory, { recursive: true, force: true })
        },
    }
}

/**
 * A scripted provider. `beforeResponse` holds every answer, so a test can read
 * durable state while the turn is still running instead of racing its settle.
 */
function createScriptedModelServer(
    steps: readonly {
        readonly call?: { readonly id: string; readonly name: string; readonly args: object }
        readonly text?: string
    }[],
    beforeResponse?: Promise<unknown>
) {
    const toolResults: string[] = []
    let turn = 0
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        async fetch(request) {
            if (beforeResponse !== undefined) await beforeResponse
            const body = (await request.json()) as {
                messages: { role: string; content: string }[]
            }
            const last = body.messages.at(-1)!
            if (last.role === 'tool') toolResults.push(last.content)
            const matched = steps[turn] ?? steps.at(-1)
            turn += 1
            const chunk = (delta: object, reason: string | null) =>
                `data: ${JSON.stringify({
                    id: 'autonomy-fixture',
                    object: 'chat.completion.chunk',
                    model: 'fixture',
                    created: 1,
                    choices: [{ index: 0, delta, finish_reason: reason }],
                })}\n\n`
            const delta = matched?.call
                ? {
                      role: 'assistant',
                      tool_calls: [
                          {
                              index: 0,
                              id: matched.call.id,
                              type: 'function',
                              function: {
                                  name: matched.call.name,
                                  arguments: JSON.stringify(matched.call.args),
                              },
                          },
                      ],
                  }
                : { role: 'assistant', content: matched?.text ?? 'Done.' }
            return new Response(
                chunk(delta, null) +
                    chunk({}, matched?.call ? 'tool_calls' : 'stop') +
                    'data: [DONE]\n\n',
                { headers: { 'content-type': 'text/event-stream' } }
            )
        },
    })
    /** How many model requests the provider answered. */
    return { server, toolResults, requests: () => turn }
}

type FakeBrowserCommand = NonNullable<Parameters<typeof createAssistantRuntime>[0]['browser']>

/** A due-run runtime driving a scripted model and a fake browser sidecar. */
function dueRuntime(
    fixture: Awaited<ReturnType<typeof setupProjectAndDuePublication>>,
    scripted: ReturnType<typeof createScriptedModelServer>,
    browser: FakeBrowserCommand
) {
    return createAssistantRuntime({
        settings: {
            current: () => ({
                connections: [
                    {
                        id: 'conn-1',
                        provider: 'openai-compatible',
                        label: 'Fixture',
                        baseUrl: `${scripted.server.url.origin}/v1`,
                        apiKey: 'fixture-key',
                        models: [{ id: 'fixture' }],
                        contextWindow: null,
                    },
                ],
                defaultConnectionId: 'conn-1',
                defaultModel: 'fixture',
                limits: defaultAssistantLimits,
            }),
        },
        credentials: {
            ensure: async () => fixture.token,
            stored: async () => fixture.token,
            invalidate: async () => {},
            remove: async () => {},
            inactiveSince: async () => [],
        },
        conversations: createAssistantConversationStore(fixture.database),
        due: fixture.dueStore,
        instanceId: dueOwner,
        browser,
        browserEnabled: async () => true,
        directory: join(fixture.directory, 'runtime'),
        origin: 'http://localhost',
        dispatch: req => fixture.app.handle(req),
    })
}

describe('assistant browser autonomy, URL validation, and scoped uploads', () => {
    test('API validates autonomyMode and allowedDomains with confirm as default', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        try {
            const readDefault = await fixture.request(
                'GET',
                `/api/projects/${fixture.projectId}/channels/${fixture.channelId}/assistant-instruction`,
                fixture.cookie
            )
            expect(readDefault.status).toBe(200)
            expect(await readDefault.json()).toEqual({
                settings: {
                    instruction: 'Publish on blog.example.com and record the URL.',
                    browserProfile: 'my-blog',
                    autonomyMode: 'confirm',
                    allowedDomains: [],
                },
            })

            const invalid = await fixture.request(
                'PUT',
                `/api/projects/${fixture.projectId}/channels/${fixture.channelId}/assistant-instruction`,
                fixture.cookie,
                {
                    settings: {
                        instruction: 'Publish on blog',
                        browserProfile: 'my-blog',
                        autonomyMode: 'autonomous',
                        allowedDomains: ['https://blog.example.com'],
                    },
                }
            )
            expect(invalid.status).toBe(400)

            const wildcard = await fixture.request(
                'PUT',
                `/api/projects/${fixture.projectId}/channels/${fixture.channelId}/assistant-instruction`,
                fixture.cookie,
                {
                    settings: {
                        instruction: 'Publish on blog',
                        browserProfile: 'my-blog',
                        autonomyMode: 'autonomous',
                        allowedDomains: ['*.example.com'],
                    },
                }
            )
            expect(wildcard.status).toBe(400)

            const valid = await fixture.request(
                'PUT',
                `/api/projects/${fixture.projectId}/channels/${fixture.channelId}/assistant-instruction`,
                fixture.cookie,
                {
                    settings: {
                        instruction: 'Publish on blog',
                        browserProfile: 'my-blog',
                        autonomyMode: 'autonomous',
                        allowedDomains: ['Blog.Example.COM.', 'cms.example.com'],
                    },
                }
            )
            expect(valid.status).toBe(200)
            expect(await valid.json()).toEqual({
                settings: {
                    instruction: 'Publish on blog',
                    browserProfile: 'my-blog',
                    autonomyMode: 'autonomous',
                    allowedDomains: ['blog.example.com', 'cms.example.com'],
                },
            })
        } finally {
            await fixture.cleanup()
        }
    })

    test('confirm mode parks browser_submit for ADR-105 approval and executes only after approval', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const browserCalls: { action: string; input: Record<string, unknown> }[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-submit',
                    name: 'browser_submit',
                    args: {
                        selector: 'button[type=submit]',
                        summary: 'Publish Launch post on blog.example.com',
                    },
                },
            },
            {
                text: 'Published after approval.',
            },
        ])

        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    connections: [
                        {
                            id: 'conn-1',
                            provider: 'openai-compatible',
                            label: 'Fixture',
                            baseUrl: `${scripted.server.url.origin}/v1`,
                            apiKey: 'fixture-key',
                            models: [{ id: 'fixture' }],
                            contextWindow: null,
                        },
                    ],
                    defaultConnectionId: 'conn-1',
                    defaultModel: 'fixture',
                    limits: defaultAssistantLimits,
                }),
            },
            credentials: {
                ensure: async () => fixture.token,
                stored: async () => fixture.token,
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            instanceId: dueOwner,
            browser: async (_userId, _profile, _actor, action, input = {}) => {
                browserCalls.push({ action, input })
                if (action === 'open') {
                    return {
                        url: 'https://blog.example.com/editor',
                        origin: 'https://blog.example.com',
                    }
                }
                if (action === 'submit') {
                    return {
                        submitted: true,
                        url: 'https://blog.example.com/posts/launch',
                        origin: 'https://blog.example.com',
                    }
                }
                return {}
            },
            browserEnabled: async () => true,
            directory: join(fixture.directory, 'runtime'),
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            expect(conversation).toBeDefined()

            // Wait for the approval card to park on browser_submit.
            const parkedFrames = await waitForFrame(
                runtime,
                fixture.userId,
                conversation!.id,
                frame => (frame.approvals?.length ?? 0) > 0
            )
            const approval = parkedFrames.at(-1)!.approvals![0]!
            expect(approval.name).toBe('browser_submit')
            expect(approval.snapshot && 'browserSubmit' in approval.snapshot).toBe(true)
            const snapshot = approval.snapshot as unknown as {
                browserSubmit?: { profile: string; origin: string | null; summary: string }
                targets: { id: string }[]
            }
            expect(snapshot.browserSubmit?.profile).toBe('my-blog')
            expect(snapshot.browserSubmit?.origin).toBe('https://blog.example.com')
            expect(snapshot.browserSubmit?.summary).toContain('Launch post')
            expect(snapshot.targets.map(t => t.id)).toEqual([fixture.publicationId])

            // Submit has NOT executed yet.
            expect(browserCalls.some(c => c.action === 'submit')).toBe(false)

            // Approve the parked submit action.
            await runtime.decide(fixture.userId, conversation!.id, approval.callId, true)

            // Wait for completion.
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Published after approval.'
            )

            const submitCall = browserCalls.find(c => c.action === 'submit')
            expect(submitCall).toBeDefined()
            expect(submitCall!.input.expectedOrigin).toBe('https://blog.example.com')
            expect(submitCall!.input.selector).toBe('button[type=submit]')
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('interactive browser_open runs in the open project without a scheduled run', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const browserCalls: {
            projectId: string
            action: string
            input: Record<string, unknown>
        }[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                text: 'Opened the editor.',
            },
        ])

        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    connections: [
                        {
                            id: 'conn-1',
                            provider: 'openai-compatible',
                            label: 'Fixture',
                            baseUrl: `${scripted.server.url.origin}/v1`,
                            apiKey: 'fixture-key',
                            models: [{ id: 'fixture' }],
                            contextWindow: null,
                        },
                    ],
                    defaultConnectionId: 'conn-1',
                    defaultModel: 'fixture',
                    limits: defaultAssistantLimits,
                }),
            },
            credentials: {
                ensure: async () => fixture.token,
                stored: async () => fixture.token,
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            instanceId: dueOwner,
            browser: async (projectId, _profile, _actor, action, input = {}) => {
                browserCalls.push({ projectId, action, input })
                if (action === 'open') {
                    return {
                        url: 'https://blog.example.com/editor',
                        origin: 'https://blog.example.com',
                    }
                }
                return {}
            },
            browserEnabled: async () => true,
            directory: join(fixture.directory, 'runtime'),
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })

        try {
            const conversation = await runtime.create(fixture.userId)
            await runtime.send(
                fixture.userId,
                conversation.id,
                'Open the editor page in the browser.',
                fixture.projectId
            )
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation.id,
                'Opened the editor.'
            )

            // The action reached the browser for the open project: the
            // interactive access check must not refuse it (the real app has
            // no GET /api/projects/:projectId route to answer that check).
            expect(scripted.toolResults.join('\n')).not.toContain('has no access')
            const opens = browserCalls.filter(call => call.action === 'open')
            expect(opens).toHaveLength(1)
            expect(opens[0]!.projectId).toBe(fixture.projectId)
            expect(opens[0]!.input.url).toBe('https://blog.example.com/editor')
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('confirm mode parks a click that would submit, exactly like browser_submit', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const browserCalls: { action: string; input: Record<string, unknown> }[] = []
        const clickOptions: (AssistantBrowserCommandOptions | undefined)[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-click',
                    name: 'browser_click',
                    args: { selector: 'button[type=submit]' },
                },
            },
            { text: 'Clicked after approval.' },
        ])
        const runtime = dueRuntime(
            fixture,
            scripted,
            async (_u, _p, _a, action, input, commandOptions) => {
                browserCalls.push({ action, input: input ?? {} })
                if (action === 'click') clickOptions.push(commandOptions)
                if (action === 'open')
                    return {
                        url: 'https://blog.example.com/editor',
                        origin: 'https://blog.example.com',
                    }
                if (action === 'probeSubmit')
                    return {
                        wouldSubmit: true,
                        targetKind: 'submit-button',
                        targetLabel: 'Publish',
                        ambiguous: true,
                    }
                if (action === 'click')
                    return {
                        url: 'https://blog.example.com/posts/launch',
                        origin: 'https://blog.example.com',
                    }
                return {}
            }
        )

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            const parked = await waitForFrame(
                runtime,
                fixture.userId,
                conversation!.id,
                frame => (frame.approvals?.length ?? 0) > 0
            )
            const approval = parked.at(-1)!.approvals![0]!
            expect(approval.name).toBe('browser_click')
            const snapshot = approval.snapshot as unknown as {
                browserSubmit?: {
                    targetKind?: string
                    targetLabel?: string
                    summary?: string
                }
            }
            expect(snapshot.browserSubmit?.targetKind).toBe('submit-button')
            expect(snapshot.browserSubmit?.targetLabel).toBe('Publish')
            expect(snapshot.browserSubmit?.summary).toContain('also matches a submit control')
            expect(browserCalls.some(c => c.action === 'click')).toBe(false)

            await runtime.decide(fixture.userId, conversation!.id, approval.callId, true)
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Clicked after approval.'
            )
            const clickCall = browserCalls.find(c => c.action === 'click')
            expect(clickCall).toBeDefined()
            expect(clickCall!.input.selector).toBe('button[type=submit]')
            expect(clickCall!.input.expectedOrigin).toBe('https://blog.example.com')
            // The idempotency key derives from the tool call id, so a retry
            // of this same call reuses it instead of clicking twice.
            expect(clickOptions).toEqual([
                {
                    conversationId: expect.any(String),
                    idempotencyKey: 'call-call-click',
                    actorUserId: fixture.userId,
                    requireExistingSession: true,
                },
            ])
            // The probe ran before the click, never after approval alone.
            expect(browserCalls.map(c => c.action).filter(a => a !== 'unlock')).toEqual([
                'open',
                'probeSubmit',
                'click',
            ])
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('confirm mode parks an Enter press that would submit the form', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const browserCalls: { action: string; input: Record<string, unknown> }[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-press',
                    name: 'browser_press',
                    args: { key: 'Enter' },
                },
            },
            { text: 'Pressed after approval.' },
        ])
        const runtime = dueRuntime(fixture, scripted, async (_u, _p, _a, action, input) => {
            browserCalls.push({ action, input: input ?? {} })
            if (action === 'open')
                return {
                    url: 'https://blog.example.com/editor',
                    origin: 'https://blog.example.com',
                }
            if (action === 'probeSubmit') return { wouldSubmit: true }
            if (action === 'press')
                return {
                    url: 'https://blog.example.com/posts/launch',
                    origin: 'https://blog.example.com',
                }
            return {}
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            const parked = await waitForFrame(
                runtime,
                fixture.userId,
                conversation!.id,
                frame => (frame.approvals?.length ?? 0) > 0
            )
            const approval = parked.at(-1)!.approvals![0]!
            expect(approval.name).toBe('browser_press')
            const snapshot = approval.snapshot as unknown as {
                browserSubmit?: { summary: string }
            }
            expect(snapshot.browserSubmit?.summary).toContain('Enter')
            expect(browserCalls.some(c => c.action === 'press')).toBe(false)

            await runtime.decide(fixture.userId, conversation!.id, approval.callId, true)
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Pressed after approval.'
            )
            expect(browserCalls.map(c => c.action).filter(a => a !== 'unlock')).toEqual([
                'open',
                'probeSubmit',
                'press',
            ])
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('confirm mode lets a click that would not submit run without approval', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const browserCalls: { action: string; input: Record<string, unknown> }[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-click',
                    name: 'browser_click',
                    args: { selector: 'a.next-page' },
                },
            },
            { text: 'Navigated without a pause.' },
        ])
        const runtime = dueRuntime(fixture, scripted, async (_u, _p, _a, action, input) => {
            browserCalls.push({ action, input: input ?? {} })
            if (action === 'open')
                return {
                    url: 'https://blog.example.com/editor',
                    origin: 'https://blog.example.com',
                }
            if (action === 'probeSubmit') return { wouldSubmit: false }
            if (action === 'click')
                return {
                    url: 'https://blog.example.com/page-2',
                    origin: 'https://blog.example.com',
                }
            return {}
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            const frames = await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Navigated without a pause.'
            )
            expect(frames.every(frame => (frame.approvals?.length ?? 0) === 0)).toBe(true)
            expect(browserCalls.map(c => c.action).filter(a => a !== 'unlock')).toEqual([
                'open',
                'probeSubmit',
                'click',
            ])
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('autonomous mode clicks a submit control without probing or pausing', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'autonomous' })
        const browserCalls: { action: string; input: Record<string, unknown> }[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-click',
                    name: 'browser_click',
                    args: { selector: 'button[type=submit]' },
                },
            },
            { text: 'Submitted autonomously.' },
        ])
        const runtime = dueRuntime(fixture, scripted, async (_u, _p, _a, action, input) => {
            browserCalls.push({ action, input: input ?? {} })
            if (action === 'open')
                return {
                    url: 'https://blog.example.com/editor',
                    origin: 'https://blog.example.com',
                }
            if (action === 'probeSubmit') return { wouldSubmit: true }
            if (action === 'click')
                return {
                    url: 'https://blog.example.com/posts/launch',
                    origin: 'https://blog.example.com',
                }
            return {}
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            const frames = await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Submitted autonomously.'
            )
            expect(frames.every(frame => (frame.approvals?.length ?? 0) === 0)).toBe(true)
            expect(browserCalls.map(c => c.action).filter(a => a !== 'unlock')).toEqual([
                'open',
                'click',
            ])
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('confirm mode parks with a clear card when the probe itself fails', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const browserCalls: { action: string; input: Record<string, unknown> }[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-click',
                    name: 'browser_click',
                    args: { selector: 'button.weird' },
                },
            },
            { text: 'Clicked after the check failed.' },
        ])
        const runtime = dueRuntime(fixture, scripted, async (_u, _p, _a, action, input) => {
            browserCalls.push({ action, input: input ?? {} })
            if (action === 'open')
                return {
                    url: 'https://blog.example.com/editor',
                    origin: 'https://blog.example.com',
                }
            if (action === 'probeSubmit') throw new Error('element detached')
            if (action === 'click')
                return {
                    url: 'https://blog.example.com/posts/launch',
                    origin: 'https://blog.example.com',
                }
            return {}
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            const parked = await waitForFrame(
                runtime,
                fixture.userId,
                conversation!.id,
                frame => (frame.approvals?.length ?? 0) > 0
            )
            const approval = parked.at(-1)!.approvals![0]!
            const snapshot = approval.snapshot as unknown as {
                browserSubmit?: { summary: string }
            }
            expect(snapshot.browserSubmit?.summary).toContain('could not check the page')
            expect(browserCalls.some(c => c.action === 'click')).toBe(false)

            await runtime.decide(fixture.userId, conversation!.id, approval.callId, true)
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Clicked after the check failed.'
            )
            expect(browserCalls.some(c => c.action === 'click')).toBe(true)
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('confirm mode parks Ctrl+Enter in a textarea as a post shortcut', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const browserCalls: { action: string; input: Record<string, unknown> }[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-press',
                    name: 'browser_press',
                    args: { key: 'Control+Enter' },
                },
            },
            { text: 'Posted after approval.' },
        ])
        const runtime = dueRuntime(fixture, scripted, async (_u, _p, _a, action, input) => {
            browserCalls.push({ action, input: input ?? {} })
            if (action === 'open')
                return {
                    url: 'https://blog.example.com/editor',
                    origin: 'https://blog.example.com',
                }
            if (action === 'probeSubmit')
                return {
                    wouldSubmit: true,
                    targetKind: 'post-shortcut',
                    targetLabel: 'Comment',
                }
            if (action === 'press')
                return {
                    url: 'https://blog.example.com/posts/launch',
                    origin: 'https://blog.example.com',
                }
            return {}
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            const parked = await waitForFrame(
                runtime,
                fixture.userId,
                conversation!.id,
                frame => (frame.approvals?.length ?? 0) > 0
            )
            const approval = parked.at(-1)!.approvals![0]!
            expect(approval.name).toBe('browser_press')
            const snapshot = approval.snapshot as unknown as {
                browserSubmit?: { targetKind?: string; targetLabel?: string }
            }
            expect(snapshot.browserSubmit?.targetKind).toBe('post-shortcut')
            expect(snapshot.browserSubmit?.targetLabel).toBe('Comment')
            const probe = browserCalls.find(c => c.action === 'probeSubmit')
            expect(probe?.input.key).toBe('Control+Enter')

            await runtime.decide(fixture.userId, conversation!.id, approval.callId, true)
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Posted after approval.'
            )
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('confirm mode parks a typed newline in a form field, but never plain typing', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const browserCalls: { action: string; input: Record<string, unknown> }[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-type-plain',
                    name: 'browser_type',
                    args: { text: 'Launch notes' },
                },
            },
            {
                call: {
                    id: 'call-type-enter',
                    name: 'browser_type',
                    args: { text: 'Launch notes\n' },
                },
            },
            { text: 'Typed after approval.' },
        ])
        const runtime = dueRuntime(fixture, scripted, async (_u, _p, _a, action, input) => {
            browserCalls.push({ action, input: input ?? {} })
            if (action === 'open')
                return {
                    url: 'https://blog.example.com/editor',
                    origin: 'https://blog.example.com',
                }
            if (action === 'probeSubmit')
                return {
                    wouldSubmit: true,
                    targetKind: 'enter-in-form',
                    targetLabel: 'Title',
                }
            if (action === 'type')
                return {
                    url: 'https://blog.example.com/posts/launch',
                    origin: 'https://blog.example.com',
                }
            return {}
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            const parked = await waitForFrame(
                runtime,
                fixture.userId,
                conversation!.id,
                frame => (frame.approvals?.length ?? 0) > 0
            )
            const approval = parked.at(-1)!.approvals![0]!
            expect(approval.name).toBe('browser_type')
            // The plain type already ran; only the newline type is parked.
            expect(browserCalls.filter(c => c.action === 'type')).toHaveLength(1)
            expect(browserCalls.filter(c => c.action === 'probeSubmit')).toHaveLength(1)

            await runtime.decide(fixture.userId, conversation!.id, approval.callId, true)
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Typed after approval.'
            )
            expect(browserCalls.filter(c => c.action === 'type')).toHaveLength(2)
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('a submit the person made during takeover anchors the recorded address', async () => {
        const fixture = await setupProjectAndDuePublication({
            autonomyMode: 'confirm',
            channelWebsiteUrl: null,
        })
        const publishedUrl = 'https://notes.example.net/post/launch'
        const browserCalls: { action: string; input: Record<string, unknown> }[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-click',
                    name: 'browser_click',
                    args: { selector: 'button[type=submit]' },
                },
            },
            {
                call: {
                    id: 'call-publish',
                    name: 'publish_manual_publication',
                    args: { url: publishedUrl },
                },
            },
            { text: 'Recorded after takeover.' },
        ])
        const runtime = dueRuntime(fixture, scripted, async (_u, _p, _a, action, input) => {
            browserCalls.push({ action, input: input ?? {} })
            if (action === 'open')
                return {
                    url: 'https://blog.example.com/editor',
                    origin: 'https://blog.example.com',
                }
            if (action === 'probeSubmit') return { wouldSubmit: true }
            if (action === 'click')
                return {
                    url: 'https://blog.example.com/editor',
                    origin: 'https://blog.example.com',
                }
            return {}
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            const parked = await waitForFrame(
                runtime,
                fixture.userId,
                conversation!.id,
                frame => (frame.approvals?.length ?? 0) > 0
            )
            const approval = parked.at(-1)!.approvals![0]!
            // While the click waits for approval, the person submits in the
            // live view instead. That submit anchors the published address
            // even though the Assistant never submitted.
            await runtime.recordStudioSubmit(
                fixture.userId,
                fixture.projectId,
                'my-blog',
                publishedUrl
            )

            await runtime.decide(fixture.userId, conversation!.id, approval.callId, true)
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Recorded after takeover.'
            )
            expect(scripted.toolResults.some(t => t.includes('Recorded as published.'))).toBe(true)
            expect(await fixture.dueStore.run(fixture.userId, conversation!.id)).toMatchObject({
                state: 'completed',
            })
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('autonomous mode enforces allowedDomains and submits without approval inside them', async () => {
        const fixture = await setupProjectAndDuePublication({
            autonomyMode: 'autonomous',
            allowedDomains: ['blog.example.com'],
        })
        const browserCalls: { action: string; input: Record<string, unknown> }[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open-disallowed',
                    name: 'browser_open',
                    args: { url: 'https://evil.example.net/steal' },
                },
            },
            {
                call: {
                    id: 'call-open-allowed',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-submit-allowed',
                    name: 'browser_submit',
                    args: {
                        selector: 'button.publish',
                        summary: 'Publish autonomously on blog.example.com',
                    },
                },
            },
            {
                text: 'Autonomous publish finished.',
            },
        ])

        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    connections: [
                        {
                            id: 'conn-1',
                            provider: 'openai-compatible',
                            label: 'Fixture',
                            baseUrl: `${scripted.server.url.origin}/v1`,
                            apiKey: 'fixture-key',
                            models: [{ id: 'fixture' }],
                            contextWindow: null,
                        },
                    ],
                    defaultConnectionId: 'conn-1',
                    defaultModel: 'fixture',
                    limits: defaultAssistantLimits,
                }),
            },
            credentials: {
                ensure: async () => fixture.token,
                stored: async () => fixture.token,
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            instanceId: dueOwner,
            browser: async (_userId, _profile, _actor, action, input = {}) => {
                browserCalls.push({ action, input })
                if (action === 'open') {
                    return {
                        url: 'https://blog.example.com/editor',
                        origin: 'https://blog.example.com',
                    }
                }
                if (action === 'submit') {
                    return {
                        submitted: true,
                        url: 'https://blog.example.com/posts/1',
                        origin: 'https://blog.example.com',
                    }
                }
                return {}
            },
            browserEnabled: async () => true,
            directory: join(fixture.directory, 'runtime'),
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            const frames = await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Autonomous publish finished.'
            )
            // No approval cards were parked.
            expect(frames.every(frame => (frame.approvals?.length ?? 0) === 0)).toBe(true)
            // Disallowed domain was refused before hitting the sidecar.
            expect(scripted.toolResults).toEqual(
                expect.arrayContaining([expect.stringContaining('outside the allowed domains')])
            )
            expect(
                browserCalls.some(
                    c => c.action === 'open' && c.input.url === 'https://evil.example.net/steal'
                )
            ).toBe(false)
            // Allowed domain open + autonomous submit both ran.
            expect(browserCalls.some(c => c.action === 'open')).toBe(true)
            expect(browserCalls.some(c => c.action === 'submit')).toBe(true)
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('anchors the recorded publication URL to a page reached after submitting', async () => {
        const fixture = await setupProjectAndDuePublication({
            autonomyMode: 'autonomous',
            channelWebsiteUrl: 'https://blog.example.com',
        })
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open-other',
                    name: 'browser_open',
                    args: { url: 'https://other.example.org/post' },
                },
            },
            {
                // Unvisited origin: must be refused.
                call: {
                    id: 'call-publish-unvisited',
                    name: 'publish_manual_publication',
                    args: { url: 'https://blog.example.com/never-visited' },
                },
            },
            {
                // Visited origin, but wrong domain vs channel.websiteUrl: must be refused.
                call: {
                    id: 'call-publish-visited',
                    name: 'publish_manual_publication',
                    args: { url: 'https://other.example.org/post' },
                },
            },
            {
                call: {
                    id: 'call-open-blog',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/posts/live' },
                },
            },
            {
                // Reached after submitting, but outside the channel website
                // domain: must be refused by the domain anchor.
                call: {
                    id: 'call-submit-wrong',
                    name: 'browser_submit',
                    args: { selector: 'button#wrong', summary: 'Publish elsewhere' },
                },
            },
            {
                call: {
                    id: 'call-publish-wrong-domain',
                    name: 'publish_manual_publication',
                    args: { url: 'https://other.example.org/post' },
                },
            },
            {
                call: {
                    id: 'call-submit-blog',
                    name: 'browser_submit',
                    args: { selector: 'button[type=submit]', summary: 'Publish on blog' },
                },
            },
            {
                // Same registrable domain as the submit landing page and the
                // channel website (www.example.com beside blog.example.com):
                // counts without an exact string match.
                call: {
                    id: 'call-publish-valid',
                    name: 'publish_manual_publication',
                    args: { url: 'https://www.example.com/posts/live' },
                },
            },
            {
                text: 'Recorded valid URL.',
            },
        ])

        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    connections: [
                        {
                            id: 'conn-1',
                            provider: 'openai-compatible',
                            label: 'Fixture',
                            baseUrl: `${scripted.server.url.origin}/v1`,
                            apiKey: 'fixture-key',
                            models: [{ id: 'fixture' }],
                            contextWindow: null,
                        },
                    ],
                    defaultConnectionId: 'conn-1',
                    defaultModel: 'fixture',
                    limits: defaultAssistantLimits,
                }),
            },
            credentials: {
                ensure: async () => fixture.token,
                stored: async () => fixture.token,
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            instanceId: dueOwner,
            browser: async (_userId, _profile, _actor, action, input = {}) => {
                if (action === 'open') {
                    const url = String(input.url)
                    return { url, origin: new URL(url).origin }
                }
                if (action === 'submit') {
                    return input.selector === 'button#wrong'
                        ? {
                              submitted: true,
                              url: 'https://other.example.org/post',
                              origin: 'https://other.example.org',
                          }
                        : {
                              submitted: true,
                              url: 'https://blog.example.com/posts/live',
                              origin: 'https://blog.example.com',
                          }
                }
                return {}
            },
            browserEnabled: async () => true,
            directory: join(fixture.directory, 'runtime'),
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Recorded valid URL.'
            )

            expect(
                scripted.toolResults.some(t =>
                    t.includes('does not match any page reached after submitting during this run')
                )
            ).toBe(true)
            expect(
                scripted.toolResults.some(t =>
                    t.includes('does not match the channel website domain')
                )
            ).toBe(true)
            expect(scripted.toolResults.some(t => t.includes('Recorded as published.'))).toBe(true)

            const editorRes = await fixture.request(
                'GET',
                `/api/projects/${fixture.projectId}/publications/${fixture.publicationId}/editor`,
                fixture.cookie
            )
            const { editor } = (await editorRes.json()) as {
                editor: { publication: { state: string; externalUrl: string | null } }
            }
            expect(editor.publication.state).toBe('published')
            expect(editor.publication.externalUrl).toBe('https://www.example.com/posts/live')
            // Recording the publication retires the run before the tool answers, so
            // nothing is left to recover by the time the turn's text arrives.
            expect(await fixture.dueStore.run(fixture.userId, conversation!.id)).toMatchObject({
                state: 'completed',
                reason: null,
                active: 0,
            })
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('scopes due uploads to attached media, streams without base64, and writes metadata-only audit events', async () => {
        const fixture = await setupProjectAndDuePublication({
            autonomyMode: 'autonomous',
            allowedDomains: ['blog.example.com'],
            attachMedia: true,
        })
        const uploadRequests: Record<string, unknown>[] = []
        const scripted = createScriptedModelServer([
            {
                // Attempt to upload unattached project media: must be refused.
                call: {
                    id: 'call-upload-unattached',
                    name: 'browser_upload',
                    args: {
                        selector: 'input[type=file]',
                        media: `@[private-other.png](media:${fixture.projectId}:${fixture.unattachedMediaId})`,
                    },
                },
            },
            {
                // Upload attached publication media: must succeed via stream.
                call: {
                    id: 'call-upload-attached',
                    name: 'browser_upload',
                    args: {
                        selector: 'input[type=file]',
                        media: `@[cover.png](media:${fixture.projectId}:${fixture.attachedMediaId})`,
                    },
                },
            },
            {
                text: 'Uploaded attached media.',
            },
        ])

        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    connections: [
                        {
                            id: 'conn-1',
                            provider: 'openai-compatible',
                            label: 'Fixture',
                            baseUrl: `${scripted.server.url.origin}/v1`,
                            apiKey: 'fixture-key',
                            models: [{ id: 'fixture' }],
                            contextWindow: null,
                        },
                    ],
                    defaultConnectionId: 'conn-1',
                    defaultModel: 'fixture',
                    limits: defaultAssistantLimits,
                }),
            },
            credentials: {
                ensure: async () => fixture.token,
                stored: async () => fixture.token,
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            instanceId: dueOwner,
            browser: async (_userId, _profile, _actor, action, input = {}) => {
                if (action === 'upload') {
                    uploadRequests.push(input)
                    const stream = input.stream as ReadableStream<Uint8Array>
                    const reader = stream.getReader()
                    let bytes = 0
                    while (true) {
                        const { done, value } = await reader.read()
                        if (done) break
                        bytes += value.byteLength
                    }
                    return {
                        uploaded: true,
                        fileName: input.fileName,
                        bytes,
                        url: 'https://blog.example.com/editor',
                        origin: 'https://blog.example.com',
                    }
                }
                return {}
            },
            browserEnabled: async () => true,
            directory: join(fixture.directory, 'runtime'),
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Uploaded attached media.'
            )

            // Unattached media was rejected before calling the browser.
            expect(scripted.toolResults.some(t => t.includes('attached to this publication'))).toBe(
                true
            )
            expect(uploadRequests).toHaveLength(1)
            // Streaming upload: stream is passed directly, never base64 `content`.
            expect(uploadRequests[0]!.content).toBeUndefined()
            expect(typeof (uploadRequests[0]!.stream as ReadableStream).getReader).toBe('function')

            // Verify metadata-only audit entry in audit_events.
            const auditRows = await fixture.database.sql
                .statement<
                    {
                        readonly action: string
                        readonly entityType: string
                        readonly entityId: string
                        readonly metadataJson: string | null
                        readonly createdAt: number
                    },
                    [string]
                >(
                    `select action, entity_type as "entityType", entity_id as "entityId",
                            metadata_json as "metadataJson", created_at as "createdAt"
                     from audit_events
                     where project_id = ?1 and action = 'assistant.browser.upload'`
                )
                .all(fixture.projectId)
            expect(auditRows).toHaveLength(1)
            const entry = auditRows[0]!
            expect(entry.entityType).toBe('media_asset')
            expect(entry.entityId).toBe(fixture.attachedMediaId!)
            expect(entry.createdAt).toBeGreaterThan(0)
            expect(entry.metadataJson).not.toContain('TOP_SECRET_MEDIA_CONTENT_NEVER_LOG')
            const metadata = JSON.parse(entry.metadataJson!) as Record<string, unknown>
            expect(metadata.fileName).toBe('cover.png')
            expect(metadata.mimeType).toBe('image/png')
            expect(metadata.origin).toBe('https://blog.example.com')
            expect(metadata.profile).toBe('my-blog')
            expect(metadata.publicationId).toBe(fixture.publicationId)
            expect(typeof metadata.bytes).toBe('number')
            expect(metadata.bytes).toBeGreaterThan(0)
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })
    test('a claim whose conversation was never dispatched resumes into one conversation', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const answer = Promise.withResolvers<void>()
        const scripted = createScriptedModelServer(
            [{ text: 'Resumed after the claim.' }],
            answer.promise
        )
        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    connections: [
                        {
                            id: 'conn-1',
                            provider: 'openai-compatible',
                            label: 'Fixture',
                            baseUrl: `${scripted.server.url.origin}/v1`,
                            apiKey: 'fixture-key',
                            models: [{ id: 'fixture' }],
                            contextWindow: null,
                        },
                    ],
                    defaultConnectionId: 'conn-1',
                    defaultModel: 'fixture',
                    limits: defaultAssistantLimits,
                }),
            },
            credentials: {
                ensure: async () => fixture.token,
                stored: async () => fixture.token,
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            instanceId: dueOwner,
            browser: async () => ({}),
            browserEnabled: async () => true,
            directory: join(fixture.directory, 'runtime'),
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })

        try {
            const conversationId = crypto.randomUUID()
            // A process claimed the run, then died before dispatching its turn.
            await fixture.dueStore.claim(fixture.dueEvent, conversationId, {
                owner: 'stopped-leader',
                until: Date.now() - 1,
            })
            // The conversation row may already exist when the restart happens.
            await createAssistantConversationStore(fixture.database).create(
                fixture.userId,
                conversationId,
                'fixture',
                Date.now(),
                'conn-1',
                null
            )

            // The next leader wins the stale claim, then attaches its turn.
            const [stale] = await fixture.dueStore.recoverable()
            expect(await fixture.dueStore.takeOver(stale!, dueLease(), 3)).toBe(true)
            await runtime.resume(fixture.dueEvent, conversationId, dueLease())
            const conversations = await runtime.list(fixture.userId)
            expect(conversations.map(conversation => conversation.id)).toEqual([conversationId])
            // The answer is still held, so the run cannot have settled yet.
            expect(await fixture.dueStore.run(fixture.userId, conversationId)).toMatchObject({
                state: 'running',
                attempts: 2,
            })
            answer.resolve()
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversationId,
                'Resumed after the claim.'
            )

            // The turn ended without recording a publication: the schema keeps the
            // publication scheduled and names the run for a person to retry.
            const settled = await until(
                () => fixture.dueStore.run(fixture.userId, conversationId),
                current => current.state === 'failed'
            )
            expect(settled).toMatchObject({ state: 'failed', reason: 'not_published' })
            expect(await runtime.list(fixture.userId)).toHaveLength(1)
            expect(await fixture.dueStore.due()).toEqual([])
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('a claim whose conversation was never created resumes into exactly one', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const scripted = createScriptedModelServer([{ text: 'Resumed without a conversation.' }])
        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    connections: [
                        {
                            id: 'conn-1',
                            provider: 'openai-compatible',
                            label: 'Fixture',
                            baseUrl: `${scripted.server.url.origin}/v1`,
                            apiKey: 'fixture-key',
                            models: [{ id: 'fixture' }],
                            contextWindow: null,
                        },
                    ],
                    defaultConnectionId: 'conn-1',
                    defaultModel: 'fixture',
                    limits: defaultAssistantLimits,
                }),
            },
            credentials: {
                ensure: async () => fixture.token,
                stored: async () => fixture.token,
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            instanceId: dueOwner,
            browser: async () => ({}),
            browserEnabled: async () => true,
            directory: join(fixture.directory, 'runtime'),
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })

        try {
            const conversationId = crypto.randomUUID()
            // The process died after the claim committed and before any conversation existed.
            await fixture.dueStore.claim(fixture.dueEvent, conversationId, {
                owner: 'stopped-leader',
                until: Date.now() - 1,
            })
            expect(await runtime.list(fixture.userId)).toEqual([])

            const [stale] = await fixture.dueStore.recoverable()
            expect(await fixture.dueStore.takeOver(stale!, dueLease(), 3)).toBe(true)
            await runtime.resume(fixture.dueEvent, conversationId, dueLease())
            const conversations = await runtime.list(fixture.userId)
            expect(conversations.map(conversation => conversation.id)).toEqual([conversationId])
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversationId,
                'Resumed without a conversation.'
            )
            // The run reaches its own outcome, and no second conversation was created.
            await until(
                () => fixture.dueStore.run(fixture.userId, conversationId),
                current => current.state === 'failed'
            )
            expect(await runtime.list(fixture.userId)).toHaveLength(1)
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('a run that submitted on the site becomes needs_attention and is never submitted twice', async () => {
        const fixture = await setupProjectAndDuePublication({
            autonomyMode: 'autonomous',
            allowedDomains: ['blog.example.com'],
        })
        const browserCalls: string[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-submit',
                    name: 'browser_submit',
                    args: {
                        selector: 'button.publish',
                        summary: 'Publish the launch post on blog.example.com',
                    },
                },
            },
            { text: 'Submitted on the site.' },
        ])
        const settings = {
            current: () => ({
                connections: [
                    {
                        id: 'conn-1',
                        provider: 'openai-compatible' as const,
                        label: 'Fixture',
                        baseUrl: `${scripted.server.url.origin}/v1`,
                        apiKey: 'fixture-key',
                        models: [{ id: 'fixture' }],
                        contextWindow: null,
                    },
                ],
                defaultConnectionId: 'conn-1',
                defaultModel: 'fixture',
                limits: defaultAssistantLimits,
            }),
        }
        const credentials = {
            ensure: async () => fixture.token,
            stored: async () => fixture.token,
            invalidate: async () => {},
            remove: async () => {},
            inactiveSince: async () => [],
        }
        const first = createAssistantRuntime({
            settings,
            credentials,
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            instanceId: dueOwner,
            browser: async (_userId, _profile, _actor, action) => {
                browserCalls.push(action)
                if (action === 'open')
                    return {
                        url: 'https://blog.example.com/editor',
                        origin: 'https://blog.example.com',
                    }
                if (action === 'submit')
                    return { submitted: true, url: 'https://blog.example.com/posts/1' }
                return {}
            },
            browserEnabled: async () => true,
            directory: join(fixture.directory, 'runtime'),
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })
        const restartedCalls: string[] = []
        const restarted = createAssistantRuntime({
            settings,
            credentials,
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            instanceId: dueOwner,
            browser: async (_userId, _profile, _actor, action) => {
                restartedCalls.push(action)
                return {}
            },
            browserEnabled: async () => true,
            directory: join(fixture.directory, 'restarted'),
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })

        try {
            await first.wake(fixture.dueEvent, dueLease())
            const [conversation] = await first.list(fixture.userId)
            await waitForAssistantText(
                first,
                fixture.userId,
                conversation!.id,
                'Submitted on the site.'
            )
            const afterSubmit = await until(
                () => fixture.dueStore.run(fixture.userId, conversation!.id),
                current => current.state === 'needs_attention'
            )
            expect(afterSubmit).toMatchObject({
                reason: 'submit_uncertain',
                active: 0,
            })
            expect(browserCalls.filter(action => action !== 'unlock')).toEqual(['open', 'submit'])
            expect(
                (
                    await fixture.database.sql
                        .statement<{ state: string }, [string]>(
                            'select state from publications where id = ?1'
                        )
                        .get(fixture.publicationId)
                )?.state
            ).toBe('scheduled')
            await first.close()

            // A crash leaves the run running with a lease nobody renews.
            await fixture.database.sql
                .statement(
                    `update assistant_due_runs
                     set state = 'running', reason = null, lease_owner = 'stopped-leader',
                         lease_expires_at = 0
                     where conversation_id = ?1`
                )
                .run(conversation!.id)

            const dueRuntime = createAssistantDueRuntime({
                store: fixture.dueStore,
                current: () => restarted,
                enabled: async () => true,
                onError: error => {
                    throw error
                },
                instanceId: 'leader-2',
            })
            dueRuntime.start()
            // One pass to completion: the decision is durable when it returns.
            await dueRuntime.wake()
            await dueRuntime.stop()

            // The restart records the uncertainty and never touches the site again.
            expect(await fixture.dueStore.run(fixture.userId, conversation!.id)).toMatchObject({
                state: 'needs_attention',
                reason: 'submit_uncertain',
                active: 0,
            })
            expect(restartedCalls).toEqual([])
            expect(await fixture.dueStore.due()).toEqual([])
            expect(browserCalls.filter(action => action !== 'unlock')).toEqual(['open', 'submit'])
        } finally {
            await restarted.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('a signed-out project browser stops a scheduled run as needs attention instead of opening a login page', async () => {
        const fixture = await setupProjectAndDuePublication({ autonomyMode: 'confirm' })
        const browserCalls: string[] = []
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            { text: 'Stopped because the browser is signed out.' },
        ])
        // The real command refuses a due run when the project has no session
        // row (SPEC-022 PR 2); the fake mirrors that contract exactly.
        const browser = Object.assign(
            async (
                _projectId: string,
                _profile: string,
                _actor: 'studio' | 'assistant',
                action: string,
                _input: Record<string, unknown> = {},
                options: { requireExistingSession?: boolean } = {}
            ) => {
                browserCalls.push(action)
                if (options.requireExistingSession === true) {
                    throw new AssistantBrowserError(
                        409,
                        'The project browser is signed out',
                        'BROWSER_SIGNED_OUT'
                    )
                }
                return { url: 'https://blog.example.com/editor' }
            },
            { hasSession: async () => false }
        )
        const runtime = dueRuntime(fixture, scripted, browser)

        try {
            await runtime.wake(fixture.dueEvent, dueLease())
            const [conversation] = await runtime.list(fixture.userId)
            await waitForAssistantText(
                runtime,
                fixture.userId,
                conversation!.id,
                'Stopped because the browser is signed out.'
            )
            expect(
                scripted.toolResults.some(t => t.includes('The project browser is signed out'))
            ).toBe(true)
            // The open is the only command that reached the page; the trailing
            // unlock only releases the conversation lock the open had claimed.
            expect(browserCalls.filter(action => action !== 'unlock')).toEqual(['open'])
            // Settlement runs on the submission promise, just after the final
            // frame the text wait observed; poll the durable run state.
            let run = await fixture.dueStore.run(fixture.userId, conversation!.id)
            for (let attempt = 0; attempt < 200 && run?.state === 'running'; attempt++) {
                await new Promise(resolve => setTimeout(resolve, 10))
                run = await fixture.dueStore.run(fixture.userId, conversation!.id)
            }
            expect(run).toMatchObject({
                state: 'needs_attention',
                reason: 'browser_signed_out',
            })
        } finally {
            await runtime.close()
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })

    test('a restart never replays the publish action its dead owner dispatched', async () => {
        const fixture = await setupProjectAndDuePublication({
            autonomyMode: 'autonomous',
            allowedDomains: ['blog.example.com'],
        })
        // The sidecar holds the submit, so the test stops exactly where the durable
        // record says an action is on its way to the site.
        const atSidecar = Promise.withResolvers<void>()
        const neverAnswered = Promise.withResolvers<void>()
        const scripted = createScriptedModelServer([
            {
                call: {
                    id: 'call-open',
                    name: 'browser_open',
                    args: { url: 'https://blog.example.com/editor' },
                },
            },
            {
                call: {
                    id: 'call-submit',
                    name: 'browser_submit',
                    args: {
                        selector: 'button.publish',
                        summary: 'Publish the launch post on blog.example.com',
                    },
                },
            },
            { text: 'Submitted on the site.' },
        ])
        const settings = {
            current: () => ({
                connections: [
                    {
                        id: 'conn-1',
                        provider: 'openai-compatible' as const,
                        label: 'Fixture',
                        baseUrl: `${scripted.server.url.origin}/v1`,
                        apiKey: 'fixture-key',
                        models: [{ id: 'fixture' }],
                        contextWindow: null,
                    },
                ],
                defaultConnectionId: 'conn-1',
                defaultModel: 'fixture',
                limits: defaultAssistantLimits,
            }),
        }
        const credentials = {
            ensure: async () => fixture.token,
            stored: async () => fixture.token,
            invalidate: async () => {},
            remove: async () => {},
            inactiveSince: async () => [],
        }
        // Both processes open the same durable transcript, as a restart does.
        const directory = join(fixture.directory, 'runtime')
        const lease = { owner: 'leader-1', until: Date.now() + 60_000 }
        const firstCalls: string[] = []
        const first = createAssistantRuntime({
            settings,
            credentials,
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            instanceId: lease.owner,
            browser: async (_userId, _profile, _actor, action) => {
                firstCalls.push(action)
                if (action === 'open') {
                    return {
                        url: 'https://blog.example.com/editor',
                        origin: 'https://blog.example.com',
                    }
                }
                if (action === 'submit') {
                    atSidecar.resolve()
                    // The process stops here: the turn never settles.
                    await neverAnswered.promise
                    return { submitted: true, url: 'https://blog.example.com/posts/launch' }
                }
                return {}
            },
            browserEnabled: async () => true,
            directory,
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })
        const restartedCalls: string[] = []
        const restarted = createAssistantRuntime({
            settings,
            credentials,
            conversations: createAssistantConversationStore(fixture.database),
            due: fixture.dueStore,
            // A different server: it owns nothing, even though the lease is still live.
            instanceId: 'leader-2',
            browser: async (_userId, _profile, _actor, action) => {
                restartedCalls.push(action)
                return {}
            },
            browserEnabled: async () => true,
            directory,
            origin: 'http://localhost',
            dispatch: req => fixture.app.handle(req),
        })

        try {
            await first.wake(fixture.dueEvent, lease)
            await atSidecar.promise
            const [conversation] = await first.list(fixture.userId)
            expect(conversation).toBeDefined()
            // The boundary is durable before the sidecar is asked to act.
            expect(await fixture.dueStore.run(fixture.userId, conversation!.id)).toMatchObject({
                state: 'running',
                leaseOwner: lease.owner,
                submitStartedAt: expect.any(Number),
            })
            expect(firstCalls).toEqual(['open', 'submit'])
            const answered = scripted.requests()
            expect(answered).toBe(2)

            // The restarted server reopens the same transcript while the dead
            // owner's lease is still valid. Resuming it would run the parked tool and
            // continue the turn; the run is not this server's to resume.
            const frames = await waitForFrame(restarted, fixture.userId, conversation!.id, frame =>
                (frame.entries ?? []).some(entry => entry.role === 'user')
            )
            expect(frames.length).toBeGreaterThan(0)
            expect(restartedCalls).toEqual([])
            // Receiving the replayed user frame proves the reopen finished its
            // resume decision: resuming happens synchronously while the
            // conversation loads, before any frame is sent, and only the lease
            // holder resumes. This server holds no lease, so no new provider
            // request can start. Asserting the count here needs no waiting.
            expect(scripted.requests()).toBe(answered)
            expect(await fixture.dueStore.run(fixture.userId, conversation!.id)).toMatchObject({
                state: 'running',
                leaseOwner: lease.owner,
                submitStartedAt: expect.any(Number),
            })
            expect(await fixture.dueStore.due()).toEqual([])
            expect(
                (
                    await fixture.database.sql
                        .statement<{ state: string }, [string]>(
                            'select state from publications where id = ?1'
                        )
                        .get(fixture.publicationId)
                )?.state
            ).toBe('scheduled')
        } finally {
            await restarted.close().catch(() => {})
            await scripted.server.stop(true)
            await fixture.cleanup()
        }
    })
})
