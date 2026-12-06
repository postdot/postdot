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
    await expect(page.getByText(en.labs_settings_experimental_note)).toBeVisible()

    await featureSwitch.click()
    await expect(featureSwitch).toBeChecked()
    await expect(page.getByText(en.labs_settings_saved)).toBeVisible()

    await featureSwitch.click()
    await expect(featureSwitch).not.toBeChecked()
})
