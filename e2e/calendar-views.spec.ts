import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'

// What the calendar shows and what it lets a person change: the week grid opens on the next
// timed post (PUB-13), the quick view leads with one action and keeps the rest in the post
// menu (UX-774), the month grid fits a phone instead of hiding columns (PUB-01), dragging an
// entry reschedules it and undo restores the slot, and a channel filter persists while a
// selected schedule moves.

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
    // A due post is still Scheduled: the chip states the publication's state, and the
    // delivery mode lives where a mode is chosen (the composer).
    await expect(quickView.locator('[data-status-variant="chip"]')).toHaveText('Scheduled')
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
    // C3: at a desktop window the same month fills it and stops at the fold, so no week falls
    // below the window and the toolbar is never scrolled away.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect
        .poll(async () => {
            const grid = await page.locator('[data-slot="event-calendar-month-view"]').boundingBox()
            return grid === null ? null : Math.round(grid.y + grid.height)
        })
        .toBeLessThanOrEqual(901)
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

// Folded from calendar-drag-reschedule.spec.ts.
const DAY = 24 * 60 * 60 * 1000

async function scheduledAt(page: Page, projectId: string, publicationId: string) {
    const response = await page.request.get(
        `/api/projects/${projectId}/publications/${publicationId}/editor`
    )
    expect(response.ok()).toBe(true)
    const { editor } = (await response.json()) as {
        editor: { publication: { scheduledAt: number } }
    }
    return editor.publication.scheduledAt
}

async function dragEntry(page: Page, from: string, toDay: number) {
    const entry = page.locator(from).first()
    const target = page.locator(`[data-slot="event-calendar-month-cell"][data-ec-day="${toDay}"]`)
    await target.scrollIntoViewIfNeeded()
    await entry.scrollIntoViewIfNeeded()
    const start = (await entry.boundingBox())!
    const end = (await target.boundingBox())!
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 })
    await page.mouse.up()
}

// UX-689: a scheduled post moves by dragging it to another day, keeping its time and the
// offsets between its channels, and the move can be undone.
test('reschedules a post by dragging it in the month calendar, then undoes it', async ({
    page,
}) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 1280, height: 1000 })
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Calendar planner',
                    email: `drag-${randomUUID()}@example.test`,
                    password: 'calendar-planner-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Drag desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelIds: string[] = []
    for (const name of ['First hand', 'Second hand']) {
        const response = await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name },
        })
        expect(response.status()).toBe(201)
        channelIds.push(((await response.json()) as { channel: { id: string } }).channel.id)
    }
    // Two days ahead at 10:00 UTC (the project's time zone), the second channel 15 minutes later.
    const today = new Date()
    const sourceDay =
        Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) + 2 * DAY
    const first = sourceDay + 10 * 60 * 60 * 1000
    const postResponse = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Move me' }, media: [] },
            publications: [
                { channelId: channelIds[0], deliveryMode: 'manual', scheduledAt: first },
                {
                    channelId: channelIds[1],
                    deliveryMode: 'manual',
                    scheduledAt: first + 15 * 60 * 1000,
                },
            ],
        },
    })
    expect(postResponse.ok()).toBe(true)
    const ids = (
        (await postResponse.json()) as { publications: { id: string }[] }
    ).publications.map(publication => publication.id)
    const dateKey = new Date(sourceDay).toISOString().slice(0, 10)

    await page.goto(`/dashboard/projects/${project.id}/overview?date=${dateKey}&view=month`)
    const sourceCell = `[data-slot="event-calendar-month-cell"][data-ec-day="${sourceDay}"] [data-slot="event-calendar-event"]`
    // One entry for the post, carrying both channels.
    await expect(page.locator('[data-calendar-entry-channels="2"]')).toHaveCount(1)

    await dragEntry(page, '[data-calendar-entry-channels="2"]', sourceDay + DAY)
    const toast = page.locator('[data-slot="toast-action"]')
    await expect(toast).toHaveText('Undo')
    await expect.poll(() => scheduledAt(page, project.id, ids[0]!)).toBe(first + DAY)
    expect(await scheduledAt(page, project.id, ids[1]!)).toBe(first + DAY + 15 * 60 * 1000)
    await expect(page.locator(sourceCell)).toHaveCount(0)

    await toast.click()
    await expect.poll(() => scheduledAt(page, project.id, ids[0]!)).toBe(first)
    expect(await scheduledAt(page, project.id, ids[1]!)).toBe(first + 15 * 60 * 1000)
    await expect(page.locator(sourceCell)).toHaveCount(1)

    // The past is not a destination.
    const yesterday =
        Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - DAY
    if ((await page.locator(`[data-ec-day="${yesterday}"]`).count()) > 0) {
        await dragEntry(page, '[data-calendar-entry-channels="2"]', yesterday)
        await page.waitForTimeout(500)
        expect(await scheduledAt(page, project.id, ids[0]!)).toBe(first)
    }
})

