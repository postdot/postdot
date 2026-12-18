import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'
import { authenticateAsAdmin } from './support/session'

// What a report says after people published: manual outcomes, periods and destinations that
// survive a failed reload, and each provider's saved engagement read on demand with gaps,
// changes and cursor pagination.

// The dates are read in the project's zone, so the viewer stays UTC: whether that zone is named
// beside them depends on the two offsets, not on the machine running the suite.
test.use({ timezoneId: 'UTC' })

async function setup(page: Page) {
    await page.addInitScript(() => {
        localStorage.setItem('PARAGLIDE_LOCALE', 'en')
        localStorage.setItem('postdot-theme', 'dark')
    })
    await authenticateAsAdmin(page)
    const { project } = await (
        await page.request.post('/api/projects', {
            data: { name: 'Delivery analytics', timeZone: 'Europe/Paris' },
        })
    ).json()
    const base = `/api/projects/${project.id}`
    const channels = await Promise.all(
        ['Manual desk', 'Other desk'].map(async name => {
            const response = await page.request.post(`${base}/channels`, { data: { name } })
            expect(response.status()).toBe(201)
            return ((await response.json()) as { channel: { id: string; name: string } }).channel
        })
    )
    return { base, project, channels }
}

async function publishManually(page: Page, base: string, channelId: string) {
    const made = await page.request.post(`${base}/posts`, {
        data: {
            title: 'Recorded delivery',
            sourceContent: {
                body: { text: 'Delivered manually', format: 'plain_text' },
                media: [],
            },
            publications: [{ channelId, deliveryMode: 'manual' }],
        },
    })
    expect(made.status()).toBe(201)
    const publicationId = (await made.json()).publications[0].id
    const path = `${base}/publications/${publicationId}`
    const editor = (await (await page.request.get(`${path}/editor`)).json()).editor
    expect(
        (
            await page.request.post(`${path}/draft/promote`, {
                data: { expectedRevision: editor.draft.revision, scheduledAt: Date.now() + 1000 },
            })
        ).status()
    ).toBe(200)
    await expect
        .poll(async () =>
            (await (await page.request.get(`${base}/publications/due`)).json()).publications.some(
                (publication: { id: string }) => publication.id === publicationId
            )
        )
        .toBe(true)
    expect(
        (
            await page.request.post(`${path}/publish`, {
                data: { externalUrl: 'https://example.com/delivery' },
            })
        ).status()
    ).toBe(200)
}

