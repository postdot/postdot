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
    await page.goto(`/dashboard/projects/${projectId}/calendar?date=${dateKey}&view=month`)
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
    await page.goto(`/dashboard/projects/${projectId}/calendar?date=${dateKey}&view=month`)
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
    await page.goto(`/dashboard/projects/${projectId}/calendar?date=${dateKey}&view=month`)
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
    await page.goto(`/dashboard/projects/${projectId}/calendar?date=${dateKey}&view=month`)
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
    await page.goto(`/dashboard/projects/${projectId}/calendar?date=${dateKey}&view=week`)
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

interface Box {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
}

interface ChipBox {
    readonly id: string
    readonly key: string
    readonly box: Box
    /** Whether the chip's center is actually hittable, not covered by the
     *  sticky header, a toast or another overlay. */
    readonly hittable: boolean
}

async function chipBoxes(page: Page): Promise<ChipBox[]> {
    return page.locator('[data-slot="event-calendar-event"]').evaluateAll(elements =>
        elements.map(element => {
            const rect = element.getBoundingClientRect()
            const centerX = rect.x + rect.width / 2
            const centerY = rect.y + rect.height / 2
            const hit = document.elementFromPoint(centerX, centerY)
            return {
                id: element.getAttribute('data-event-id') ?? '',
                key: element.getAttribute('data-event-key') ?? '',
                box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                hittable: hit !== null && (hit === element || element.contains(hit)),
            }
        })
    )
}

async function columnBoxes(page: Page): Promise<Box[]> {
    return page.locator('[data-ec-day][data-ec-bounds-start]').evaluateAll(elements =>
        elements.map(element => {
            const rect = element.getBoundingClientRect()
            return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        })
    )
}

