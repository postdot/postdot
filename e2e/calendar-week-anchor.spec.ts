import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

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
        ['Evening anchor post', 3, 22],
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

    await page.goto(`/dashboard/projects/${project.id}/overview?view=week`)
    const scroller = page.locator('[data-slot="event-calendar-time-grid-scroll"]')
    await expect(scroller).toBeVisible()
    await expect(page.getByText('Morning anchor post').first()).toBeVisible()
    // Both boxes in one read, polled until the anchor scroll has landed: the chip
    // must sit inside the scroller's own viewport, not merely exist above the fold.
    await expect
        .poll(
            () =>
                page.evaluate(() => {
                    const scrollerEl = document.querySelector(
                        '[data-slot="event-calendar-time-grid-scroll"]'
                    ) as HTMLElement | null
                    if (scrollerEl === null) return { inside: false }
                    // Inside the scroller only: the summary bar names the same post.
                    const chip = [...scrollerEl.querySelectorAll('*')]
                        .filter(el => el.textContent?.includes('Morning anchor post'))
                        .sort((a, b) => a.childElementCount - b.childElementCount)[0] as
                        | HTMLElement
                        | undefined
                    if (!chip) return { inside: false }
                    const s = scrollerEl.getBoundingClientRect()
                    const c = chip.getBoundingClientRect()
                    return {
                        // In view means the chip starts inside the scroller: at the
                        // default test height the 9 AM row begins near its bottom edge.
                        inside: c.top >= s.top && c.top <= s.bottom - 8,
                        chipTop: Math.round(c.top),
                        chipBottom: Math.round(c.bottom),
                        scrollerTop: Math.round(s.top),
                        scrollerBottom: Math.round(s.bottom),
                        scrollTop: Math.round(scrollerEl.scrollTop),
                    }
                }),
            { timeout: 20_000 }
        )
        .toMatchObject({ inside: true })
})
