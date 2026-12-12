import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

// PUB-13: the week grid opens near its earliest timed publication (with a small
// context lead), so a morning post is in view without scrolling up.
test('opens the week view with the morning post in view', async ({ page }) => {
    test.setTimeout(120_000)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Week anchor reviewer',
                    email: `week-anchor-${randomUUID()}@example.test`,
                    password: 'week-anchor-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Week anchor desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Hand channel' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }

    const day = 86_400_000
    for (const [text, offsetDays, hour] of [
        ['Morning anchor post', 1, 9],
        ['Evening anchor post', 1, 22],
    ] as const) {
        const at = new Date(Date.now() + offsetDays * day)
        at.setUTCHours(hour, 0, 0, 0)
        const res = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                sourceContent: { body: { format: 'plain_text', text }, media: [] },
                publications: [
                    { channelId: channel.id, deliveryMode: 'manual', scheduledAt: at.getTime() },
                ],
            },
        })
        expect(res.ok()).toBe(true)
    }

    await page.setViewportSize({ width: 1280, height: 600 })
    await page.goto(`/dashboard/projects/${project.id}/overview?view=week`)
    const scroller = page.locator('[data-slot="event-calendar-time-grid-scroll"]')
    await expect(scroller).toBeVisible()
    // Anchor behaviour as the person sees it: the grid opens near the earliest
    // timed post, so the morning post is already in the viewport on arrival
    // while the same day's late evening post still needs a scroll. Without
    // the anchor the view would open at midnight and neither would show.
    await expect(page.getByText('Morning anchor post').first()).toBeInViewport()
    await expect(page.getByText('Evening anchor post').first()).not.toBeInViewport()
    // The evening post is one scroll away, not missing from the week.
    await page.getByText('Evening anchor post').first().scrollIntoViewIfNeeded()
    await expect(page.getByText('Evening anchor post').first()).toBeInViewport()
    await page.setViewportSize({ width: 390, height: 844 })
    await expectNoHorizontalOverflow(page)
})
async function expectNoHorizontalOverflow(page: Page) {
    const layout = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
    }))
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth)
}
