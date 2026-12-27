import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { type AddressInfo } from 'node:net'

import type { PostdotAuth } from '@postdot/auth'
import {
    createAccessStore,
    createProjectBrowserSessionsStore,
    createInstallationLabsSettingsStore,
    createManualStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import WebSocket, { WebSocketServer } from 'ws'

import { createProfileControl } from '../../../../../containers/postdot-browser/control.mjs'
import { createProfiles } from '../../../../../containers/postdot-browser/profiles.mjs'
import { createBrowserServer } from '../../../../../containers/postdot-browser/server.mjs'
import { createProjectBrowserAccessGate } from '../projects/browser-access'
import { createBrowserSessionQueue, type BrowserSessionQueue } from '../projects/browser-queue'
import { createAssistantBrowser } from './browser'
import { createAssistantBrowserRoutes } from './browser-routes'
import {
    createBrowserStreamHubs,
    readFrameSequence,
    type BrowserStreamViewerHandle,
} from './browser-stream'

const apiOrigin = 'http://localhost'
const browserToken = 'stream-api-test-token-32-characters!!'
const encryptionKey = new Uint8Array(32).fill(31)

class FakeCdp extends EventEmitter {
    sent: { method: string; params: Record<string, unknown> }[] = []
    ackedSessionIds: number[] = []

    async send(method: string, params: Record<string, unknown> = {}) {
        this.sent.push({ method, params })
        if (method === 'Page.screencastFrameAck') {
            this.ackedSessionIds.push(Number(params.sessionId))
        }
        if (method === 'Page.captureScreenshot') {
            return { data: Buffer.from('still').toString('base64') }
        }
        return {}
    }

    detach() {}

    emitFrame(cdpSessionId: number, jpegText: string, width = 1280, height = 800) {
        this.emit('Page.screencastFrame', {
            data: Buffer.from(jpegText).toString('base64'),
            sessionId: cdpSessionId,
            metadata: { deviceWidth: width, deviceHeight: height },
        })
    }

    calls(method: string) {
        return this.sent.filter(call => call.method === method)
    }
}

interface StreamTestClient {
    socket: WebSocket
    texts: Record<string, unknown>[]
    frames: { seq: number; bytes: Buffer }[]
    closeCode: number | null
    send: (message: Record<string, unknown>) => void
    ack: (seq: number) => void
    close: () => void
}

async function waitForCondition(check: () => boolean, label: string, timeoutMs = 5_000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        if (check()) return
        await new Promise(resolve => setTimeout(resolve, 5))
    }
    throw new Error(`Timed out waiting for ${label}`)
}