test('reports real manual outcomes, filters periods and destinations, and preserves the saved report after a failed reload', async ({
    page,
}, info) => {
    const { base, project, channels } = await setup(page)
    for (const channel of channels) await publishManually(page, base, channel.id)
    let collectCalls = 0
    page.on('request', request => {
        if (request.url().includes('/collect')) collectCalls++
    })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.clock.install()
    await page.goto(`/dashboard/projects/${project.id}/performance`)
    await page.getByRole('tab', { name: 'Publishing', exact: true }).click()
    const dashboard = page.locator('[data-delivery-dashboard]')
    await expect(dashboard).toBeVisible()
    await expect(dashboard.locator('[data-delivery-counter="published"]')).toHaveText('2')
    await expect(dashboard.locator('[data-delivery-counter="failed"]')).toHaveCount(0)
    await expect(dashboard.locator('[data-delivery-counter="ambiguous"]')).toHaveCount(0)
    await expect(dashboard.locator('[data-delivery-counter="retries"]')).toHaveCount(0)
    await expect(dashboard.getByText('+2 vs previous period', { exact: true })).toBeVisible()
    await expect(dashboard.locator('[data-delivery-destinations]')).toContainText('Manual desk')
    await dashboard.locator('[data-delivery-day]').last().focus()
    await page.keyboard.press('Home')
    await expect(dashboard.locator('[data-delivery-day]').first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(dashboard.locator('[data-delivery-day]').last()).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    await dashboard.locator('[data-delivery-period="true"]').click()
    await page.getByRole('menuitemradio', { name: 'Last 7 days', exact: true }).click()
    await expect(page).toHaveURL(/days=7/)
    await expect(dashboard.locator('[data-delivery-counter="published"]')).toHaveText('2')
    await dashboard.locator('[data-filter-menu="true"]').click()
    await page.getByRole('menuitemradio', { name: 'Manual desk', exact: true }).click()
    await expect(dashboard.locator('[data-delivery-counter="published"]')).toHaveText('1')
    await expect(page).toHaveURL(new RegExp(`deliveryChannel=${channels[0]!.id}`))
    await page.reload()
    await page.getByRole('tab', { name: 'Publishing', exact: true }).click()
    await expect(dashboard.locator('[data-delivery-counter="published"]')).toHaveText('1')
    const period = dashboard.locator('[data-delivery-period="true"]')
    await expect(period).toContainText('Last 7 days')
    // The period names the period; the dates carry the zone they are read in, once (audit R1),
    // and name it in words rather than as an IANA id.
    await expect(period).not.toContainText('Europe/Paris')
    await expect(dashboard.locator('[data-delivery-range="true"]')).toContainText('Paris time')
    await expect(dashboard.locator('[data-delivery-range="true"]')).not.toContainText(
        'Europe/Paris'
    )
    await captureEvidenceScreenshot(page, info, 'delivery-desktop.png', { fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, info, 'delivery-mobile.png', { fullPage: true })
    await dashboard.locator('[data-delivery-destinations]').scrollIntoViewIfNeeded()
    await captureEvidenceScreenshot(page, info, 'delivery-mobile-destinations.png', {
        fullPage: true,
    })
    await dashboard.locator('[data-delivery-period="true"]').click()
    await page.getByRole('menuitemradio', { name: 'Last 90 days', exact: true }).click()
    await expect(page).toHaveURL(/days=90/)
    await expect.poll(() => dashboard.locator('[data-delivery-day]').count()).toBeGreaterThan(80)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await dashboard.locator('[data-delivery-day]').last().scrollIntoViewIfNeeded()
    await captureEvidenceScreenshot(page, info, 'delivery-mobile-90-days.png', { fullPage: true })
    await page.route(`**${base}/analytics?*`, route =>
        route.fulfill({
            status: 503,
            json: { error: { code: 'unavailable', message: 'Unavailable' } },
        })
    )
    await page.clock.fastForward(31_000)
    await expect(dashboard.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
    await expect(dashboard.locator('[data-delivery-counter="published"]')).toHaveText('1')
    expect(collectCalls).toBe(0)
})

test('shows an empty delivery period and keeps comparison failures separate from a successful report', async ({
    page,
}) => {
    const { base, project } = await setup(page)
    await page.route(`**${base}/analytics?*`, async route => {
        if (new URL(route.request().url()).searchParams.has('from'))
            return route.fulfill({
                status: 503,
                json: { error: { code: 'unavailable', message: 'Unavailable' } },
            })
        return route.continue()
    })
    await page.goto(`/dashboard/projects/${project.id}/performance?days=30`)
    await page.getByRole('tab', { name: 'Publishing', exact: true }).click()
    const dashboard = page.locator('[data-delivery-dashboard]')
    await expect(
        dashboard.getByText('Nothing was published in this period', { exact: true })
    ).toBeVisible()
    const period = dashboard.locator('[data-delivery-period="true"]')
    await expect(period).toBeVisible()
    await expect(period).toContainText('Last 30 days')
    await period.click()
    await page.getByRole('menuitemradio', { name: 'Last 7 days', exact: true }).click()
    await expect(page).toHaveURL(/days=7/)
    await expect(period).toContainText('Last 7 days')
    await expect(
        dashboard.getByText('Nothing was published in this period', { exact: true })
    ).toBeVisible()
    await expect(dashboard.locator('[data-filter-menu="true"]')).toHaveCount(0)
    await expect(dashboard.locator('[data-delivery-counters]')).toHaveCount(0)
    await expect(dashboard.getByText('Comparison unavailable', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV', exact: true })).toHaveCount(0)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('warns about incomplete history and suppresses misleading period changes', async ({
    page,
}) => {
    // Incompleteness is reported once something was published; an empty
    // project only learns when results will appear (DESIGN.md pattern 4).
    const { base, project, channels } = await setup(page)
    await publishManually(page, base, channels[0]!.id)
    await page.route(`**${base}/analytics?*`, async route => {
        await fulfillEditedJson(route, report => {
            // Spread over the real answer: a read that raced another one can carry a
            // body without this section, and the fake must stay the shape it edits.
            report.coverage = { ...report.coverage, skippedFactCount: 1 }
        })
    })
    await page.goto(`/dashboard/projects/${project.id}/performance`)
    await page.getByRole('tab', { name: 'Publishing', exact: true }).click()
    const dashboard = page.locator('[data-delivery-dashboard]')
    await expect(
        dashboard.getByText(
            'Some recorded events could not be interpreted. Totals may be incomplete, and comparisons are unavailable.',
            { exact: true }
        )
    ).toBeVisible()
    await expect(dashboard.getByText('Comparison unavailable', { exact: true })).toHaveCount(0)
    // Later analytics reads may still be in the handler when the test ends.
    await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('keeps publishing filters available when a channel has no results', async ({ page }) => {
    const { base, project, channels } = await setup(page)
    await publishManually(page, base, channels[0]!.id)
    await page.goto(
        `/dashboard/projects/${project.id}/performance?deliveryChannel=${channels[1]!.id}`
    )
    await page.getByRole('tab', { name: 'Publishing', exact: true }).click()
    const dashboard = page.locator('[data-delivery-dashboard]')
    await expect(
        dashboard.getByText('Nothing was published in this period', { exact: true })
    ).toBeVisible()
    await expect(dashboard.locator('[data-delivery-period="true"]')).toBeVisible()
    await expect(dashboard.locator('[data-filter-menu="true"]')).toBeVisible()
    await expect(dashboard.locator('[data-delivery-counters]')).toHaveCount(0)
})

test('hides destination filter for a single channel, adapts non-zero counters, and omits empty daily panels', async ({
    page,
}) => {
    await page.addInitScript(() => {
        localStorage.setItem('PARAGLIDE_LOCALE', 'en')
        localStorage.setItem('postdot-theme', 'dark')
    })
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Single channel operator',
                    email: `single-channel-${randomUUID()}@postdot.local`,
                    password: 'delivery-analytics-password',
                },
            })
        ).status()
    ).toBe(200)
    const { project } = await (
        await page.request.post('/api/projects', {
            data: { name: 'Single channel delivery', timeZone: 'UTC' },
        })
    ).json()
    const base = `/api/projects/${project.id}`
    const channelResponse = await page.request.post(`${base}/channels`, {
        data: { name: 'Solo desk' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = await channelResponse.json()
    await publishManually(page, base, channel.id)

    await page.route(`**${base}/analytics?*`, async route => {
        if (new URL(route.request().url()).searchParams.has('from')) return route.continue()
        await fulfillEditedJson(route, report => {
            report.historical = {
                ...report.historical,
                publications: { ...report.historical?.publications, published: 0, failed: 2 },
                retries: { ...report.historical?.retries, scheduled: 1 },
                buckets: [],
            }
        })
    })

    await page.goto(`/dashboard/projects/${project.id}/performance`)
    await page.getByRole('tab', { name: 'Publishing', exact: true }).click()
    const dashboard = page.locator('[data-delivery-dashboard]')
    await expect(dashboard.locator('[data-delivery-period="true"]')).toBeVisible()
    await expect(dashboard.locator('[data-filter-menu="true"]')).toHaveCount(0)
    await expect(dashboard.locator('[data-delivery-counter="published"]')).toHaveText('0')
    await expect(dashboard.locator('[data-delivery-counter="failed"]')).toHaveText('2')
    await expect(dashboard.locator('[data-delivery-counter="retries"]')).toHaveText('1')
    await expect(dashboard.locator('[data-delivery-counter="ambiguous"]')).toHaveCount(0)
    await expect(
        dashboard.getByRole('heading', { name: 'Published per day', exact: true })
    ).toHaveCount(0)
    await expect(
        dashboard.getByText('Nothing was published in this period', { exact: true })
    ).toHaveCount(0)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
})

// Folded from engagement-history.spec.ts.

for (const [provider, metrics] of [
    ['bluesky', ['likeCount', 'replyCount', 'repostCount']],
    ['devto', ['page_views', 'reactions', 'comments']],
    ['mastodon', ['favourites_count', 'reblogs_count', 'replies_count']],
] as const) {
    test(`browses ${provider} saved history with gaps, changes and cursor pagination without collecting`, async ({
        page,
    }, info) => {
        await page.addInitScript(() => {
            localStorage.setItem('PARAGLIDE_LOCALE', 'en')
            localStorage.setItem('postdot-theme', 'dark')
        })
        expect(
            (
                await page.request.post('/api/auth/sign-up/email', {
                    data: {
                        name: 'History reader',
                        email: `history-${randomUUID()}@postdot.local`,
                        password: 'history-reader-password',
                    },
                })
            ).status()
        ).toBe(200)
        const { project } = await (
            await page.request.post('/api/projects', {
                data: { name: 'Saved history', timeZone: 'UTC' },
            })
        ).json()
        const base = `/api/projects/${project.id}`
        const { channel } = await (
            await page.request.post(`${base}/channels`, {
                data: { name: `${provider} history`, profile: provider },
            })
        ).json()
        const made = await page.request.post(`${base}/posts`, {
            data: {
                title: 'History example',
                sourceContent: {
                    headline: 'History example',
                    body: { text: 'Saved observations', format: 'plain_text' },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            },
        })
        expect(made.status()).toBe(201)
        const publicationId = (await made.json()).publications[0].id
        // Deterministic published read fixture; no external publication or collection is performed.
        await page.route(`**${base}/publications?*`, async route => {
            await fulfillEditedJson(route, body => {
                body.publications = body.publications.map((item: object) => ({
                    ...item,
                    state: 'published',
                    publishedAt: Date.UTC(2026, 10, 1),
                }))
            })
        })
        const at = Date.UTC(2026, 10, 10)
        const snapshot = (
            id: string,
            metricName: string,
            offset: number,
            value: number | null,
            revision = 'same-revision'
        ) => ({
            id,
            projectId: project.id,
            provider,
            subjectType: 'content',
            providerSubjectId: 'published-post',
            providerSubjectLabel: null,
            providerContentRevisionId: revision,
            postdotEntityType: 'publication',
            postdotEntityId: publicationId,
            metricName,
            value,
            unit: value === null ? '' : 'count',
            aggregation: value === null ? '' : 'cumulative_snapshot',
            reportingPeriodStart: null,
            reportingPeriodEnd: null,
            observedAt: null,
            fetchedAt: at + offset * 86400000,
            availability: value === null ? 'not_reported' : 'measured',
            freshness: 'unknown',
            provenance: 'fixture',
        })
        const cursor = Buffer.from(JSON.stringify([at, 'oldest'])).toString('base64url')
        let historyReads = 0
        let collections = 0
        let failHistory = false
        page.on('request', request => {
            if (request.url().includes('/collect')) collections++
        })
        await page.route(`**${base}/analytics/provider/${provider}/latest?*`, route =>
            route.fulfill({
                json: {
                    contractVersion: 1,
                    projectId: project.id,
                    provider,
                    limit: 500,
                    hasMore: false,
                    observations: [snapshot('latest', metrics[0], 3, 12)],
                },
            })
        )
        await page.route(`**${base}/analytics/provider/${provider}?*`, async route => {
            historyReads++
            const query = new URL(route.request().url()).searchParams
            expect(query.get('postdotEntityId')).toBe(publicationId)
            expect(query.get('postdotEntityType')).toBe('publication')
            expect(query.get('subjectType')).toBe('content')
            expect(query.get('limit')).toBe('100')
            if (failHistory)
                return route.fulfill({
                    status: 503,
                    json: { error: { code: 'unavailable', message: 'Unavailable' } },
                })
            const metric = query.get('metricName')!
            let observations
            let hasMore = false
            if (metric === metrics[0]) {
                if (query.has('cursor')) {
                    expect(query.get('cursor')).toBe(cursor)
                    observations = [snapshot('older', metric, -1, 0)]
                } else {
                    observations = [
                        snapshot('newest', metric, 3, 12),
                        snapshot('gap', metric, 2, null),
                        snapshot('oldest', metric, 0, 0),
                    ]
                    hasMore = true
                }
            } else if (metric === metrics[1])
                observations = [
                    snapshot('newer-count', metric, 3, 5),
                    snapshot('older-count', metric, 1, 9),
                ]
            else
                observations = [
                    snapshot('new-revision', metric, 3, 10, 'changed-revision'),
                    snapshot('old-revision', metric, 0, 4),
                ]
            await route.fulfill({
                json: {
                    contractVersion: 1,
                    projectId: project.id,
                    provider,
                    observations,
                    limit: 100,
                    hasMore,
                    nextCursor: hasMore ? cursor : null,
                },
            })
        })
        await page.setViewportSize({ width: 1440, height: 1000 })
        await page.goto(`/dashboard/projects/${project.id}/performance`)
        const publication = page.locator(`[data-performance-publication="${publicationId}"]`)
        await expect(publication).toBeVisible()
        expect(historyReads).toBe(0)
        await publication.getByRole('button', { name: 'History', exact: true }).focus()
        await page.keyboard.press('Enter')
        const history = publication.locator('[data-engagement-history]')
        await expect(history.locator('[data-history-value]')).toHaveText(['12', '-', '0'])
        await expect(history.locator('[data-history-point]')).toHaveCount(2)
        await expect(history.locator('[data-history-segment]')).toHaveCount(2)
        await expect(history.locator('[data-history-difference]')).toHaveCount(0)
        await history.getByRole('button', { name: 'Older readings', exact: true }).click()
        await expect(history.locator('[data-history-value]')).toHaveText(['0'])
        await expect(
            history.getByText(
                'One reading is saved. Another comparable reading is needed to show a change.',
                { exact: true }
            )
        ).toBeVisible()
        await history.getByRole('button', { name: 'Newer readings', exact: true }).click()
        await expect(history.locator('[data-history-value]')).toHaveText(['12', '-', '0'])
        await history.getByRole('combobox', { name: 'Engagement metric', exact: true }).click()
        await page.getByRole('option').nth(1).click()
        await expect(history.locator('[data-history-difference]')).toContainText('-4')
        await expect(history.locator('[data-history-segment]')).toHaveCount(1)
        await history.scrollIntoViewIfNeeded()
        await captureEvidenceScreenshot(page, info, `${provider}-history-desktop.png`, {
            fullPage: true,
        })
        await page.setViewportSize({ width: 390, height: 844 })
        await history.scrollIntoViewIfNeeded()
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        )
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        await captureEvidenceScreenshot(page, info, `${provider}-history-mobile.png`, {
            fullPage: true,
        })
        await history.getByRole('combobox', { name: 'Engagement metric', exact: true }).click()
        await page.getByRole('option').nth(2).click()
        await expect(
            history.getByText(
                'The post or the way it is measured changed in this period, so the trend may jump.',
                { exact: true }
            )
        ).toBeVisible()
        await expect(history.locator('[data-history-chart]')).toHaveCount(0)
        failHistory = true
        await history.getByRole('button', { name: 'Refresh', exact: true }).click()
        await expect(history.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
        await expect(history.locator('[data-history-value]')).toHaveText(['10', '4'])
        failHistory = false
        await history.getByRole('button', { name: 'Retry', exact: true }).click()
        await expect(history.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0)
        await publication.getByRole('button', { name: 'History', exact: true }).click()
        await expect(history).toHaveCount(0)
        expect(collections).toBe(0)
    })
}
