import { randomUUID } from 'node:crypto'

import { expect, test, type Locator, type Page } from '@playwright/test'

import { formatDate } from '../apps/web/src/lib/format'
import { openLanguageMenu } from './locale'
import { captureEvidenceScreenshot } from './support/evidence'
import { createAuthenticatedProject } from './support/session'
// Fixtures are placed in UTC; the project and the browser must agree on the day.
test.use({ timezoneId: 'UTC' })

test('uses the calendar as the project overview and keeps Queue distinct', async ({ page }) => {
    test.setTimeout(30_000)

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
    const scheduledAt = currentMonthNoon()
    // "Next publication" is strictly future (ADR-103): read the overview from the morning.
    await page.clock.setFixedTime(new Date(currentMonthAt(9)))
    const publications = Array.from({ length: 8 }, (_, index) =>
        publicationFixture({
            channelName: index % 2 === 0 ? 'Editorial channel' : 'Community channel',
            deliveryMode:
                index === 0
                    ? 'manual'
                    : index === 3
                      ? 'automatic'
                      : index % 2 === 0
                        ? 'automatic'
                        : 'manual',
            id: `e2e-122-publication-${index + 1}-${suffix}`,
            postTitle: `E2E-122 publication ${index + 1} ${suffix}`,
            projectId,
            scheduledAt:
                index === 0
                    ? currentMonthAt(8)
                    : index < 4
                      ? scheduledAt + index * 3_600_000
                      : null,
            state: index < 4 ? 'scheduled' : 'draft',
        })
    )
    const duePublication = {
        ...publications[0]!,
        targetContent: { body: 'A publication waiting for a human confirmation.' },
    }
    await createTestChannel(page, projectId, `E2E-122 overview channel ${suffix}`)

    await page.route(
        new RegExp(`/api/projects/${projectId}/publications(?:\\?.*)?$`),
        async route => {
            const requestUrl = new URL(route.request().url())
            if (
                route.request().method() !== 'GET' ||
                requestUrl.pathname !== `/api/projects/${projectId}/publications`
            ) {
                await route.continue()
                return
            }

            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    publications,
                    nextCursor: null,
                    summary: {
                        total: 8,
                        manual: 4,
                        automatic: 4,
                        scheduled: 4,
                        posts: {
                            total: 8,
                            active: 8,
                            manual: 4,
                            automatic: 4,
                            scheduled: 4,
                            draft: 4,
                            published: 0,
                            cancelled: 0,
                        },
                    },
                }),
            })
        }
    )
    await page.route(`**/api/projects/${projectId}/publications/due`, async route => {
        const requestUrl = new URL(route.request().url())
        if (
            route.request().method() !== 'GET' ||
            requestUrl.pathname !== `/api/projects/${projectId}/publications/due`
        ) {
            await route.continue()
            return
        }

        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ publications: [duePublication] }),
        })
    })

    await page.goto(`/dashboard/projects/${projectId}/overview`)
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()

    const overviewSummary = page.getByLabel('Overview summary', { exact: true })
    // Overview surfaces the next publication and the states that ask for a decision, without
    // zero-value totals and without a delivery mode among them (audit: one kind of thing).
    await expect(overviewSummary).toContainText('Next')
    await expect(overviewSummary).toContainText('Scheduled')
    await expect(overviewSummary).not.toContainText('To publish by hand')
    await expect(overviewSummary).not.toContainText('4 scheduled')
    const overviewCalendar = page.locator('[data-calendar="reui"]')
    await expect(overviewCalendar).toBeVisible()
    // JRN-04: desktop creation lives in the sidebar; the header supplies the mobile action.
    await expect(page.getByRole('link', { name: 'New post', exact: true })).toBeVisible()
    await expect(page.locator('main [data-page-header]').getByText('New post')).not.toBeVisible()
    await expect(overviewCalendar.locator('[data-calendar-view="month"]')).toBeVisible()
    // C3: every week row keeps one height instead of growing with its content, and a day shows
    // the entries its height can pay for with the rest counted in its anchored popover (C4).
    // The count of visible chips therefore follows the window, not a fixed number.
    const weekRows = overviewCalendar.locator('[data-slot="event-calendar-month-row"]')
    const weekRowHeights = await weekRows.evaluateAll(rows =>
        rows.map(row => Math.round(row.getBoundingClientRect().height))
    )
    expect(weekRowHeights.length).toBeGreaterThan(0)
    expect(Math.max(...weekRowHeights) - Math.min(...weekRowHeights)).toBeLessThanOrEqual(2)
    await expect(
        overviewCalendar.locator('[data-slot="event-calendar-event"]').first()
    ).toBeVisible()
    await expect(
        overviewCalendar.locator('[data-slot="event-calendar-more"]').first()
    ).toBeAttached()
    // The toolbar keeps its place under the application header while the page scrolls.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const todayControl = await page
        .getByRole('button', { name: 'Today', exact: true })
        .boundingBox()
    expect(todayControl).not.toBeNull()
    expect(todayControl!.y).toBeGreaterThanOrEqual(0)
    expect(todayControl!.y).toBeLessThan(page.viewportSize()!.height)
    await page.evaluate(() => window.scrollTo(0, 0))

    let cancelPayload: { publicationIds: string[] } | null = null
    await page.route(`**/api/projects/${projectId}/publications/cancel`, async route => {
        if (route.request().method() !== 'PATCH') {
            await route.continue()
            return
        }

        const body = route.request().postDataJSON() as { publicationIds: string[] }
        cancelPayload = body
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                publications: publications
                    .filter(publication => body.publicationIds.includes(publication.id))
                    .map(publication => ({ ...publication, state: 'cancelled' })),
            }),
        })
    })

    // C3: a cell pays for as many entries as the window allows, so the selection record below
    // is read at a window tall enough to draw the day's first two publications as chips.
    await page.setViewportSize({ width: 1440, height: 1100 })
    await overviewCalendar.getByRole('button', { name: 'Select', exact: true }).click()
    const calendarEvents = overviewCalendar.locator('[data-slot="event-calendar-event"]')
    const firstSelectedEvent = calendarEvents.filter({ hasText: 'E2E-122 publication 1' })
    const secondSelectedEvent = calendarEvents.filter({ hasText: 'E2E-122 publication 2' })
    await firstSelectedEvent.click()
    await secondSelectedEvent.click()
    await expect(firstSelectedEvent).toHaveAttribute('aria-pressed', 'true')
    await expect(secondSelectedEvent).toHaveAttribute('aria-pressed', 'true')
    const calendarBulkActionBar = page.locator('[data-bulk-action-bar="true"]')
    await expect(calendarBulkActionBar).toContainText('2 selected')
    await expect(
        calendarBulkActionBar.getByRole('button', { name: 'Reschedule', exact: true })
    ).toBeEnabled()
    await expect(
        calendarBulkActionBar.getByRole('button', { name: 'Cancel publications', exact: true })
    ).toBeEnabled()
    await calendarBulkActionBar
        .getByRole('button', { name: 'Cancel publications', exact: true })
        .click()
    await expect(
        page.getByRole('heading', { name: 'Cancel 2 publications', exact: true })
    ).toBeVisible()
    await expect.poll(() => cancelPayload).toBeNull()
    await page.locator('[data-bulk-cancel-confirm="true"]').click()
    await expect
        .poll(() => cancelPayload)
        .toEqual({
            publicationIds: [publications[0]!.id, publications[1]!.id],
        })
    await expect(calendarBulkActionBar).toHaveCount(0)
    // The selection toggle keeps its label; it only reports its pressed state.
    const selectToggle = overviewCalendar.getByRole('button', { name: 'Select', exact: true })
    await expect(selectToggle).toHaveAttribute('aria-pressed', 'true')
    await selectToggle.click()
    await expect(selectToggle).toHaveAttribute('aria-pressed', 'false')

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('[data-calendar-view="agenda"]')).toBeVisible()

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await expect(page.getByRole('heading', { name: 'Queue', exact: true })).toBeVisible()
    // QA1A-25: a tab states the rows it lists, on one basis: the due row leads in Needs
    // attention, so the three scheduled rows left add with the four drafts to All.
    await expect(page.getByRole('tab', { name: 'All 8', exact: true })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Needs attention 1', exact: true })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Scheduled 3', exact: true })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Drafts 4', exact: true })).toBeVisible()
    // Filters live in one Filter menu (DESIGN.md "Filters"); nothing is filtered yet.
    const filterMenu = page.locator('[data-filter-menu="true"]')
    await expect(filterMenu).toHaveText('Filter')
    await expect(page.locator('[data-active-filters="true"]')).toHaveCount(0)
    await expect(page.locator('a[data-publication-edit-link="true"]')).toHaveCount(8)
    await expect(page.locator('[data-queue-publication-list="true"]')).toHaveCount(1)
    // UX-774: an agenda, per post by default (ADR-103 §3): what needs a hand leads, then the
    // work by when it happens; each channel is a mark linking to its version.
    const agenda = page.locator('[data-queue-agenda]')
    await expect(agenda.locator('[data-queue-section]').first()).toHaveAttribute(
        'data-queue-section',
        'attention'
    )
    await expect(page.getByRole('heading', { name: /^Needs attention \d+$/ })).toHaveCount(1)

    await page.getByRole('tab', { name: 'Needs attention 1', exact: true }).click()
    await expect(page.getByRole('link').filter({ hasText: 'E2E-122 publication 1' })).toHaveCount(1)
    await expect(page.getByRole('link').filter({ hasText: 'E2E-122 publication 2' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Needs attention', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Mark published', exact: true })).toBeVisible()

    // QA1A-25: the due row is counted and listed under Needs attention, not again here.
    await page.getByRole('tab', { name: 'Scheduled 3', exact: true }).click()
    await expect(page.locator('a[data-publication-edit-link="true"]')).toHaveCount(3)
    await expect(page.getByRole('link').filter({ hasText: 'E2E-122 publication 1' })).toHaveCount(0)
    await expect(page.getByRole('link').filter({ hasText: 'E2E-122 publication 2' })).toBeVisible()
    await expect(page.getByRole('link').filter({ hasText: 'E2E-122 publication 4' })).toBeVisible()

    await filterMenu.click()
    await page.getByRole('menuitemradio', { name: 'By hand only', exact: true }).click()
    await expect(page).toHaveURL(/\/queue\?filter=manual$/)
    await expect(page.locator('[data-active-filters="true"]')).toContainText('By hand only')
    await expect(page.locator('a[data-publication-edit-link="true"]')).toHaveCount(4)
    await expect(page.getByRole('link').filter({ hasText: 'E2E-122 publication 2' })).toBeVisible()
    await expect(page.getByRole('link').filter({ hasText: 'E2E-122 publication 8' })).toBeVisible()
})