async function startFixture(
    options: {
        readonly twoFactor?: boolean
        readonly reauthorizeIntervalMs?: number
        /** Who may open the browser: the decided default admits editors. */
        readonly accessLevel?: 'editors' | 'owners'
        /** A start queue the test controls, for the position frame. */
        readonly queue?: BrowserSessionQueue
        /** Slot heartbeat for a watching viewer; tests shorten it. */
        readonly queueHeartbeatMs?: number
    } = {}
) {
    const { database } = await openTestDatabase()
    const labs = createInstallationLabsSettingsStore(database)
    await labs.write([{ id: 'assistant-browser', enabled: true }])
    await database.sql.exec(`
        insert into "user" (id, name, email, email_verified, created_at, updated_at) values
            ('owner', 'Owner', 'stream-owner@postdot.local', 0, 1, 1),
            ('editor', 'Editor', 'stream-editor@postdot.local', 0, 2, 2),
            ('viewer', 'Viewer', 'stream-viewer@postdot.local', 0, 3, 3),
            ('outsider', 'Outsider', 'stream-outsider@postdot.local', 0, 4, 4)
        ;
    `)
    const access = createAccessStore(database, { now: () => 1_800_000_000_000 })
    await access.claimFirstAccount({ userId: 'owner' })
    const workspace = await access.getDefaultWorkspace()
    if (!workspace) throw new Error('Missing workspace')
    for (const [id, at] of [
        ['editor', 2],
        ['viewer', 3],
    ] as const) {
        await database.sql
            .statement(
                `insert into instance_memberships
                 (id, user_id, role, state, created_at, updated_at)
                 values (?1, ?2, 'member', 'enabled', ?3, ?3)`
            )
            .run(`instance-membership:${id}`, id, at)
        await database.sql
            .statement(
                `insert into member
                 (id, organization_id, user_id, role, created_at)
                 values (?1, ?2, ?3, 'member', ?4)`
            )
            .run(`workspace-member:${id}`, workspace.organizationId, id, at)
    }
    const manualStore = createManualStore(database, { now: () => 1_800_000_000_000 })
    const created = await manualStore.createProject({
        name: 'Stream project',
        subjectId: 'owner',
        displayName: 'Owner',
        workspaceId: workspace.id,
    })
    await access.ensureProjectOwnerMembership({ projectId: created.project.id, userId: 'owner' })
    await access.grantProjectUserAccess({
        projectId: created.project.id,
        userId: 'editor',
        role: 'editor',
    })
    await access.grantProjectUserAccess({
        projectId: created.project.id,
        userId: 'viewer',
        role: 'viewer',
    })

    const fakeCdp = new FakeCdp()
    let currentUrl = 'https://example.com/start'
    const page = Object.assign(new EventEmitter(), {
        url: () => currentUrl,
        isClosed: () => false,
        goto: async (url: string) => {
            currentUrl = url
        },
        screenshot: async () => Buffer.from('jpg'),
        evaluate: async () => ({ wouldSubmit: true }),
        mouse: { click: async () => {}, wheel: async () => {} },
        keyboard: { press: async () => {}, insertText: async () => {} },
        context: () => ({ newCDPSession: async () => fakeCdp }),
    })
    const sidecarControl = createProfileControl()
    const sidecarProfiles = createProfiles({
        isProtected: (id: string) => sidecarControl.hasActiveLease(id),
        openProfile: async (_id: string, _key: Buffer, slot: number) => ({
            slot,
            lastUsed: Date.now(),
            isAlive: () => true,
            getPage: async () => page,
            close: async () => {},
        }),
    })
    // The hub clock drives the 30 fps delivery gate; advance it on every
    // emitted frame so sequential test frames are not gated away.
    let fixtureNow = Date.now()
    const emitFrame = fakeCdp.emitFrame.bind(fakeCdp)
    fakeCdp.emitFrame = (...args: Parameters<typeof emitFrame>) => {
        fixtureNow += 40
        return emitFrame(...args)
    }
    const sidecar = createBrowserServer({
        secret: browserToken,
        profiles: sidecarProfiles,
        control: sidecarControl,
        stream: {
            openCdpSession: async () => fakeCdp,
            ackTimeoutMs: 5_000,
            settleMs: 60_000,
            now: () => fixtureNow,
        },
    })
    await new Promise<void>((resolve, reject) => {
        sidecar.once('error', reject)
        sidecar.listen(0, '127.0.0.1', () => {
            sidecar.off('error', reject)
            resolve()
        })
    })
    const sidecarPort = (sidecar.address() as AddressInfo).port

    const sessionUsers: Record<string, string> = {
        owner: 'owner',
        editor: 'editor',
        viewer: 'viewer',
        outsider: 'outsider',
    }
    const auth = {
        api: {
            getSession: async ({ headers }: { headers: Headers }) => {
                const cookie = headers.get('cookie') ?? ''
                for (const [name, userId] of Object.entries(sessionUsers)) {
                    if (cookie.includes(`session=${name}`)) {
                        return {
                            user: { id: userId, name: userId, email: `${userId}@postdot.local` },
                            session: { id: `session-${userId}`, userId },
                        }
                    }
                }
                return null
            },
        },
    } as unknown as PostdotAuth

    const browser = createAssistantBrowser({
        origin: `http://127.0.0.1:${sidecarPort}`,
        token: browserToken,
        sessions: createProjectBrowserSessionsStore(
            database,
            createSecretCipher({
                keyId: 'v1',
                key: encryptionKey,
                domain: 'postdot.project-browser-session',
            })
        ),
    })
    const studioSubmits: {
        userId: string
        projectId: string
        profile: string
        pageUrl: string | null
    }[] = []
    const app = createAssistantBrowserRoutes({
        auth,
        browser,
        enabled: () => true,
        labsSettings: labs,
        browserAccess: createProjectBrowserAccessGate({
            access,
            ...(options.accessLevel === undefined
                ? {}
                : { settings: { read: async () => options.accessLevel! } }),
        }),
        ...(options.queue === undefined ? {} : { queue: options.queue }),
        origins: [apiOrigin],
        requiresTwoFactorSetup: async () => options.twoFactor ?? false,
        initializeAccess: async () => {},
        onStudioSubmit: (userId, projectId, profile, pageUrl) => {
            studioSubmits.push({ userId, projectId, profile, pageUrl })
        },
        streamTimeouts: {
            attachTimeoutMs: 3_000,
            viewerAckTimeoutMs: 150,
            reauthorizeIntervalMs: options.reauthorizeIntervalMs ?? 150,
            queuePollMs: 10,
            ...(options.queueHeartbeatMs === undefined
                ? {}
                : { queueHeartbeatMs: options.queueHeartbeatMs }),
        },
    })
    const server = app.listen({ port: 0, hostname: '127.0.0.1' })
    const port = server.server!.port
    const clients: WebSocket[] = []

    function connectClient(input: {
        readonly user?: string
        readonly projectId?: string
        readonly headers?: Record<string, string>
        readonly omitOrigin?: boolean
    }): Promise<StreamTestClient> {
        const headers: Record<string, string> = {
            ...(input.omitOrigin ? {} : { origin: apiOrigin }),
            ...input.headers,
        }
        if (input.user) headers.cookie = `session=${input.user}`
        const socket = new WebSocket(
            `ws://127.0.0.1:${port}/api/projects/${input.projectId ?? created.project.id}/browser/stream`,
            { headers }
        )
        clients.push(socket)
        const client: StreamTestClient = {
            socket,
            texts: [],
            frames: [],
            closeCode: null,
            send: message => socket.send(JSON.stringify(message)),
            ack: seq => socket.send(JSON.stringify({ type: 'ack', seq })),
            close: () => socket.close(),
        }
        socket.on('message', (data: Buffer, isBinary: boolean) => {
            if (isBinary) {
                client.frames.push({ seq: data.readUInt32LE(0), bytes: data.subarray(4) })
            } else {
                client.texts.push(JSON.parse(data.toString()) as Record<string, unknown>)
            }
        })
        socket.on('close', code => {
            client.closeCode = code
        })
        return new Promise<StreamTestClient>((resolve, reject) => {
            socket.once('open', () => resolve(client))
            socket.once('error', reject)
        })
    }

    async function connectRefused(input: Parameters<typeof connectClient>[0]): Promise<string> {
        try {
            const client = await connectClient(input)
            client.close()
            return 'opened'
        } catch (error) {
            return error instanceof Error ? error.message : String(error)
        }
    }

    return {
        database,
        labs,
        access,
        studioSubmits,
        browser,
        projectId: created.project.id,
        fakeCdp,
        connectClient,
        connectRefused,
        /** The still-frame path, for a proxy that lets no live connection through. */
        command: (user: string, action: string, input: Record<string, unknown> = {}) =>
            fetch(`http://127.0.0.1:${port}/api/assistant/browser`, {
                method: 'POST',
                headers: {
                    cookie: `session=${user}`,
                    origin: apiOrigin,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    ...input,
                    projectId: created.project.id,
                    profile: 'default',
                    action,
                }),
            }),
        async close() {
            for (const client of clients) client.terminate()
            await Promise.resolve(server.stop(true)).catch(() => {})
            await new Promise<void>(resolve => sidecar.close(() => resolve()))
            await sidecarProfiles.stop().catch(() => {})
            await closeTestDatabase(database)
        },
    }
}

