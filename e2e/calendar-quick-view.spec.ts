import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
// UX-774: the calendar quick view reads as the post and keeps one action in front: a due
// manual post offers "Mark published", the rest waits in the post's menu.
test('the calendar quick view leads with the next action and keeps the rest in a menu', async ({
    page,
}, info) => {
    test.setTimeout(60_000)
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Quick viewer',
                    email: `quick-view-${randomUUID()}@example.test`,
                    password: 'quick-viewer-password',
                },
            })
        ).status()
    ).toBe(200)
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'Quick view desk' } })
    ).json()
    const { channel } = await (
        await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name: 'Hand channel' },
        })
    ).json()
    const title = `Quick view ${randomUUID().slice(0, 8)}`
    const created = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title,
            sourceContent: {
                body: { format: 'plain_text', text: 'Written once, posted by hand.' },
                media: [],
            },
            publications: [
                { channelId: channel.id, deliveryMode: 'manual', scheduledAt: Date.now() + 1_500 },
            ],
        },
    })
    expect(created.status()).toBe(201)
    await expect
        .poll(async () => {
            const due = await page.request.get(`/api/projects/${project.id}/publications/due`)
            return ((await due.json()) as { publications: unknown[] }).publications.length
        })
        .toBe(1)

    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/dashboard/projects/${project.id}/overview?view=month`)
    await page
        .locator('[data-slot="event-calendar-event"]')
        .filter({ hasText: title })
        .first()
        .click()
    const quickView = page.locator('[data-calendar-preview]')
    await expect(quickView.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await expect(quickView.getByText('Written once, posted by hand.')).toBeVisible()
    await expect(quickView.locator('[data-status-variant="chip"]')).toHaveText('Publish by hand')
    // One action in front; Close is the linear glyph in the corner.
    await expect(quickView.locator('[data-calendar-preview-primary]')).toHaveText('Mark published')
    await expect(quickView.getByRole('button', { name: 'Close', exact: true })).toBeVisible()

    await quickView.getByRole('button', { name: 'Post actions', exact: true }).click()
    for (const name of ['View post', 'Copy publication link', 'Duplicate as draft', 'Cancel all'])
        await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible()
    await page.getByRole('menuitem', { name: 'Move to trash', exact: true }).click()
    const trash = page.getByRole('dialog').filter({ hasText: 'Hand channel' }).last()
    await expect(trash).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(quickView).toBeVisible()
    expect(
        (await new AxeBuilder({ page }).include('[data-calendar-preview]').analyze()).violations
    ).toEqual([])
    await captureEvidenceScreenshot(page, info, 'quick-view-desktop.png')

    await quickView.locator('[data-calendar-preview-primary]').click()
    await expect(page.getByText('Marked as published')).toBeVisible()
    await expect(quickView.locator('[data-status-variant="chip"]')).toHaveText('Published')
    await expect(quickView.locator('[data-calendar-preview-primary]')).toHaveText('View')

    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await captureEvidenceScreenshot(page, info, 'quick-view-mobile.png')
})