test('explains why a draft appears in the attention queue', async ({ page }, info) => {
    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
    await createTestChannel(page, projectId, `Review channel ${suffix}`)
    const publications = ['Review draft', 'Compatible draft'].map((title, index) => ({
        ...publicationFixture({
            channelName: 'Article channel',
            deliveryMode: 'manual',
            id: `review-${index}-${suffix}`,
            postTitle: title,
            projectId,
            scheduledAt: null,
            state: 'draft',
        }),
        draftReviewState: index === 0 ? 'review_required' : 'compatible',
    }))
    await page.route(
        new RegExp(`/api/projects/${projectId}/publications(?:\\?.*)?$`),
        async route => {
            if (route.request().method() !== 'GET') {
                await route.continue()
                return
            }
            await route.fulfill({
                json: {
                    publications,
                    nextCursor: null,
                    summary: {
                        total: 2,
                        manual: 2,
                        automatic: 0,
                        scheduled: 0,
                        draft: 2,
                        posts: {
                            total: 2,
                            active: 2,
                            manual: 2,
                            automatic: 0,
                            scheduled: 0,
                            draft: 2,
                            published: 0,
                            cancelled: 0,
                        },
                    },
                },
            })
        }
    )
    await page.route(`**/api/projects/${projectId}/publications/due`, route =>
        route.fulfill({ json: { publications: [] } })
    )
    await page.goto(`/dashboard/projects/${projectId}/queue`)
    const review = page
        .locator('[data-publication-selection-card="true"]')
        .filter({ hasText: 'Review draft' })
    const compatible = page
        .locator('[data-publication-selection-card="true"]')
        .filter({ hasText: 'Compatible draft' })
    await expect(review.locator('[data-queue-channel-state="draft"]')).toHaveCount(1)
    await expect(review).toContainText('Review required')
    await expect(compatible).not.toContainText('Review required')
    for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await expect(review.locator('[data-publication-review-required="true"]')).toBeVisible()
        await captureEvidenceScreenshot(page, info, `queue-review-${width}.png`, { fullPage: true })
    }
    await page.getByRole('tab', { name: 'Needs attention 1', exact: true }).click()
    await expect(review).toBeVisible()
    await expect(compatible).toHaveCount(0)
})

