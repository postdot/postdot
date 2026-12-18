import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

const DAY = 24 * 60 * 60 * 1000

async function setupDesk(page: Page) {
    const suffix = randomUUID().slice(0, 8)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Calendar mover',
                    email: `drag-move-${suffix}@example.test`,
                    password: 'calendar-mover-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Drag move desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'First hand' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    return { projectId: project.id, channelId: channel.id }
}

async function createScheduledPost(
    page: Page,
    projectId: string,
    channelId: string,
    scheduledAt: number,
    text: string
) {
    const response = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text }, media: [] },
            publications: [{ channelId, deliveryMode: 'manual', scheduledAt }],
        },
    })
    expect(response.ok()).toBe(true)
    const body = (await response.json()) as { publications: { id: string }[] }
    return body.publications[0]!.id
}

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

function monthDayCell(dayMs: number) {
    return `[data-slot="event-calendar-month-cell"][data-ec-day="${dayMs}"]`
}

async function dragFromTo(page: Page, fromCell: string, toDayMs: number) {
    const entry = page.locator(`${fromCell} [data-slot="event-calendar-event"]`).first()
    const target = page.locator(monthDayCell(toDayMs))
    await entry.scrollIntoViewIfNeeded()
    await target.scrollIntoViewIfNeeded()
    const start = (await entry.boundingBox())!
    const end = (await target.boundingBox())!
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 })
    return { entry, target }
}

function utcDay(offsetDays: number) {
    const today = new Date()
    return (
        Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) + offsetDays * DAY
    )
}

// A drop onto a day that is already at the channel limit shows the breach
// while the pointer is still down, confirms it on drop, then undoes cleanly.
test('drag preview warns over the channel limit, then undo restores the time', async ({ page }) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 1280, height: 1000 })
    const { projectId, channelId } = await setupDesk(page)
    const cadence = await page.request.put(
        `/api/projects/${projectId}/channels/${channelId}/cadence`,
        {
            data: {
                expectedRevision: 0,
                timeZone: 'UTC',
                dailyMax: 1,
                weeklyMax: null,
                minimumIntervalMs: null,
            },
        }
    )
    expect(cadence.ok()).toBe(true)

    const sourceDay = utcDay(2)
    const crowdedDay = utcDay(3)
    const at = sourceDay + 10 * 60 * 60 * 1000
    const moving = await createScheduledPost(page, projectId, channelId, at, 'Move me later')
    await createScheduledPost(
        page,
        projectId,
        channelId,
        crowdedDay + 9 * 60 * 60 * 1000,
        'Already there'
    )

    const dateKey = new Date(sourceDay).toISOString().slice(0, 10)
    await page.goto(`/dashboard/projects/${projectId}/overview?date=${dateKey}&view=month`)
    await expect(
        page.locator(`${monthDayCell(sourceDay)} [data-slot="event-calendar-event"]`)
    ).toHaveCount(1)

    await dragFromTo(page, monthDayCell(sourceDay), crowdedDay)
    const preview = page.locator('[data-calendar-drag-preview="true"]')
    await expect(preview).toBeVisible()
    await expect(page.locator('[data-calendar-drag-cadence-warning="daily_max"]')).toBeVisible()
    await expect(preview).toContainText('Over the limit')
    await page.mouse.up()

    await page.getByRole('button', { name: 'Confirm this exception', exact: true }).click()
    await expect.poll(() => scheduledAt(page, projectId, moving)).toBe(at + DAY)

    const undo = page.locator('[data-slot="toast-action"]')
    await expect(undo).toHaveText('Undo')
    await undo.click()
    await expect.poll(() => scheduledAt(page, projectId, moving)).toBe(at)
})

test('recurring drop asks this occurrence or following, and only this one keeps the chain dates', async ({
    page,
}) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 1280, height: 1000 })
    const { projectId, channelId } = await setupDesk(page)
    const sourceDay = utcDay(2)
    const at = sourceDay + 10 * 60 * 60 * 1000
    const publicationId = await createScheduledPost(
        page,
        projectId,
        channelId,
        at,
        'Repeat every fortnight'
    )
    const recurrence = await page.request.put(
        `/api/projects/${projectId}/publications/${publicationId}/recurrence`,
        { data: { enabled: true, intervalDays: 14 } }
    )
    expect(recurrence.ok()).toBe(true)

    const dateKey = new Date(sourceDay).toISOString().slice(0, 10)
    await page.goto(`/dashboard/projects/${projectId}/overview?date=${dateKey}&view=month`)
    await expect(
        page.locator(`${monthDayCell(sourceDay)} [data-slot="event-calendar-event"]`)
    ).toHaveCount(1)

    await dragFromTo(page, monthDayCell(sourceDay), sourceDay + DAY)
    await page.mouse.up()

    await expect(page.locator('[data-recurring-move-options="true"]')).toBeVisible()
    // Nothing is saved until the choice is made.
    expect(await scheduledAt(page, projectId, publicationId)).toBe(at)
    await page.locator('[data-recurring-move-scope="occurrence"]').click()
    await expect.poll(() => scheduledAt(page, projectId, publicationId)).toBe(at + DAY)

    const published = await page.request.post(
        `/api/projects/${projectId}/publications/${publicationId}/publish`,
        { data: {} }
    )
    expect(published.ok()).toBe(true)
    const list = await page.request.get(`/api/projects/${projectId}/publications?limit=100`)
    expect(list.ok()).toBe(true)
    const { publications } = (await list.json()) as {
        publications: { id: string; scheduledAt: number | null; state: string }[]
    }
    const successor = publications.find(
        item => item.id !== publicationId && item.state === 'scheduled'
    )
    // The following occurrence keeps the original cadence: 14 days after the
    // original time, not after the moved publish.
    expect(successor?.scheduledAt).toBe(at + 14 * DAY)
})

