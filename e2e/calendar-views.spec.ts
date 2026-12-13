import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'

// What the calendar decides before a drag: the week grid opens on the next timed post
// (PUB-13), the quick view leads with one action and keeps the rest in the post menu
// (UX-774), and the month grid fits a phone instead of hiding columns (PUB-01).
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

    // Weeks start on Monday, so on Sunday "tomorrow" already belongs to the
    // next week and the default week view would not contain the posts. Pin the
    // calendar to tomorrow's local date key and schedule both posts on that
    // local day: the visible week then always contains them in every timezone,
    // and both times stay in the future (the API rejects a past scheduledAt).
    const day = 86_400_000
    const anchorDay = new Date(Date.now() + day)
    const dateKey = [
        anchorDay.getFullYear(),
        String(anchorDay.getMonth() + 1).padStart(2, '0'),
        String(anchorDay.getDate()).padStart(2, '0'),
    ].join('-')
    for (const [text, hour] of [
        ['Morning anchor post', 9],
        ['Evening anchor post', 22],
    ] as const) {
        const at = new Date(anchorDay.getTime())
        at.setHours(hour, 0, 0, 0)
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
    await page.goto(`/dashboard/projects/${project.id}/overview?view=week&date=${dateKey}`)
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

// Folded from calendar-quick-view.spec.ts.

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

// Folded from calendar-phone-month.spec.ts.

// PUB-01: the explicit month view on a phone fits all seven columns instead of
// leaving the last ones off-screen behind a wide floor with no pan affordance.
test('fits all seven month columns in a phone viewport', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Phone month reviewer',
                    email: `phone-month-${randomUUID()}@example.test`,
                    password: 'phone-month-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Phone month desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Hand channel' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    const scheduled = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Phone month post' }, media: [] },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    scheduledAt: Date.now() + 86_400_000,
                },
            ],
        },
    })
    expect(scheduled.ok()).toBe(true)

    await page.goto(`/dashboard/projects/${project.id}/overview?view=month`)
    const headers = page.locator('[data-slot="event-calendar-month-header"] [role="columnheader"]')
    await expect(headers).toHaveCount(7)
    const boxes = await headers.evaluateAll(nodes =>
        nodes.map(node => {
            const rect = (node as HTMLElement).getBoundingClientRect()
            return { right: rect.right, width: rect.width }
        })
    )
    for (const box of boxes) {
        expect(box.width).toBeGreaterThan(0)
        expect(box.right).toBeLessThanOrEqual(390)
    }
    // PUB-01 residual: in a phone-width cell the chip keeps a truncated title (touch has
    // no hover to recover it from), stays fully in view, and its accessible name carries
    // the full title for assistive technology.
    const chip = page.locator('[data-slot="event-calendar-event"]').first()
    await expect(chip).toBeVisible()
    await expect(chip).toHaveAccessibleName(/Phone month post/)
    const chipBox = await chip.boundingBox()
    expect(chipBox).not.toBeNull()
    expect(chipBox!.x + chipBox!.width).toBeLessThanOrEqual(390)
    await expect(page.getByText('Phone month post').first()).toBeVisible()
})

// rc-journeys-01: at phone width a raw centre tap on the Month toggle must
// switch the calendar to the month grid.
test('raw tap on the Month toggle switches views at phone width', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Phone toggle reviewer',
                    email: `phone-toggle-${randomUUID()}@example.test`,
                    password: 'phone-toggle-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Phone toggle desk' },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Toggle channel' },
    })
    expect(channelResponse.status()).toBe(201)

    await page.goto(`/dashboard/projects/${project.id}/overview`)
    const monthToggle = page.getByRole('button', { name: 'Month', exact: true })
    await expect(monthToggle).toBeVisible()
    await expect(monthToggle).toHaveAttribute('aria-pressed', 'false')
    const toggleBox = await monthToggle.boundingBox()
    if (toggleBox === null) throw new Error('The Month toggle has no bounding box')
    await page.mouse.click(toggleBox.x + toggleBox.width / 2, toggleBox.y + toggleBox.height / 2)
    await expect(monthToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(
        page.locator('[data-slot="event-calendar-month-header"] [role="columnheader"]')
    ).toHaveCount(7)
})
