import { randomUUID } from 'node:crypto'

import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'
import { fulfillEditedJson } from './support/route'

// The Assistant browser beside a conversation: a person opens it alone, navigates from the
// address bar and drives the page by keyboard, a queued start shows its position, and the
// instruction dialog says whether it confirms each step or acts autonomously inside allowed
// domains.

interface FakeBrowser {
    mode: 'assistant' | 'taken' | 'paused'
    owner: 'self' | 'other' | null
    pauseReason: string | null
    busyOther: boolean
    url: string
    title: string
    epoch: number
    seq: number
    viewport: { width: number; height: number }
    capture: { width: number; height: number }
    received: Record<string, unknown>[]
    sockets: WebSocketRoute[]
    pushAction: (action: Record<string, unknown>) => void
    pushPopup: (popup: {
        readonly phase?: 'opened' | 'closed'
        readonly url: string
        readonly title?: string
        readonly openerUrl?: string
    }) => void
    setMode: (
        mode: FakeBrowser['mode'],
        owner?: 'self' | 'other' | null,
        pauseReason?: string | null
    ) => void
}

function framePacket(seq: number, bytes: Buffer): Buffer {
    const packet = Buffer.alloc(4 + bytes.length)
    packet.writeUInt32LE(seq >>> 0, 0)
    bytes.copy(packet, 4)
    return packet
}

function clamp(value: number, minimum: number, maximum: number): number {
    return Math.min(maximum, Math.max(minimum, value))
}

async function installFakeBrowser(
    page: Page,
    options: { readonly queue?: { readonly position: number; readonly ticket: string } } = {}
): Promise<FakeBrowser> {
    const fake: FakeBrowser = {
        mode: 'assistant',
        owner: null,
        pauseReason: null,
        busyOther: false,
        url: 'about:blank',
        title: '',
        epoch: 0,
        seq: 0,
        viewport: { width: 1280, height: 800 },
        capture: { width: 1280, height: 800 },
        received: [],
        sockets: [],
        pushAction(action) {
            for (const socket of fake.sockets)
                socket.send(JSON.stringify({ type: 'action', ...action }))
        },
        pushPopup(popup) {
            // Mirror the sidecar hub: switching pages broadcasts state
            // first, then the popup announcement for the tab strip.
            fake.url = popup.phase === 'closed' ? (popup.openerUrl ?? fake.url) : popup.url
            fake.title = popup.phase === 'closed' ? '' : (popup.title ?? '')
            fake.epoch++
            broadcastState()
            for (const socket of fake.sockets)
                socket.send(JSON.stringify({ type: 'popup', ...popup }))
        },
        setMode(mode, owner = null, pauseReason = null) {
            fake.mode = mode
            fake.owner = owner
            fake.pauseReason = pauseReason
            fake.epoch++
            broadcastState()
        },
    }
    function stateMessage() {
        const parsed = new URL(fake.url.startsWith('http') ? fake.url : 'https://blog.example/')
        return {
            type: 'state',
            control: {
                state: fake.mode,
                ownedByCaller: false,
                epoch: fake.epoch,
                leaseTimeoutMs: 600_000,
                leaseExpiresAt: fake.mode === 'taken' ? Date.now() + 600_000 : null,
                pauseReason: fake.pauseReason,
                busy: fake.busyOther,
                busyInOtherConversation: fake.busyOther,
            },
            url: fake.url,
            origin: fake.url === 'about:blank' ? 'about:blank' : parsed.origin,
            security:
                parsed.protocol + '//' === 'https://'
                    ? 'https'
                    : parsed.protocol === 'https:'
                      ? 'https'
                      : 'other',
            title: fake.title,
            loading: false,
            canBack: fake.url !== 'about:blank',
            canForward: false,
            viewport: fake.viewport,
            capture: { ...fake.capture, quality: 62 },
            ...(fake.url !== 'about:blank'
                ? {
                      favicon:
                          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
                  }
                : {}),
        }
    }
    function broadcastState() {
        const text = JSON.stringify(stateMessage())
        for (const socket of fake.sockets) socket.send(text)
    }
    // Frames are real JPEGs at the echoed capture size, rendered in the
    // test page, so the painted canvas aspect is the server aspect.
    const jpegCache = new Map<string, Buffer>()
    async function jpegFor(width: number, height: number): Promise<Buffer> {
        const key = `${width}x${height}`
        const cached = jpegCache.get(key)
        if (cached) return cached
        let base64: string
        try {
            base64 = await page.evaluate(
                async ([w, h]: [number, number]) => {
                    const canvas = document.createElement('canvas')
                    canvas.width = w
                    canvas.height = h
                    const context = canvas.getContext('2d')
                    if (!context) return ''
                    context.fillStyle = '#ffffff'
                    context.fillRect(0, 0, w, h)
                    context.fillStyle = '#111111'
                    context.font = '20px sans-serif'
                    context.fillText('Fixture page', 24, 40)
                    const blob = await new Promise<Blob | null>(resolve =>
                        canvas.toBlob(resolve, 'image/jpeg', 0.9)
                    )
                    if (!blob) return ''
                    const bytes = new Uint8Array(await blob.arrayBuffer())
                    let binary = ''
                    for (const byte of bytes) binary += String.fromCharCode(byte)
                    return btoa(binary)
                },
                [width, height] as [number, number]
            )
        } catch (error) {
            // The page is navigating (for example a second route visit);
            // skip this frame and let the next send retry after it settles.
            // A frame still being drawn when the test is over has nobody to see it.
            // Any other evaluation failure is a real bug and must surface.
            if (!/Execution context was destroyed|navigation|Test ended/i.test(String(error)))
                throw error
            return Buffer.alloc(0)
        }
        const bytes = Buffer.from(base64, 'base64')
        jpegCache.set(key, bytes)
        return bytes
    }
    async function sendFrame(socket: WebSocketRoute) {
        fake.seq++
        socket.send(
            JSON.stringify({
                type: 'frame',
                seq: fake.seq,
                kind: 'screencast',
                width: fake.capture.width,
                height: fake.capture.height,
            })
        )
        socket.send(framePacket(fake.seq, await jpegFor(fake.capture.width, fake.capture.height)))
    }
    // Mirror the sidecar geometry: phone keeps the fixed viewport, every
    // other surface follows the pane clamped, capture is viewport at the
    // capped server scale.
    function applyResize(message: Record<string, unknown>) {
        const width = Number(message.width) || 1280
        const height = Number(message.height) || 800
        const dpr = Number(message.dpr) || 1
        const mobile = message.mobile === true
        const viewportWidth = mobile ? Math.round(width) : Math.round(clamp(width, 800, 1600))
        const viewportHeight = mobile ? Math.round(height) : Math.round(clamp(height, 600, 1000))
        const scale = clamp(Math.min(dpr, 1600 / viewportWidth, 1200 / viewportHeight), 1, 2)
        fake.viewport = { width: viewportWidth, height: viewportHeight }
        fake.capture = {
            width: Math.round(clamp(Math.round(viewportWidth * scale), 320, 1600)),
            height: Math.round(clamp(Math.round(viewportHeight * scale), 240, 1200)),
        }
    }
    await page.routeWebSocket(/\/browser\/stream/, ws => {
        fake.sockets.push(ws)
        ws.onMessage(async raw => {
            let message: Record<string, unknown>
            try {
                message = JSON.parse(String(raw)) as Record<string, unknown>
            } catch {
                return
            }
            fake.received.push(message)
            if (message.type === 'take') {
                if (fake.mode === 'taken' && fake.owner !== 'self') {
                    ws.send(
                        JSON.stringify({
                            type: 'error',
                            code: 'LEASE_HELD_BY_OTHER',
                            message: 'Another Studio tab has control of this browser.',
                        })
                    )
                    return
                }
                fake.mode = 'taken'
                fake.owner = 'self'
                fake.pauseReason = null
                fake.epoch++
                ws.send(
                    JSON.stringify({
                        type: 'control',
                        leaseToken: 'a'.repeat(48),
                        control: { state: 'taken', epoch: fake.epoch, leaseTimeoutMs: 600_000 },
                    })
                )
                broadcastState()
                return
            }
            if (message.type === 'release' || message.type === 'resume') {
                fake.mode = 'assistant'
                fake.owner = null
                fake.pauseReason = null
                fake.epoch++
                ws.send(
                    JSON.stringify({
                        type: 'control',
                        control: { state: 'assistant', epoch: fake.epoch, leaseTimeoutMs: 600_000 },
                    })
                )
                broadcastState()
                return
            }
            if (message.type === 'navigate' && typeof message.url === 'string') {
                fake.url = message.url
                fake.title = ''
                fake.epoch++
                broadcastState()
                await sendFrame(ws)
                return
            }
            if (
                message.type === 'history' ||
                message.type === 'reload' ||
                message.type === 'stop'
            ) {
                broadcastState()
                return
            }
            if (message.type === 'resize') {
                applyResize(message)
                broadcastState()
                await sendFrame(ws)
            }
        })
        if (options.queue !== undefined) {
            // A full server: the viewer waits in line and no frame arrives.
            ws.send(
                JSON.stringify({
                    type: 'queue',
                    state: 'queued',
                    position: options.queue.position,
                    waiting: options.queue.position,
                    maxWaitMs: 30_000,
                    waitMsRemaining: 30_000,
                    ticket: options.queue.ticket,
                })
            )
            return
        }
        ws.send(JSON.stringify(stateMessage()))
        void sendFrame(ws)
    })
    return fake
}

