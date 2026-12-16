import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { expect, test, type Page } from '@playwright/test'
import type { PublicationSummary } from '@postdot/client'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { frenchTranslation, openLanguageMenu } from './locale'
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'

// Export CSV lives in the section overflow menu, next to the filters it follows.
async function openPerformanceMenu(page: Page) {
    await page.getByRole('button', { name: en.performance_more_actions, exact: true }).click()
}

async function clickExportCsv(page: Page) {
    await openPerformanceMenu(page)
    await page.getByRole('menuitem', { name: 'Export CSV', exact: true }).click()
}

// What a person learns about how their work performed: stored results exported as one file
// with cancellation and incomplete reads handled, loaded destinations grouped by source and
// distinguished from reads that failed, publication cohorts filtered by the tags they carry
// now, and the provider account overview that explains a missing metrics permission.

test('exports all filtered stored results and handles cancellation or incomplete reads without partial downloads', async ({
    page,
}, info) => {
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'CSV operator',
                    email: `csv-${randomUUID()}@postdot.local`,
                    password: 'csv-fixture-password',
                },
            })
        ).ok()
    ).toBe(true)
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'CSV report', timeZone: 'UTC' } })
    ).json()
    await page.goto(`/dashboard/projects/${project.id}/performance`)
    await expect(page.getByRole('status').filter({ hasText: 'No engagement yet' })).toBeVisible()
    // The platforms that report engagement are named once, in the state that needs the answer
    // (audit R3); the section heading says what the numbers are instead (audit R1).
    await expect(
        page.getByText(en.performance_never_published_description, { exact: true })
    ).toHaveCount(1)
    await expect(
        page.getByRole('heading', { name: 'Latest engagement by post and channel', exact: true })
    ).toHaveCount(0)
    await expect(
        page.getByText('Available for posts published on Bluesky, DEV.to and Mastodon.', {
            exact: true,
        })
    ).toHaveCount(0)
    await expect(page.locator('[data-filter-menu="true"]')).toHaveCount(0)
    await expect(
        page.getByRole('button', { name: en.performance_more_actions, exact: true })
    ).toHaveCount(0)
    await expect(page.getByText('This project has no tags yet.', { exact: true })).toHaveCount(0)
    const base = `/api/projects/${project.id}`
    const { channel } = await (
        await page.request.post(`${base}/channels`, {
            data: { name: 'Mastodon results', profile: 'mastodon' },
        })
    ).json()
    const { tag } = await (
        await page.request.post(`${base}/tags`, { data: { name: 'Release' } })
    ).json()
    const summaries: PublicationSummary[] = []
    for (const title of ['=Report, "first"', 'Second page result']) {
        const made = await page.request.post(`${base}/posts`, {
            data: {
                title,
                sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            },
        })
        expect(made.status()).toBe(201)
    }
    const { publications } = await (await page.request.get(`${base}/publications?limit=100`)).json()
    const first = publications.find((item: { postTitle: string }) => item.postTitle.startsWith('='))
    const second = publications.find((item: { postTitle: string }) =>
        item.postTitle.startsWith('Second')
    )
    for (const publication of [first, second])
        summaries.push({
            ...publication,
            state: 'published',
            publishedAt: 1_800_000_000_000,
            externalId: publication.id,
            externalUrl: `https://social.example/@owner/${publication.id}`,
            tagIds: [tag.id],
        })
    // Leave the unfiltered live report before installing assertions for the filtered report.
    // Publication events may still invalidate the old page after the fixture writes finish.
    await page.goto('/dashboard?projectId=none')
    let mode: 'normal' | 'held' | 'partial' = 'normal'
    let releasePage = () => {}
    let heldPage = Promise.resolve()
    let laterPages = 0
    let collections = 0
    let downloads = 0
    page.on('download', () => {
        downloads++
    })
    page.on('request', request => {
        if (request.url().includes('/analytics/provider/') && request.url().includes('/collect'))
            collections++
    })
    await page.route(`**${base}/publications?*`, async route => {
        const url = new URL(route.request().url())
        expect(url.searchParams.getAll('tagIds')).toEqual([tag.id])
        const later = url.searchParams.has('cursor')
        if (later) {
            laterPages++
            if (mode === 'held') await heldPage
        }
        await route.fulfill({
            json: {
                publications: [summaries[later ? 1 : 0]],
                nextCursor: later ? null : 'export-next-page',
            },
        })
    })
    await page.route(`**${base}/analytics/provider/mastodon/latest?*`, async route => {
        const ids = new URL(route.request().url()).searchParams.getAll('publicationIds')
        await route.fulfill({
            json: {
                contractVersion: 1,
                projectId: project.id,
                provider: 'mastodon',
                limit: 500,
                hasMore: mode === 'partial',
                observations: ids.map(id => ({
                    id: `metric-${id}`,
                    projectId: project.id,
                    provider: 'mastodon',
                    subjectType: 'content',
                    providerSubjectId: id,
                    providerSubjectLabel: null,
                    providerContentRevisionId: null,
                    postdotEntityId: id,
                    postdotEntityType: 'publication',
                    metricName: 'favourites_count',
                    availability: 'measured',
                    value: 0,
                    unit: 'count',
                    aggregation: 'cumulative',
                    freshness: 'fresh',
                    observedAt: 1_800_000_000_000,
                    fetchedAt: 1_800_000_001_000,
                    reportingPeriodStart: null,
                    reportingPeriodEnd: null,
                    provenance: 'fixture',
                })),
            },
        })
    })
    await page.goto(`/dashboard/projects/${project.id}/performance?tagIds=${tag.id}`)
    await expect(page.locator('[data-performance-publication]')).toHaveCount(1)
    const downloaded = page.waitForEvent('download')
    await clickExportCsv(page)
    const download = await downloaded
    expect(download.suggestedFilename()).toMatch(/^postdot-performance-.*\.csv$/)
    const path = await download.path()
    expect(path).not.toBeNull()
    const csv = await readFile(path!, 'utf8')
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv).toContain(`"${first.id}"`)
    expect(csv).toContain(`"${second.id}"`)
    expect(csv).toContain('"\'=Report, ""first"""')
    expect(csv).toContain('"favourites_count","0","count","cumulative","measured","fresh"')
    expect(csv).toContain('"reblogs_count","","","","not_collected"')
    expect(csv).toContain(new Date(1_800_000_001_000).toISOString())
    expect(csv.trim().split('\r\n')).toHaveLength(7)
    expect(laterPages).toBe(1)
    await expect(page.locator('[data-performance-publication]')).toHaveCount(1)
    await captureEvidenceScreenshot(page, info, 'performance-export-desktop.png', {
        fullPage: true,
    })
    mode = 'held'
    heldPage = new Promise<void>(resolve => {
        releasePage = resolve
    })
    await clickExportCsv(page)
    await expect.poll(() => laterPages).toBe(2)
    await openPerformanceMenu(page)
    await page.getByRole('menuitem', { name: 'Cancel export', exact: true }).click()
    releasePage()
    await openPerformanceMenu(page)
    await expect(page.getByRole('menuitem', { name: 'Export CSV', exact: true })).toBeEnabled()
    mode = 'partial'
    await page.getByRole('menuitem', { name: 'Export CSV', exact: true }).click()
    await expect(
        page.getByRole('alert').filter({ hasText: 'The CSV could not be exported.' })
    ).toBeVisible()
    expect(downloads).toBe(1)
    expect(collections).toBe(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(
        page.getByRole('button', {
            name: frenchTranslation('performance_more_actions'),
            exact: true,
        })
    ).toBeVisible()
    expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
    await captureEvidenceScreenshot(page, info, 'performance-export-mobile-fr.png', {
        fullPage: true,
    })
})
test('groups loaded destinations by source and distinguishes zero, missing, and failed reads', async ({
    page,
}, testInfo) => {
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Performance operator',
            email: `performance-${randomUUID()}@postdot.local`,
            password: 'performance-fixture-password',
        },
    })
    expect(signup.status()).toBe(200)
    const createdProject = await page.request.post('/api/projects', {
        data: { name: 'Release results', timeZone: 'UTC' },
    })
    const { project } = await createdProject.json()
    const channelIds: string[] = []
    for (const [name, profile] of [
        ['Bluesky primary', 'bluesky'],
        ['Bluesky secondary', 'bluesky'],
        ['Article', 'devto'],
        ['Mastodon', 'mastodon'],
    ]) {
        const response = await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name, profile },
        })
        expect(response.status()).toBe(201)
        channelIds.push((await response.json()).channel.id)
    }
    const postResponse = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title: 'Shared release',
            sourceContent: {
                headline: 'Release news',
                body: { format: 'plain_text', text: 'One source for multiple destinations.' },
                media: [],
            },
            publications: channelIds.map(channelId => ({ channelId, deliveryMode: 'automatic' })),
        },
    })
    expect(postResponse.status()).toBe(201)
    const { publications } = await postResponse.json()
    // Only the read fixture is published; no worker or provider publication occurs.
    await page.route(`**/api/projects/${project.id}/publications?*`, async route => {
        await fulfillEditedJson(route, body => {
            body.publications = body.publications.map((publication: Record<string, unknown>) => ({
                ...publication,
                state: 'published',
                publishedAt: 1_800_000_000_000,
            }))
        })
    })
    let releaseReads = () => {}
    const held = new Promise<void>(resolve => {
        releaseReads = resolve
    })
    let failReads = false
    let mastodonRefreshed = false
    const requested: string[][] = []
    await page.route(`**/api/projects/${project.id}/analytics/provider/*/latest?*`, async route => {
        await held
        if (failReads)
            return route.fulfill({
                status: 503,
                json: { error: { code: 'unavailable', message: 'Unavailable' } },
            })
        const url = new URL(route.request().url())
        const ids = url.searchParams.getAll('publicationIds')
        requested.push(ids)
        const provider = url.pathname.includes('/bluesky/')
            ? 'bluesky'
            : url.pathname.includes('/mastodon/')
              ? 'mastodon'
              : 'devto'
        const id = publications.find(
            (publication: { channelId: string }) =>
                publication.channelId ===
                channelIds[provider === 'bluesky' ? 0 : provider === 'mastodon' ? 3 : 2]
        ).id
        await route.fulfill({
            json: {
                contractVersion: 1,
                projectId: project.id,
                provider,
                limit: 500,
                hasMore: false,
                observations: [
                    {
                        id: 'observation-' + id,
                        postdotEntityId: id,
                        postdotEntityType: 'publication',
                        metricName:
                            provider === 'bluesky'
                                ? 'likeCount'
                                : provider === 'mastodon'
                                  ? 'favourites_count'
                                  : 'page_views',
                        availability: 'measured',
                        value:
                            provider === 'bluesky'
                                ? 0
                                : provider === 'mastodon'
                                  ? mastodonRefreshed
                                      ? 8
                                      : 0
                                  : 120,
                        fetchedAt: 1_800_000_000_000,
                    },
                ],
            },
        })
    })
    let collectCalls = 0
    await page.route(
        `**/api/projects/${project.id}/analytics/provider/mastodon/collect`,
        async route => {
            collectCalls++
            const publication = publications.find(
                (item: { channelId: string }) => item.channelId === channelIds[3]
            )
            expect(route.request().method()).toBe('POST')
            expect(route.request().postDataJSON()).toEqual({
                channelId: channelIds[3],
                publicationId: publication.id,
            })
            mastodonRefreshed = true
            await route.fulfill({
                json: {
                    contractVersion: 1,
                    projectId: project.id,
                    provider: 'mastodon',
                    fetchedAt: 1_800_000_000_001,
                    inserted: 3,
                    duplicates: 0,
                    observations: [],
                },
            })
        }
    )
    await page.goto(`/dashboard/projects/${project.id}/performance`)
    await expect(page.locator('[data-performance-post]')).toHaveCount(1)
    await expect(page.getByText(en.performance_no_reading_yet, { exact: true })).toHaveCount(0)
    releaseReads()
    await expect(page.locator('[data-performance-publication]')).toHaveCount(4)
    await expect(page.getByRole('heading', { name: 'Shared release', exact: true })).toHaveCount(1)
    // Loaded results state what they are in their heading; they do not repeat the platform list
    // that the empty state owns (audit R1, R3).
    await expect(
        page.getByText(en.performance_never_published_description, { exact: true })
    ).toHaveCount(0)
    const first = page
        .locator('[data-performance-publication]')
        .filter({ has: page.getByRole('link', { name: 'Bluesky primary', exact: true }) })
    await expect(first.getByText('0', { exact: true })).toBeVisible()
    // The secondary Bluesky destination was never read: its row says so itself
    // and lists no metric names, while measured rows list only their values.
    const secondary = page
        .locator('[data-performance-publication]')
        .filter({ has: page.getByRole('link', { name: 'Bluesky secondary', exact: true }) })
    await expect(secondary.getByText(en.performance_no_reading_yet, { exact: true })).toBeVisible()
    await expect(secondary).not.toContainText('Likes')
    await expect(page.getByText(en.performance_no_reading_yet, { exact: true })).toHaveCount(1)
    expect(requested.map(ids => ids.length).sort()).toEqual([1, 1, 2])
    const mastodon = page
        .locator('[data-performance-publication]')
        .filter({ has: page.getByRole('link', { name: 'Mastodon', exact: true }) })
    // A real zero is a value: Favourites shows its 0, and a measure with no
    // reading (Boosts) is absent from the row rather than dashed.
    await expect(mastodon.getByText('0', { exact: true })).toBeVisible()
    await expect(mastodon).toContainText('Favourites')
    await expect(mastodon).not.toContainText('Boosts')
    await mastodon.getByRole('button', { name: 'Refresh: Mastodon', exact: true }).click()
    await expect(mastodon.getByText('8', { exact: true })).toBeVisible()
    expect(collectCalls).toBe(1)
    await captureEvidenceScreenshot(page, testInfo, 'grouped-performance-en.png', {
        animations: 'disabled',
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(
        page.getByText(frenchTranslation('performance_grouped_description'), { exact: true })
    ).toBeVisible()
    const dimensions = await page
        .locator('[data-dashboard-scroll]')
        .evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth }))
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client)
    await captureEvidenceScreenshot(page, testInfo, 'grouped-performance-fr.png', {
        animations: 'disabled',
    })
    // Failed reads still say so, and never masquerade as missing readings.
    failReads = true
    await page.reload()
    await expect(
        page.getByText(frenchTranslation('performance_read_failed'), { exact: true })
    ).toHaveCount(4)
    await expect(
        page.getByText(frenchTranslation('performance_no_reading_yet'), { exact: true })
    ).toHaveCount(0)
})
test('filters real publication cohorts by current tags and retains selection across reload', async ({
    page,
}, info) => {
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Tag performance operator',
            email: `tag-performance-${randomUUID()}@postdot.local`,
            password: 'tag-performance-fixture-password',
        },
    })
    expect(signup.status()).toBe(200)
    const { project } = await (
        await page.request.post('/api/projects', {
            data: { name: 'Current tag results', timeZone: 'UTC' },
        })
    ).json()
    const base = `/api/projects/${project.id}`
    const { channel } = await (
        await page.request.post(`${base}/channels`, {
            data: { name: 'Mastodon report', profile: 'mastodon' },
        })
    ).json()
    const tags = []
    for (const name of ['Release', 'Docs', 'Legacy']) {
        const response = await page.request.post(`${base}/tags`, { data: { name } })
        expect(response.status()).toBe(201)
        tags.push((await response.json()).tag)
    }
    const publications: string[] = []
    for (const [index, title] of ['Release with docs', 'Release only', 'Legacy work'].entries()) {
        const made = await page.request.post(`${base}/posts`, {
            data: {
                title,
                sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            },
        })
        expect(made.status()).toBe(201)
        const id = (await made.json()).publications[0].id
        publications.push(id)
        const path = `${base}/publications/${id}`
        const editor = (await (await page.request.get(`${path}/editor`)).json()).editor
        expect(
            (
                await page.request.post(`${path}/draft/promote`, {
                    data: {
                        expectedRevision: editor.draft.revision,
                        scheduledAt: Date.now() + 1_000,
                    },
                })
            ).status()
        ).toBe(200)
        // Manual completion is available only once the scheduled publication is due.
        await expect
            .poll(async () => {
                const response = await page.request.get(`${base}/publications/due`)
                expect(response.status()).toBe(200)
                const { publications: due } = await response.json()
                return due.some((publication: { id: string }) => publication.id === id)
            })
            .toBe(true)
        expect(
            (
                await page.request.post(`${path}/publish`, {
                    data: {
                        externalId: String(1000 + index),
                        externalUrl: `https://social.example/@owner/${1000 + index}`,
                    },
                })
            ).status()
        ).toBe(200)
        expect(
            (
                await page.request.put(`${path}/tags`, {
                    data: {
                        tagIds:
                            index === 0 ? [tags[0].id, tags[1].id] : [tags[index === 1 ? 0 : 2].id],
                    },
                })
            ).status()
        ).toBe(200)
    }
    expect((await page.request.post(`${base}/tags/${tags[2].id}/archive`)).ok()).toBe(true)
    let collectCalls = 0
    page.on('request', request => {
        if (request.url().includes('/analytics/provider/') && request.url().endsWith('/collect'))
            collectCalls++
    })
    await page.route(`**${base}/analytics/provider/mastodon/latest?*`, async route => {
        const ids = new URL(route.request().url()).searchParams.getAll('publicationIds')
        await route.fulfill({
            json: {
                contractVersion: 1,
                projectId: project.id,
                provider: 'mastodon',
                limit: 500,
                hasMore: false,
                observations: ids.map(id => ({
                    id: `metric-${id}`,
                    postdotEntityId: id,
                    postdotEntityType: 'publication',
                    metricName: 'favourites_count',
                    availability: 'measured',
                    value: 0,
                    fetchedAt: Date.now(),
                })),
            },
        })
    })
    await page.goto(
        `/dashboard/projects/${project.id}/channels?publisher=invalid_callback&publisher_channel=${channel.id}`
    )
    await page.getByRole('link', { name: 'Go to channel', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`#publisher-connection-${channel.id}$`))
    await expect(page.locator(`#publisher-connection-${channel.id}`)).toBeVisible()
    const path = `/dashboard/projects/${project.id}/performance`
    await page.goto(path)
    const rows = page.locator('[data-performance-publication]')
    const trigger = page.locator('[data-filter-menu="true"]')
    const activeFilters = page.locator('[data-active-filters="true"]')
    await expect(rows).toHaveCount(3)
    await expect(activeFilters).toHaveCount(0)
    await trigger.click()
    const archivedOption = page.getByRole('menuitemcheckbox', { name: /Legacy.*Archived/ })
    await expect(archivedOption).toBeVisible()
    await page.getByRole('menuitemcheckbox', { name: 'Release', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(rows).toHaveCount(2)
    await expect(page).toHaveURL(new RegExp(tags[0].id))
    await expect(activeFilters).toContainText('Release')
    await trigger.click()
    await page.getByRole('menuitemcheckbox', { name: 'Docs', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(rows).toHaveCount(1)
    await expect(page.locator(`[data-performance-publication="${publications[0]}"]`)).toBeVisible()
    await page.reload()
    await expect(rows).toHaveCount(1)
    await expect(trigger).toContainText('2')
    await expect(activeFilters).toContainText('Release')
    await expect(activeFilters).toContainText('Docs')
    // Current attribution deliberately moves an already published item when its tags change.
    expect(
        (
            await page.request.put(`${base}/publications/${publications[0]}/tags`, {
                data: { tagIds: [tags[0].id] },
            })
        ).status()
    ).toBe(200)
    await expect(rows).toHaveCount(0)
    await page.getByRole('button', { name: 'Clear tags', exact: true }).click()
    await expect(rows).toHaveCount(3)
    await expect(activeFilters).toHaveCount(0)
    await trigger.click()
    await archivedOption.click()
    await page.keyboard.press('Escape')
    await expect(rows).toHaveCount(1)
    await expect(activeFilters).toContainText('Legacy')
    await expect(activeFilters).not.toContainText('Archived')
    await expect(page.locator(`[data-performance-publication="${publications[2]}"]`)).toBeVisible()
    await captureEvidenceScreenshot(page, info, 'performance-tags-desktop-en.png', {
        fullPage: true,
        animations: 'disabled',
    })
    await page.getByRole('tab', { name: 'Publishing', exact: true }).click()
    await expect(trigger).toHaveCount(0)
    // The export ships the saved engagement readings the tags narrow, so its menu sits with
    // them and leaves with the engagement tab instead of staying in the page header, where
    // it never said what it read (audit R1).
    const exportCsv = page.getByRole('button', { name: en.performance_more_actions, exact: true })
    await expect(exportCsv).toHaveCount(0)
    await page.getByRole('tab', { name: 'Engagement', exact: true }).click()
    await expect(exportCsv).toHaveCount(1)
    await expect(rows).toHaveCount(1)
    await page.setViewportSize({ width: 390, height: 844 })
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(
        page.getByText(frenchTranslation('performance_grouped_description'), { exact: true })
    ).toBeVisible()
    await expect(rows).toHaveCount(1)
    await captureEvidenceScreenshot(page, info, 'performance-tags-mobile-fr.png', {
        fullPage: true,
        animations: 'disabled',
    })
    expect(collectCalls).toBe(0)
})

// Folded from performance-providers.spec.ts.
// What each platform lets Postdot read, and what it says when metrics are gated behind an
// application setting or a missing permission.

test('shows Mastodon account overview and calm reconnect guidance for Meta channels without insights permission', async ({
    page,
}) => {
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Wave 1 operator',
            email: `wave1-perf-${randomUUID()}@postdot.local`,
            password: 'wave1-fixture-password',
        },
    })
    expect(signup.status()).toBe(200)
    const createdProject = await page.request.post('/api/projects', {
        data: { name: 'Wave 1 analytics', timeZone: 'UTC' },
    })
    expect(createdProject.status()).toBe(201)
    const { project } = await createdProject.json()

    const mastodonChannelRes = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Mastodon Main', profile: 'mastodon' },
    })
    expect(mastodonChannelRes.status()).toBe(201)
    const mastodonChannel = (await mastodonChannelRes.json()).channel

    const facebookChannelRes = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Facebook Page', profile: 'facebook' },
    })
    expect(facebookChannelRes.status()).toBe(201)
    const facebookChannel = (await facebookChannelRes.json()).channel

    const instagramChannelRes = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Instagram Brand', profile: 'instagram' },
    })
    expect(instagramChannelRes.status()).toBe(201)
    const instagramChannel = (await instagramChannelRes.json()).channel

    // Stub publisher connections: Facebook lacks read_insights, Instagram has instagram_manage_insights.
    await page.route(`**/api/projects/${project.id}/publishers`, async route => {
        await route.fulfill({
            json: {
                connections: [
                    {
                        id: 'conn-mastodon',
                        projectId: project.id,
                        channelId: mastodonChannel.id,
                        kind: 'mastodon',
                        providerId: 'mastodon',
                        credentialId: 'cred-mastodon',
                        state: 'active',
                        scopes: ['read:accounts', 'write:statuses'],
                        externalAccountId: '42',
                        externalAccountName: 'postdot',
                        endpointUrl: 'https://social.example',
                        destination: null,
                        createdAt: 1_800_000_000_000,
                        updatedAt: 1_800_000_000_000,
                    },
                    {
                        id: 'conn-fb',
                        projectId: project.id,
                        channelId: facebookChannel.id,
                        kind: 'facebook',
                        providerId: 'facebook',
                        credentialId: 'cred-fb',
                        state: 'active',
                        scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
                        externalAccountId: '123456',
                        externalAccountName: 'Facebook Page',
                        endpointUrl: null,
                        destination: { type: 'channel', id: '123456', name: 'Facebook Page' },
                        createdAt: 1_800_000_000_000,
                        updatedAt: 1_800_000_000_000,
                    },
                    {
                        id: 'conn-ig',
                        projectId: project.id,
                        channelId: instagramChannel.id,
                        kind: 'instagram',
                        providerId: 'instagram',
                        credentialId: 'cred-ig',
                        state: 'active',
                        scopes: [
                            'instagram_basic',
                            'instagram_content_publish',
                            'instagram_manage_insights',
                        ],
                        externalAccountId: '17841400001',
                        externalAccountName: 'instagram_brand',
                        endpointUrl: null,
                        destination: {
                            type: 'account',
                            id: '17841400001',
                            name: 'instagram_brand',
                        },
                        createdAt: 1_800_000_000_000,
                        updatedAt: 1_800_000_000_000,
                    },
                ],
            },
        })
    })

    await page.route(`**/api/projects/${project.id}/analytics/provider/mastodon?*`, async route => {
        await route.fulfill({
            json: {
                contractVersion: 1,
                projectId: project.id,
                provider: 'mastodon',
                limit: 30,
                hasMore: false,
                observations: [
                    {
                        id: 'obs-mastodon-followers',
                        projectId: project.id,
                        provider: 'mastodon',
                        subjectType: 'account',
                        providerSubjectId: '42',
                        providerSubjectLabel: 'postdot',
                        providerContentRevisionId: null,
                        postdotEntityType: 'channel',
                        postdotEntityId: mastodonChannel.id,
                        metricName: 'followers_count',
                        value: 312,
                        unit: 'count',
                        aggregation: 'cumulative_snapshot',
                        reportingPeriodStart: null,
                        reportingPeriodEnd: null,
                        observedAt: null,
                        fetchedAt: 1_800_000_000_000,
                        availability: 'measured',
                        freshness: 'unknown',
                        provenance: 'mastodon.api.account.counts',
                    },
                ],
            },
        })
    })

    await page.route(`**/api/projects/${project.id}/analytics/provider/facebook?*`, async route => {
        await route.fulfill({
            json: {
                contractVersion: 1,
                projectId: project.id,
                provider: 'facebook',
                limit: 30,
                hasMore: false,
                observations: [],
            },
        })
    })

    await page.route(
        `**/api/projects/${project.id}/analytics/provider/instagram?*`,
        async route => {
            await route.fulfill({
                json: {
                    contractVersion: 1,
                    projectId: project.id,
                    provider: 'instagram',
                    limit: 30,
                    hasMore: false,
                    observations: [
                        {
                            id: 'obs-ig-views',
                            projectId: project.id,
                            provider: 'instagram',
                            subjectType: 'account',
                            providerSubjectId: '17841400001',
                            providerSubjectLabel: 'instagram_brand',
                            providerContentRevisionId: null,
                            postdotEntityType: 'channel',
                            postdotEntityId: instagramChannel.id,
                            metricName: 'views',
                            value: 1950,
                            unit: 'count',
                            aggregation: 'daily_snapshot',
                            reportingPeriodStart: null,
                            reportingPeriodEnd: null,
                            observedAt: null,
                            fetchedAt: 1_800_000_000_000,
                            availability: 'measured',
                            freshness: 'unknown',
                            provenance: 'instagram.graph.v26.0.account.insights',
                        },
                    ],
                },
            })
        }
    )

    await page.goto(`/dashboard/projects/${project.id}/performance`)

    await expect(page.getByRole('heading', { name: 'Account overview' })).toBeVisible()

    const mastodonRow = page.locator(`[data-performance-account="${mastodonChannel.id}"]`)
    await expect(mastodonRow).toContainText('Mastodon Main')
    await expect(mastodonRow).toContainText('312')

    const facebookRow = page.locator(`[data-performance-account="${facebookChannel.id}"]`)
    await expect(facebookRow).toContainText('Facebook Page')
    await expect(facebookRow).toContainText('Reconnect this channel to see insights.')
    await expect(facebookRow.getByRole('link', { name: 'Reconnect' })).toBeVisible()
    await expect(facebookRow.getByRole('alert')).toHaveCount(0)

    const instagramRow = page.locator(`[data-performance-account="${instagramChannel.id}"]`)
    await expect(instagramRow).toContainText('Instagram Brand')
    await expect(instagramRow).toContainText('1,950')
})

