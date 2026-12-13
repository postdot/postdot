import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PostdotAuth } from '@postdot/auth'
import {
    createAccessStore,
    createManualStore,
    createProjectBrowserSessionsStore,
    createAssistantConversationStore,
    createInstallationLabsSettingsStore,
    createSecretCipher,
} from '@postdot/db'
import {
    closeTestDatabase,
    openTestDatabase,
    seedTestWorkspace,
    seedWorkspaceMember,
} from '@postdot/db/testing'

import { createProfileControl } from '../../../../../containers/postdot-browser/control.mjs'
import { createProfiles } from '../../../../../containers/postdot-browser/profiles.mjs'
import { createBrowserServer } from '../../../../../containers/postdot-browser/server.mjs'
import { createProjectBrowserAccessGate } from '../projects/browser-access'
import { createAssistantBrowser } from './browser'
import { createAssistantBrowserRoutes } from './browser-routes'
import { createAssistantRuntime } from './runtime'
import { defaultAssistantLimits } from './settings'

const baseURL = 'http://localhost'
const browserToken = 'postdot-browser-takeover-test-token-32-chars'
const encryptionKey = new Uint8Array(32).fill(23)

async function startFixtureSidecar(options?: {
    onOpen?: (url: string) => Promise<void>
    now?: () => number
    leaseTimeoutMs?: number
}) {
    const now = options?.now ?? Date.now
    let currentUrl = 'https://blog.example/admin'
    const control = createProfileControl({
        now,
        leaseTimeoutMs: options?.leaseTimeoutMs ?? 600_000,
    })
    const profiles = createProfiles({
        now,
        isProtected: (id: string) => control.hasActiveLease(id),
        openProfile: async (_id: string, _key: Buffer, slot: number) => ({
            slot,
            lastUsed: now(),
            isAlive: () => true,
            getPage: async () => ({
                url: () => currentUrl,
                goto: async (target: string) => {
                    if (options?.onOpen) await options.onOpen(target)
                    currentUrl = target
                },
                screenshot: async () => Buffer.from('jpg'),
                mouse: { click: async () => {} },
                keyboard: { press: async () => {}, insertText: async () => {} },
            }),
            close: async () => {},
        }),
    })
    const server = createBrowserServer({ secret: browserToken, profiles, now, control })
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
            server.off('error', reject)
            resolve()
        })
    })
    const port = (server.address() as AddressInfo).port
    return {
        origin: `http://127.0.0.1:${port}`,
        setUrl(next: string) {
            currentUrl = next
        },
        close: () =>
            new Promise<void>(resolve => {
                server.close(() => resolve())
            }),
    }
}