async function signUpAndProject(page: Page) {
    await page.goto('/')
    const response = await page.request.post('/api/auth/sign-up/email', {
        headers: { origin: new URL(page.url()).origin },
        data: {
            name: 'Browser panel admin',
            email: `browser-panel-${randomUUID()}@postdot.local`,
            password: 'browser-panel-password',
        },
    })
    expect(response.status()).toBe(200)
    const origin = new URL(page.url()).origin
    const created = await page.request.post('/api/projects', {
        headers: { origin },
        data: { name: `Browser Panel ${randomUUID().slice(0, 6)}`, timeZone: 'UTC' },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const enabled = await page.request.put('/api/settings/labs', {
        headers: { origin },
        data: { features: [{ id: 'assistant-browser', enabled: true }] },
    })
    expect(enabled.status()).toBe(200)
    return { origin, project }
}

async function fakeAssistant(
    page: Page,
    options: { conversation?: boolean; agentFrames?: string[] } = {}
) {
    await page.route(
        url => url.pathname === '/api/assistant',
        async route => {
            await fulfillEditedJson(route, () => ({
                enabled: true,
                browserEnabled: true,
                hasConversation: options.conversation === true,
                defaultConnectionId: 'fixture',
                defaultModel: 'gpt-fixture',
                connections: [
                    {
                        id: 'fixture',
                        label: 'Fixture',
                        provider: 'openai',
                        models: [{ id: 'gpt-fixture', label: 'Fixture' }],
                    },
                ],
                models: [{ id: 'gpt-fixture', label: 'Fixture' }],
            }))
        }
    )
    await page.route(
        url => url.pathname === '/api/assistant/conversations',
        async route => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    conversations: options.conversation
                        ? [
                              {
                                  id: 'fixture-conversation',
                                  title: 'Launch post',
                                  model: 'gpt-fixture',
                                  pinned: 0,
                                  createdAt: Date.now() - 60_000,
                                  updatedAt: Date.now() - 60_000,
                              },
                          ]
                        : [],
                }),
            })
        }
    )
    if (options.conversation) {
        await page.route(
            '**/api/assistant/stream?conversationId=fixture-conversation',
            async route => {
                const frames = options.agentFrames ?? []
                await route.fulfill({
                    status: 200,
                    contentType: 'text/event-stream',
                    body: frames.map(frame => `event: frame\ndata: ${frame}\n\n`).join(''),
                })
            }
        )
    }
}

function panel(page: Page) {
    return page.getByRole('region', { name: en.assistant_browser_title })
}