test('keeps the populated ReUI calendar responsive and keyboard navigable', async ({ page }) => {
    const { calendar, projectId } = await createDenseCalendarProject(page)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(calendar.locator('[data-calendar-view="agenda"]')).toBeVisible()
    await expect(calendar.locator('[data-slot="event-calendar-month-view"]')).toHaveCount(0)
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(calendar.locator('[data-slot="event-calendar-month-view"]')).toBeVisible()
    const outsideMonthCell = calendar
        .locator('[data-slot="event-calendar-month-cell"][data-outside]')
        .first()
    await expect(outsideMonthCell).toBeVisible()
    await calendar.getByRole('button', { name: 'Month', exact: true }).focus()
    await page.keyboard.press('W')
    await expect(calendar.locator('[data-calendar-view="week"]')).toBeVisible()
    const keyboardWeekUrl = new URL(page.url())
    expect(keyboardWeekUrl.searchParams.get('view')).toBe('week')
    expect(keyboardWeekUrl.searchParams.get('date')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const keyboardWeekDate = keyboardWeekUrl.searchParams.get('date')
    await page.keyboard.press(']')
    await expect.poll(() => new URL(page.url()).searchParams.get('date')).not.toBe(keyboardWeekDate)
    const keyboardNextDate = new URL(page.url()).searchParams.get('date')
    await page.reload()
    await expect(calendar.locator('[data-calendar-view="week"]')).toBeVisible()
    expect(new URL(page.url()).searchParams.get('view')).toBe('week')
    expect(new URL(page.url()).searchParams.get('date')).toBe(keyboardNextDate)

    await page.goto(`/dashboard/projects/${projectId}/overview`)
    await expect(calendar.locator('[data-slot="event-calendar-month-view"]')).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(calendar.locator('[data-calendar-view="agenda"]')).toBeVisible()
    await calendar.getByRole('button', { name: 'Month', exact: true }).click()
    const narrowMonth = calendar.locator('[data-calendar-view="month"]')
    await expect(narrowMonth).toBeVisible()
    await page.setViewportSize({ width: 768, height: 900 })
    await expect(calendar.locator('[data-calendar-view="month"]')).toBeVisible()
    await expect(calendar.locator('[data-calendar-view="agenda"]')).toHaveCount(0)

    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(calendar.locator('[data-slot="event-calendar-month-view"]')).toBeVisible()
})

test('keeps calendar titles readable across intermediate workspace widths', async ({
    page,
}, testInfo) => {
    test.setTimeout(90_000)
    const { calendar, projectId } = await createDenseCalendarProject(page)
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await page.emulateMedia({ reducedMotion: 'reduce' })

    for (const collapsed of [false, true]) {
        await page.setViewportSize({ width: 1280, height: 900 })
        // The shell collapses the workspace navigation from the header toggle.
        if (collapsed) await page.locator('[data-sidebar="trigger"]').click()
        // Guard the dimension itself: the sweep must run with the navigation
        // expanded and with it collapsed to icon width.
        await expect(page.locator('[data-slot="sidebar"][data-state]')).toHaveAttribute(
            'data-state',
            collapsed ? 'collapsed' : 'expanded'
        )
        for (const view of ['month', 'week']) {
            await page.goto(
                `/dashboard/projects/${projectId}/overview?date=2026-10-01&view=${view}`
            )
            await expect(calendar.locator(`[data-calendar-view="${view}"]`)).toBeVisible()
            if (view === 'week') {
                // French range label for the week of 2026-10-01, computed
                // with Intl so the assertion follows the platform's
                // abbreviations instead of freezing yesterday's spelling.
                const frenchDay = new Intl.DateTimeFormat('fr-FR', {
                    day: 'numeric',
                    month: 'short',
                })
                await expect(calendar.locator('#calendar-title')).toContainText(
                    frenchDay.format(new Date(2026, 8, 28))
                )
                await expect(calendar.locator('#calendar-title')).toContainText(
                    frenchDay.format(new Date(2026, 9, 4))
                )
                await expect(calendar.locator('#calendar-title')).toContainText('2026')
            }
            // Spot-check the breakpoints either side of the toolbar wrap
            // instead of measuring layout at twenty widths.
            for (const width of [640, 1024, 1440]) {
                await page.setViewportSize({ width, height: 900 })
                await expect(calendar.locator('#calendar-title')).toBeVisible()
            }
            await page.setViewportSize({ width: 775, height: 900 })
            await captureEvidenceScreenshot(
                page,
                testInfo,
                `calendar-${view}-${collapsed ? 'compact' : 'expanded'}-775.png`
            )
        }
    }
})

test('supports dense events and slot creation in the ReUI week view', async ({ page }) => {
    const { calendar, projectId, suffix } = await createDenseCalendarProject(page)
    await page.setViewportSize({ width: 1280, height: 900 })

    await calendar.getByRole('button', { name: 'Week', exact: true }).click()
    const weekView = calendar.locator('[data-calendar-view="week"]')
    await expect(weekView).toBeVisible()
    const selectedWeekButton = calendar.getByRole('button', { name: 'Week', exact: true })
    await expect(selectedWeekButton).toHaveAttribute('aria-pressed', 'true')
    await expect(weekView.locator('[data-slot="event-calendar-time-grid"]')).toBeVisible()
    await expect(weekView.locator('[data-slot="event-calendar-event"]')).toHaveCount(1)
    await expect(weekView.locator('[data-slot="event-calendar-more"]')).toContainText('+5')
    const weekScrollSurface = weekView.locator('[data-slot="event-calendar-time-grid-scroll"]')
    const weekVisibleTimes = await visibleCalendarTimes(weekScrollSurface)
    expect(weekVisibleTimes).not.toContain('00:00')
    expect(weekVisibleTimes).toContain('23:00')
    await page.reload()
    await expect(calendar.locator('[data-calendar-view="week"]')).toBeVisible()
    expect(new URL(page.url()).searchParams.get('view')).toBe('week')
    await expect(
        weekView.locator('[data-slot="event-calendar-time-grid-column-resize"]')
    ).toHaveCount(6)
    const columnResizeHandle = weekView
        .locator('[data-slot="event-calendar-time-grid-column-resize"]')
        .first()
    const resizeValue = () => columnResizeHandle.getAttribute('aria-valuenow')
    const initialResizeValue = await resizeValue()
    await columnResizeHandle.focus()
    await columnResizeHandle.press('ArrowRight')
    await expect.poll(resizeValue).not.toBe(initialResizeValue)
    await columnResizeHandle.press('Home')
    await expect.poll(resizeValue).toBe(await columnResizeHandle.getAttribute('aria-valuemin'))
    const handleBox = await columnResizeHandle.boundingBox()
    if (handleBox === null) throw new Error('Column resize handle has no layout box')
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(
        handleBox.x + handleBox.width / 2 + 24,
        handleBox.y + handleBox.height / 2
    )
    await page.mouse.up()
    const minimumResizeValue = await columnResizeHandle.getAttribute('aria-valuemin')
    await expect.poll(resizeValue).not.toBe(minimumResizeValue)
    const resizedValue = await resizeValue()
    await calendar.getByRole('button', { name: 'Month', exact: true }).click()
    await expect(calendar.locator('[data-calendar-view="month"]')).toBeVisible()
    await calendar.getByRole('button', { name: 'Week', exact: true }).click()
    await expect(calendar.locator('[data-calendar-view="week"]')).toBeVisible()
    await expect.poll(resizeValue).toBe(resizedValue)
    await columnResizeHandle.focus()
    await columnResizeHandle.press('Home')
    const emptyTimeSlot = weekView
        .locator('[data-slot="event-calendar-time-slot"][data-empty]')
        .first()
    const denseTimeSlot = weekView
        .locator('[data-slot="event-calendar-time-slot"]')
        .filter({ hasText: `E2E-122 ReUI publication 1 ${suffix}` })
        .first()
    const denseSlotAdd = denseTimeSlot.locator('[data-slot="event-calendar-time-slot-add"]')
    await expect(denseTimeSlot.locator('[data-slot="event-calendar-time-slot-frame"]')).toHaveCount(
        0
    )
    await expect(denseTimeSlot.locator('[data-slot="event-calendar-event"]')).toHaveCount(1)
    const denseSlotMore = denseTimeSlot.locator('[data-slot="event-calendar-more"]')
    await expect(denseSlotMore).toContainText('+5')
    await denseSlotMore.click()
    const denseSlotPopover = page.locator('[data-slot="event-calendar-more-popover"]')
    await expect(denseSlotPopover).toBeVisible()
    for (const index of Array.from({ length: 6 }, (_, item) => item + 1)) {
        await expect(
            denseSlotPopover.getByText(`E2E-122 ReUI publication ${index} ${suffix}`, {
                exact: true,
            })
        ).toBeVisible()
    }
    await page.keyboard.press('Escape')
    await expect(denseSlotPopover).toBeHidden()
    await denseTimeSlot.hover()
    await expect(denseSlotAdd).toBeVisible()
    await expect(
        weekView.locator('[data-slot="event-calendar-time-slot"][data-empty]').first()
    ).toHaveCount(1)
    const emptySlotAdd = emptyTimeSlot.locator('[data-slot="event-calendar-time-slot-add"]')
    await expect(emptyTimeSlot.locator('[data-slot="event-calendar-time-slot-frame"]')).toHaveCount(
        0
    )
    await emptyTimeSlot.hover()
    await expect(emptySlotAdd).toBeVisible()

    await emptySlotAdd.click()
    const newPublicationUrl = new URL(page.url())
    expect(newPublicationUrl.pathname).toBe(`/dashboard/projects/${projectId}/publications/new`)
    expect(newPublicationUrl.searchParams.get('date')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(newPublicationUrl.searchParams.get('time')).toBe('00:00')
    await expect(page.locator('[data-new-publication-editor="true"]')).toBeVisible()
    // The schedule trigger reads the slot through the shared formatter, which omits the
    // current year, so the assertion asks that formatter for the label it must show.
    const expectedScheduleDate = formatDate(
        new Date(`${newPublicationUrl.searchParams.get('date')}T00:00:00.000Z`).getTime(),
        'UTC',
        'en'
    )
    await expect(page.getByLabel('When to publish by hand', { exact: true })).toContainText(
        expectedScheduleDate
    )
})

test('preserves day view and opens dense month days in an anchored popover', async ({ page }) => {
    const { calendar, suffix } = await createDenseCalendarProject(page)

    await calendar.getByRole('button', { name: 'Day', exact: true }).click()
    const dayView = calendar.locator('[data-calendar-view="day"]')
    await expect(dayView).toBeVisible()
    await expect(dayView.locator('[data-slot="event-calendar-time-grid"]')).toBeVisible()
    await expect(dayView.locator('[data-slot="event-calendar-event"]')).toHaveCount(1)
    await expect(dayView.locator('[data-slot="event-calendar-more"]')).toContainText('+5')
    expect(new URL(page.url()).searchParams.get('view')).toBe('day')
    await page.reload()
    await expect(calendar.locator('[data-calendar-view="day"]')).toBeVisible()
    expect(new URL(page.url()).searchParams.get('view')).toBe('day')

    await page.setViewportSize({ width: 390, height: 844 })
    await calendar.getByRole('button', { name: 'Week', exact: true }).click()
    const narrowWeek = calendar.locator('[data-calendar-view="week"]')
    await expect(narrowWeek).toBeVisible()
    await calendar.getByRole('button', { name: 'Day', exact: true }).click()
    const narrowDay = calendar.locator('[data-calendar-view="day"]')
    await expect(narrowDay).toBeVisible()
    await expect(narrowDay.locator('[data-slot="event-calendar-event"]')).toHaveCount(1)
    await expect(narrowDay.locator('[data-slot="event-calendar-more"]')).toContainText('+5')

    await page.setViewportSize({ width: 1280, height: 900 })
    await calendar.getByRole('button', { name: 'Month', exact: true }).click()
    await expect(calendar.locator('[data-slot="event-calendar-month-view"]')).toBeVisible()

    const denseCell = calendar
        .locator('[data-slot="event-calendar-month-cell"]')
        .filter({ hasText: `E2E-122 ReUI publication 1 ${suffix}` })
        .first()
    await expect(denseCell).toBeVisible()
    // C3/C4: the cell shows the entries its height can pay for and counts the rest; the day is
    // read in full in the anchored popover, never by letting the cell grow.
    const shownEntries = await denseCell.locator('[data-slot="event-calendar-event"]').count()
    expect(shownEntries).toBeGreaterThanOrEqual(1)
    const denseMore = denseCell.locator('[data-slot="event-calendar-more"]')
    await expect(denseMore).toContainText(`+${6 - shownEntries} more`)

    // ADR-103: the overflow opens a popover anchored to the day.
    await denseMore.click()
    const morePopover = page.locator('[data-slot="event-calendar-more-popover"]')
    await expect(morePopover).toBeVisible()
    await expect(morePopover.locator('[data-slot="event-calendar-event"]')).toHaveCount(6)
    await morePopover.getByRole('button', { name: /E2E-122 ReUI publication 4/ }).click()
    await expect(
        page.getByRole('heading', { name: `E2E-122 ReUI publication 4 ${suffix}`, exact: true })
    ).toBeVisible()
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page.locator('[data-calendar-preview="true"]')).toHaveCount(0)
})

async function createDenseCalendarProject(page: Page): Promise<{
    calendar: Locator
    projectId: string
    suffix: string
}> {
    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
    const scheduledAt = currentMonthAt(23, 30)
    const channelName = 'Calendar review destination channel with a deliberately long name'
    await createTestChannel(page, projectId, channelName)
    const publications = Array.from({ length: 6 }, (_, index) =>
        publicationFixture({
            channelName,
            deliveryMode: 'automatic',
            id: `e2e-122-reui-publication-${index + 1}-${suffix}`,
            postTitle: `E2E-122 ReUI publication ${index + 1} ${suffix}`,
            projectId,
            scheduledAt,
            state: 'scheduled',
        })
    )

    await page.route(
        new RegExp(`/api/projects/${projectId}/publications(?:\\?.*)?$`),
        async route => {
            const requestUrl = new URL(route.request().url())
            if (
                route.request().method() !== 'GET' ||
                requestUrl.pathname !== `/api/projects/${projectId}/publications`
            ) {
                await route.continue()
                return
            }

            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    publications,
                    nextCursor: null,
                    summary: {
                        total: 6,
                        manual: 0,
                        automatic: 6,
                        scheduled: 6,
                        posts: {
                            total: 6,
                            active: 6,
                            manual: 0,
                            automatic: 6,
                            scheduled: 6,
                            draft: 0,
                            published: 0,
                            cancelled: 0,
                        },
                    },
                }),
            })
        }
    )
    await page.route(`**/api/projects/${projectId}/publications/due`, async route => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ publications: [] }),
        })
    })

    await page.goto(`/dashboard/projects/${projectId}/overview`)
    const calendar = page.locator('[data-calendar="reui"]')
    await expect(calendar).toBeVisible()

    return { calendar, projectId, suffix }
}