function lastState(client: StreamTestClient) {
    const states = client.texts.filter(text => text.type === 'state')
    return states[states.length - 1] as Record<string, unknown> | undefined
}

describe('assistant browser stream socket', () => {
    test('refuses a socket without a signed-in session', async () => {
        const fixture = await startFixture()
        try {
            expect(await fixture.connectRefused({})).toContain('401')
        } finally {
            await fixture.close()
        }
    })

    test('refuses a socket carrying API key credentials', async () => {
        const fixture = await startFixture()
        try {
            expect(
                await fixture.connectRefused({
                    user: 'owner',
                    headers: { authorization: 'Bearer api-key-value' },
                })
            ).toContain('401')
            expect(
                await fixture.connectRefused({ headers: { 'x-api-key': 'api-key-value' } })
            ).toContain('401')
        } finally {
            await fixture.close()
        }
    })

    test('narrows the socket to project owners when the installation setting says so', async () => {
        const fixture = await startFixture({ accessLevel: 'owners' })
        try {
            expect(await fixture.connectRefused({ user: 'editor' })).toContain('404')
            const owner = await fixture.connectClient({ user: 'owner' })
            await waitForCondition(
                () => lastState(owner)?.type === 'state',
                'initial stream state for the owner'
            )
        } finally {
            await fixture.close()
        }
    })

    test('sends the queue position before the first frame while the server is full', async () => {
        const queue = createBrowserSessionQueue({ maxLive: 1 })
        const held = queue.request({ projectId: 'other', userId: 'someone', profile: 'default' })
        expect(held.state).toBe('ready')
        queue.claim(held.ticket!)

        const fixture = await startFixture({ queue })
        try {
            const editor = await fixture.connectClient({ user: 'editor' })
            await waitForCondition(
                () => editor.texts.some(text => text.type === 'queue'),
                'queue position frame'
            )
            const frame = editor.texts.find(text => text.type === 'queue')
            expect(frame).toMatchObject({
                type: 'queue',
                state: 'queued',
                position: 1,
                maxWaitMs: 30_000,
            })
            expect(typeof frame?.ticket).toBe('string')

            // Cancelling the start removes the request: nothing opens.
            queue.cancel(String(frame?.ticket))
            expect(queue.snapshot().waiting).toBe(0)
        } finally {
            await fixture.close()
        }
    })

    test('releases the start slot when the last viewer leaves', async () => {
        const queue = createBrowserSessionQueue({ maxLive: 1 })
        const fixture = await startFixture({ queue })
        try {
            const editor = await fixture.connectClient({ user: 'editor' })
            await waitForCondition(
                () => lastState(editor)?.type === 'state',
                'initial stream state'
            )
            expect(queue.snapshot().live).toBe(1)
            editor.close()
            await waitForCondition(
                () => queue.snapshot().live === 0,
                'slot released on last viewer close',
                5_000
            )
            // The freed slot admits the next project at once.
            expect(
                queue.request({ projectId: 'other', userId: 'someone', profile: 'default' }).state
            ).toBe('ready')
        } finally {
            await fixture.close()
        }
    })

    test('a watching viewer keeps its slot past the idle window', async () => {
        let at = 1_000_000
        const queue = createBrowserSessionQueue({
            maxLive: 1,
            now: () => at,
            liveIdleMs: 60_000,
        })
        const fixture = await startFixture({ queue, queueHeartbeatMs: 5 })
        try {
            const editor = await fixture.connectClient({ user: 'editor' })
            await waitForCondition(
                () => lastState(editor)?.type === 'state',
                'initial stream state'
            )
            expect(queue.snapshot().live).toBe(1)
            const ackFrames = () => {
                for (const frame of editor.frames) editor.ack(frame.seq)
            }
            // Advance the queue clock past the idle window in steps, letting
            // the heartbeat fire between steps: the watched slot survives.
            for (let step = 0; step < 3; step += 1) {
                at += 50_000
                await new Promise(resolve => setTimeout(resolve, 40))
                ackFrames()
                expect(queue.snapshot().live).toBe(1)
            }
            editor.close()
            await waitForCondition(
                () => queue.snapshot().live === 0,
                'slot released after watching ends',
                5_000
            )
        } finally {
            await fixture.close()
        }
    })

    test('hides the socket from outsiders and viewers', async () => {
        const fixture = await startFixture()
        try {
            expect(await fixture.connectRefused({ user: 'outsider' })).toContain('404')
            expect(await fixture.connectRefused({ user: 'viewer' })).toContain('404')
        } finally {
            await fixture.close()
        }
    })

    test('refuses the socket while the Labs switch is off', async () => {
        const fixture = await startFixture()
        try {
            await fixture.labs.write([{ id: 'assistant-browser', enabled: false }])
            expect(await fixture.connectRefused({ user: 'owner' })).toContain('403')
        } finally {
            await fixture.close()
        }
    })
    test('delivers frames with per-viewer credit and acks the sidecar at once', async () => {
        const fixture = await startFixture()
        try {
            const editor = await fixture.connectClient({ user: 'editor' })
            await waitForCondition(
                () => lastState(editor)?.type === 'state',
                'initial stream state'
            )
            expect(lastState(editor)).toMatchObject({
                capture: { width: 1280, height: 800 },
                control: { state: 'assistant', epoch: 0 },
            })

            fixture.fakeCdp.emitFrame(1, 'frame-one')
            await waitForCondition(() => editor.frames.length === 1, 'first frame')
            expect(editor.frames[0]?.bytes.toString()).toBe('frame-one')
            await waitForCondition(
                () => fixture.fakeCdp.ackedSessionIds.includes(1),
                'sidecar ack without waiting for the viewer'
            )
            editor.ack(1)
        } finally {
            await fixture.close()
        }
    })

    test('one slow viewer drops frames without stalling the others', async () => {
        const fixture = await startFixture()
        try {
            const fastA = await fixture.connectClient({ user: 'editor' })
            const slow = await fixture.connectClient({ user: 'editor' })
            const fastB = await fixture.connectClient({ user: 'editor' })
            for (const client of [fastA, slow, fastB]) {
                await waitForCondition(() => lastState(client)?.type === 'state', 'state')
            }

            fixture.fakeCdp.emitFrame(1, 'frame-1')
            for (const client of [fastA, slow, fastB]) {
                await waitForCondition(() => client.frames.length === 1, 'frame 1 everywhere')
            }
            fastA.ack(1)
            fastB.ack(1)
            // The slow viewer never acks seq 1.

            fixture.fakeCdp.emitFrame(2, 'frame-2')
            await waitForCondition(() => fastA.frames.length === 2, 'fast A frame 2')
            await waitForCondition(() => fastB.frames.length === 2, 'fast B frame 2')
            await waitForCondition(
                () => fixture.fakeCdp.ackedSessionIds.includes(2),
                'sidecar ack while the slow viewer lags'
            )
            fastA.ack(2)
            fastB.ack(2)

            fixture.fakeCdp.emitFrame(3, 'frame-3')
            await waitForCondition(() => fastA.frames.length === 3, 'fast A frame 3')
            await waitForCondition(() => fastB.frames.length === 3, 'fast B frame 3')
            expect(fastA.frames.map(frame => frame.bytes.toString())).toEqual([
                'frame-1',
                'frame-2',
                'frame-3',
            ])

            // Ack loss recovery: the slow viewer resynchronizes on the
            // newest frame without ever acknowledging it.
            await waitForCondition(
                () => slow.frames.some(frame => frame.seq === 3),
                'slow viewer resync'
            )
            slow.ack(3)
            fastA.ack(3)
            fastB.ack(3)
        } finally {
            await fixture.close()
        }
    })

    test('only the lease holder controls, and release hands control back', async () => {
        const fixture = await startFixture()
        try {
            const holder = await fixture.connectClient({ user: 'editor' })
            const watcher = await fixture.connectClient({ user: 'editor' })
            for (const client of [holder, watcher]) {
                await waitForCondition(() => lastState(client)?.type === 'state', 'state')
            }

            holder.send({ type: 'take' })
            await waitForCondition(
                () =>
                    holder.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'holder lease'
            )

            watcher.send({ type: 'take' })
            await waitForCondition(
                () => watcher.texts.some(text => text.code === 'LEASE_HELD_BY_OTHER'),
                'second take refused'
            )
            expect(holder.texts.some(text => text.code === 'LEASE_HELD_BY_OTHER')).toBe(false)

            watcher.send({ type: 'pointer', event: 'mousePressed', x: 4, y: 5, button: 'left' })
            await waitForCondition(
                () => watcher.texts.filter(text => text.code === 'LEASE_HELD_BY_OTHER').length >= 2,
                'watcher input refused'
            )
            expect(fixture.fakeCdp.calls('Input.dispatchMouseEvent')).toHaveLength(0)

            holder.send({ type: 'pointer', event: 'mousePressed', x: 4, y: 5, button: 'left' })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Input.dispatchMouseEvent').length === 1,
                'holder input forwarded'
            )

            holder.send({ type: 'release' })
            await waitForCondition(
                () =>
                    (lastState(watcher)?.control as { state?: string } | undefined)?.state ===
                    'assistant',
                'release broadcast'
            )

            watcher.send({ type: 'take' })
            await waitForCondition(
                () =>
                    watcher.texts.filter(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ).length >= 1,
                'watcher take after release'
            )
        } finally {
            await fixture.close()
        }
    })

    test('resize broadcasts the new capture size and bumps the epoch for every viewer', async () => {
        const fixture = await startFixture()
        try {
            const first = await fixture.connectClient({ user: 'editor' })
            const second = await fixture.connectClient({ user: 'editor' })
            for (const client of [first, second]) {
                await waitForCondition(() => lastState(client)?.type === 'state', 'state')
            }

            first.send({ type: 'resize', width: 420, height: 320, dpr: 2, mobile: true })
            for (const client of [first, second]) {
                await waitForCondition(
                    () =>
                        (lastState(client)?.capture as { width?: number } | undefined)?.width ===
                        840,
                    'resized state'
                )
                expect(lastState(client)).toMatchObject({
                    viewport: { width: 420, height: 320 },
                    capture: { width: 840, height: 640 },
                    control: { epoch: 1 },
                })
            }
            const starts = fixture.fakeCdp.calls('Page.startScreencast')
            expect(starts[starts.length - 1]?.params).toMatchObject({
                maxWidth: 840,
                maxHeight: 640,
            })

            fixture.fakeCdp.emitFrame(9, 'small-frame', 840, 640)
            await waitForCondition(() => first.frames.length === 1, 'small frame')
            const meta = first.texts.find(text => text.type === 'frame' && text.seq === 1) as
                | { width?: number; height?: number }
                | undefined
            expect(meta).toMatchObject({ width: 840, height: 640 })
            first.ack(1)
            second.ack(1)
        } finally {
            await fixture.close()
        }
    })

    test('closing the controller socket releases the lease', async () => {
        const fixture = await startFixture()
        try {
            const holder = await fixture.connectClient({ user: 'editor' })
            const watcher = await fixture.connectClient({ user: 'editor' })
            for (const client of [holder, watcher]) {
                await waitForCondition(() => lastState(client)?.type === 'state', 'state')
            }
            holder.send({ type: 'take' })
            await waitForCondition(
                () =>
                    holder.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'holder lease'
            )
            holder.close()
            watcher.send({ type: 'take' })
            await waitForCondition(
                () =>
                    watcher.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'take after controller disconnect'
            )
        } finally {
            await fixture.close()
        }
    })

    test('forwards assistant action events to every viewer', async () => {
        const fixture = await startFixture()
        try {
            const watcher = await fixture.connectClient({ user: 'editor' })
            await waitForCondition(() => lastState(watcher)?.type === 'state', 'viewer state')
            const epoch =
                (lastState(watcher)?.control as { epoch?: number } | undefined)?.epoch ?? 0
            await fixture.browser(
                fixture.projectId,
                'default',
                'assistant',
                'click',
                {
                    x: 321,
                    y: 222,
                },
                { conversationId: 'conversation-9', actorUserId: 'editor', expectedEpoch: epoch }
            )
            await waitForCondition(
                () => watcher.texts.some(text => text.type === 'action'),
                'forwarded action'
            )
            const action = watcher.texts.find(text => text.type === 'action') as Record<
                string,
                unknown
            >
            expect(action).toMatchObject({
                action: 'click',
                point: { x: 321, y: 222 },
                conversationId: 'conversation-9',
            })
        } finally {
            await fixture.close()
        }
    })

    test('refuses a fifth viewer on one session', async () => {
        const fixture = await startFixture()
        try {
            const viewers: StreamTestClient[] = []
            for (let index = 0; index < 4; index++) {
                viewers.push(await fixture.connectClient({ user: 'editor' }))
            }
            for (const client of viewers) {
                await waitForCondition(() => lastState(client)?.type === 'state', 'state')
            }
            const fifth = await fixture.connectClient({ user: 'editor' })
            await waitForCondition(
                () => fifth.texts.some(text => text.code === 'VIEWERS_FULL'),
                'fifth viewer refused'
            )
            fifth.close()
        } finally {
            await fixture.close()
        }
    })
    test('refuses sockets with a wrong or missing Origin', async () => {
        const fixture = await startFixture()
        try {
            expect(
                await fixture.connectRefused({
                    user: 'editor',
                    headers: { origin: 'https://evil.example.com' },
                })
            ).toContain('403')
            expect(await fixture.connectRefused({ user: 'editor', omitOrigin: true })).toContain(
                '403'
            )
        } finally {
            await fixture.close()
        }
    })

    test('refuses sockets while two-factor setup is required', async () => {
        const fixture = await startFixture({ twoFactor: true })
        try {
            expect(await fixture.connectRefused({ user: 'editor' })).toContain('403')
        } finally {
            await fixture.close()
        }
    })

    test('closes the socket when the editor role is revoked mid-stream', async () => {
        const fixture = await startFixture({ reauthorizeIntervalMs: 120 })
        try {
            const editor = await fixture.connectClient({ user: 'editor' })
            await waitForCondition(() => lastState(editor)?.type === 'state', 'state')
            fixture.fakeCdp.emitFrame(1, 'before-revoke')
            await waitForCondition(() => editor.frames.length === 1, 'frame before revoke')
            editor.ack(1)
            await fixture.database.sql
                .statement(
                    `update project_user_grants set role = 'viewer'
                     where project_id = ?1 and user_id = 'editor'`
                )
                .run(fixture.projectId)
            await waitForCondition(
                () => editor.closeCode === 1008,
                'socket closed after revocation'
            )
            expect(editor.texts.some(text => text.code === 'UNAUTHORIZED')).toBe(true)
        } finally {
            await fixture.close()
        }
    })

    test('rechecks authorization on a control message after Labs is disabled', async () => {
        const fixture = await startFixture({ reauthorizeIntervalMs: 60_000 })
        try {
            const editor = await fixture.connectClient({ user: 'editor' })
            await waitForCondition(() => lastState(editor)?.type === 'state', 'state')
            await fixture.labs.write([{ id: 'assistant-browser', enabled: false }])
            editor.send({ type: 'take' })
            await waitForCondition(
                () => editor.closeCode === 1008,
                'socket closed on control recheck'
            )
            expect(editor.texts.some(text => text.code === 'UNAUTHORIZED')).toBe(true)
        } finally {
            await fixture.close()
        }
    })

    test('a tab without a live connection takes control and drives the page', async () => {
        const fixture = await startFixture()
        try {
            const tab = { clientId: 'tab-1' }
            expect((await fixture.command('editor', 'open', tab)).status).toBe(409)

            const taken = await fixture.command('editor', 'take', tab)
            expect(taken.status).toBe(200)
            const { leaseToken } = (await taken.json()) as { leaseToken: string }
            const opened = await fixture.command('editor', 'open', {
                ...tab,
                leaseToken,
                url: 'https://example.com/next',
            })
            expect(opened.status).toBe(200)
            expect(await opened.json()).toMatchObject({ url: 'https://example.com/next' })

            // The tab's name is bound to its person: repeating it hands control to nobody else.
            const copied = await fixture.command('owner', 'take', tab)
            expect(copied.status).toBe(409)
            expect(JSON.stringify(await copied.json())).not.toContain(leaseToken)

            expect(
                (await fixture.command('editor', 'release', { ...tab, leaseToken })).status
            ).toBe(200)
        } finally {
            await fixture.close()
        }
    })

    test('anchors a stream submit through the probe like the command path', async () => {
        const fixture = await startFixture()
        try {
            const editor = await fixture.connectClient({ user: 'editor' })
            await waitForCondition(() => lastState(editor)?.type === 'state', 'state')
            editor.send({ type: 'take' })
            await waitForCondition(
                () =>
                    editor.texts.some(
                        text => text.type === 'control' && typeof text.leaseToken === 'string'
                    ),
                'lease'
            )
            editor.send({
                type: 'pointer',
                event: 'mousePressed',
                x: 10,
                y: 10,
                button: 'left',
            })
            await waitForCondition(
                () => fixture.fakeCdp.calls('Input.dispatchMouseEvent').length === 1,
                'click forwarded after probe'
            )
            await waitForCondition(() => fixture.studioSubmits.length === 1, 'click anchored')
            expect(fixture.studioSubmits[0]).toEqual({
                userId: 'editor',
                projectId: fixture.projectId,
                profile: 'default',
                pageUrl: 'https://example.com/start',
            })

            editor.send({ type: 'key', phase: 'down', key: 'Enter', code: 'Enter' })
            await waitForCondition(() => fixture.studioSubmits.length === 2, 'Enter anchored')
        } finally {
            await fixture.close()
        }
    })
})