async function openPanelFromConversation(page: Page) {
    await page
        .locator('#assistant-conversation-pane')
        .getByRole('button', { name: en.assistant_browser_title, exact: true })
        .click()
    await expect(panel(page)).toBeVisible()
}

test('person opens the browser alone, navigates from the address bar, and drives the page by keyboard', async ({
    page,
}) => {
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page)
        const fake = await installFakeBrowser(page)
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await openPanelFromConversation(page)

        // Empty state is calm and starts in the address field.
        await expect(panel(page).getByText(en.browser_empty_host_line)).toBeVisible()
        const address = panel(page).getByLabel(en.browser_address)
        await expect(address).toBeFocused()
        await address.fill('blog.example/post')
        await address.press('Enter')
        await expect
            .poll(() =>
                fake.received.some(
                    m => m.type === 'navigate' && m.url === 'https://blog.example/post'
                )
            )
            .toBe(true)
        await expect(panel(page).getByText(en.assistant_browser_state_taken)).toBeVisible()
        await expect(
            panel(page).getByRole('button', { name: 'blog.example', exact: true })
        ).toBeVisible()

        // The page frame holds focus after takeover; keys go to the page in order.
        const viewport = panel(page).getByRole('group', { name: en.assistant_browser_page })
        await expect(viewport).toBeFocused()
        await page.keyboard.press('a')
        await page.keyboard.press('b')
        await expect
            .poll(() =>
                fake.received.filter(m => m.type === 'key' && m.phase === 'down').map(m => m.key)
            )
            .toEqual(['a', 'b'])

        // Escape hands control back and focus returns to the page frame.
        await page.keyboard.press('Escape')
        await expect(viewport).toBeFocused()
        await expect(panel(page).getByText(en.browser_state_ready)).toBeVisible()

        // Typing in the frame takes control implicitly while idle.
        await page.keyboard.press('z')
        await expect(panel(page).getByText(en.assistant_browser_state_taken)).toBeVisible()
        await expect
            .poll(() =>
                fake.received
                    .filter(m => m.type === 'key' && m.phase === 'down')
                    .map(m => m.key)
                    .at(-1)
            )
            .toBe('z')

        const axe = await new AxeBuilder({ page }).include('[data-browser-panel="true"]').analyze()
        expect(axe.violations).toEqual([])
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('a queued start shows its position and cancel ends it', async ({ page }) => {
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page)
        await installFakeBrowser(page, { queue: { position: 2, ticket: 'fixture-ticket' } })
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await openPanelFromConversation(page)

        await expect(panel(page).getByText('Starting the browser, position 2')).toBeVisible()
        await panel(page).getByRole('button', { name: en.common_cancel }).click()
        await expect(panel(page).getByText(en.browser_state_queue_cancelled)).toBeVisible()
        await expect(panel(page).getByRole('button', { name: en.browser_start })).toBeVisible()
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('takeover race: another holder, expired lease, and a busy conversation each keep one clear path', async ({
    page,
}) => {
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page)
        const fake = await installFakeBrowser(page)
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await openPanelFromConversation(page)

        fake.setMode('taken', 'other')
        await expect(panel(page).getByText(en.assistant_browser_state_other_tab)).toBeVisible()
        await expect(
            panel(page).getByRole('button', { name: en.assistant_browser_take })
        ).toHaveCount(0)

        fake.setMode('paused', null, 'lease_expired')
        await expect(
            panel(page).getByRole('button', { name: en.assistant_browser_resume })
        ).toBeVisible()
        await panel(page).getByRole('button', { name: en.assistant_browser_resume }).click()
        await expect.poll(() => fake.received.some(m => m.type === 'resume')).toBe(true)

        fake.busyOther = true
        fake.setMode('assistant')
        await expect(panel(page).getByText(en.browser_busy_other)).toBeVisible()
        await panel(page).getByRole('button', { name: en.browser_watch_instead }).click()
        await expect(panel(page).getByText(en.browser_busy_other)).toBeHidden()
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('closing and reopening the panel restores its tabs', async ({ page }) => {
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page)
        const fake = await installFakeBrowser(page)
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await openPanelFromConversation(page)
        const address = panel(page).getByLabel(en.browser_address)
        await address.fill('blog.example/one')
        await address.press('Enter')
        await expect(
            panel(page).getByRole('button', { name: 'blog.example', exact: true })
        ).toBeVisible()

        await panel(page).getByRole('button', { name: en.browser_close_panel }).click()
        await expect(panel(page)).toBeHidden()
        await openPanelFromConversation(page)
        await expect(
            panel(page).getByRole('button', { name: 'blog.example', exact: true })
        ).toBeVisible()
        expect(fake.url).toBe('https://blog.example/one')
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('a popup window becomes the active tab and closing it returns to the opener tab', async ({
    page,
}) => {
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page)
        const fake = await installFakeBrowser(page)
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await openPanelFromConversation(page)
        const address = panel(page).getByLabel(en.browser_address)
        await address.fill('blog.example/one')
        await address.press('Enter')
        await expect(
            panel(page).getByRole('button', { name: 'blog.example', exact: true })
        ).toBeVisible()

        // The site opens a sign-in popup (window.open / target=_blank in
        // the real sidecar): it lands in the strip as the active tab.
        fake.pushPopup({
            url: 'https://accounts.example/signin',
            title: 'Sign in',
            openerUrl: 'https://blog.example/one',
        })
        const signInTab = panel(page).getByRole('button', { name: 'Sign in', exact: true })
        await expect(signInTab).toBeVisible()
        await expect(signInTab).toHaveAttribute('aria-current', 'true')

        // The popup closes itself, as OAuth popups do: the strip returns
        // to the opener tab.
        fake.pushPopup({
            phase: 'closed',
            url: 'https://accounts.example/signin',
            openerUrl: 'https://blog.example/one',
        })
        await expect(
            panel(page).getByRole('button', { name: 'blog.example', exact: true })
        ).toHaveAttribute('aria-current', 'true')

        // Close the panel so its socket is gone before teardown; a live
        // stream keeps the fake answering frames into a closing page.
        await panel(page).getByRole('button', { name: en.browser_close_panel }).click()
        await expect(panel(page)).toBeHidden()
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('the browser route link restores the conversation tab set, and the bare route the project set', async ({
    page,
}) => {
    const { origin, project } = await signUpAndProject(page)
    let connectionId: string | undefined
    try {
        // A real conversation is needed for the conversation tab scope; a
        // dummy model (never called) makes the runtime healthy enough to
        // create one.
        const connection = await page.request.post('/api/settings/assistant/connections', {
            headers: { origin },
            data: {
                provider: 'openai-compatible',
                label: 'Route fixture',
                baseUrl: 'http://127.0.0.1:9/v1',
                models: [{ id: 'dummy' }],
                defaultModel: 'dummy',
            },
        })
        expect(connection.status()).toBe(201)
        const connectionBody = (await connection.json()) as {
            connection?: { id: string }
            id?: string
        }
        connectionId = connectionBody.connection?.id ?? connectionBody.id
        const current = await page.request.get('/api/settings/assistant', { headers: { origin } })
        const currentBody = (await current.json()) as {
            settings?: Record<string, unknown>
            defaultConnectionId?: string
            limits?: Record<string, unknown>
        }
        const settings = currentBody.settings ?? currentBody
        const saved = await page.request.put('/api/settings/assistant', {
            headers: { origin },
            data: {
                enabled: true,
                defaultConnectionId: settings.defaultConnectionId,
                defaultModel: 'dummy',
                limits: settings.limits ?? {
                    maxRunning: 4,
                    maxTurns: 12,
                    answerTimeoutSeconds: 120,
                    retentionDays: 90,
                },
            },
        })
        expect(saved.status()).toBe(200)
        const created = await page.request.post('/api/assistant/conversations', {
            headers: { origin },
            data: {},
        })
        expect(created.status()).toBeLessThan(300)
        const createdBody = (await created.json()) as {
            conversation?: { id: string }
            id?: string
        }
        const conversationId = createdBody.conversation?.id ?? createdBody.id
        expect(conversationId).toBeTruthy()

        // A second conversation, titled so the history list can pick it
        // out by name when the switch step runs below.
        const createdSecond = await page.request.post('/api/assistant/conversations', {
            headers: { origin },
            data: {},
        })
        expect(createdSecond.status()).toBeLessThan(300)
        const secondBody = (await createdSecond.json()) as {
            conversation?: { id: string }
            id?: string
        }
        const secondConversationId = secondBody.conversation?.id ?? secondBody.id
        expect(secondConversationId).toBeTruthy()
        for (const [id, title] of [
            [conversationId, 'Route Alpha'],
            [secondConversationId, 'Route Beta'],
        ] as const) {
            const titled = await page.request.patch(`/api/assistant/conversations/${id}`, {
                headers: { origin },
                data: { title },
            })
            expect(titled.status(), `title ${title}`).toBeLessThan(300)
        }

        await installFakeBrowser(page)
        const projectTab = await page.request.post(`/api/projects/${project.id}/browser/tabs`, {
            headers: { origin },
            data: { url: 'https://project.example/start', title: 'Project Marker' },
        })
        expect(projectTab.status()).toBe(201)
        const conversationTab = await page.request.post(
            `/api/assistant/conversations/${conversationId}/browser/tabs`,
            {
                headers: { origin },
                data: {
                    projectId: project.id,
                    url: 'https://conversation.example/start',
                    title: 'Conversation Marker',
                },
            }
        )
        expect(conversationTab.status()).toBe(201)

        await page.goto(`/dashboard/projects/${project.id}/browser?conversation=${conversationId}`)
        await expect(page.locator('[data-browser-panel="true"]')).toBeVisible()
        await expect(
            page
                .locator('[data-browser-panel="true"]')
                .getByRole('button', { name: 'Conversation Marker', exact: true })
        ).toBeVisible()
        await expect(
            page
                .locator('[data-browser-panel="true"]')
                .getByRole('button', { name: 'Project Marker', exact: true })
        ).toBeHidden()

        await page.goto(`/dashboard/projects/${project.id}/browser`)
        await expect(page.locator('[data-browser-panel="true"]')).toBeVisible()
        await expect(
            page
                .locator('[data-browser-panel="true"]')
                .getByRole('button', { name: 'Project Marker', exact: true })
        ).toBeVisible()
        await expect(
            page
                .locator('[data-browser-panel="true"]')
                .getByRole('button', { name: 'Conversation Marker', exact: true })
        ).toBeHidden()

        const panelTabs = page.locator('[data-browser-panel="true"]')
        const changeConversationParam = async (value: string | undefined) => {
            await page.evaluate(next => {
                const url = new URL(window.location.href)
                if (next === undefined) url.searchParams.delete('conversation')
                else url.searchParams.set('conversation', next)
                window.history.pushState(null, '', url.toString())
                window.dispatchEvent(new PopStateEvent('popstate'))
            }, value)
        }

        // An in-app ?conversation= change applies the new scope without a
        // fresh page load.
        await changeConversationParam(conversationId)
        await expect(
            panelTabs.getByRole('button', { name: 'Conversation Marker', exact: true })
        ).toBeVisible()
        await expect(
            panelTabs.getByRole('button', { name: 'Project Marker', exact: true })
        ).toBeHidden()

        // Switching conversation in the pane with the panel open takes
        // the panel to the new conversation's (empty) tab set; the
        // route scope no longer applies.
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await page.getByRole('button', { name: 'Route Beta', exact: true }).click()
        await expect(
            panelTabs.getByRole('button', { name: 'Conversation Marker', exact: true })
        ).toBeHidden()
        await expect(
            panelTabs.getByRole('button', { name: 'Project Marker', exact: true })
        ).toBeHidden()

        // Moving the address to the second conversation and back
        // re-applies each route scope in turn.
        await changeConversationParam(secondConversationId)
        await expect(
            panelTabs.getByRole('button', { name: 'Conversation Marker', exact: true })
        ).toBeHidden()
        await changeConversationParam(conversationId)
        await expect(
            panelTabs.getByRole('button', { name: 'Conversation Marker', exact: true })
        ).toBeVisible()
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
        // Restore the installation assistant toggle this test turned on;
        // the shared test server would otherwise carry it into later tests.
        await page.request.put('/api/settings/assistant', {
            headers: { origin },
            data: {
                enabled: false,
                limits: {
                    maxRunning: 4,
                    maxTurns: 12,
                    answerTimeoutSeconds: 120,
                    retentionDays: 90,
                },
            },
        })
        // Remove the dummy model connection so later tests start clean.
        if (connectionId) {
            await page.request.delete(`/api/settings/assistant/connections/${connectionId}`, {
                headers: { origin },
            })
        }
    }
})

test('the panel opens when the Assistant starts browsing without stealing focus, and stays closed when dismissed mid-turn', async ({
    page,
}) => {
    const { origin, project } = await signUpAndProject(page)
    try {
        const frame = JSON.stringify({
            entries: [{ id: '1', role: 'user', text: 'Open my blog' }],
            running: true,
            approvals: [],
            failure: null,
            activity: {
                phase: 'tools',
                startedAt: Date.now(),
                tools: [{ id: 'tool-1', name: 'browser_open', status: 'running' }],
            },
        })
        await fakeAssistant(page, { conversation: true, agentFrames: [frame] })
        await installFakeBrowser(page)
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        const composer = page.getByRole('textbox', { name: en.assistant_placeholder })
        await composer.click()
        await expect(panel(page)).toBeVisible()
        await expect
            .poll(async () =>
                page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
            )
            .toBe(en.assistant_placeholder)

        await panel(page).getByRole('button', { name: en.browser_close_panel }).click()
        await expect(panel(page)).toBeHidden()
        await expect.poll(async () => panel(page).isVisible()).toBe(false)
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('agent activity draws a caption in the footer', async ({ page }) => {
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page)
        const fake = await installFakeBrowser(page)
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await openPanelFromConversation(page)
        fake.pushAction({
            action: 'click',
            point: { x: 640, y: 400 },
            target: 'button',
            host: 'blog.example',
        })
        await expect(panel(page).getByText(en.browser_caption_clicked_button)).toBeVisible()
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('agent actions refresh the tab list of the conversation selected after the panel mounted', async ({
    page,
}) => {
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page, { conversation: true })
        const fake = await installFakeBrowser(page)
        let conversationTabGets = 0
        await page.route(
            url => url.pathname.endsWith('/browser/tabs') && url.search === '',
            async route => {
                const { pathname } = new URL(route.request().url())
                const conversation = pathname.includes('/conversations/')
                if (conversation && route.request().method() === 'GET') conversationTabGets++
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify(
                        conversation
                            ? {
                                  conversationId: 'fixture-conversation',
                                  projectId: project.id,
                                  sessionName: 'default',
                                  activeOrdinal: null,
                                  tabs: [],
                              }
                            : {
                                  projectId: project.id,
                                  sessionName: 'default',
                                  activeOrdinal: null,
                                  tabs: [],
                              }
                    ),
                })
            }
        )
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        // Mount the panel before any conversation is selected (project scope).
        await page.getByRole('button', { name: en.assistant_browser_title, exact: true }).click()
        await expect(panel(page)).toBeVisible()
        await page.getByRole('button', { name: en.assistant_title, exact: true }).first().click()
        await page
            .getByRole('button', { name: /Launch post/ })
            .first()
            .click()
        await expect.poll(() => conversationTabGets).toBeGreaterThan(0)
        let lastTabGets = -1
        await expect
            .poll(() => {
                const settled = conversationTabGets === lastTabGets
                lastTabGets = conversationTabGets
                return settled
            })
            .toBe(true)
        const baseline = conversationTabGets

        fake.pushAction({
            action: 'click',
            point: { x: 640, y: 400 },
            target: 'button',
            host: 'blog.example',
        })

        // The socket handlers bind once per mount; the refresh must follow
        // the conversation selected after mount, not the mount-time scope.
        await expect.poll(() => conversationTabGets).toBeGreaterThan(baseline)
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('switching projects with the panel open reconnects the stream to the new project', async ({
    page,
}) => {
    const { origin, project } = await signUpAndProject(page)
    try {
        const secondName = `Second ${randomUUID().slice(0, 6)}`
        const secondResponse = await page.request.post('/api/projects', {
            headers: { origin },
            data: { name: secondName, timeZone: 'UTC' },
        })
        expect(secondResponse.status()).toBe(201)
        const second = (await secondResponse.json()) as { project: { id: string } }
        await fakeAssistant(page)
        const fake = await installFakeBrowser(page)

        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page
            .getByRole('button', { name: en.assistant_browser_title, exact: true })
            .first()
            .click()
        await expect(panel(page)).toBeVisible()
        await expect
            .poll(() => fake.sockets.map(socket => socket.url()))
            .toContainEqual(expect.stringContaining(`/projects/${project.id}/browser/stream`))

        // Client-side project switch (no reload): the shell and panel stay
        // mounted, so the panel must remount onto the new project's stream
        // instead of showing the old project's session.
        await page.getByRole('combobox', { name: en.nav_select_project }).click()
        await page.getByRole('option', { name: secondName, exact: true }).click()
        await expect
            .poll(() => fake.sockets.map(socket => socket.url()))
            .toContainEqual(
                expect.stringContaining(`/projects/${second.project.id}/browser/stream`)
            )
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('typing while the Assistant acts does not take control; the button does, and says so', async ({
    page,
}) => {
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page)
        const fake = await installFakeBrowser(page)
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await openPanelFromConversation(page)
        const address = panel(page).getByLabel(en.browser_address)
        await address.fill('blog.example/post')
        await address.press('Enter')
        await expect(panel(page).getByText(en.assistant_browser_state_taken)).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(panel(page).getByText(en.browser_state_ready)).toBeVisible()

        fake.pushAction({ action: 'click', point: { x: 10, y: 10 }, target: 'button' })
        await expect(panel(page).getByText(en.browser_caption_clicked_button)).toBeVisible()
        const viewport = panel(page).getByRole('group', { name: en.assistant_browser_page })
        await viewport.focus()
        await page.keyboard.press('x')
        await expect
            .poll(() =>
                fake.received.some(m => m.type === 'key' && m.key === 'x' && m.phase === 'down')
            )
            .toBe(false)
        await expect(panel(page).getByText(en.assistant_browser_state_taken)).toBeHidden()

        await panel(page).getByRole('button', { name: en.assistant_browser_take }).click()
        await expect(panel(page).getByText(en.assistant_browser_state_taken)).toBeVisible()
        await expect(panel(page).getByText(en.browser_state_paused_you)).toBeVisible()
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('frame raster follows the pane at split, maximized, restored and after drag', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page)
        const fake = await installFakeBrowser(page)
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await openPanelFromConversation(page)
        const address = panel(page).getByLabel(en.browser_address)
        await address.fill('blog.example/post')
        await address.press('Enter')
        await expect(panel(page).getByText(en.assistant_browser_state_taken)).toBeVisible()

        async function frameMatchesPane(label: string) {
            await expect
                .poll(
                    async () => {
                        const sizes = await page.evaluate(() => {
                            const canvas = document.querySelector<HTMLCanvasElement>(
                                '[data-browser-page] canvas'
                            )
                            const box = canvas?.parentElement?.parentElement
                            const boxRect = box?.getBoundingClientRect()
                            return {
                                canvasWidth: canvas?.width ?? 0,
                                canvasHeight: canvas?.height ?? 0,
                                boxWidth: boxRect?.width ?? 0,
                                boxHeight: boxRect?.height ?? 0,
                            }
                        })
                        if (sizes.canvasWidth <= 0 || sizes.boxWidth <= 0) return false
                        const canvasAspect = sizes.canvasWidth / sizes.canvasHeight
                        const paneAspect = sizes.boxWidth / sizes.boxHeight
                        return (
                            Math.abs(canvasAspect - paneAspect) < 0.02 &&
                            sizes.canvasWidth === fake.capture.width &&
                            sizes.canvasHeight === fake.capture.height
                        )
                    },
                    { message: label }
                )
                .toBe(true)
            const lastResize = [...fake.received].reverse().find(m => m.type === 'resize')
            expect(lastResize?.mobile).toBe(false)
        }

        await frameMatchesPane('split frame follows pane')
        const splitWidth = fake.capture.width

        await panel(page).getByRole('button', { name: en.browser_maximize }).click()
        await frameMatchesPane('maximized frame follows pane')
        expect(fake.capture.width).toBeGreaterThan(splitWidth + 200)

        await panel(page).getByRole('button', { name: en.browser_restore }).click()
        await frameMatchesPane('restored frame follows pane')
        await expect.poll(() => fake.capture.width).toBe(splitWidth)

        const separator = page.locator('[data-browser-separator]')
        await separator.focus()
        const widthNow = async () =>
            Number(await separator.getAttribute('aria-valuenow')) || splitWidth
        // The default split already sits at the 70 percent maximum, so
        // resize one 24 px step narrower (still above the 800 px viewport
        // floor) and prove the capture follows the pane by the same step.
        const probeStart = await widthNow()
        await page.keyboard.press('ArrowRight')
        const afterProbe = await widthNow()
        if (afterProbe >= probeStart) {
            await page.keyboard.press('ArrowLeft')
            await page.keyboard.press('ArrowLeft')
        }
        await expect.poll(widthNow).toBeLessThan(probeStart)
        const resizedWidth = await widthNow()
        expect(resizedWidth).toBeGreaterThanOrEqual(800)
        await frameMatchesPane('resized frame follows pane')
        await expect.poll(() => fake.capture.width).toBe(resizedWidth)
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test('pointer clicks land on the painted point at split, maximized and phone sizes', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page)
        const fake = await installFakeBrowser(page)
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await openPanelFromConversation(page)
        const address = panel(page).getByLabel(en.browser_address)
        await address.fill('blog.example/post')
        await address.press('Enter')
        await expect(panel(page).getByText(en.assistant_browser_state_taken)).toBeVisible()

        // The panel reports its pane after a short debounce, the fake echoes the emulated
        // viewport, and only then paints a frame at the new capture size. Until that frame
        // lands the panel still maps pointer fractions against the previous viewport, so a
        // click carries geometry the fake no longer has. Wait for the report of the current
        // pane and for the frame that follows its echo, so both sides map the same viewport.
        async function paintedFrame() {
            return page.evaluate(() => {
                const canvas = document.querySelector<HTMLCanvasElement>(
                    '[data-browser-page] canvas'
                )
                const pane = canvas?.parentElement?.parentElement?.getBoundingClientRect()
                return {
                    canvasWidth: canvas?.width ?? 0,
                    canvasHeight: canvas?.height ?? 0,
                    paneWidth: pane?.width ?? 0,
                    paneHeight: pane?.height ?? 0,
                }
            })
        }
        async function paneReported(label: string) {
            await expect
                .poll(
                    async () => {
                        const painted = await paintedFrame()
                        const lastResize = [...fake.received]
                            .reverse()
                            .find(m => m.type === 'resize')
                        if (!lastResize || painted.paneWidth <= 0) return false
                        return (
                            Math.abs(Number(lastResize.width) - Math.round(painted.paneWidth)) <=
                                1 &&
                            Math.abs(Number(lastResize.height) - Math.round(painted.paneHeight)) <=
                                1 &&
                            painted.canvasWidth === fake.capture.width &&
                            painted.canvasHeight === fake.capture.height
                        )
                    },
                    { message: `${label}: pane reported and echoed` }
                )
                .toBe(true)
        }

        async function clickLands(fx: number, fy: number, label: string) {
            const box = panel(page).locator('[data-browser-page]')
            const rect = await box.boundingBox()
            expect(rect, label).toBeTruthy()
            // Hover can shift the panel box a few pixels; settle the
            // hover first, then aim from the fresh box.
            await page.mouse.move(rect!.x + rect!.width * fx, rect!.y + rect!.height * fy)
            let previousBox = ''
            await expect
                .poll(async () => {
                    const current = JSON.stringify(await box.boundingBox())
                    const stable = current === previousBox
                    previousBox = current
                    return stable
                })
                .toBe(true)
            await paneReported(label)
            const settled = await box.boundingBox()
            expect(settled, label).toBeTruthy()
            await page.mouse.click(
                settled!.x + settled!.width * fx,
                settled!.y + settled!.height * fy
            )
            await expect
                .poll(
                    async () => {
                        const presses = fake.received.filter(
                            m => m.type === 'pointer' && m.event === 'mousePressed'
                        )
                        const last = presses[presses.length - 1]
                        if (!last) return false
                        return (
                            Math.abs(Number(last.x) - Math.round(fx * fake.viewport.width)) <= 2 &&
                            Math.abs(Number(last.y) - Math.round(fy * fake.viewport.height)) <= 2
                        )
                    },
                    { message: label }
                )
                .toBe(true)
        }

        await clickLands(0.75, 0.15, 'split click lands on the painted point')
        const splitViewport = { ...fake.viewport }
        await panel(page).getByRole('button', { name: en.browser_maximize }).click()
        await expect.poll(() => fake.viewport.width).toBeGreaterThan(splitViewport.width + 200)
        await clickLands(0.75, 0.15, 'maximized click lands on the painted point')

        await page.setViewportSize({ width: 390, height: 844 })
        await expect
            .poll(
                () =>
                    fake.received.some(m => m.type === 'resize' && m.mobile === true) &&
                    fake.viewport.width < 500,
                { message: 'phone resize applied' }
            )
            .toBe(true)
        await clickLands(0.5, 0.3, 'phone click lands on the painted point')
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

test.describe('on a touch screen', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 1440, height: 900 } })

    test('a button opens the keyboard, and what it writes goes to the page', async ({ page }) => {
        const { origin, project } = await signUpAndProject(page)
        try {
            await fakeAssistant(page)
            const fake = await installFakeBrowser(page)
            await page.goto(`/dashboard/projects/${project.id}/channels`)
            await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
            await openPanelFromConversation(page)
            const address = panel(page).getByLabel(en.browser_address)
            await address.fill('blog.example/post')
            await address.press('Enter')
            await page.setViewportSize({ width: 390, height: 844 })
            await panel(page)
                .getByRole('button', { name: en.browser_keyboard_label, exact: true })
                .click()
            const field = panel(page).getByRole('textbox', {
                name: en.browser_keyboard_label,
                exact: true,
            })
            await expect(field).toBeFocused()

            // A touch keyboard replaces the whole word when it corrects it.
            await field.fill(' word')
            await field.fill(' world')
            await field.press('Enter')

            const written = () =>
                fake.received.flatMap(m =>
                    m.type === 'insert-text'
                        ? [m.text]
                        : m.type === 'key' && m.phase === 'down'
                          ? [m.key]
                          : []
                )
            await expect.poll(written).toEqual(['word', 'Backspace', 'ld', 'Enter'])
            if (process.env.POSTDOT_ASSISTANT_SCREENSHOTS)
                await page.screenshot({
                    path: `${process.env.POSTDOT_ASSISTANT_SCREENSHOTS}/browser-keyboard.png`,
                })
        } finally {
            await page.request.put('/api/settings/labs', {
                headers: { origin },
                data: { features: [{ id: 'assistant-browser', enabled: false }] },
            })
        }
    })
})

test('still-frame fallback letterboxes by the real viewport and clicks map to page points', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const { origin, project } = await signUpAndProject(page)
    try {
        await fakeAssistant(page)
        // The stream socket never stays up, so the panel falls back to
        // still frames over the command surface.
        await page.routeWebSocket(/\/browser\/stream/, ws => {
            ws.close()
        })
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        const jpegBase64 = await page.evaluate(async () => {
            const canvas = document.createElement('canvas')
            canvas.width = 1200
            canvas.height = 900
            const context = canvas.getContext('2d')
            if (!context) return ''
            context.fillStyle = '#ffffff'
            context.fillRect(0, 0, 1200, 900)
            context.fillStyle = '#111111'
            context.fillRect(840, 90, 240, 60)
            const blob = await new Promise<Blob | null>(resolve =>
                canvas.toBlob(resolve, 'image/jpeg', 0.9)
            )
            if (!blob) return ''
            const bytes = new Uint8Array(await blob.arrayBuffer())
            let binary = ''
            for (const byte of bytes) binary += String.fromCharCode(byte)
            return btoa(binary)
        })
        const commands: Record<string, unknown>[] = []
        await page.route('**/api/assistant/browser', async route => {
            if (route.request().method() !== 'POST') {
                await route.fallback()
                return
            }
            const body = route.request().postDataJSON() as Record<string, unknown>
            commands.push(body)
            const base = {
                url: 'https://blog.example/post',
                origin: 'https://blog.example',
                security: 'https',
            }
            const payload =
                body.action === 'take'
                    ? {
                          ...base,
                          leaseToken: 'a'.repeat(48),
                          control: {
                              state: 'taken',
                              epoch: 1,
                              leaseTimeoutMs: 600_000,
                              leaseExpiresAt: Date.now() + 600_000,
                          },
                      }
                    : body.action === 'screenshot'
                      ? { ...base, image: jpegBase64, viewport: { width: 1200, height: 900 } }
                      : base
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(payload),
            })
        })
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await openPanelFromConversation(page)
        // Create the tab record so the panel leaves its empty state and
        // paints the page area.
        const address = panel(page).getByLabel(en.browser_address)
        await address.fill('blog.example/post')
        await address.press('Enter')
        const stillImage = panel(page).locator('[data-browser-page] img')
        await expect(stillImage).toBeVisible()

        // The painted box follows the 1200x900 image aspect, not a fixed
        // assumed size.
        await expect
            .poll(
                async () => {
                    const rect = await panel(page).locator('[data-browser-page]').boundingBox()
                    if (!rect) return false
                    return Math.abs(rect.width / rect.height - 1200 / 900) < 0.02
                },
                { message: 'still box follows the image aspect' }
            )
            .toBe(true)

        // Hover can shift the panel box a few pixels; settle the hover
        // first, then aim from the fresh box.
        const box = panel(page).locator('[data-browser-page]')
        const aim = await box.boundingBox()
        expect(aim).toBeTruthy()
        await page.mouse.move(aim!.x + aim!.width * 0.75, aim!.y + aim!.height * 0.15)
        let previousStillBox = ''
        await expect
            .poll(async () => {
                const current = JSON.stringify(await box.boundingBox())
                const stable = current === previousStillBox
                previousStillBox = current
                return stable
            })
            .toBe(true)
        const settled = await box.boundingBox()
        expect(settled).toBeTruthy()
        await page.mouse.click(
            settled!.x + settled!.width * 0.75,
            settled!.y + settled!.height * 0.15
        )
        await expect
            .poll(
                () => {
                    const click = [...commands]
                        .reverse()
                        .find(command => command.action === 'click')
                    return click
                        ? Math.abs(Number(click.x) - 900) <= 3 &&
                              Math.abs(Number(click.y) - 135) <= 3
                        : false
                },
                { message: 'still-frame click maps to the page point' }
            )
            .toBe(true)

        // The server refuses a command that does not say which tab it comes from, or that
        // drives the page without the control this tab took.
        for (const command of commands) {
            expect(command.clientId, String(command.action)).toBe(commands[0]!.clientId)
            expect(typeof command.clientId).toBe('string')
        }
        for (const command of commands.filter(
            ({ action }) => action === 'open' || action === 'click'
        ))
            expect(command.leaseToken, String(command.action)).toBe('a'.repeat(48))
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})

// Folded from assistant-browser-autonomy.spec.ts.
async function signUpAdmin(page: Page) {
    await page.goto('/')
    const response = await page.request.post('/api/auth/sign-up/email', {
        headers: { origin: new URL(page.url()).origin },
        data: {
            name: 'Browser autonomy admin',
            email: `browser-autonomy-${randomUUID()}@postdot.local`,
            password: 'browser-autonomy-password',
        },
    })
    expect(response.status()).toBe(200)
}

test('Channel Assistant instruction dialog defaults to confirm mode and discloses allowed domains in autonomous mode', async ({
    page,
}) => {
    await signUpAdmin(page)
    const origin = new URL(page.url()).origin

    const createdProject = await page.request.post('/api/projects', {
        headers: { origin },
        data: { name: `Autonomy Project ${randomUUID().slice(0, 6)}`, timeZone: 'UTC' },
    })
    expect(createdProject.status()).toBe(201)
    const { project } = (await createdProject.json()) as { project: { id: string } }

    const createdChannel = await page.request.post(`/api/projects/${project.id}/channels`, {
        headers: { origin },
        data: { name: 'Indie Blog', executionMode: 'manual' },
    })
    expect(createdChannel.status()).toBe(201)

    const enableLabs = await page.request.put('/api/settings/labs', {
        headers: { origin },
        data: { features: [{ id: 'assistant-browser', enabled: true }] },
    })
    expect(enableLabs.status()).toBe(200)

    try {
        await page.route(
            url => url.pathname === '/api/assistant',
            async route => {
                await fulfillEditedJson(route, () => ({
                    enabled: true,
                    browserEnabled: true,
                    hasConversation: false,
                    defaultConnectionId: 'fixture',
                    defaultModel: 'gpt-fixture',
                    connections: [
                        {
                            id: 'fixture',
                            label: 'Fixture',
                            provider: 'openai',
                            models: [{ id: 'gpt-fixture', label: 'Fixture' }],
                        },
                    ],
                    models: [{ id: 'gpt-fixture', label: 'Fixture' }],
                }))
            }
        )
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        const manageChannel = page.getByRole('button', { name: 'Manage Indie Blog' })
        await expect(manageChannel).toBeVisible()

        await manageChannel.click()
        await page.getByRole('menuitem', { name: en.assistant_due_action }).click()

        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()

        // Default mode is "Confirm before publishing" and Allowed domains is hidden.
        const confirmOption = dialog.getByRole('radio', {
            name: new RegExp(en.assistant_due_autonomy_confirm),
        })
        const autonomousOption = dialog.getByRole('radio', {
            name: new RegExp(en.assistant_due_autonomy_autonomous),
        })
        await expect(confirmOption).toHaveAttribute('aria-checked', 'true')
        await expect(autonomousOption).toHaveAttribute('aria-checked', 'false')
        await expect(dialog.getByLabel(en.assistant_due_allowed_domains)).toHaveCount(0)

        // Switching to "Publish autonomously" progressively discloses Allowed domains.
        await autonomousOption.click()
        await expect(autonomousOption).toHaveAttribute('aria-checked', 'true')
        const domainsField = dialog.getByLabel(en.assistant_due_allowed_domains)
        await expect(domainsField).toBeVisible()

        // Accessibility audit on the open dialog.
        const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze()
        expect(axe.violations).toEqual([])

        // Fill instruction, session, and allowed domains, then save.
        await dialog.getByLabel(en.assistant_due_action).fill('Publish on Indie Blog')
        await dialog.getByLabel(en.assistant_browser_session).fill('indie-blog')
        await domainsField.fill('blog.example.com\ncms.example.com')
        await dialog.getByRole('button', { name: en.common_save }).click()
        await expect(dialog).toBeHidden()

        // Re-open the dialog and confirm saved autonomy mode and domains persisted.
        await manageChannel.click()
        await page.getByRole('menuitem', { name: en.assistant_due_action }).click()
        await expect(dialog).toBeVisible()
        await expect(
            dialog.getByRole('radio', {
                name: new RegExp(en.assistant_due_autonomy_autonomous),
            })
        ).toHaveAttribute('aria-checked', 'true')
        await expect(dialog.getByLabel(en.assistant_due_allowed_domains)).toHaveValue(
            'blog.example.com\ncms.example.com'
        )
    } finally {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await page.request
            .put('/api/settings/labs', {
                headers: { origin },
                data: { features: [{ id: 'assistant-browser', enabled: false }] },
            })
            .catch(() => {})
    }
})
