import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { fulfillEditedJson } from './support/route'

async function signUpAdmin(page: Page) {
    await page.goto('/')
    const response = await page.request.post('/api/auth/sign-up/email', {
        headers: { origin: new URL(page.url()).origin },
        data: {
            name: 'Labs administrator',
            email: `labs-${randomUUID()}@postdot.local`,
            password: 'labs-settings-password',
        },
    })
    expect(response.status()).toBe(200)
}

test('finds Labs from settings search, renders the empty state, and toggles a feature switch', async ({
    page,
}) => {
    await signUpAdmin(page)
    // The route serves an empty registry first, then one feature, so the test does not depend
    // on which features this build registers.
    let registered = false
    let enabled = false
    const feature = () => ({
        id: 'assistant-web-search',
        name: 'Assistant web search',
        description: 'Let the Studio assistant search the public web.',
        status: 'experimental' as const,
        enabled,
        scope: 'installation' as const,
        updatedAt: enabled ? 1_800_000_000_000 : null,
    })

    await page.route(
        url => url.pathname === '/api/settings/labs',
        async route => {
            if (route.request().method() === 'PUT') {
                const payload = route.request().postDataJSON() as {
                    features: { id: string; enabled: boolean }[]
                }
                enabled = payload.features[0]?.enabled ?? enabled
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ features: [feature()] }),
                })
                return
            }
            await fulfillEditedJson(route, () => ({
                features: registered ? [feature()] : [],
            }))
        }
    )

    await page.goto('/dashboard/preferences')

    // Settings search locates the Labs section by synonym and focuses its heading.
    await page.getByRole('button', { name: en.search_open, exact: true }).click()
    const dialog = page.getByRole('dialog', {
        name: en.search_open,
        exact: true,
    })
    const combobox = dialog.getByRole('combobox', {
        name: en.search_open,
        exact: true,
    })
    await combobox.fill('experimental')
    await dialog.getByRole('option', { name: new RegExp(`^${en.labs_settings_title}`) }).click()
    await expect(page).toHaveURL(
        url => url.pathname === '/dashboard/settings/general' && url.hash === '#labs-settings'
    )
    const labsHeading = page.getByRole('heading', {
        name: en.labs_settings_title,
        level: 2,
    })
    await expect(labsHeading).toBeFocused()
    await expect(labsHeading).toBeInViewport()
    await expect(page.getByText(en.labs_settings_empty)).toBeVisible()

    // A registered feature appears; toggling its switch sends PUT /api/settings/labs.
    registered = true
    await page.reload()
    const featureSwitch = page.getByRole('switch', {
        name: 'Assistant web search',
    })
    await expect(featureSwitch).toBeVisible()
    await expect(featureSwitch).not.toBeChecked()
    await expect(page.getByText(en.labs_settings_experimental_badge, { exact: true })).toBeVisible()
    await featureSwitch.click()
    await expect(featureSwitch).toBeChecked()
    await expect(page.getByText(en.labs_settings_saved)).toBeVisible()

    await featureSwitch.click()
    await expect(featureSwitch).not.toBeChecked()
})

