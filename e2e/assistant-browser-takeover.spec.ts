import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'
import { fulfillEditedJson } from './support/route'

async function signUpAdmin(page: Page) {
    await page.goto('/')
    const response = await page.request.post('/api/auth/sign-up/email', {
        headers: { origin: new URL(page.url()).origin },
        data: {
            name: 'Browser takeover admin',
            email: `browser-takeover-${randomUUID()}@postdot.local`,
            password: 'browser-takeover-password',
        },
    })
    expect(response.status()).toBe(200)
}

// Minimal valid 1x1 JPEG for deterministic live-view frames without a Chromium sidecar.
// cspell:disable
const sampleFrameBase64 =
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='
// cspell:enable

test('Studio browser live view enforces exclusive takeover, ordered input, origin bar, pause/resume, and focus management', async ({
    page,
}) => {
    await signUpAdmin(page)
    const origin = new URL(page.url()).origin
    const createdProject = await page.request.post('/api/projects', {
        headers: { origin },
        data: { name: `Browser Takeover ${randomUUID().slice(0, 6)}`, timeZone: 'UTC' },
    })
    expect(createdProject.status()).toBe(201)
    const { project } = (await createdProject.json()) as { project: { id: string } }

    // Enable assistant-browser Labs feature for the duration of this test.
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
        await page.route(
            url => url.pathname === '/api/assistant/conversations',
            async route => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ conversations: [] }),
                })
            }
        )

        let mode: 'assistant' | 'taken' | 'paused' = 'assistant'
        let ownerClientId: string | null = null
        let leaseToken: string | null = null
        let busyInOtherConversation = false
        let currentOrigin = 'https://blog.example'
        let currentSecurity: 'https' | 'http' | 'other' = 'https'
        const deliveredKeys: string[] = []
        const firstKeyGate = Promise.withResolvers<void>()
        const firstKeyReceived = Promise.withResolvers<void>()

        await page.route(
            url => url.pathname === '/api/assistant/browser',
            async route => {
                const body = JSON.parse(route.request().postData() ?? '{}') as Record<
                    string,
                    unknown
                >
                const action = String(body.action ?? '')
                const clientId = typeof body.clientId === 'string' ? body.clientId : null
                const suppliedToken = typeof body.leaseToken === 'string' ? body.leaseToken : null

                const controlSnapshot = () => ({
                    state: mode,
                    ownedByCaller:
                        mode === 'taken' &&
                        ownerClientId !== null &&
                        clientId === ownerClientId &&
                        (!suppliedToken || suppliedToken === leaseToken),
                    leaseTimeoutMs: 600_000,
                    leaseExpiresAt: mode === 'taken' ? Date.now() + 600_000 : null,
                    pauseReason: mode === 'paused' ? 'lease_expired' : null,
                    busy: busyInOtherConversation,
                    busyInOtherConversation,
                })

                if (action === 'take') {
                    if (mode === 'taken' && ownerClientId !== clientId) {
                        await route.fulfill({
                            status: 409,
                            contentType: 'application/json',
                            body: JSON.stringify({
                                error: 'Another Studio tab has control of this browser.',
                                code: 'LEASE_HELD_BY_OTHER',
                            }),
                        })
                        return
                    }
                    mode = 'taken'
                    ownerClientId = clientId
                    leaseToken = 'a'.repeat(48)
                    await route.fulfill({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            leaseToken,
                            taken: true,
                            origin: currentOrigin,
                            security: currentSecurity,
                            control: controlSnapshot(),
                        }),
                    })
                    return
                }

                if (action === 'release') {
                    mode = 'assistant'
                    ownerClientId = null
                    leaseToken = null
                    await route.fulfill({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            taken: false,
                            origin: currentOrigin,
                            security: currentSecurity,
                            control: controlSnapshot(),
                        }),
                    })
                    return
                }

                if (action === 'resume') {
                    mode = 'assistant'
                    await route.fulfill({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            taken: false,
                            origin: currentOrigin,
                            security: currentSecurity,
                            control: controlSnapshot(),
                        }),
                    })
                    return
                }

                if (action === 'press') {
                    const key = String(body.key ?? '')
                    deliveredKeys.push(key)
                    if (key === 'a') {
                        firstKeyReceived.resolve()
                        await firstKeyGate.promise
                    }
                    await route.fulfill({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            taken: true,
                            origin: currentOrigin,
                            security: currentSecurity,
                            control: controlSnapshot(),
                        }),
                    })
                    return
                }

                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        image: sampleFrameBase64,
                        url: `${currentOrigin}/admin`,
                        origin: currentOrigin,
                        security: currentSecurity,
                        taken: controlSnapshot().ownedByCaller,
                        control: controlSnapshot(),
                    }),
                })
            }
        )

        await page.goto(`/dashboard/projects/${project.id}/channels`)
        await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
        await page.getByRole('button', { name: en.assistant_browser_title, exact: true }).click()

        const dialog = page.getByRole('dialog', { name: en.assistant_browser_title })
        await expect(dialog).toBeVisible()

        // 1. Initial state: Assistant is browsing + authoritative HTTPS origin bar.
        await expect(dialog.getByText(en.assistant_browser_state_assistant)).toBeVisible()
        const originBar = dialog.getByLabel(en.assistant_browser_origin_label)
        await expect(originBar).toContainText('https://blog.example')
        await expect(originBar).toContainText(en.assistant_browser_security_https)

        // Accessibility audit on the dialog.
        const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze()
        expect(axe.violations).toEqual([])

        // 2. Take control: state switches, focus moves to browser page, address bar appears.
        const takeButton = dialog.getByRole('button', { name: en.assistant_browser_take })
        await takeButton.click()
        await expect(dialog.getByText(en.assistant_browser_state_taken)).toBeVisible()
        await expect(
            dialog.getByText(en.assistant_browser_timeout_hint.replace('{minutes}', '10'))
        ).toBeVisible()
        const viewport = dialog.getByRole('button', { name: en.assistant_browser_page })
        await expect(viewport).toBeEnabled()
        await expect(viewport).toBeFocused()
        await expect(dialog.getByLabel(en.assistant_browser_address)).toBeVisible()

        // 3. Ordered input: rapid keystrokes wait for the first in-flight press to complete.
        await page.keyboard.press('a')
        await firstKeyReceived.promise
        await page.keyboard.press('b')
        await page.keyboard.press('c')
        expect(deliveredKeys).toEqual(['a'])
        firstKeyGate.resolve()
        await expect.poll(() => deliveredKeys).toEqual(['a', 'b', 'c'])

        // 4. Authoritative origin bar updates across redirect to unencrypted HTTP.
        currentOrigin = 'http://plain.example'
        currentSecurity = 'http'
        await expect(originBar).toContainText('http://plain.example')
        await expect(originBar).toContainText(en.assistant_browser_security_http)

        // 5. Return control: returns to Assistant state and restores focus to control button.
        const returnButton = dialog.getByRole('button', { name: en.assistant_browser_return })
        await returnButton.click()
        await expect(dialog.getByText(en.assistant_browser_state_assistant)).toBeVisible()
        await expect(dialog.getByRole('button', { name: en.assistant_browser_take })).toBeFocused()

        // 6. Another tab takes control: shows read-only other-tab state and disables takeover.
        mode = 'taken'
        ownerClientId = 'other-studio-tab'
        leaseToken = 'b'.repeat(48)
        await expect(dialog.getByText(en.assistant_browser_state_other_tab)).toBeVisible()
        await expect(dialog.getByRole('button', { name: en.assistant_browser_take })).toBeDisabled()

        // 7. Abandoned lease expires -> Paused state with explicit Resume assistant action.
        mode = 'paused'
        ownerClientId = null
        leaseToken = null
        await expect(dialog.getByText(en.assistant_browser_state_paused)).toBeVisible()
        await dialog.getByRole('button', { name: en.assistant_browser_resume }).click()
        await expect(dialog.getByText(en.assistant_browser_state_assistant)).toBeVisible()

        // 8. Concurrent conversation lock -> shows clear busy state.
        busyInOtherConversation = true
        await expect(dialog.getByText(en.assistant_browser_state_busy)).toBeVisible()
    } finally {
        await page.request.put('/api/settings/labs', {
            headers: { origin },
            data: { features: [{ id: 'assistant-browser', enabled: false }] },
        })
    }
})
