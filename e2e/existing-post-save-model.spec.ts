import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { switchTheme } from './locale'
import { composerText } from './support/post-editor'

test.use({ timezoneId: 'UTC' })

test('keeps scheduled changes visible and saves drafts while editing', async ({ page }, info) => {
    test.setTimeout(90_000)
    const suffix = randomUUID().slice(0, 8)
    await page.goto('/')
    const account = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Riley Chen',
            email: `riley-${suffix}@postdot.local`,
            password: 'broadcast-password',
        },
    })
    expect(account.ok()).toBe(true)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Launch communications', timeZone: 'UTC' },
    })
    expect(created.ok()).toBe(true)
    const { project } = await created.json()
    const api = `/api/projects/${project.id}`
    const names = ['Product announcements', 'Community newsletter', 'Field notes']
    const channels = []
    for (const name of names) {
        const response = await page.request.post(`${api}/channels`, {
            data: { name, profile: 'manual-message' },
        })
        expect(response.ok()).toBe(true)
        channels.push((await response.json()).channel.id)
    }
    const text =
        'The autumn release opens on Monday. Join the launch briefing for a walkthrough of the new tools.'
    const at = Date.UTC(2028, 10, 22, 10)
    const postResponse = await page.request.post(`${api}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text }, media: [] },
            publications: channels.map((channelId, index) => ({
                channelId,
                deliveryMode: 'manual',
                targetContent: { body: text, media: [] },
                ...(index < 2 ? { scheduledAt: at + index * 3600_000 } : {}),
            })),
        },
    })
    expect(postResponse.ok()).toBe(true)
    const { post, publications } = await postResponse.json()
    const editor = async (index: number) =>
        (
            await (
                await page.request.get(`${api}/publications/${publications[index].id}/editor`)
            ).json()
        ).editor
    const url = `/dashboard/projects/${project.id}/posts/${post.id}`
    await page.goto(url)
    await expect(composerText(page)).toHaveText(text)
    await expect(page.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0)

    await page
        .getByRole('button', { name: 'Product announcements: When and how', exact: true })
        .click()
    const picker = page.locator(`#deliver-at-${publications[0].id}`)
    await picker.click()
    const time = page.locator(`#deliver-at-${publications[0].id}-time`)
    await time.fill('11:45 am')
    await time.press('Enter')
    await expect.poll(async () => (await editor(0)).publication.scheduledAt).toBe(at + 105 * 60_000)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    const toast = page.locator('[data-slot="toast"]').filter({ hasText: /Scheduled for/ })
    await toast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(async () => (await editor(0)).publication.scheduledAt).toBe(at)

    const draft = page.getByRole('button', { name: names[2], exact: true })
    await draft.click()
    const draftText = 'Field teams get an early preview on Friday.'
    await composerText(page).fill(draftText)
    await expect.poll(async () => (await editor(2)).draft.content.body).toBe(draftText)
    await expect(page.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0)

    await page.getByRole('button', { name: 'All channels', exact: true }).click()
    const pending =
        'Join us on Tuesday for the launch briefing and a live walkthrough. Bring your questions for the product team.'
    await composerText(page).fill(pending)
    const bar = page
        .locator('div.fixed')
        .filter({ has: page.getByText('2 channels changed, not applied yet', { exact: true }) })
    await expect(bar.getByRole('button', { name: 'Apply', exact: true })).toBeInViewport()
    await expect(page.locator('[data-channel-pending]')).toHaveCount(2)
    expect((await editor(0)).draft.content.body).toBe(text)
    expect((await editor(0)).selectedTarget.content.body).toBe(text)

    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 820 })
        for (const theme of ['light', 'dark'] as const) {
            await switchTheme(page, theme)
            await page.evaluate(() => window.scrollTo(0, 0))
            await expect(bar.getByRole('button', { name: 'Apply', exact: true })).toBeInViewport()
            await page.screenshot({ path: info.outputPath(`existing-post-${width}-${theme}.png`) })
        }
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
        await expect(bar.getByRole('button', { name: 'Apply', exact: true })).toBeInViewport()
    }

    page.once('dialog', dialog => void dialog.accept())
    await page.reload()
    await expect(composerText(page)).toHaveText(pending)
    const restored = page
        .locator('[data-slot="toast"]')
        .filter({ hasText: 'Restored your unsaved changes' })
    await expect(restored).toBeVisible()
    await expect(page.locator('[role="dialog"]:not([data-slot="toast"])')).toHaveCount(0)
    await restored.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(composerText(page)).toHaveText(text)
    await expect(bar).toHaveCount(0)

    await composerText(page).fill(pending)
    await bar.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect.poll(async () => (await editor(0)).selectedTarget.content.body).toBe(pending)
    await expect.poll(async () => (await editor(1)).selectedTarget.content.body).toBe(pending)
    await expect(bar).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'See their version', exact: true })).toHaveCount(
        0
    )
})