describe('assistant browser takeover routes and conversation locks', () => {
    test('browser route enforces exclusive tab leases, heartbeat, resume, and returns structured conflict codes', async () => {
        const { database } = await openTestDatabase()
        let clock = 5_000_000
        const sidecar = await startFixtureSidecar({
            now: () => clock,
            leaseTimeoutMs: 600_000,
        })
        try {
            const labs = createInstallationLabsSettingsStore(database)
            await labs.write([{ id: 'assistant-browser', enabled: true }])
            const userId = 'takeover-user-1'
            const viewerId = 'takeover-viewer-1'
            await database.sql
                .statement(
                    'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?2, ?3, 1, 100, 100)'
                )
                .run(userId, 'Owner', 'takeover@postdot.test')
            await database.sql
                .statement(
                    'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?2, ?3, 1, 100, 100)'
                )
                .run(viewerId, 'Viewer', 'takeover-viewer@postdot.test')
            const workspaceId = await seedTestWorkspace(database)
            for (const memberId of [userId, viewerId]) {
                await database.sql
                    .statement(
                        `insert into instance_memberships
                         (id, user_id, role, state, created_at, updated_at)
                         values (?1, ?2, 'member', 'enabled', 100, 100)`
                    )
                    .run(`instance-membership:${memberId}`, memberId)
                await seedWorkspaceMember(database, workspaceId, memberId)
            }
            const { project } = await createManualStore(database).createProject({
                workspaceId,
                name: 'Blog',
                subjectId: userId,
                displayName: 'Owner',
            })
            const access = createAccessStore(database)
            await access.ensureProjectOwnerMembership({ projectId: project.id, userId })
            await access.grantProjectUserAccess({
                projectId: project.id,
                userId: viewerId,
                role: 'viewer',
            })

            const auth = {
                api: {
                    getSession: async ({ headers }: { headers: Headers }) => {
                        const person = headers.get('cookie')?.includes('session=viewer')
                            ? {
                                  id: viewerId,
                                  name: 'Viewer',
                                  email: 'takeover-viewer@postdot.test',
                              }
                            : { id: userId, name: 'Owner', email: 'takeover@postdot.test' }
                        return {
                            user: person,
                            session: { id: `session-${person.id}`, userId: person.id },
                        }
                    },
                },
            } as unknown as PostdotAuth

            const profilesStore = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({
                    keyId: 'v1',
                    key: encryptionKey,
                    domain: 'postdot.project-browser-session',
                })
            )
            const browser = createAssistantBrowser({
                origin: sidecar.origin,
                token: browserToken,
                sessions: profilesStore,
            })
            const app = createAssistantBrowserRoutes({
                auth,
                browser,
                enabled: () => true,
                labsSettings: labs,
                browserAccess: createProjectBrowserAccessGate({ access }),
                origins: [baseURL],
                requiresTwoFactorSetup: async () => false,
                initializeAccess: async () => {},
            })

            const call = (body: Record<string, unknown>) =>
                app.handle(
                    new Request(`${baseURL}/api/assistant/browser`, {
                        method: 'POST',
                        headers: {
                            cookie: 'session=test',
                            'content-type': 'application/json',
                            origin: baseURL,
                        },
                        body: JSON.stringify({
                            profile: 'default',
                            projectId: project.id,
                            ...body,
                        }),
                    })
                )

            // Tab A takes control and receives an exclusive lease token and authoritative origin.
            const takeA = await call({ action: 'take', clientId: 'studio-tab-a' })
            expect(takeA.status).toBe(200)
            const takeBody = (await takeA.json()) as {
                leaseToken: string
                origin: string
                security: string
                control: { state: string; ownedByCaller: boolean }
            }
            expect(takeBody.origin).toBe('https://blog.example')
            expect(takeBody.security).toBe('https')
            expect(takeBody.control).toMatchObject({ state: 'taken', ownedByCaller: true })

            // Tab B cannot steal or release Tab A's lease.
            const stealB = await call({ action: 'take', clientId: 'studio-tab-b' })
            expect(stealB.status).toBe(409)
            expect(await stealB.json()).toMatchObject({ code: 'LEASE_HELD_BY_OTHER' })

            const releaseB = await call({ action: 'release', clientId: 'studio-tab-b' })
            expect(releaseB.status).toBe(409)
            expect(await releaseB.json()).toMatchObject({ code: 'LEASE_HELD_BY_OTHER' })

            // Heartbeat from Tab A succeeds past 60s.
            clock += 90_000
            const beatA = await call({
                action: 'heartbeat',
                clientId: 'studio-tab-a',
                leaseToken: takeBody.leaseToken,
            })
            expect(beatA.status).toBe(200)

            // A viewer of this project and a member of no project both get
            // the hidden 404 from the shim: neither may drive its browser.
            const viewerCall = (body: Record<string, unknown>) =>
                app.handle(
                    new Request(`${baseURL}/api/assistant/browser`, {
                        method: 'POST',
                        headers: {
                            cookie: 'session=viewer',
                            'content-type': 'application/json',
                            origin: baseURL,
                        },
                        body: JSON.stringify({
                            profile: 'default',
                            projectId: project.id,
                            ...body,
                        }),
                    })
                )
            expect((await viewerCall({ action: 'screenshot' })).status).toBe(404)
            const foreignCall = await app.handle(
                new Request(`${baseURL}/api/assistant/browser`, {
                    method: 'POST',
                    headers: {
                        cookie: 'session=test',
                        'content-type': 'application/json',
                        origin: baseURL,
                    },
                    body: JSON.stringify({
                        profile: 'default',
                        projectId: 'no-such-project',
                        action: 'screenshot',
                    }),
                })
            )
            expect(foreignCall.status).toBe(404)

            // Abandoning Tab A expires the lease into paused state, then explicit resume clears it.
            clock += 600_000
            const afterExpiry = await call({ action: 'screenshot', clientId: 'studio-tab-b' })
            expect(afterExpiry.status).toBe(200)
            expect(await afterExpiry.json()).toMatchObject({
                control: { state: 'paused', pauseReason: 'lease_expired' },
            })

            const resume = await call({ action: 'resume', clientId: 'studio-tab-b' })
            expect(resume.status).toBe(200)
            expect(await resume.json()).toMatchObject({
                control: { state: 'assistant', pauseReason: null },
            })
        } finally {
            await sidecar.close()
            await closeTestDatabase(database)
        }
    })

    test('runtime prevents browser interleaving between two conversations and releases lock on completion', async () => {
        const { database } = await openTestDatabase()
        const directory = await mkdtemp(join(tmpdir(), 'postdot-browser-lock-'))
        const openGate = Promise.withResolvers<void>()
        const firstOpenStarted = Promise.withResolvers<void>()
        const busyToolResult = Promise.withResolvers<string>()
        const secondSuccessResult = Promise.withResolvers<string>()
        const failureToolResult = Promise.withResolvers<string>()
        const afterFailureResult = Promise.withResolvers<string>()

        const sidecar = await startFixtureSidecar({
            async onOpen(url) {
                if (url.includes('first-conv')) {
                    firstOpenStarted.resolve()
                    await openGate.promise
                }
                if (url.includes('failing-conv')) throw new Error('navigation failed')
            },
        })

        const provider = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            async fetch(request) {
                const body = (await request.json()) as {
                    messages: { role: string; content: string }[]
                }
                const last = body.messages.at(-1)!
                let call: { id: string; name: string; args: Record<string, unknown> } | null = null
                if (last.role === 'user' && last.content.includes('Run first')) {
                    call = {
                        id: 'call_first',
                        name: 'browser_open',
                        args: { profile: 'shared', url: 'https://blog.example/first-conv' },
                    }
                } else if (last.role === 'user' && last.content.includes('Run second busy')) {
                    call = {
                        id: 'call_second_busy',
                        name: 'browser_open',
                        args: { profile: 'shared', url: 'https://blog.example/second-conv' },
                    }
                } else if (last.role === 'user' && last.content.includes('Run second after')) {
                    call = {
                        id: 'call_second_after',
                        name: 'browser_open',
                        args: { profile: 'shared', url: 'https://blog.example/second-after' },
                    }
                } else if (last.role === 'user' && last.content.includes('Run third fails')) {
                    call = {
                        id: 'call_third_fails',
                        name: 'browser_open',
                        args: { profile: 'shared', url: 'https://blog.example/failing-conv' },
                    }
                } else if (last.role === 'user' && last.content.includes('Run fourth after')) {
                    call = {
                        id: 'call_fourth_after',
                        name: 'browser_open',
                        args: { profile: 'shared', url: 'https://blog.example/fourth-after' },
                    }
                } else if (last.role === 'tool' && last.content.includes('busy in another')) {
                    busyToolResult.resolve(last.content)
                } else if (last.role === 'tool' && last.content.includes('second-after')) {
                    secondSuccessResult.resolve(last.content)
                } else if (last.role === 'tool' && last.content.includes('could not complete')) {
                    failureToolResult.resolve(last.content)
                } else if (last.role === 'tool' && last.content.includes('fourth-after')) {
                    afterFailureResult.resolve(last.content)
                }

                const chunk = (delta: object, reason: string | null) =>
                    `data: ${JSON.stringify({
                        id: 'lock-fixture',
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

        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('u-lock', 'Owner', 'owner@postdot.test', 1, 100, 100)`
                )
                .run()
            const { project } = await createManualStore(database).createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Blog',
                subjectId: 'u-lock',
                displayName: 'Owner',
            })

            const profilesStore = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({
                    keyId: 'v1',
                    key: encryptionKey,
                    domain: 'postdot.project-browser-session',
                })
            )
            const browser = createAssistantBrowser({
                origin: sidecar.origin,
                token: browserToken,
                sessions: profilesStore,
            })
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
                                baseUrl: `http://127.0.0.1:${provider.port}/v1`,
                                models: [{ id: 'fixture' }],
                                contextWindow: null,
                            },
                        ],
                        limits: defaultAssistantLimits,
                    }),
                },
                conversations: createAssistantConversationStore(database),
                credentials: {
                    ensure: async () => 'test-access',
                    stored: async () => 'test-access',
                    invalidate: async () => {},
                    remove: async () => {},
                    inactiveSince: async () => [],
                },
                directory,
                origin: baseURL,
                browser,
                browserEnabled: async () => true,
                async dispatch(request) {
                    const pathname = new URL(request.url).pathname
                    if (pathname === '/api/projects') {
                        return Response.json({
                            projects: [{ id: project.id, name: 'Editorial', timeZone: 'UTC' }],
                        })
                    }
                    return new Response(null, { status: 404 })
                },
            })

            try {
                const convA = await runtime.create('u-lock')
                const convB = await runtime.create('u-lock')

                // Start conversation A using the shared profile and pause while it holds the lock.
                await runtime.send('u-lock', convA.id, 'Run first', project.id)
                await firstOpenStarted.promise

                // Conversation B tries to use the same profile -> blocked with clear busy message.
                await runtime.send('u-lock', convB.id, 'Run second busy', project.id)
                expect(await busyToolResult.promise).toContain(
                    'The browser is busy in another conversation.'
                )

                // Release conversation A's in-flight open and stop it so its lock is released.
                openGate.resolve()
                await runtime.stop('u-lock', convA.id)

                // Conversation B can now use the shared profile cleanly.
                await runtime.send('u-lock', convB.id, 'Run second after', project.id)
                expect(await secondSuccessResult.promise).toContain('blog.example/second-after')
                await runtime.stop('u-lock', convB.id)

                // A command that fails after the sidecar took its conversation
                // lock must still release that lock. Otherwise the profile stays
                // busy for the lock's five minutes, and the next conversation
                // waits out the whole test budget instead of being served.
                const convC = await runtime.create('u-lock')
                await runtime.send('u-lock', convC.id, 'Run third fails', project.id)
                expect(await failureToolResult.promise).toContain(
                    'The browser could not complete this action'
                )
                await runtime.stop('u-lock', convC.id)

                await runtime.send('u-lock', convA.id, 'Run fourth after', project.id)
                expect(await afterFailureResult.promise).toContain('blog.example/fourth-after')
            } finally {
                await runtime.close()
            }
        } finally {
            await provider.stop(true)
            await sidecar.close()
            await rm(directory, { recursive: true, force: true })
            await closeTestDatabase(database)
        }
    }, 30_000)
})
