import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

test('loads a shipped template locally and preserves explicit impact and activation', async ({
    page,
}) => {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Profile operator',
            email: `profile-${randomUUID()}@postdot.local`,
            password: 'profile-fixture-password',
        },
    })
    const projectResponse = await page.request.post('/api/projects', {
        data: { name: 'Template updates', timeZone: 'UTC' },
    })
    const { project } = await projectResponse.json()
    const response = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Bluesky updates', profile: 'bluesky' },
    })
    expect(response.status()).toBe(201)
    const { channel } = await response.json()
    const profileUrl = `/api/projects/${project.id}/channels/${channel.id}/profile`
    const original = (await (await page.request.get(profileUrl)).json()).active
    const publicationIds: string[] = []
    for (const length of [280, 180]) {
        const post = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                sourceContent: {
                    body: { format: 'plain_text', text: 'a'.repeat(length) },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
            },
        })
        expect(post.status()).toBe(201)
        publicationIds.push((await post.json()).publications[0].id)
    }
    await page.route('**/api/channel-profile-presets', async route => {
        const actual = await route.fetch()
        const catalog = await actual.json()
        const preset = catalog.presets.find((item: { id: string }) => item.id === 'bluesky')
        preset.profile.contentSchema.properties.text.maxLength = 200
        preset.profile.capabilities.textFields[0].maxLength = 200
        preset.profile.capabilities.textFields[0].maxGraphemes = 200
        await route.fulfill({ response: actual, json: catalog })
    })
    await page.goto(`/dashboard/projects/${project.id}/channels`)
    await page.getByRole('button', { name: 'Manage Bluesky updates', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Restore the default rules', exact: true }).click()
    let state = await (await page.request.get(profileUrl)).json()
    expect(state.active).toEqual(original)
    expect(state.draft).toBeNull()
    // One publication would need review, so saving asks before applying.
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Apply rules', exact: true })).toBeEnabled()
    state = await (await page.request.get(profileUrl)).json()
    expect(state.active).toEqual(original)
    expect(state.draft.profile.capabilities.textFields[0].maxGraphemes).toBe(200)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: 'Manage Bluesky updates', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeEnabled()
    await expect(
        dialog.getByRole('button', { name: 'Restore the default rules', exact: true })
    ).toHaveCount(0)
    const preview = page.waitForResponse(
        reply => reply.url().endsWith('/preview') && reply.request().method() === 'POST'
    )
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    const { assessment } = await (await preview).json()
    expect(assessment.workingDrafts).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ id: publicationIds[0], state: 'review_required' }),
            expect.objectContaining({ id: publicationIds[1], state: 'compatible' }),
        ])
    )
    await dialog.getByRole('button', { name: 'Apply rules', exact: true }).click()
    await expect(
        dialog.getByRole('heading', { name: 'New rules apply to Bluesky updates', exact: true })
    ).toBeVisible()
    state = await (await page.request.get(profileUrl)).json()
    expect(state.active.profile.capabilities.textFields[0].maxGraphemes).toBe(200)
    expect(state.active.id).not.toBe(original.id)
})

// GH #48: a channel whose shipped rules have a newer version says so in the channel list and
// offers the update in its Content rules, apart from restoring edited rules.
test('marks a channel with newer shipped rules and offers the update', async ({ page }) => {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Rules updater',
            email: `rules-${randomUUID()}@postdot.local`,
            password: 'rules-fixture-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'Rules', timeZone: 'UTC' } })
    ).json()
    const created = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Older X', profile: 'x' },
    })
    expect(created.status()).toBe(201)
    const { channel } = await created.json()
    // The server would report this after an upgrade; the fixture says it directly.
    await page.route(`**/api/projects/${project.id}/channels`, async route => {
        if (route.request().method() !== 'GET') return route.continue()
        const actual = await route.fetch()
        const body = await actual.json()
        for (const item of body.channels) item.profileUpgradeAvailable = item.id === channel.id
        await route.fulfill({ response: actual, json: body })
    })
    await page.route(
        `**/api/projects/${project.id}/channels/${channel.id}/profile`,
        async route => {
            if (route.request().method() !== 'GET') return route.continue()
            const actual = await route.fetch()
            await route.fulfill({
                response: actual,
                json: { ...(await actual.json()), upgradeAvailable: true },
            })
        }
    )
    await page.goto(`/dashboard/projects/${project.id}/channels`)
    const row = page.locator(`[data-channel-row="${channel.id}"]`)
    await expect(row).toContainText('Newer rules are available for this channel.')
    await row.getByRole('button', { name: 'Review new rules', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(
        dialog.getByRole('button', { name: 'Update to the latest rules', exact: true })
    ).toBeVisible()
    await expect(dialog).toContainText('Rules you changed for this channel are replaced.')
    await expect(
        dialog.getByRole('button', { name: 'Restore the default rules', exact: true })
    ).toHaveCount(0)
})
