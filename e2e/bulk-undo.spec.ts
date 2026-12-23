import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

test.use({ timezoneId: 'UTC' })

// Against the real server: two posts at different times move together and come back apart.
for (const viewport of [
    { name: 'desk', width: 1440, height: 900 },
    { name: 'phone', width: 390, height: 844 },
]) {
    test(`a bulk reschedule starts from the posts and can be undone (${viewport.name})`, async ({
        page,
    }) => {
        await page.setViewportSize(viewport)
        const { projectId } = await createAuthenticatedProject(page)
        const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name: 'Hand channel' },
        })
        const channelId = ((await channel.json()) as { channel: { id: string } }).channel.id
        const day = 86_400_000
        const first = Math.floor(Date.now() / day) * day + 9 * day + 10 * 3_600_000
        const times = [first, first + 4 * 3_600_000]
        for (const scheduledAt of times) {
            const created = await page.request.post(`/api/projects/${projectId}/posts`, {
                data: {
                    sourceContent: {
                        body: { format: 'plain_text', text: `Bulk ${scheduledAt}` },
                        media: [],
                    },
                    publications: [{ channelId, deliveryMode: 'manual', scheduledAt }],
                },
            })
            expect(created.status()).toBe(201)
        }
        const stored = async () => {
            const response = await page.request.get(`/api/projects/${projectId}/publications`)
            const { publications } = (await response.json()) as {
                publications: { scheduledAt: number }[]
            }
            return publications.map(({ scheduledAt }) => scheduledAt).toSorted()
        }

        await page.goto(`/dashboard/projects/${projectId}/queue`)
        const toggles = page.locator('[data-publication-selection-toggle="true"]')
        await expect(toggles).toHaveCount(2)
        await toggles.nth(0).click()
        await toggles.nth(1).click()
        await page.getByRole('button', { name: en.queue_reschedule, exact: true }).click()

        // It opens on the first post's time, not on today.
        const dialog = page.getByRole('dialog')
        const when = dialog.locator('#bulk-publication-schedule')
        const date = new Intl.DateTimeFormat('en', {
            day: 'numeric',
            month: 'short',
            timeZone: 'UTC',
        }).format(first)
        await expect(when).toContainText(date)
        await when.click()
        const time = page.locator('#bulk-publication-schedule-time')
        await time.fill('8:15 AM')
        await time.press('Enter')
        // Enter closes the picker, so nothing covers the button that ends the task.
        await expect(time).toHaveCount(0)
        await dialog.getByRole('button', { name: en.queue_reschedule_submit, exact: true }).click()

        const moved = first - 10 * 3_600_000 + 8.25 * 3_600_000
        await expect.poll(stored).toEqual([moved, moved])
        await page.getByRole('button', { name: en.common_undo, exact: true }).click()
        await expect.poll(stored).toEqual(times)
    })
}

test('a selection in the calendar takes a tag like one in the queue', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const { projectId } = await createAuthenticatedProject(page)
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Hand channel' },
    })
    const channelId = ((await channel.json()) as { channel: { id: string } }).channel.id
    const tag = await page.request.post(`/api/projects/${projectId}/tags`, {
        data: { name: 'Harbour' },
    })
    expect(tag.status()).toBe(201)
    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Tide tables' }, media: [] },
            publications: [
                { channelId, deliveryMode: 'manual', scheduledAt: Date.now() + 86_400_000 },
            ],
        },
    })
    expect(created.status()).toBe(201)

    await page.goto(`/dashboard/projects/${projectId}/overview?view=month`)
    const entry = page.getByRole('button', { name: /Tide tables/ }).first()
    await expect(entry).toBeVisible()
    await page.getByRole('button', { name: en.calendar_select, exact: true }).click()
    await entry.click()
    await page.getByRole('button', { name: en.queue_bulk_edit_button, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Harbour', exact: true }).first().click()
    await dialog.getByRole('button', { name: en.queue_bulk_edit_submit, exact: true }).click()
    await expect
        .poll(async () => {
            const response = await page.request.get(`/api/projects/${projectId}/publications`)
            const { publications } = (await response.json()) as {
                publications: { tagIds: string[] }[]
            }
            return publications.map(({ tagIds }) => tagIds.length)
        })
        .toEqual([1])
})
