import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }

async function signUpWithProject(page: Page, name: string) {
    await page.goto('/')
    const signup = await page.request.post('/api/auth/sign-up/email', {
        headers: { origin: new URL(page.url()).origin },
        data: {
            name,
            email: `settings-search-${randomUUID()}@postdot.local`,
            password: 'settings-search-password',
        },
    })
    expect(signup.ok()).toBe(true)
    const created = await page.request.post('/api/projects', {
        data: { name: `${name} project` },
    })
    expect(created.status()).toBe(201)
    return (await created.json()).project as { id: string; workspaceId: string }
}

function palette(page: Page) {
    const dialog = page.getByRole('dialog', { name: en.search_open, exact: true })
    return { dialog, input: dialog.getByRole('combobox', { name: en.search_open, exact: true }) }
}

test('opens the settings section a synonym names, focused and in view', async ({ page }) => {
    const project = await signUpWithProject(page, 'Settings search owner')
    await page.goto(`/dashboard/projects/${project.id}/overview`)
    const { dialog, input } = palette(page)

    await page.getByRole('button', { name: en.search_open, exact: true }).click()
    await input.fill('zapier')
    await expect(dialog.getByRole('option').first()).toHaveAccessibleName(
        new RegExp(`^${en.webhooks_title}`)
    )
    await input.press('Enter')
    await expect(page).toHaveURL(
        url =>
            url.pathname === `/dashboard/projects/${project.id}/settings` &&
            url.hash === '#project-webhooks'
    )
    const webhooks = page.getByRole('heading', { name: en.webhooks_title, level: 2 })
    await expect(webhooks).toBeFocused()
    await expect(webhooks).toBeInViewport()

    // The Settings scope leaves content out and reaches the far end of a long page.
    await page.keyboard.press('Control+k')
    await dialog.getByRole('radio', { name: en.search_scope_settings, exact: true }).click()
    await expect(dialog.getByRole('option', { name: new RegExp(`^${en.nav_queue}`) })).toHaveCount(
        0
    )
    await input.fill('dictation')
    await dialog
        .getByRole('option', { name: new RegExp(`^${en.transcription_settings_title}`) })
        .click()
    await expect(page).toHaveURL(
        url =>
            url.pathname === '/dashboard/settings/assistant' &&
            url.hash === '#transcription-settings-title'
    )
    const dictation = page.getByRole('heading', {
        name: en.transcription_settings_title,
        level: 2,
    })
    await expect(dictation).toBeFocused()
    await expect(dictation).toBeInViewport()
})

test('lists only the settings the viewer can open', async ({ page, browser }) => {
    await signUpWithProject(page, 'Settings search member')
    const access = await (await page.request.get('/api/access')).json()
    const administrator = await browser.newContext()
    try {
        const adminPage = await administrator.newPage()
        await signUpWithProject(adminPage, 'Settings search administrator')
        const demoted = await adminPage.request.patch(
            `/api/access/members/${access.membership.userId}`,
            { data: { role: 'member' } }
        )
        expect(demoted.ok()).toBe(true)
    } finally {
        await administrator.close()
    }

    await page.goto('/dashboard/preferences')
    const { dialog, input } = palette(page)
    await page.getByRole('button', { name: en.search_open, exact: true }).click()
    await dialog.getByRole('radio', { name: en.search_scope_settings, exact: true }).click()
    await expect(
        dialog.getByRole('option', { name: new RegExp(`^${en.nav_preferences_account}`) })
    ).toBeVisible()
    await expect(
        dialog.getByRole('option', { name: new RegExp(`^${en.installation_email_title}`) })
    ).toHaveCount(0)
    await input.fill('smtp')
    await expect(dialog.getByText(en.search_empty, { exact: true })).toBeVisible()
    await expect(dialog.getByRole('option')).toHaveCount(0)
})
