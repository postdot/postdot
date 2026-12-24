import { expect, type Page, type Route, test } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'

// What a surface shows while its read is still open (audit S19): a placeholder
// shaped like the content that replaces it, announced once, and never a painted
// "Loading…" line. The measurements below are the ones the real rows report, so a
// placeholder that drifts from them fails here rather than in front of a person.

/**
 * Holds every read matching `pattern` open until the test releases them, so the
 * placeholder stays observable. One surface often reads twice — a list and its
 * due queue — and a read can start after the release, so releasing opens the gate
 * for good instead of only resolving what is already parked.
 */
async function holdReads(page: Page, pattern: string | ((url: URL) => boolean)) {
    let open = false
    const gates: Array<() => void> = []
    await page.route(pattern, (route: Route) => {
        if (open) {
            void route.continue()
            return
        }
        gates.push(() => void route.continue())
    })
    const release = () => {
        open = true
        for (const gate of gates) gate()
        gates.length = 0
    }
    return {
        release,
        stop: async () => {
            release()
            await page.unroute(pattern)
        },
    }
}

/** A row height a person would not notice changing. */
const rowTolerance = 2
/**
 * A queue row carries an excerpt and a channel chip row only when the post
 * has them, and its action control steps between two sizes, so a placeholder
 * row cannot know which height a given row will take. It stays within one
 * text line of the real one.
 */
const queueRowTolerance = 8

/** The label is announced, never painted: its box stays about one pixel wide. */
async function expectLoadingLabelIsNotPainted(page: Page) {
    const labels = page.locator('main [role="status"]').filter({ hasText: 'Loading…' })
    const count = await labels.count()
    expect(count).toBeGreaterThan(0)
    for (let index = 0; index < count; index++) {
        const box = await labels.nth(index).boundingBox()
        expect(box?.width ?? 0).toBeLessThanOrEqual(2)
    }
}

async function expectOneAnnouncement(page: Page) {
    await expect(page.locator('main [role="status"]').filter({ hasText: 'Loading…' })).toHaveCount(
        1
    )
}

async function rowHeights(page: Page, selector: string): Promise<readonly number[]> {
    return page
        .locator(selector)
        .evaluateAll(rows =>
            rows.map(row => Math.round(row.getBoundingClientRect().height * 10) / 10)
        )
}

/** The list can be put in place again as its reads settle: a row on its way out measures 0. */
async function settledQueueRows(page: Page, atLeast: number): Promise<readonly number[]> {
    let heights: readonly number[] = []
    await expect(async () => {
        heights = await rowHeights(page, '[data-queue-row]')
        expect(heights.length).toBeGreaterThanOrEqual(atLeast)
        expect(Math.min(...heights)).toBeGreaterThan(0)
    }).toPass({ timeout: 20_000 })
    return heights
}

test('a project page paints its frame while the first read is open', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const { projectId } = await createAuthenticatedProject(page, { timeZone: 'UTC' })
    const api = `/api/projects/${projectId}`
    const channel = await page.request.post(`${api}/channels`, {
        data: { name: 'Community updates', profile: 'manual-message' },
    })
    expect(channel.status()).toBe(201)
    const channelId = (await channel.json()).channel.id as string
    for (const index of [1, 2, 3, 4, 5, 6]) {
        const body = `Loading sample post ${index} with a body long enough to fill a row.`
        const created = await page.request.post(`${api}/posts`, {
            data: {
                sourceContent: { body: { format: 'plain_text', text: body }, media: [] },
                publications: [
                    { channelId, deliveryMode: 'manual', targetContent: { body, media: [] } },
                ],
            },
        })
        expect(created.ok()).toBe(true)
    }

    const reads = await holdReads(page, '**/api/projects/*/publications**')
    try {
        await page.goto(`/dashboard/projects/${projectId}/queue`)
        const placeholder = page.locator('[data-page-loading]')
        await expect(placeholder).toBeVisible()
        await expect(placeholder).toHaveAttribute('aria-busy', 'true')

        // The region announces the read once, not once per placeholder row.
        await expectOneAnnouncement(page)
        await expectLoadingLabelIsNotPainted(page)

        const placeholderRows = await rowHeights(page, '[data-page-loading] [data-loading-row]')
        expect(placeholderRows.length).toBeGreaterThanOrEqual(6)

        reads.release()
        const realRows = await settledQueueRows(page, 6)
        for (const row of placeholderRows) {
            expect(Math.abs(row - realRows[0]!)).toBeLessThanOrEqual(queueRowTolerance)
        }
    } finally {
        await reads.stop()
    }
})