function publicationFixture(input: {
    readonly channelName: string
    readonly deliveryMode: 'automatic' | 'manual'
    readonly id: string
    readonly postTitle: string
    readonly projectId: string
    readonly scheduledAt: number | null
    readonly state: 'draft' | 'ready' | 'scheduled'
}) {
    return {
        channelId: `${input.id}-channel`,
        channelName: input.channelName,
        createdAt: input.scheduledAt ?? 1,
        createdByActorId: 'e2e-122-actor',
        deliveryMode: input.deliveryMode,
        draftDiffersFromTarget: false,
        draftReviewState: 'compatible' as const,
        draftRevision: 1,
        errorMessage: null,
        externalId: null,
        externalUrl: null,
        id: input.id,
        lastAssessedProfileVersionId: 'e2e-122-profile',
        postId: `${input.id}-post`,
        postTitle: input.postTitle,
        profileAssessmentIssues: [],
        publishedAt: null,
        publishedByActorId: null,
        projectId: input.projectId,
        reviewState: 'compatible' as const,
        scheduledAt: input.scheduledAt,
        scheduledByActorId: 'e2e-122-actor',
        state: input.state,
        stateChangedByActorId: 'e2e-122-actor',
        targetRevisionId: `${input.id}-target`,
        updatedAt: input.scheduledAt ?? 1,
    }
}