test('explains the X and LinkedIn application settings that gate account metrics', async ({
    page,
}) => {
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Wave 2 operator',
            email: `wave2-perf-${randomUUID()}@postdot.local`,
            password: 'wave2-fixture-password',
        },
    })
    expect(signup.status()).toBe(200)
    const createdProject = await page.request.post('/api/projects', {
        data: { name: 'Wave 2 analytics', timeZone: 'UTC' },
    })
    expect(createdProject.status()).toBe(201)
    const { project } = await createdProject.json()
    const channels: Record<'x' | 'linkedin', { id: string }> = {
        x: (
            await (
                await page.request.post(`/api/projects/${project.id}/channels`, {
                    data: { name: 'X Main', profile: 'x' },
                })
            ).json()
        ).channel,
        linkedin: (
            await (
                await page.request.post(`/api/projects/${project.id}/channels`, {
                    data: { name: 'LinkedIn Page', profile: 'linkedin' },
                })
            ).json()
        ).channel,
    }

    await page.route(`**/api/projects/${project.id}/publishers`, route =>
        route.fulfill({
            json: {
                connections: (['x', 'linkedin'] as const).map(provider => ({
                    id: `conn-${provider}`,
                    projectId: project.id,
                    channelId: channels[provider].id,
                    kind: provider,
                    providerId: provider,
                    credentialId: `cred-${provider}`,
                    state: 'active',
                    scopes: provider === 'x' ? ['tweet.read', 'users.read'] : ['openid'],
                    externalAccountId: '42',
                    externalAccountName: `${provider} account`,
                    endpointUrl: null,
                    destination:
                        provider === 'linkedin'
                            ? { type: 'organization', id: '17', name: 'LinkedIn Page' }
                            : null,
                    createdAt: 1_800_000_000_000,
                    updatedAt: 1_800_000_000_000,
                })),
            },
        })
    )
    for (const provider of ['x', 'linkedin'] as const) {
        await page.route(`**/api/projects/${project.id}/analytics/provider/${provider}?*`, route =>
            route.fulfill({
                json: {
                    contractVersion: 1,
                    projectId: project.id,
                    provider,
                    limit: 30,
                    hasMore: false,
                    observations: [
                        {
                            id: `obs-${provider}`,
                            projectId: project.id,
                            provider,
                            subjectType: 'account',
                            providerSubjectId: '42',
                            providerSubjectLabel: null,
                            providerContentRevisionId: null,
                            postdotEntityType: 'channel',
                            postdotEntityId: channels[provider].id,
                            metricName: provider === 'x' ? 'followers_count' : 'followersCount',
                            value: null,
                            unit: 'count',
                            aggregation: 'daily_snapshot',
                            reportingPeriodStart: null,
                            reportingPeriodEnd: null,
                            observedAt: null,
                            fetchedAt: 1_800_000_000_000,
                            availability: 'disabled',
                            freshness: 'unknown',
                            provenance: `${provider}_api`,
                        },
                    ],
                },
            })
        )
    }

    await page.goto(`/dashboard/projects/${project.id}/performance`)
    await expect(page.getByRole('heading', { name: en.performance_accounts_title })).toBeVisible()
    await expect(page.locator(`[data-performance-account="${channels.x.id}"]`)).toContainText(
        en.performance_x_metered_reads_required
    )
    await expect(
        page.locator(`[data-performance-account="${channels.linkedin.id}"]`)
    ).toContainText(en.performance_linkedin_approval_required)
})