// Folded from calendar-filter-move.spec.ts.
test('persists channel filtering and moves a selected schedule', async ({ page }) => {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Calendar operator',
            email: `calendar-${randomUUID()}@example.test`,
            password: 'calendar-evidence-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'Editorial calendar' } })
    ).json()
    for (const name of ['Newsroom', 'Community']) {
        const { channel } = await (
            await page.request.post(`/api/projects/${project.id}/channels`, { data: { name } })
        ).json()
        for (let i = 0; i < 2; i++)
            await page.request.post(`/api/projects/${project.id}/posts`, {
                data: {
                    title: `${name} update ${i + 1}`,
                    sourceContent: {
                        body: { format: 'plain_text', text: 'An update for our readers.' },
                        media: [],
                    },
                    publications: [
                        {
                            channelId: channel.id,
                            deliveryMode: 'manual',
                            scheduledAt: Date.now() + (i + 1) * 86400000,
                        },
                    ],
                },
            })
    }
    const channelList = await (
        await page.request.get(`/api/projects/${project.id}/channels`)
    ).json()
    const community = channelList.channels.find((c: { name: string }) => c.name === 'Community')
    const created = await (
        await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: 'Published announcement',
                sourceContent: {
                    body: { format: 'plain_text', text: 'Already shared.' },
                    media: [],
                },
                publications: [
                    {
                        channelId: community.id,
                        deliveryMode: 'manual',
                        scheduledAt: Date.now() + 500,
                    },
                ],
            },
        })
    ).json()
    await expect
        .poll(async () =>
            (
                await page.request.post(
                    `/api/projects/${project.id}/publications/${created.publications[0].id}/publish`,
                    { data: {} }
                )
            ).status()
        )
        .toBe(200)
    await page.goto(`/dashboard/projects/${project.id}/overview`)
    await expect(page.locator('[data-channel-marks="true"]').first()).toBeVisible()
    await page.getByRole('button', { name: /^Filter/ }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Newsroom', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/channelIds=/)
    await expect(page.locator('[data-active-filters]')).toContainText('Newsroom')
    await page.reload()
    await expect(page.locator('[data-active-filters]')).toContainText('Newsroom')
    await page.getByRole('button', { name: /^Filter/ }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Published', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/states=published/)
    await expect(page.locator('[data-active-filters]')).toContainText('Published')
    await page.getByRole('button', { name: /^Filter/ }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Published', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.locator('[data-channel-marks="true"]').first().click()
    await page.getByRole('button', { name: 'Select all visible', exact: true }).click()
    await page.getByRole('button', { name: 'Move by…', exact: true }).click()
    await expect(page.locator('[data-move-preview]')).toBeVisible()
    await page.getByLabel('Amount', { exact: true }).fill('100')
    await page.getByLabel('Direction', { exact: true }).click()
    await page.getByRole('option', { name: 'earlier', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Nothing was moved.')
    await expect(
        page.getByRole('button', { name: 'Move 2 publications', exact: true })
    ).toBeDisabled()
    await page.getByLabel('Direction', { exact: true }).click()
    await page.getByRole('option', { name: 'later', exact: true }).click()
    await page.getByLabel('Amount', { exact: true }).fill('1')
    const before = (
        await (await page.request.get(`/api/projects/${project.id}/publications`)).json()
    ).publications
    const response = page.waitForResponse(
        r => r.url().endsWith('/publications/schedule') && r.request().method() === 'PATCH'
    )
    await page.getByRole('button', { name: 'Move 2 publications', exact: true }).click()
    const moved = await response
    expect(moved.status()).toBe(200)
    const body = moved.request().postDataJSON()
    expect(Object.keys(body.scheduledTimes)).toHaveLength(2)
    const updated = (await moved.json()).publications
    expect(updated).toHaveLength(2)
    for (const item of updated) {
        const previous = before.find((p: { id: string }) => p.id === item.id)
        expect(item.scheduledAt - previous.scheduledAt).toBe(86400000)
    }
    expect(Math.abs(updated[1].scheduledAt - updated[0].scheduledAt)).toBeGreaterThanOrEqual(
        86400000
    )

    await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('keeps three posts scheduled within one hour readable in week and day views', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Calendar density operator',
            email: `calendar-dense-${randomUUID()}@example.test`,
            password: 'calendar-evidence-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'Dense hour calendar' } })
    ).json()
    const channels: { id: string; name: string }[] = []
    for (const name of ['Editorial', 'Community', 'Newsletter']) {
        const { channel } = await (
            await page.request.post(`/api/projects/${project.id}/channels`, { data: { name } })
        ).json()
        channels.push(channel)
    }

    // Schedule three multi-channel posts inside the same future UTC hour (10:05, 10:20, 10:40)
    // and one post in the next hour (11:00) to verify nothing bleeds across hours.
    const tomorrow = new Date(Date.now() + 86_400_000)
    const baseHourUtc = Date.UTC(
        tomorrow.getUTCFullYear(),
        tomorrow.getUTCMonth(),
        tomorrow.getUTCDate(),
        10,
        0,
        0,
        0
    )
    const dateKey = new Date(baseHourUtc).toISOString().slice(0, 10)
    const titles = ['Morning dispatch', 'Mid-hour update', 'Late-hour note']
    const offsets = [5, 20, 40]
    for (let i = 0; i < titles.length; i++) {
        const scheduledAt = baseHourUtc + offsets[i]! * 60_000
        await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: titles[i],
                sourceContent: {
                    body: { format: 'plain_text', text: `${titles[i]} body.` },
                    media: [],
                },
                publications: channels.map(channel => ({
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    scheduledAt,
                })),
            },
        })
    }
    await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title: 'Next hour post',
            sourceContent: {
                body: { format: 'plain_text', text: 'Scheduled at the next hour.' },
                media: [],
            },
            publications: [
                {
                    channelId: channels[0]!.id,
                    deliveryMode: 'manual',
                    scheduledAt: baseHourUtc + 60 * 60_000,
                },
            ],
        },
    })

    for (const view of ['week', 'day'] as const) {
        await page.goto(`/dashboard/projects/${project.id}/overview?view=${view}&date=${dateKey}`)
        const slot = page.locator(
            `[data-slot="event-calendar-time-slot"][data-day="${dateKey}"][data-time="10:00"]`
        )
        const nextSlot = page.locator(
            `[data-slot="event-calendar-time-slot"][data-day="${dateKey}"][data-time="11:00"]`
        )
        await expect(slot).toBeVisible()
        await expect(nextSlot).toBeVisible()

        // ADR-103 §3: each multi-channel post at the same minute is one entry, so 3 posts -> 1
        // visible entry + "+2" overflow trigger, staying inside the 10:00 hour bounds.
        const firstEvent = slot.locator('[data-slot="event-calendar-event"]')
        const moreButton = slot.locator('[data-slot="event-calendar-more"]')
        await expect(firstEvent).toHaveCount(1)
        await expect(firstEvent).toContainText('Morning dispatch')
        await expect(moreButton).toBeVisible()
        await expect(moreButton).toContainText('+2')

        // Capture every box in one evaluation: the checklist above the calendar
        // loads lazily and can shift the page between separate measurements.
        const boxes = await page.evaluate(
            ({ day, slotTime, nextSlotTime }) => {
                const rect = (selector: string) => {
                    const element = document.querySelector(selector)
                    if (element === null) return null
                    const { x, y, width, height } = element.getBoundingClientRect()
                    return { x, y, width, height }
                }
                const slotSelector = `[data-slot="event-calendar-time-slot"][data-day="${day}"]`
                return {
                    slot: rect(`${slotSelector}[data-time="${slotTime}"]`),
                    firstEvent: rect(
                        `${slotSelector}[data-time="${slotTime}"] [data-slot="event-calendar-event"]`
                    ),
                    more: rect(
                        `${slotSelector}[data-time="${slotTime}"] [data-slot="event-calendar-more"]`
                    ),
                    nextEvent: rect(
                        `${slotSelector}[data-time="${nextSlotTime}"] [data-slot="event-calendar-event"]`
                    ),
                }
            },
            { day: dateKey, slotTime: '10:00', nextSlotTime: '11:00' }
        )
        expect(boxes.slot).not.toBeNull()
        expect(boxes.firstEvent).not.toBeNull()
        expect(boxes.more).not.toBeNull()
        expect(boxes.nextEvent).not.toBeNull()
        // First event and "+2" trigger do not overlap each other and stay inside the 10:00 cell.
        expect(boxes.firstEvent!.y + boxes.firstEvent!.height).toBeLessThanOrEqual(
            boxes.more!.y + 1
        )
        expect(boxes.more!.y + boxes.more!.height).toBeLessThanOrEqual(
            boxes.slot!.y + boxes.slot!.height + 1
        )
        // Nothing from 10:00 overlaps the 11:00 entry.
        expect(boxes.more!.y + boxes.more!.height).toBeLessThanOrEqual(boxes.nextEvent!.y + 1)

        // Opening the "+2" popover lists all three posts cleanly with their channel marks.
        await moreButton.click()
        const popover = page.locator('[data-slot="event-calendar-more-popover"]')
        await expect(popover).toBeVisible()
        await expect(popover.locator('[data-slot="event-calendar-event"]')).toHaveCount(3)
        for (const title of titles) {
            await expect(popover).toContainText(title)
        }
        await page.keyboard.press('Escape')
        await expect(popover).toBeHidden()
    }
})
