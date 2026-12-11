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
    // Anchor behaviour, not mere visibility: the grid opens scrolled (scrollTop > 0,
    // where the empty-grid baseline is 0), on the slot two hourly intervals before
    // the first timed post (09:00 minus the context lead = 07:00 at the top), with
    // the morning chip in the scroller's upper half. Without the anchor the chip
    // would sit near the bottom edge, still "visible" at this viewport height.
    await expect
        .poll(
            () =>
                page.evaluate(() => {
                    const scrollerEl = document.querySelector(
                        '[data-slot="event-calendar-time-grid-scroll"]'
                    ) as HTMLElement | null
                    if (scrollerEl === null) return { anchored: false }
                    // Inside the scroller only: the summary bar names the same post.
                    const chip = [...scrollerEl.querySelectorAll('*')]
                        .filter(el => el.textContent?.includes('Morning anchor post'))
                        .sort((a, b) => a.childElementCount - b.childElementCount)[0] as
                        | HTMLElement
                        | undefined
                    if (!chip) return { anchored: false }
                    const s = scrollerEl.getBoundingClientRect()
                    const c = chip.getBoundingClientRect()
                    const firstSlot = [
                        ...scrollerEl.querySelectorAll<HTMLElement>(
                            '[data-slot="event-calendar-time-slot"]'
                        ),
                    ]
                        .filter(slot => {
                            const r = slot.getBoundingClientRect()
                            return r.top >= s.top - 1 && r.top < s.bottom
                        })
                        .sort(
                            (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top
                        )[0]
                    const firstSlotTime = firstSlot?.dataset.time ?? ''
                    return {
                        anchored:
                            scrollerEl.scrollTop > 0 &&
                            c.top >= s.top &&
                            c.top < s.top + (s.bottom - s.top) / 2 &&
                            firstSlotTime >= '06:30' &&
                            firstSlotTime <= '07:30',
                        firstSlotTime,
                        scrollTop: Math.round(scrollerEl.scrollTop),
                        chipOffsetInScroller: Math.round(c.top - s.top),
                    }
                }),
            { timeout: 20_000 }
        )
        .toMatchObject({ anchored: true })
})