async function createTestChannel(page: Page, projectId: string, name: string): Promise<void> {
    const response = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name, profile: 'manual-message' },
    })
    expect(response.status()).toBe(201)
}

async function visibleCalendarTimes(scrollSurface: ReturnType<Page['locator']>): Promise<string[]> {
    return scrollSurface.evaluate(element => {
        const container = element.getBoundingClientRect()
        const header = element.querySelector<HTMLElement>(
            '[data-slot="event-calendar-time-grid-header"]'
        )
        const contentTop = Math.max(
            container.top,
            header?.getBoundingClientRect().bottom ?? container.top
        )
        const visible = Array.from(
            element.querySelectorAll<HTMLElement>('[data-slot="event-calendar-time-slot"]')
        )
            .filter(slot => {
                const rect = slot.getBoundingClientRect()
                return rect.bottom > contentTop && rect.top < container.bottom
            })
            .map(slot => slot.dataset.time ?? '')
        return [...new Set(visible)]
    })
}

function currentMonthNoon() {
    return currentMonthAt(12)
}

function currentMonthAt(hour: number, minute = 0) {
    const now = new Date()
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute)
}

async function createAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E-122 populated project ${suffix}`,
    })
    return projectId
}

test('keeps the empty project overview focused while Queue remains usable', async ({ page }) => {
    test.setTimeout(30_000)

    const suffix = randomUUID().slice(0, 8)
    await createEmptyProjectAccount(page, suffix)

    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
    await expect(page.locator('[data-calendar="reui"]')).toHaveCount(0)
    // SPEC-010 JRN-01/JRN-02: with no channel the next action is the channel, and the page says why
    // the calendar is absent.
    await expect(page.getByText('Add your first channel', { exact: true })).toBeVisible()
    await expect(page.getByText(/The calendar appears here as soon as/)).toBeVisible()
    await expect(page.locator('main a[href*="/publications/new"]')).toHaveCount(0)
    await page.getByRole('button', { name: 'Add channel', exact: true }).click()
    await expect(page).toHaveURL(/\/channels$/)
    await expect(page.getByRole('dialog', { name: 'New channel' })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.goto(page.url().replace(/\/channels(?:\?.*)?$/, '/overview'))

    await page.goto(page.url().replace(/\/overview(?:\?.*)?$/, '/queue'))
    await expect(page.getByText('Add your first channel', { exact: true })).toBeVisible()
    await expect(page.locator('[data-publication-empty-state="true"]')).toBeVisible()
    await expect(page.locator('[data-publication-empty-illustration="true"]')).toHaveCount(1)
    await expect(
        page.getByText('Add a channel to choose where your publications go.', { exact: true })
    ).toBeVisible()
    await expect(
        page.locator('main a[href*="/publications/new"]').filter({ hasText: 'New post' })
    ).toHaveCount(0)

    // Q5: no tabs on an empty queue; a direct link to a filter still explains itself.
    await expect(page.getByRole('tablist')).toHaveCount(0)
    await page.goto(`${page.url()}?filter=attention`)
    await expect(page.getByText('Nothing needs attention', { exact: true })).toBeVisible()
    await expect(page.locator('[data-publication-empty-illustration="true"]')).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Show all', exact: true })).toBeVisible()
    await expect(
        page.locator('main a[href*="/publications/new"]').filter({ hasText: 'New post' })
    ).toHaveCount(0)

    await page.getByRole('button', { name: 'Show all', exact: true }).click()
    await expect(page.getByText('Add your first channel', { exact: true })).toBeVisible()
})

async function createEmptyProjectAccount(page: Page, suffix: string) {
    await createAuthenticatedProject(page, {
        freshAccount: true,
        accountName: `E2E-122 ${suffix}`,
        email: `e2e-122-${suffix}@postdot.local`,
        password: 'e2e-122-password',
        name: `E2E-122 project ${suffix}`,
        navigateToOverview: true,
    })
}