test('hides Assistant browser surfaces until assistant-browser is enabled in Labs', async ({
    page,
}) => {
    await signUpAdmin(page)
    const origin = new URL(page.url()).origin
    const createdProject = await page.request.post('/api/projects', {
        headers: { origin },
        data: { name: `Browser Labs ${randomUUID().slice(0, 6)}`, timeZone: 'UTC' },
    })
    expect(createdProject.status()).toBe(201)
    const { project } = (await createdProject.json()) as { project: { id: string } }

    const createdChannel = await page.request.post(`/api/projects/${project.id}/channels`, {
        headers: { origin },
        data: { name: 'Personal Blog' },
    })
    expect(createdChannel.status()).toBe(201)

    // Use the real Labs switch with a fixture Assistant whose browser service can come online.
    let browserReady = true
    await page.route(
        url => url.pathname === '/api/assistant',
        async route => {
            await fulfillEditedJson(route, () => ({
                enabled: true,
                browserEnabled: browserReady,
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

    // Ensure assistant-browser starts off.
    const resetOff = await page.request.put('/api/settings/labs', {
        headers: { origin },
        data: { features: [{ id: 'assistant-browser', enabled: false }] },
    })
    expect(resetOff.status()).toBe(200)

    // While off: channel menu omits Assistant instruction and Assistant omits Browser.
    await page.goto(`/dashboard/projects/${project.id}/channels`)
    const channelActions = page.getByRole('button', {
        name: /Personal Blog/i,
    })
    await expect(channelActions).toBeVisible()
    await channelActions.click()
    await expect(
        page.getByRole('menuitem', { name: en.assistant_due_action, exact: true })
    ).toBeHidden()
    await page.keyboard.press('Escape')

    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    await expect(
        page.getByRole('button', { name: en.assistant_browser_title, exact: true })
    ).toBeHidden()

    // Turn on Assistant browser in Settings > General > Labs.
    await page.goto('/dashboard/settings/general#labs-settings')
    const browserSwitch = page.getByRole('switch', {
        name: en.labs_feature_assistant_browser_name,
    })
    await expect(browserSwitch).toBeVisible()
    await expect(browserSwitch).not.toBeChecked()
    await browserSwitch.click()
    await expect(browserSwitch).toBeChecked()

    // The browser setup guide opens beside Studio, never instead of it
    // (settings-20).
    const setupGuide = page.getByRole('link', { name: en.labs_browser_setup_guide, exact: true })
    await expect(setupGuide).toBeVisible()
    await expect(setupGuide).toHaveAttribute('target', '_blank')

    // When the Labs switch is on and the browser is ready, the channel action appears.
    await page.goto(`/dashboard/projects/${project.id}/channels`)
    await expect(channelActions).toBeVisible()
    await channelActions.click()
    await expect(
        page.getByRole('menuitem', { name: en.assistant_due_action, exact: true })
    ).toBeVisible()
    await page.keyboard.press('Escape')

    // Open the panel while the browser service is down, then let it recover in place.
    browserReady = false
    await page.clock.install()
    await page.reload()
    await page.getByRole('button', { name: en.assistant_title, exact: true }).click()
    const browserButton = page.getByRole('button', {
        name: en.assistant_browser_title,
        exact: true,
    })
    await expect(browserButton).toBeHidden()

    browserReady = true
    await page.clock.fastForward(11_000)
    await expect(browserButton).toBeVisible()

    // Turn back off so the shared E2E server returns to default state.
    await page.goto('/dashboard/settings/general#labs-settings')
    await expect(browserSwitch).toBeChecked()
    await browserSwitch.click()
    await expect(browserSwitch).not.toBeChecked()
})

test('shows browser readiness and the setup guide on the Labs entry', async ({ page }) => {
    await signUpAdmin(page)
    const setupUrl = 'https://postdot.app/docs/installation#assistant-browser-sidecar-labs'
    const states = [
        { state: 'not_configured', statusText: en.labs_browser_not_configured, lastError: null },
        {
            state: 'unreachable',
            statusText: en.labs_browser_unreachable,
            lastError: {
                code: 'token_rejected',
                message: 'The browser service rejected its access token',
            },
        },
        { state: 'connected', statusText: en.labs_browser_connected, lastError: null },
    ] as const
    let readiness: (typeof states)[number] = states[0]
    await page.route(
        url => url.pathname === '/api/settings/labs',
        route =>
            fulfillEditedJson(route, body => ({
                ...body,
                browserReadiness: {
                    state: readiness.state,
                    label: 'API fallback label',
                    lastError: readiness.lastError,
                    setupUrl,
                },
            }))
    )

    await page.clock.install()
    await page.goto('/dashboard/settings/general#labs-settings')
    await expect(
        page.getByRole('switch', { name: en.labs_feature_assistant_browser_name })
    ).toBeVisible()
    await expect(page.getByRole('link', { name: en.labs_browser_setup_guide })).toHaveAttribute(
        'href',
        setupUrl
    )

    for (const state of states) {
        if (state !== readiness) {
            readiness = state
            await page.clock.fastForward(11_000)
        }
        const status = page.getByRole('status').filter({ hasText: state.statusText })
        await expect(status).toBeVisible()
        if (state.lastError) await expect(status).toContainText(en.labs_browser_token_rejected)
    }
})
