import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

// GH #47: the channel actions menu must not stay open behind or after the dialogs it opens.
test('closes the channel actions menu when its dialogs open and save', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Channel menu operator',
            email: `channel-menu-${suffix}@example.test`,
            password: 'channel-menu-password-123',
        },
    })
    const projectResponse = await page.request.post('/api/projects', {
        data: { name: `Menu project ${suffix}` },
    })
    expect(projectResponse.status()).toBe(201)
    const { project } = (await projectResponse.json()) as { project: { id: string } }

    const xName = `X.com ${suffix}`
    const blueskyName = `Bluesky ${suffix}`
    const manualName = `Manual ${suffix}`

    for (const data of [
        { name: xName, profile: 'x' },
        { name: blueskyName, profile: 'bluesky' },
        { name: manualName },
    ]) {
        const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
            data,
        })
        expect(channelResponse.status()).toBe(201)
    }

    await page.route('**/api/channel-profile-presets', async route => {
        const actual = await route.fetch()
        const catalog = (await actual.json()) as {
            presets: Array<{
                id: string
                profile: {
                    contentSchema: { properties: { text: { maxLength: number } } }
                    capabilities: {
                        textFields: Array<{ maxLength?: number; maxGraphemes?: number }>
                    }
                }
            }>
        }
        const preset = catalog.presets.find(item => item.id === 'x')
        if (preset) {
            preset.profile.contentSchema.properties.text.maxLength = 260
            if (preset.profile.capabilities.textFields[0]) {
                preset.profile.capabilities.textFields[0].maxLength = 260
                preset.profile.capabilities.textFields[0].maxGraphemes = 260
            }
        }
        await route.fulfill({ response: actual, json: catalog })
    })

    await page.goto(`/dashboard/projects/${project.id}/channels`)
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()

    const xTrigger = page.getByRole('button', { name: `Manage ${xName}`, exact: true })
    const blueskyTrigger = page.getByRole('button', { name: `Manage ${blueskyName}`, exact: true })
    const manualTrigger = page.getByRole('button', { name: `Manage ${manualName}`, exact: true })
    // Toasts also carry the dialog role; only the action dialog matters here.
    const dialog = page.locator('[role="dialog"]:not([data-slot="toast"])')

    // 1. Built-in channel: restore default Content rules and save.
    await xTrigger.click()
    await expect(page.getByRole('menu')).toHaveCount(1)
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    await expect(dialog).toBeVisible()
    await expect(page.getByRole('menu')).toHaveCount(0)

    await dialog.getByRole('button', { name: 'Restore the default rules', exact: true }).click()
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText(`Content rules saved for ${xName}`)).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('menu')).toHaveCount(0)

    // Another channel's actions menu opens cleanly right after saving.
    await blueskyTrigger.click()
    await expect(page.getByRole('menu')).toHaveCount(1)
    await expect(page.getByRole('menuitem', { name: 'Content rules', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)

    // 2. Manual channel: edit Content rules and save.
    await manualTrigger.click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    await expect(dialog).toBeVisible()
    await dialog
        .getByRole('group', { name: 'Body' })
        .getByLabel('Maximum length', { exact: true })
        .fill('240')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText(`Content rules saved for ${manualName}`)).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('menu')).toHaveCount(0)

    // 3. The other dialog-opening actions close the menu too.
    for (const itemName of ['Rename', 'Posting limits…', 'Use in other projects…', 'Archive']) {
        await xTrigger.click()
        await expect(page.getByRole('menu')).toHaveCount(1)
        await page.getByRole('menuitem', { name: itemName, exact: true }).click()
        await expect(dialog).toBeVisible()
        await expect(page.getByRole('menu')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await expect(page.getByRole('menu')).toHaveCount(0)
    }

    // Confirm another channel's menu still opens after closing those dialogs.
    await blueskyTrigger.click()
    await expect(page.getByRole('menu')).toHaveCount(1)
    await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible()
})
