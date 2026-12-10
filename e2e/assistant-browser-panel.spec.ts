import { randomUUID } from 'node:crypto'

import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'
import { fulfillEditedJson } from './support/route'

// Minimal valid 1x1 JPEG so panel frames paint without a Chromium sidecar.
// cspell:disable
const sampleFrameBytes = Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
    'base64'
)
// cspell:enable

interface FakeBrowser {
    mode: 'assistant' | 'taken' | 'paused'
    owner: 'self' | 'other' | null
    pauseReason: string | null
    busyOther: boolean
    url: string
    title: string
    epoch: number
    seq: number
    received: Record<string, unknown>[]
    sockets: WebSocketRoute[]
    pushAction: (action: Record<string, unknown>) => void
    setMode: (
        mode: FakeBrowser['mode'],
        owner?: 'self' | 'other' | null,
        pauseReason?: string | null
    ) => void
}

function framePacket(seq: number): Buffer {
    const packet = Buffer.alloc(4 + sampleFrameBytes.length)
    packet.writeUInt32LE(seq >>> 0, 0)
    sampleFrameBytes.copy(packet, 4)
    return packet
}

async function installFakeBrowser(page: Page): Promise<FakeBrowser> {
    const fake: FakeBrowser = {
        mode: 'assistant',
        owner: null,
        pauseReason: null,
        busyOther: false,
        url: 'about:blank',
        title: '',
        epoch: 0,
        seq: 0,
        received: [],
        sockets: [],
        pushAction(action) {
            for (const socket of fake.sockets)
                socket.send(JSON.stringify({ type: 'action', ...action }))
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
            viewport: { width: 1280, height: 800 },
            capture: { width: 1280, height: 800, quality: 48 },
        }
    }
    function broadcastState() {
        const text = JSON.stringify(stateMessage())
        for (const socket of fake.sockets) socket.send(text)
    }
    function sendFrame(socket: WebSocketRoute) {
        fake.seq++
        socket.send(
            JSON.stringify({
                type: 'frame',
                seq: fake.seq,
                kind: 'screencast',
                width: 1280,
                height: 800,
            })
        )
        socket.send(framePacket(fake.seq))
    }
    await page.routeWebSocket(/\/browser\/stream/, ws => {
        fake.sockets.push(ws)
        ws.onMessage(raw => {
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
                sendFrame(ws)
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
                broadcastState()
            }
        })
        ws.send(JSON.stringify(stateMessage()))
        sendFrame(ws)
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
