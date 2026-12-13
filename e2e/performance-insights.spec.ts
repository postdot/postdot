import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { expect, test } from '@playwright/test'
import type { PublicationSummary } from '@postdot/client'

import { frenchTranslation, openLanguageMenu } from './locale'
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'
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
    await expect(
        page.getByRole('heading', { name: 'Latest engagement by post and channel', exact: true })
    ).toHaveCount(0)
    await expect(
        page.getByText('Available for posts published on Bluesky, DEV.to and Mastodon.', {
            exact: true,
        })
    ).toHaveCount(0)
    await expect(page.locator('[data-filter-menu="true"]')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV', exact: true })).toHaveCount(0)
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
    await page.getByRole('button', { name: 'Export CSV', exact: true }).click()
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
    await page.getByRole('button', { name: 'Export CSV', exact: true }).click()
    await expect.poll(() => laterPages).toBe(2)
    await page.getByRole('button', { name: 'Cancel export', exact: true }).click()
    releasePage()
    await expect(page.getByRole('button', { name: 'Export CSV', exact: true })).toBeEnabled()
    mode = 'partial'
    await page.getByRole('button', { name: 'Export CSV', exact: true }).click()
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
        page.getByRole('button', { name: frenchTranslation('performance_export_csv'), exact: true })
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
    await expect(page.getByText('Not collected', { exact: true })).toHaveCount(0)
    releaseReads()
    await expect(page.locator('[data-performance-publication]')).toHaveCount(4)
    await expect(page.getByRole('heading', { name: 'Shared release', exact: true })).toHaveCount(1)
    const first = page
        .locator('[data-performance-publication]')
        .filter({ has: page.getByRole('link', { name: 'Bluesky primary', exact: true }) })
    await expect(first.getByText('0', { exact: true })).toBeVisible()
    await expect(page.getByText('Not collected', { exact: true })).toHaveCount(1)
    expect(requested.map(ids => ids.length).sort()).toEqual([1, 1, 2])
    const mastodon = page
        .locator('[data-performance-publication]')
        .filter({ has: page.getByRole('link', { name: 'Mastodon', exact: true }) })
    await expect(mastodon.getByText('0', { exact: true })).toBeVisible()
    await expect(mastodon).toContainText('Favourites')
    await expect(mastodon).toContainText('Boosts')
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
    failReads = true
    await page.reload()
    await expect(
        page.getByText(frenchTranslation('performance_read_failed'), { exact: true })
    ).toHaveCount(4)
    await expect(
        page.getByText(frenchTranslation('performance_not_collected'), { exact: true })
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
    await expect(page.getByRole('button', { name: 'Export CSV', exact: true })).toHaveCount(1)
    await page.getByRole('tab', { name: 'Engagement', exact: true }).click()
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