describe('browser stream hub flow control', () => {
    test('bounds forwarded input with a token bucket and drops frames past the buffered cap', async () => {
        const received: Record<string, unknown>[] = []
        const sidecarSocketRef: { current: WebSocket | null } = { current: null }
        const sidecar = new WebSocketServer({ port: 0, host: '127.0.0.1' })
        await new Promise<void>(resolve => sidecar.once('listening', resolve))
        const sidecarPort = (sidecar.address() as { port: number }).port
        sidecar.on('connection', socket => {
            sidecarSocketRef.current = socket
            socket.on('message', (data: Buffer) => {
                const message = JSON.parse(data.toString()) as Record<string, unknown>
                received.push(message)
                if (message.type === 'attach') {
                    socket.send(
                        JSON.stringify({
                            type: 'state',
                            control: { state: 'assistant', epoch: 0 },
                            url: 'https://example.com/',
                            origin: 'https://example.com',
                            security: 'https',
                            viewport: { width: 1280, height: 800 },
                            capture: { width: 1280, height: 800, quality: 48 },
                        })
                    )
                }
            })
        })
        const hubs = createBrowserStreamHubs(
            async () => ({
                archiveId: 'a'.repeat(64),
                profileKey: 'b'.repeat(64),
                ownerId: 'c'.repeat(64),
                origin: `http://127.0.0.1:${sidecarPort}`,
                token: 'hub-test-token',
            }),
            {
                attachTimeoutMs: 2_000,
                inputBurst: 10,
                inputRatePerSecond: 10,
                maxBufferedBytes: 1_000,
                webSocketFactory: (url, token) =>
                    new WebSocket(url, { headers: { authorization: `Bearer ${token}` } }),
            }
        )
        let buffered = 0
        let accessChecks = 0
        const binaries: Buffer[] = []
        const viewer = await hubs.join({
            projectId: 'project-1',
            actorUserId: 'editor',
            profile: 'default',
            reauthorize: async () => {
                accessChecks++
                return true
            },
            bufferedAmount: () => buffered,
            sendText: () => {},
            sendBinary: data => {
                binaries.push(Buffer.from(data))
            },
            close: () => {},
        })
        try {
            for (let index = 0; index < 30; index++) {
                await hubs.handleViewerMessage(viewer, {
                    type: 'pointer',
                    event: 'mouseMoved',
                    x: 1,
                    y: 1,
                })
            }
            await new Promise(resolve => setTimeout(resolve, 100))
            const pointers = received.filter(message => message.type === 'pointer')
            expect(pointers.length).toBeGreaterThan(0)
            expect(pointers.length).toBeLessThan(30)
            expect(viewer.droppedInputs).toBeGreaterThan(0)
            // One moving pointer asks who the person is once, not once per message; a command
            // that changes who is in control always asks.
            expect(accessChecks).toBe(1)
            await hubs.handleViewerMessage(viewer, { type: 'take' })
            expect(accessChecks).toBe(2)

            const emitFrame = (seq: number) => {
                const jpeg = Buffer.from(`frame-${seq}`)
                const packet = Buffer.alloc(4 + jpeg.length)
                packet.writeUInt32LE(seq, 0)
                jpeg.copy(packet, 4)
                sidecarSocketRef.current?.send(
                    JSON.stringify({
                        type: 'frame',
                        seq,
                        kind: 'screencast',
                        width: 1280,
                        height: 800,
                    })
                )
                sidecarSocketRef.current?.send(packet)
            }
            buffered = 2_000
            emitFrame(1)
            await new Promise(resolve => setTimeout(resolve, 100))
            expect(binaries).toHaveLength(0)
            expect(viewer.droppedFrames).toBeGreaterThan(0)

            buffered = 0
            emitFrame(2)
            await waitForCondition(() => binaries.length === 1, 'frame after buffer drains')
            expect(binaries[0]?.readUInt32LE(0)).toBe(2)
        } finally {
            hubs.leave(viewer)
            hubs.closeAll()
            sidecarSocketRef.current?.terminate()
            await new Promise<void>(resolve => sidecar.close(() => resolve()))
        }
    })

    test('a distant viewer has two frames on the way and catches up on the newest', async () => {
        const fixture = await startFixture()
        try {
            const viewer = await fixture.connectClient({ user: 'editor' })
            await waitForCondition(() => lastState(viewer)?.type === 'state', 'state')
            const received = () => viewer.frames.map(frame => frame.seq)
            for (const seq of [1, 2, 3, 4]) {
                fixture.fakeCdp.emitFrame(seq, `frame-${seq}`)
                await waitForCondition(
                    () => fixture.fakeCdp.ackedSessionIds.includes(seq),
                    `frame ${seq} painted`
                )
            }
            await waitForCondition(() => received().length === 2, 'two frames on the way')
            // The answer to the first frame brings the newest one, not the next painted one: the
            // page may have stopped moving.
            viewer.ack(1)
            await waitForCondition(() => received().length === 3, 'newest frame')
            expect(received()).toEqual([1, 2, 4])
        } finally {
            await fixture.close()
        }
    })

    test('does not lose a viewer ack that arrives synchronously with delivery', async () => {
        const sidecarSocketRef: { current: WebSocket | null } = { current: null }
        const sidecar = new WebSocketServer({ port: 0, host: '127.0.0.1' })
        await new Promise<void>(resolve => sidecar.once('listening', resolve))
        const sidecarPort = (sidecar.address() as { port: number }).port
        sidecar.on('connection', socket => {
            sidecarSocketRef.current = socket
            socket.on('message', (data: Buffer) => {
                const message = JSON.parse(data.toString()) as Record<string, unknown>
                if (message.type === 'attach') {
                    socket.send(
                        JSON.stringify({
                            type: 'state',
                            control: { state: 'assistant', epoch: 0 },
                            url: 'https://example.com/',
                            origin: 'https://example.com',
                            security: 'https',
                            viewport: { width: 1280, height: 800 },
                            capture: { width: 1280, height: 800, quality: 62 },
                        })
                    )
                }
            })
        })
        const hubs = createBrowserStreamHubs(
            async () => ({
                archiveId: 'a'.repeat(64),
                profileKey: 'b'.repeat(64),
                ownerId: 'c'.repeat(64),
                origin: `http://127.0.0.1:${sidecarPort}`,
                token: 'hub-test-token',
            }),
            {
                attachTimeoutMs: 2_000,
                webSocketFactory: (url, token) =>
                    new WebSocket(url, { headers: { authorization: `Bearer ${token}` } }),
            }
        )
        const binaries: Buffer[] = []
        let viewer: BrowserStreamViewerHandle | undefined
        viewer = await hubs.join({
            projectId: 'project-1',
            actorUserId: 'editor',
            profile: 'default',
            sendText: () => {},
            sendBinary: data => {
                binaries.push(Buffer.from(data))
                const seq = readFrameSequence(data)
                if (seq !== null && viewer) {
                    void hubs.handleViewerMessage(viewer, JSON.stringify({ type: 'ack', seq }))
                }
            },
            close: () => {},
        })
        try {
            const emitFrame = (seq: number) => {
                const jpeg = Buffer.from(`frame-${seq}`)
                const packet = Buffer.alloc(4 + jpeg.length)
                packet.writeUInt32LE(seq, 0)
                jpeg.copy(packet, 4)
                sidecarSocketRef.current?.send(
                    JSON.stringify({
                        type: 'frame',
                        seq,
                        kind: 'screencast',
                        width: 1280,
                        height: 800,
                    })
                )
                sidecarSocketRef.current?.send(packet)
            }
            emitFrame(1)
            await waitForCondition(() => binaries.length === 1, 'first frame delivered')
            emitFrame(2)
            await waitForCondition(() => binaries.length === 2, 'second frame after sync ack')
            expect(binaries[1]?.readUInt32LE(0)).toBe(2)
            expect(viewer.droppedFrames).toBe(0)
        } finally {
            hubs.leave(viewer)
            hubs.closeAll()
            sidecarSocketRef.current?.terminate()
            await new Promise<void>(resolve => sidecar.close(() => resolve()))
        }
    })

    test('forwards popup and notice packets and attaches with locale and project zone', async () => {
        const received: Record<string, unknown>[] = []
        const sidecarSocketRef: { current: WebSocket | null } = { current: null }
        const sidecar = new WebSocketServer({ port: 0, host: '127.0.0.1' })
        await new Promise<void>(resolve => sidecar.once('listening', resolve))
        const sidecarPort = (sidecar.address() as { port: number }).port
        sidecar.on('connection', socket => {
            sidecarSocketRef.current = socket
            socket.on('message', (data: Buffer) => {
                const message = JSON.parse(data.toString()) as Record<string, unknown>
                received.push(message)
                if (message.type === 'attach') {
                    socket.send(
                        JSON.stringify({
                            type: 'state',
                            control: { state: 'assistant', epoch: 0 },
                            url: 'https://example.com/',
                            origin: 'https://example.com',
                            security: 'https',
                            viewport: { width: 1280, height: 800 },
                            capture: { width: 1280, height: 800, quality: 62 },
                        })
                    )
                }
            })
        })
        const hubs = createBrowserStreamHubs(
            async () => ({
                archiveId: 'd'.repeat(64),
                profileKey: 'e'.repeat(64),
                ownerId: 'f'.repeat(64),
                origin: `http://127.0.0.1:${sidecarPort}`,
                token: 'hub-popup-token',
                timeZone: 'Europe/Paris',
            }),
            {
                attachTimeoutMs: 2_000,
                webSocketFactory: (url, token) =>
                    new WebSocket(url, { headers: { authorization: `Bearer ${token}` } }),
            }
        )
        const texts: Record<string, unknown>[] = []
        const viewer = await hubs.join({
            projectId: 'project-1',
            actorUserId: 'editor',
            profile: 'default',
            locale: 'fr',
            sendText: text => {
                texts.push(JSON.parse(text) as Record<string, unknown>)
            },
            sendBinary: () => {},
            close: () => {},
        })
        try {
            const attach = received.find(message => message.type === 'attach')
            expect(attach).toMatchObject({ locale: 'fr', timeZone: 'Europe/Paris' })

            sidecarSocketRef.current?.send(
                JSON.stringify({
                    type: 'popup',
                    phase: 'opened',
                    url: 'https://oauth.example/authorize',
                    title: 'Sign in',
                    openerUrl: 'https://example.com/',
                })
            )
            sidecarSocketRef.current?.send(
                JSON.stringify({
                    type: 'popup',
                    phase: 'closed',
                    url: 'https://oauth.example/authorize',
                    openerUrl: 'https://example.com/',
                })
            )
            sidecarSocketRef.current?.send(
                JSON.stringify({
                    type: 'notice',
                    code: 'POPUP_BLOCKED',
                    message: 'This site opened a window that could not be shown.',
                })
            )
            await waitForCondition(
                () => texts.filter(text => text.type === 'popup').length === 2,
                'popup packets forwarded'
            )
            await waitForCondition(
                () => texts.some(text => text.type === 'notice'),
                'notice packet forwarded'
            )
            expect(
                texts.find(text => text.type === 'popup' && text.phase === 'opened')
            ).toMatchObject({
                url: 'https://oauth.example/authorize',
                openerUrl: 'https://example.com/',
            })
            expect(texts.find(text => text.type === 'notice')).toMatchObject({
                code: 'POPUP_BLOCKED',
            })
        } finally {
            hubs.leave(viewer)
            hubs.closeAll()
            sidecarSocketRef.current?.terminate()
            await new Promise<void>(resolve => sidecar.close(() => resolve()))
        }
    })

    test('a release waits for the press before it, whose check is slow', async () => {
        const received: Record<string, unknown>[] = []
        const sidecar = new WebSocketServer({ port: 0, host: '127.0.0.1' })
        await new Promise<void>(resolve => sidecar.once('listening', () => resolve()))
        sidecar.on('connection', socket => {
            socket.on('message', data => {
                const message = JSON.parse(String(data)) as Record<string, unknown>
                received.push(message)
                if (message.type === 'attach') socket.send(JSON.stringify({ type: 'state' }))
            })
        })
        const hubs = createBrowserStreamHubs(
            async () => ({
                archiveId: 'd'.repeat(64),
                profileKey: 'e'.repeat(64),
                ownerId: 'f'.repeat(64),
                origin: `http://127.0.0.1:${(sidecar.address() as AddressInfo).port}`,
                token: 'hub-order-token',
            }),
            {
                attachTimeoutMs: 2_000,
                probeSubmit: async () => {
                    await new Promise(resolve => setTimeout(resolve, 40))
                    return { wouldSubmit: false }
                },
            }
        )
        const viewer = await hubs.join({
            projectId: 'project-1',
            actorUserId: 'editor',
            profile: 'default',
            sendText: () => {},
            sendBinary: () => {},
            close: () => {},
        })
        try {
            // A phone sends both when the finger leaves, with nothing in between.
            const send = (message: Record<string, unknown>) =>
                void hubs.handleViewerMessage(viewer, JSON.stringify(message))
            send({ type: 'pointer', event: 'mousePressed', x: 1, y: 1, button: 'left' })
            send({ type: 'pointer', event: 'mouseReleased', x: 1, y: 1, button: 'left' })
            send({ type: 'heartbeat' })
            await waitForCondition(() => received.length === 4, 'all messages forwarded')
            expect(received.map(({ type, event }) => event ?? type)).toEqual([
                'attach',
                'heartbeat',
                'mousePressed',
                'mouseReleased',
            ])
        } finally {
            hubs.leave(viewer)
            hubs.closeAll()
            for (const client of sidecar.clients) client.terminate()
            await new Promise<void>(resolve => sidecar.close(() => resolve()))
        }
    })
})