function center(box: Box) {
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

// Every card must be back in its laid-out slot after a gesture, by any path:
// visible, untransformed, inside its day column, inside the hour cell that
// contains its start, and showing the time the server holds. Returns the list
// of violations, empty when the calendar is at rest.
async function auditCalendar(page: Page, projectId: string): Promise<string[]> {
    const problems = await page.evaluate(() => {
        const found: string[] = []
        if (document.querySelector('[data-slot="event-calendar-drag-carry"]'))
            found.push('drag carry clone outlived the gesture')
        if (document.querySelector('[data-calendar-settle-ghost]'))
            found.push('settle ghost outlived the gesture')
        const columns = Array.from(
            document.querySelectorAll<HTMLElement>('[data-ec-day][data-ec-bounds-start]')
        ).map(element => element.getBoundingClientRect())
        for (const chip of Array.from(
            document.querySelectorAll<HTMLElement>('[data-slot="event-calendar-event"]')
        )) {
            const id = chip.getAttribute('data-event-id') ?? '?'
            const key = chip.getAttribute('data-event-key') ?? ''
            const style = getComputedStyle(chip)
            if (style.opacity !== '1') found.push(`chip ${id} has opacity ${style.opacity}`)
            if (chip.style.opacity !== '')
                found.push(`chip ${id} keeps inline opacity ${chip.style.opacity}`)
            if (chip.hasAttribute('data-dragging')) found.push(`chip ${id} keeps data-dragging`)
            const transform = style.transform
            if (transform !== 'none' && transform !== 'matrix(1, 0, 0, 1, 0, 0)')
                found.push(`chip ${id} keeps transform ${transform}`)
            const rect = chip.getBoundingClientRect()
            const inside = columns.some(
                column =>
                    rect.left >= column.left - 2 &&
                    rect.right <= column.right + 2 &&
                    rect.top >= column.top - 2 &&
                    rect.bottom <= column.bottom + 2
            )
            if (!inside) found.push(`chip ${id} sits outside every day column`)
            const slot = chip.closest<HTMLElement>('[data-slot="event-calendar-time-slot"]')
            const startIso = key.slice(key.indexOf('::') + 2)
            const start = new Date(startIso)
            if (slot === null || Number.isNaN(start.getTime())) {
                found.push(`chip ${id} is not inside an hour cell`)
                continue
            }
            const slotDay = slot.getAttribute('data-day') ?? ''
            const slotTime = slot.getAttribute('data-time') ?? ''
            const startMinutes = start.getUTCHours() * 60 + start.getUTCMinutes()
            const [slotHour = 0, slotMinute = 0] = slotTime.split(':').map(Number)
            const slotStartMinutes = slotHour * 60 + slotMinute
            if (slotDay !== startIso.slice(0, 10))
                found.push(`chip ${id} sits in day ${slotDay} but starts ${startIso.slice(0, 10)}`)
            if (!(slotStartMinutes <= startMinutes && startMinutes < slotStartMinutes + 60))
                found.push(
                    `chip ${id} sits in the ${slotTime} cell but starts at minute ${startMinutes}`
                )
        }
        return found
    })
    // The rendered time must be the server's time, not a stranded optimistic
    // override: each visible chip's key start equals its publication's saved
    // scheduledAt once the save settled.
    const response = await page.request.get(`/api/projects/${projectId}/publications?limit=100`)
    const { publications } = (await response.json()) as {
        publications: { id: string; scheduledAt: number | null }[]
    }
    const saved = new Map(
        publications.map(publication => [publication.id, publication.scheduledAt])
    )
    for (const chip of await chipBoxes(page)) {
        const startMs = new Date(chip.key.slice(chip.key.indexOf('::') + 2)).getTime()
        if (saved.get(chip.id) !== startMs)
            problems.push(
                `chip ${chip.id} shows ${startMs} but the server holds ${saved.get(chip.id)}`
            )
    }
    return problems
}

// M1 robustness (owner report): after repeated drags, cards ended in impossible
// places - one floating outside the grid, one stranded mid-column. Fifty
// seeded-random gestures (in-grid drops, drops released outside the grid,
// Escape, window blur, synthetic pointercancel, and a second drop committed
// while the first settle spring still runs) must never strand a card: after
// each gesture every card is visible, untransformed, inside its column and
// hour cell, and shows the server's time.
test('fifty randomized drags never strand a card outside its slot', async ({ page }) => {
    test.setTimeout(300_000)
    await page.setViewportSize({ width: 1600, height: 1000 })
    const { projectId, channelId } = await setupDesk(page)
    const today = new Date()
    // A week from today: the week view around it lies entirely in the future,
    // so every column accepts a drop (the past refuses one) and every gesture
    // below really commits instead of testing a refused no-op.
    const day = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 7)
    for (const hour of [8, 10, 12, 14, 16, 18]) {
        await createScheduledPost(
            page,
            projectId,
            channelId,
            day + hour * 3_600_000,
            `Post ${hour}`
        )
    }

    const dateKey = new Date(day).toISOString().slice(0, 10)
    // The settle ghost lives in a lazily loaded chunk (idle callback, up to 2s
    // after mount). Without it every drop settles instantly and the stress
    // would test nothing, so wait for the chunk request before the gestures.
    const settleChunk = page
        .waitForResponse(response => response.url().includes('publication-calendar-settle'), {
            timeout: 20_000,
        })
        .catch(() => null)
    await page.goto(`/dashboard/projects/${projectId}/calendar?date=${dateKey}&view=week`)
    await expect(page.locator('[data-slot="event-calendar-event"]')).toHaveCount(6)
    await settleChunk

    // Seeded PRNG (mulberry32): a failure reproduces exactly, run after run.
    let state = 0x9e3779b9
    const random = () => {
        state = (state + 0x6d2b79f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
    }
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!

    // A drop target inside a column, away from its edges so the snapped
    // proposal stays inside the visible week. When `avoid` is given, the
    // target column differs from it, so the drop always proposes a new time.
    // Drop targets stay inside the scroll container's safe interior: the drag
    // engine auto-scrolls when the pointer comes within 48px of its edge, and
    // a target in that zone walks the grid a little further every iteration
    // until every card piles up under the sticky header. The 60px margin
    // keeps clear of the edge zone and of the header itself.
    const viewport = page.viewportSize() ?? { width: 1600, height: 1000 }
    const safeBand = async () => {
        const rect = await page
            .locator('[data-slot="event-calendar-time-grid-scroll"]')
            .evaluate(element => {
                const box = element.getBoundingClientRect()
                return { top: box.top, bottom: box.bottom }
            })
            .catch(() => ({ top: 0, bottom: viewport.height }))
        const top = Math.max(rect.top, 0) + 60
        const bottom = Math.min(rect.bottom, viewport.height) - 60
        return bottom > top ? { top, bottom } : { top: 70, bottom: viewport.height - 70 }
    }
    let band = await safeBand()
    const clampY = (y: number) => Math.min(Math.max(y, band.top), band.bottom)
    const targetIn = (columns: readonly Box[], avoid: Box | null) => {
        const candidates = avoid === null ? columns : columns.filter(column => column.x !== avoid.x)
        const column = pick(candidates.length > 0 ? candidates : columns)
        return {
            x: column.x + column.width * (0.25 + random() * 0.5),
            y: clampY(column.y + column.height * (0.2 + random() * 0.6)),
        }
    }
    const columnOf = (box: Box, columns: readonly Box[]) =>
        columns.find(column => box.x >= column.x - 2 && box.x <= column.x + column.width + 2) ??
        null

    const dragTo = async (
        from: { x: number; y: number },
        to: { x: number; y: number },
        steps: number
    ) => {
        await page.mouse.move(from.x, from.y)
        await page.mouse.down()
        await page.mouse.move(to.x, to.y, { steps })
        await page.mouse.up()
    }

    for (let iteration = 0; iteration < 50; iteration++) {
        band = await safeBand()
        // Only grab cards whose center actually hit-tests to the card: a card
        // scrolled under the sticky header or covered by a toast is not a
        // real grab target, and pressing through the overlay would click
        // whatever sits on top instead.
        const boxes = (await chipBoxes(page)).filter(chip => chip.hittable)
        if (boxes.length === 0) throw new Error(`iteration ${iteration}: no card hittable`)
        const columns = await columnBoxes(page)
        const kind = random()

        if (kind < 0.3) {
            // Plain in-grid drop on a random card.
            const chip = pick(boxes)
            await dragTo(center(chip.box), targetIn(columns, columnOf(chip.box, columns)), 6)
        } else if (kind < 0.45) {
            // Released outside the grid entirely, over the sidebar at mid
            // height so the pointer never grazes an auto-scroll edge.
            const chip = pick(boxes)
            const from = center(chip.box)
            await page.mouse.move(from.x, from.y)
            await page.mouse.down()
            await page.mouse.move(from.x + 40, clampY(from.y + 40), { steps: 4 })
            await page.mouse.move(30, 500, { steps: 6 })
            await page.mouse.up()
        } else if (kind < 0.6) {
            // Interrupted by Escape mid-drag.
            const chip = pick(boxes)
            const from = center(chip.box)
            await page.mouse.move(from.x, from.y)
            await page.mouse.down()
            await page.mouse.move(from.x, clampY(from.y + 80), { steps: 5 })
            await page.keyboard.press('Escape')
            await page.mouse.up()
        } else if (kind < 0.72) {
            // Interrupted by window blur mid-drag.
            const chip = pick(boxes)
            const from = center(chip.box)
            await page.mouse.move(from.x, from.y)
            await page.mouse.down()
            await page.mouse.move(from.x, clampY(from.y + 80), { steps: 5 })
            await page.evaluate(() => window.dispatchEvent(new Event('blur')))
            await page.mouse.up()
        } else if (kind < 0.84) {
            // Interrupted by pointercancel mid-drag (touch-style interruption).
            const chip = pick(boxes)
            const from = center(chip.box)
            await page.mouse.move(from.x, from.y)
            await page.mouse.down()
            await page.mouse.move(from.x, clampY(from.y + 80), { steps: 5 })
            await page.evaluate(() =>
                window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }))
            )
            await page.mouse.up()
        } else {
            // Double drop: commit one card with the real pointer, then commit
            // a different card fired synthetically in-page. One round trip
            // puts the second commit inside the first settle spring's window;
            // a real second mouse gesture arrives too late on a loaded machine
            // and would never exercise the overlap.
            const first = pick(boxes)
            const firstColumn = columnOf(first.box, columns)
            const others = boxes.filter(
                chip => chip.id !== first.id && columnOf(chip.box, columns)?.x !== firstColumn?.x
            )
            const candidates =
                others.length > 0 ? others : boxes.filter(chip => chip.id !== first.id)
            if (candidates.length > 0) {
                const second = pick(candidates)
                const firstTarget = targetIn(columns, firstColumn)
                const secondTarget = targetIn(columns, columnOf(second.box, columns))
                await dragTo(center(first.box), firstTarget, 6)
                await page.evaluate(
                    ({ chipId, toX, toY }) => {
                        const chip = document.querySelector(`[data-event-id="${chipId}"]`)
                        if (!(chip instanceof HTMLElement)) return
                        const rect = chip.getBoundingClientRect()
                        const fromX = rect.x + rect.width / 2
                        const fromY = rect.y + rect.height / 2
                        const fire = (
                            target: EventTarget,
                            type: string,
                            x: number,
                            y: number,
                            buttons: number
                        ) =>
                            target.dispatchEvent(
                                new PointerEvent(type, {
                                    bubbles: true,
                                    cancelable: true,
                                    composed: true,
                                    pointerId: 1,
                                    pointerType: 'mouse',
                                    isPrimary: true,
                                    button: 0,
                                    buttons,
                                    clientX: x,
                                    clientY: y,
                                })
                            )
                        fire(chip, 'pointerdown', fromX, fromY, 1)
                        fire(window, 'pointermove', fromX + 20, fromY + 20, 1)
                        fire(window, 'pointermove', toX, toY, 1)
                        fire(window, 'pointerup', toX, toY, 0)
                    },
                    { chipId: second.id, toX: secondTarget.x, toY: secondTarget.y }
                )
            }
        }

        await expect.poll(() => auditCalendar(page, projectId), { timeout: 15_000 }).toEqual([])
    }
})