test('a queue read that has no rows yet paints the list rhythm', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const { projectId } = await createAuthenticatedProject(page, { timeZone: 'UTC' })
    const api = `/api/projects/${projectId}`
    const channel = await page.request.post(`${api}/channels`, {
        data: { name: 'Community updates', profile: 'manual-message' },
    })
    expect(channel.status()).toBe(201)
    const channelId = (await channel.json()).channel.id as string
    for (const index of [1, 2, 3, 4, 5, 6]) {
        const body = `Scoped queue post ${index} with a body long enough to fill a row.`
        const created = await page.request.post(`${api}/posts`, {
            data: {
                sourceContent: { body: { format: 'plain_text', text: body }, media: [] },
                publications: [
                    { channelId, deliveryMode: 'manual', targetContent: { body, media: [] } },
                ],
            },
        })
        expect(created.ok()).toBe(true)
    }

    // Only the channel-scoped read is held: the shared project read settles first, so
    // the page frame is already on screen when the list read starts.
    const reads = await holdReads(
        page,
        url => url.pathname.endsWith('/publications') && url.searchParams.has('channelId')
    )
    try {
        await page.goto(`/dashboard/projects/${projectId}/queue?channelId=${channelId}`)
        const placeholder = page.locator('[data-publication-list-skeleton]')
        await expect(placeholder).toBeVisible()
        await expect(placeholder).toHaveAttribute('aria-busy', 'true')
        await expectOneAnnouncement(page)
        await expectLoadingLabelIsNotPainted(page)

        const placeholderRows = await rowHeights(page, '[data-loading-row]')
        expect(placeholderRows.length).toBeGreaterThanOrEqual(6)

        reads.release()
        const realRows = await settledQueueRows(page, 6)
        for (const row of placeholderRows) {
            expect(Math.abs(row - realRows[0]!)).toBeLessThanOrEqual(queueRowTolerance)
        }
    } finally {
        await reads.stop()
    }
})

test('a tag list paints one panel of rows while its catalogue is open', async ({ page }) => {
    test.setTimeout(120_000)
    const { projectId } = await createAuthenticatedProject(page, { timeZone: 'UTC' })
    for (const name of ['Launch', 'Notes', 'Release']) {
        const created = await page.request.post(`/api/projects/${projectId}/tags`, {
            data: { name },
        })
        expect(created.ok()).toBe(true)
    }

    const reads = await holdReads(page, '**/api/projects/*/tags*')
    try {
        await page.goto(`/dashboard/projects/${projectId}/tags`)
        const placeholder = page.locator('[data-project-tags-loading]')
        await expect(placeholder).toBeVisible()
        await expect(placeholder).toHaveAttribute('aria-busy', 'true')
        await expectOneAnnouncement(page)
        await expectLoadingLabelIsNotPainted(page)

        // One bordered panel with divided rows, the shape the real list has —
        // not a stack of separate cards.
        const panel = placeholder.locator('[data-loading-panel="true"]')
        await expect(panel).toHaveCount(1)
        await expect(panel).toHaveClass(/divide-y/)
        await expect(panel).toHaveClass(/border/)

        const placeholderRows = await rowHeights(page, '[data-loading-row]')
        expect(placeholderRows.length).toBe(3)

        reads.release()
        await expect(page.locator('main ul > li').first()).toBeVisible({ timeout: 20_000 })
        const realRows = await rowHeights(page, 'main ul > li')
        expect(realRows.length).toBeGreaterThanOrEqual(3)
        for (const row of placeholderRows) {
            expect(Math.abs(row - realRows[0]!)).toBeLessThanOrEqual(rowTolerance)
        }
    } finally {
        await reads.stop()
    }
})

test('a settings section paints its card while the settings read is open', async ({ page }) => {
    test.setTimeout(120_000)
    await createAuthenticatedProject(page, { timeZone: 'UTC' })

    const reads = await holdReads(page, '**/api/settings/email')
    try {
        await page.goto('/dashboard/settings/email')
        const placeholder = page.locator('main [data-slot="skeleton-region"]')
        await expect(placeholder.first()).toBeVisible()
        await expect(placeholder.first()).toHaveAttribute('aria-busy', 'true')
        await expectOneAnnouncement(page)
        await expectLoadingLabelIsNotPainted(page)

        const placeholderRows = await rowHeights(page, '[data-loading-row]')
        expect(placeholderRows.length).toBe(2)
        // One placeholder serves every settings card, and those cards hold rows with
        // and without a description. Each row stays inside the band a real one occupies
        // rather than matching one card exactly.
        for (const row of placeholderRows) expect(row).toBeGreaterThanOrEqual(48)
        for (const row of placeholderRows) expect(row).toBeLessThanOrEqual(72)

        const placeholderWidth = await placeholder
            .first()
            .evaluate(element => Math.round(element.getBoundingClientRect().width))

        reads.release()
        const card = page.locator('main [data-settings-card]').first()
        await expect(card).toBeVisible({ timeout: 20_000 })
        // The card sits on the page's reading column, so its width is the one the
        // placeholder reserved and the page keeps its line length.
        const realWidth = await card.evaluate(element =>
            Math.round(element.getBoundingClientRect().width)
        )
        expect(Math.abs(placeholderWidth - realWidth)).toBeLessThanOrEqual(2)
    } finally {
        await reads.stop()
    }
})

test('a placeholder does not animate when the person asked for reduced motion', async ({
    page,
}) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { projectId } = await createAuthenticatedProject(page, { timeZone: 'UTC' })
    await page.request.post(`/api/projects/${projectId}/tags`, { data: { name: 'Launch' } })

    const reads = await holdReads(page, '**/api/projects/*/tags*')
    try {
        await page.goto(`/dashboard/projects/${projectId}/tags`)
        await expect(page.locator('[data-project-tags-loading]')).toBeVisible()
        // The stylesheet collapses every duration under reduced motion; what must not
        // happen is an animation name still being attached to the bar.
        const animations = await page
            .locator('[data-project-tags-loading] [data-slot="skeleton"]')
            .evaluateAll(bars => bars.map(bar => window.getComputedStyle(bar).animationName))
        expect(animations.length).toBeGreaterThan(0)
        for (const animation of animations) expect(animation).toBe('none')
    } finally {
        await reads.stop()
    }
})
