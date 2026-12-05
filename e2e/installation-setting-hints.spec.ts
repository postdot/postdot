import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { fulfillEditedJson } from './support/route'

// GH #196: a setting blocked by the installation leads an administrator straight to it,
// and never offers that way to someone who cannot change it.
test('leads only an administrator from personal memory to the installation switch', async ({
    page,
}) => {
    test.setTimeout(60_000)
    const signUp = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Memory administrator',
            email: `memory-admin-${randomUUID()}@example.test`,
            password: 'memory-administrator-password',
        },
    })
    expect(signUp.status()).toBe(200)
    const current = await (await page.request.get('/api/settings/assistant')).json()
    const { entryCount: _entryCount, ...memory } = current.memory
    const save = (enabled: boolean) =>
        page.request.put('/api/settings/assistant', {
            data: {
                enabled: current.enabled,
                limits: current.limits,
                memory: { ...memory, enabled },
            },
        })
    expect((await save(false)).ok()).toBe(true)
    try {
        await page.goto('/dashboard/preferences/assistant-memory')
        const personal = page.getByRole('switch', { name: en.memory_switch_title })
        await expect(personal).toBeDisabled()

        await page.getByRole('link', { name: en.memory_installation_off_admin_link }).click()
        await expect(page).toHaveURL(/\/dashboard\/settings\/assistant/)
        const installation = page.getByRole('switch', { name: en.memory_settings_switch })
        await expect(installation).toBeVisible()
        await expect(installation).toBeInViewport()

        // Every account of the E2E server is an administrator, so the role is the input here.
        await page.route(
            url => url.pathname === '/api/access',
            route => fulfillEditedJson(route, body => ({ ...(body as object), isAdmin: false }))
        )
        await page.goto('/dashboard/preferences/assistant-memory')
        await expect(personal).toBeDisabled()
        await expect(
            page.getByRole('link', { name: en.memory_installation_off_admin_link })
        ).toHaveCount(0)
    } finally {
        expect((await save(current.memory.enabled === true)).ok()).toBe(true)
    }
})