test('a published post refuses the drag and says why', async ({ page }) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 1280, height: 1000 })
    const { projectId, channelId } = await setupDesk(page)
    const sourceDay = utcDay(2)
    const at = sourceDay + 10 * 60 * 60 * 1000
    const publicationId = await createScheduledPost(
        page,
        projectId,
        channelId,
        at,
        'Already published'
    )
    const published = await page.request.post(
        `/api/projects/${projectId}/publications/${publicationId}/publish`,
        { data: {} }
    )
    expect(published.ok()).toBe(true)

    const dateKey = new Date(sourceDay).toISOString().slice(0, 10)
    await page.goto(`/dashboard/projects/${projectId}/overview?date=${dateKey}&view=month`)
    await expect(
        page.locator(`${monthDayCell(sourceDay)} [data-slot="event-calendar-event"]`)
    ).toHaveCount(1)

    await dragFromTo(page, monthDayCell(sourceDay), sourceDay + DAY)
    await page.mouse.up()

    await expect(page.locator('[data-slot="toast"]')).toContainText('Published posts can')
    expect(await scheduledAt(page, projectId, publicationId)).toBe(at)
    await expect(
        page.locator(`${monthDayCell(sourceDay)} [data-slot="event-calendar-event"]`)
    ).toHaveCount(1)
})

test('Move to… moves a post by choosing a date and time', async ({ page }) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 1280, height: 1000 })
    const { projectId, channelId } = await setupDesk(page)
    // The 2nd of next month, so the move target stays in the picker's month.
    const today = new Date()
    const sourceDay = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1) + DAY
    const at = sourceDay + 10 * 60 * 60 * 1000
    const publicationId = await createScheduledPost(
        page,
        projectId,
        channelId,
        at,
        'Move me by menu'
    )

    const dateKey = new Date(sourceDay).toISOString().slice(0, 10)
    await page.goto(`/dashboard/projects/${projectId}/overview?date=${dateKey}&view=month`)
    const entry = page
        .locator(`${monthDayCell(sourceDay)} [data-slot="event-calendar-event"]`)
        .first()
    await entry.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Move to…' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.locator('#calendar-move-to-at').click()
    const picker = page.locator('[role="dialog"][aria-label="Date"]')
    await expect(picker).toBeVisible()
    await picker
        .locator(`button[data-day="${new Date(at + DAY).toISOString().slice(0, 10)}"]`)
        .click()
    await page.keyboard.press('Escape')
    await dialog.locator('[data-move-to-confirm="true"]').click()
    await expect.poll(() => scheduledAt(page, projectId, publicationId)).toBe(at + DAY)
})

// A move within the same day reorders the day: the 9:00 entry dragged below
// the 16:00 one lands after it, on the same date. The week grid is wide, so
// every column stays inside the viewport and the drag never needs scrolling.
test('a same-day drag in the week view reorders the day', async ({ page }) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 1600, height: 1000 })
    const { projectId, channelId } = await setupDesk(page)
    const today = new Date()
    const day = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 2)
    const nineAm = day + 9 * 60 * 60 * 1000
    const fourPm = day + 16 * 60 * 60 * 1000
    const moving = await createScheduledPost(page, projectId, channelId, nineAm, 'Nine am post')
    await createScheduledPost(page, projectId, channelId, fourPm, 'Four pm post')

    const dateKey = new Date(day).toISOString().slice(0, 10)
    await page.goto(`/dashboard/projects/${projectId}/overview?date=${dateKey}&view=week`)
    const chips = page.locator('[data-slot="event-calendar-event"]')
    await expect(chips).toHaveCount(2)
    const nineChip = chips.filter({ hasText: 'Nine am post' }).first()
    const start = await nineChip.boundingBox()
    expect(start).not.toBeNull()

    // The day column holding the chip, and the 17:00 position inside it.
    const columns = page.locator('[data-ec-day][data-ec-bounds-start]')
    let columnBox: { x: number; y: number; width: number; height: number } | null = null
    for (let index = 0; index < (await columns.count()); index++) {
        const box = await columns.nth(index).boundingBox()
        if (box && start!.x >= box.x && start!.x < box.x + box.width) {
            columnBox = box
            break
        }
    }
    expect(columnBox).not.toBeNull()
    const startX = start!.x + start!.width / 2
    const startY = start!.y + start!.height / 2
    const targetY = columnBox!.y + (17 / 24) * columnBox!.height

    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX, startY + 40, { steps: 5 })
    await page.mouse.move(startX, targetY, { steps: 12 })
    await page.mouse.up()

    // Same date, later than the 16:00 entry it was dragged below. The snap
    // grid and the grab offset decide the exact minute, so the assertion is
    // on the day and the ordering, not on a pixel-derived minute.
    await expect
        .poll(async () => {
            const at = await scheduledAt(page, projectId, moving)
            const moved = new Date(at)
            return (
                Date.UTC(moved.getUTCFullYear(), moved.getUTCMonth(), moved.getUTCDate()) === day &&
                at > fourPm
            )
        })
        .toBe(true)

    // The settle handoff must reveal the entry again: a drop never leaves
    // the moved chip invisible, whether the flight ran or was skipped.
    const movedChip = chips.filter({ hasText: 'Nine am post' }).first()
    await expect
        .poll(() => movedChip.evaluate(element => getComputedStyle(element).opacity))
        .toBe('1')
})
