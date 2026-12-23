import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { frenchTranslation, openLanguageMenu, switchTheme } from './locale'
import { expectNoAccessibilityViolations } from './support/accessibility'
import { renderCatalogMessage } from './support/catalog'
import { captureEvidenceScreenshot } from './support/evidence'
import { createAuthenticatedProject } from './support/session'

// What the Studio says when a publication cannot be read as published: an ambiguous write is
// resolved without retrying the provider, and failed or uncertain results stay legible across
// the queue and the overview.

test('keeps failed and ambiguous publications legible across queue and overview', async ({
    page,
}) => {
    test.setTimeout(30_000)

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
    const scheduledAt = currentMonthNoon()
    const failedTitle = `E2E-124 failed ${suffix}`
    const ambiguousTitle = `E2E-124 ambiguous ${suffix}`
    const publications = [
        publicationFixture({
            channelName: 'Failed destination',
            errorMessage: 'The provider rejected this publication',
            id: `e2e-124-failed-${suffix}`,
            postTitle: failedTitle,
            projectId,
            scheduledAt,
            state: 'failed',
        }),
        publicationFixture({
            channelName: 'Review destination',
            errorMessage: 'The provider outcome is unknown',
            id: `e2e-124-ambiguous-${suffix}`,
            postTitle: ambiguousTitle,
            projectId,
            scheduledAt,
            state: 'ambiguous',
        }),
    ]
    let showUnsupportedPerformance = false
    await createTestChannel(page, projectId, `E2E-124 outcome channel ${suffix}`)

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

            // Only the status is kept: reading the discarded body could race a navigation that
            // disposes the response.
            const response = await route.fetch()
            await route.fulfill({
                status: response.status(),
                contentType: 'application/json',
                body: JSON.stringify({
                    publications: showUnsupportedPerformance
                        ? [
                              {
                                  ...publications[0],
                                  id: `e2e-124-published-${suffix}`,
                                  publishedAt: scheduledAt,
                                  state: 'published',
                              },
                          ]
                        : publications,
                    nextCursor: null,
                    summary: showUnsupportedPerformance
                        ? {
                              total: 1,
                              manual: 1,
                              automatic: 0,
                              scheduled: 0,
                              posts: {
                                  total: 1,
                                  active: 1,
                                  manual: 1,
                                  automatic: 0,
                                  scheduled: 0,
                                  draft: 0,
                                  published: 1,
                                  cancelled: 0,
                              },
                          }
                        : {
                              total: 2,
                              manual: 0,
                              automatic: 2,
                              scheduled: 2,
                              posts: {
                                  total: 2,
                                  active: 2,
                                  manual: 0,
                                  automatic: 2,
                                  scheduled: 2,
                                  draft: 0,
                                  published: 0,
                                  cancelled: 0,
                              },
                          },
                }),
            })
        }
    )

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await expect(page.getByRole('heading', { name: 'Queue', exact: true })).toBeVisible()

    // UX-774: the state is the dot on the channel mark, named in its accessible label.
    const failedCard = page
        .locator('[data-publication-selection-card="true"]')
        .filter({ hasText: failedTitle })
    const ambiguousCard = page
        .locator('[data-publication-selection-card="true"]')
        .filter({ hasText: ambiguousTitle })
    await expect(failedCard.locator('[data-queue-channel-state="failed"]')).toHaveAttribute(
        'aria-label',
        /Failed/
    )
    await expect(ambiguousCard.locator('[data-queue-channel-state="ambiguous"]')).toHaveAttribute(
        'aria-label',
        /Needs attention/
    )
    await expect(
        ambiguousCard.getByRole('button', { name: 'Check status', exact: true })
    ).toBeVisible()

    await page.getByRole('tab', { name: 'Needs attention 2', exact: true }).click()
    await expect(page.getByRole('link').filter({ hasText: failedTitle })).toBeVisible()
    await expect(page.getByRole('link').filter({ hasText: ambiguousTitle })).toBeVisible()

    for (const viewport of [
        { height: 720, width: 1280 },
        { height: 900, width: 768 },
        { height: 844, width: 390 },
    ]) {
        await page.setViewportSize(viewport)
        await expect(page.getByRole('link').filter({ hasText: failedTitle })).toBeVisible()
        await expect(page.getByRole('link').filter({ hasText: ambiguousTitle })).toBeVisible()
    }

    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(failedCard.locator('[data-queue-channel-state="failed"]')).toHaveAttribute(
        'aria-label',
        new RegExp(frenchTranslation('publication_state_failed'))
    )
    await expect(ambiguousCard.locator('[data-queue-channel-state="ambiguous"]')).toHaveAttribute(
        'aria-label',
        new RegExp(frenchTranslation('publication_state_needs_review'))
    )

    // Tall enough for a month cell to draw both posts of the day instead of one and a count.
    await page.setViewportSize({ width: 1280, height: 1080 })
    await page.getByRole('link', { name: 'Vue d’ensemble', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/overview$/)
    await expect(page.getByRole('heading', { name: 'Vue d’ensemble', exact: true })).toBeVisible()
    const overviewCalendar = page.locator('[data-calendar="reui"]')
    await expect(overviewCalendar).toBeVisible()
    await expect(
        overviewCalendar.getByRole('button', { name: new RegExp(failedTitle) })
    ).toBeVisible()
    await expect(
        overviewCalendar.getByRole('button', { name: new RegExp(ambiguousTitle) })
    ).toBeVisible()

    showUnsupportedPerformance = true
    await page.goto(`/dashboard/projects/${projectId}/report`)
    await expect(page.getByRole('heading', { name: 'Performances', exact: true })).toBeVisible()
    await expect(
        page.getByText(frenchTranslation('performance_empty_title'), { exact: true })
    ).toBeVisible()
    await expect(page.locator('[data-performance-publication]')).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(
        page.getByText(frenchTranslation('performance_empty_title'), { exact: true })
    ).toBeVisible()
})

test('reviews mixed operational work across responsive locale and theme combinations', async ({
    page,
}, testInfo) => {
    test.setTimeout(180_000)
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    const channels = [] as { id: string; name: string }[]
    for (const [name, profile] of [
        ['Editorial team — community announcements and customer updates', 'manual-message'],
        ['LinkedIn — product and partnership announcements', 'linkedin'],
    ]) {
        const response = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name, profile },
        })
        expect(response.status()).toBe(201)
        channels.push((await response.json()).channel)
    }
    const postResponse = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            title: 'Autumn release — a shared announcement across destinations',
            sourceContent: {
                body: {
                    text: 'A clearer publishing workflow for our community. Discover the autumn release and the improvements prepared with our editorial team.',
                    format: 'plain_text',
                },
                media: [],
            },
            publications: channels.map(channel => ({
                channelId: channel.id,
                deliveryMode: 'manual',
            })),
        },
    })
    expect(postResponse.status()).toBe(201)
    const basePublications = (await postResponse.json()).publications as { id: string }[]
    const editors = new Map<string, Record<string, unknown>>()
    for (const publication of basePublications) {
        const response = await page.request.get(
            `/api/projects/${projectId}/publications/${publication.id}/editor`
        )
        expect(response.ok()).toBe(true)
        const editor = (await response.json()).editor as Record<string, unknown>
        editors.set((editor.channel as { id: string }).id, editor)
    }
    const scheduledAt = currentMonthNoon()
    const scenarios = [
        {
            state: 'scheduled',
            channel: 0,
            scheduledAt: Date.now() - 60_000,
            title: 'Publish the community announcement manually',
        },
        {
            state: 'failed',
            channel: 1,
            scheduledAt,
            title: 'Partner announcement — delivery was rejected',
        },
        {
            state: 'ambiguous',
            channel: 1,
            scheduledAt,
            title: 'Autumn release — verify the publication before retrying',
        },
        {
            state: 'scheduled',
            channel: 1,
            scheduledAt: scheduledAt + 3_600_000,
            title: 'Product update — discover the improvements prepared with the editorial team and our community',
        },
        {
            state: 'draft',
            channel: 0,
            scheduledAt: null,
            title: 'Workshop invitation — continue preparing the shared announcement',
        },
        {
            state: 'published',
            channel: 0,
            scheduledAt,
            title: 'September highlights — the announcement is now published',
        },
        {
            state: 'cancelled',
            channel: 1,
            scheduledAt,
            title: 'Previous campaign — cancelled after the editorial review',
        },
    ]
    const publications = scenarios.map((scenario, index) => ({
        ...publicationFixture({
            channelName: channels[scenario.channel]!.name,
            errorMessage:
                scenario.state === 'failed'
                    ? 'The destination rejected the publication. Review the account connection before retrying.'
                    : '',
            id: `review-${index}`,
            postTitle: scenario.title,
            projectId,
            scheduledAt,
            state: 'failed',
        }),
        state: scenario.state,
        channelId: channels[scenario.channel]!.id,
        deliveryMode: scenario.channel === 0 ? 'manual' : 'automatic',
        scheduledAt: scenario.scheduledAt,
        publishedAt: scenario.state === 'published' ? scheduledAt : null,
    }))
    await page.route(
        new RegExp(`/api/projects/${projectId}/publications(?:\\?.*)?$`),
        async route => {
            const state = new URL(route.request().url()).searchParams.get('state')
            await route.fulfill({
                json: {
                    publications: state
                        ? publications.filter(item => item.state === state)
                        : publications,
                    nextCursor: null,
                    summary: {
                        total: 7,
                        manual: 3,
                        automatic: 4,
                        scheduled: 2,
                        draft: 1,
                        published: publications.filter(item => item.state === 'published').length,
                        cancelled: publications.filter(item => item.state === 'cancelled').length,
                        posts: {
                            total: 7,
                            active: publications.filter(item => item.state !== 'cancelled').length,
                            manual: 3,
                            automatic: 4,
                            scheduled: 2,
                            draft: 1,
                            published: publications.filter(item => item.state === 'published')
                                .length,
                            cancelled: publications.filter(item => item.state === 'cancelled')
                                .length,
                        },
                    },
                },
            })
        }
    )
    await page.route(`**/api/projects/${projectId}/publications/due`, async route => {
        await route.fulfill({ json: { publications: [publications[0]] } })
    })
    await page.route(`**/api/projects/${projectId}/publications/review-*/tags`, async route => {
        await route.fulfill({ json: { tags: [] } })
    })
    await page.route(`**/api/projects/${projectId}/publications/review-*/editor`, async route => {
        const id = new URL(route.request().url()).pathname.split('/').at(-2)
        const index = publications.findIndex(item => item.id === id)
        if (index < 0) throw new Error('Unknown review publication')
        const base = editors.get(channels[scenarios[index]!.channel]!.id)!
        const publication = base.publication as Record<string, unknown>
        const post = base.post as Record<string, unknown>
        await route.fulfill({
            json: {
                editor: {
                    ...base,
                    publication: { ...publication, ...publications[index] },
                    post: {
                        ...post,
                        id: publications[index]!.postId,
                        title: scenarios[index]!.title,
                    },
                },
            },
        })
    })

    // The post editor reads each review post before its channels (SPEC-013).
    await page.route(`**/api/projects/${projectId}/posts/review-*`, async route => {
        const postId = new URL(route.request().url()).pathname.split('/').at(-1)
        const index = publications.findIndex(item => item.postId === postId)
        if (index < 0) throw new Error('Unknown review post')
        const base = editors.get(channels[scenarios[index]!.channel]!.id)!
        const post = base.post as Record<string, unknown>
        await route.fulfill({
            json: { post: { ...post, id: postId, title: scenarios[index]!.title } },
        })
    })

    const matrix = [
        { locale: 'en', theme: 'dark', width: 1280 },
        { locale: 'en', theme: 'light', width: 820 },
        { locale: 'en', theme: 'light', width: 390 },
        { locale: 'fr', theme: 'light', width: 1280 },
        { locale: 'fr', theme: 'dark', width: 820 },
        { locale: 'fr', theme: 'dark', width: 390 },
    ] as const
    for (const variant of matrix) {
        const copy = variant.locale === 'fr' ? fr : en
        // Column alignment is a per-channel table property.
        // Cancelled publications live in the Cancelled tab, not in the active queue.
        await page.goto(`/dashboard/projects/${projectId}/queue?view=channels`)
        await expect(page.locator('[data-publication-selection-card]')).toHaveCount(6)
        if (variant.locale === 'fr' && (await page.locator('html').getAttribute('lang')) !== 'fr') {
            await openLanguageMenu(page)
            await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
            await expect(page.getByRole('menu')).toHaveCount(0)
        }
        if (
            await page
                .locator('html')
                .getAttribute('class')
                .then(value => !value?.split(' ').includes(variant.theme))
        ) {
            await switchTheme(page, variant.theme)
        }
        await page.setViewportSize({ width: variant.width, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await expect(page.locator('html')).toHaveAttribute('lang', variant.locale)
        const cards = page.locator('[data-publication-selection-card]')
        await expect(cards).toHaveCount(6)
        await expect(cards.filter({ hasText: scenarios[0]!.title })).toHaveCount(1)
        await expect(cards.locator('[data-publication-action="record-published"]')).toHaveCount(1)
        await expect(cards.locator('[data-publication-action="retry"]')).toHaveCount(1)
        await expect(cards.locator('[data-publication-action="review-outcome"]')).toHaveCount(1)
        await expectNoAccessibilityViolations(page)
        const attention = page.getByRole('tab', {
            name: renderCatalogMessage(copy.queue_filter_aria, variant.locale, {
                label: copy.queue_attention,
                count: 3,
            }),
            exact: true,
        })
        await attention.focus()
        await page.keyboard.press('Enter')
        await expect(cards).toHaveCount(3)
        await page.reload()
        await expect(cards).toHaveCount(3)
        await captureEvidenceScreenshot(
            page,
            testInfo,
            `queue-${variant.locale}-${variant.theme}-${variant.width}.png`
        )
        for (const [index, action] of [
            [0, 'record-published'],
            [1, 'retry'],
        ] as const) {
            await page.goto(`/dashboard/projects/${projectId}/publications/review-${index}`)
            await expect(page.locator(`[data-publication-action="${action}"]`)).toBeVisible()
            await expect(page.locator('[data-publication-draft-preview]')).toBeVisible()
            const back = page.getByRole('link', { name: copy.editor_back_to_queue, exact: true })
            await back.focus()
            await page.keyboard.press('Enter')
            await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/queue`))
        }
        await page.goto(`/dashboard/projects/${projectId}/overview`)
        await expect(page.locator('[data-calendar-view]')).toBeVisible()
        if (variant.width === 390)
            await expect(page.locator('[data-calendar-view="agenda"]')).toBeVisible()
        await expectNoAccessibilityViolations(page)
        await captureEvidenceScreenshot(
            page,
            testInfo,
            `overview-${variant.locale}-${variant.theme}-${variant.width}.png`
        )
    }
    await page.unrouteAll({ behavior: 'wait' })
})

function publicationFixture(input: {
    readonly channelName: string
    readonly errorMessage: string
    readonly id: string
    readonly postTitle: string
    readonly projectId: string
    readonly scheduledAt: number
    readonly state: 'ambiguous' | 'failed'
}) {
    return {
        channelId: `${input.id}-channel`,
        channelName: input.channelName,
        createdAt: input.scheduledAt - 60_000,
        createdByActorId: 'e2e-124-actor',
        deliveryMode: 'automatic' as const,
        draftDiffersFromTarget: false,
        draftReviewState: 'compatible' as const,
        draftRevision: 1,
        errorMessage: input.errorMessage,
        externalId: null,
        externalUrl: null,
        id: input.id,
        lastAssessedProfileVersionId: 'e2e-124-profile',
        postId: `${input.id}-post`,
        postTitle: input.postTitle,
        profileAssessmentIssues: [],
        publishedAt: null,
        publishedByActorId: null,
        projectId: input.projectId,
        reviewState: 'compatible' as const,
        scheduledAt: input.scheduledAt,
        scheduledByActorId: 'e2e-124-actor',
        state: input.state,
        stateChangedByActorId: 'e2e-124-actor',
        // Every publication summary carries its tags, as the API returns them.
        tagIds: [] as string[],
        targetRevisionId: `${input.id}-target`,
    }
}

async function createTestChannel(page: Page, projectId: string, name: string): Promise<void> {
    const response = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name, profile: 'manual-message' },
    })
    expect(response.status()).toBe(201)
}

function currentMonthNoon() {
    const now = new Date()
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), Math.min(now.getUTCDate(), 28), 12)
}

test('keeps draft content truthful in destination-specific preview compositions', async ({
    page,
}, testInfo) => {
    test.setTimeout(90_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    const profiles = ['x', 'bluesky', 'mastodon', 'devto', 'discord']
    for (const profileId of profiles) {
        const response = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name: `Destination ${profileId}`, profile: profileId },
        })
        expect(response.status()).toBe(201)
    }
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    const body = 'A thoughtful update for our community.'
    await page
        .getByRole('textbox', { name: en.publication_new_source_content, exact: true })
        .fill(body)
    for (const profileId of profiles) {
        const name = `Destination ${profileId}`
        const selected = page.getByRole('button', { name, exact: true })
        if ((await selected.count()) === 0) {
            await page
                .getByRole('button', {
                    name: renderCatalogMessage(en.publication_new_add_channel_named, 'en', {
                        channel: name,
                    }),
                    exact: true,
                })
                .click()
        }
        await selected.click()
        const preview = page.locator(`[data-preview-platform="${profileId}"]`)
        // ADR-103 §8: the preview speaks as the channel itself.
        await expect(preview).toContainText(name)
        await expect(preview.locator('[data-publication-preview-content]')).toHaveText(body)
        if (profileId === 'devto') {
            await page
                .getByLabel(en.builder_title_required, { exact: true })
                .fill('A community update')
            await expect(preview.getByRole('heading', { name: 'A community update' })).toBeVisible()
        }
        await expect(preview.getByRole('button')).toHaveCount(0)
        for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await expectNoAccessibilityViolations(page)
            await captureEvidenceScreenshot(preview, testInfo, `preview-${profileId}-${width}.png`)
        }
        // The first channel alone has no shared tab: its text is the post's own.
        if (profileId !== profiles[0])
            await page
                .getByRole('button', { name: en.publication_new_common_tab, exact: true })
                .click()
        await expect(
            page.getByRole('textbox', { name: en.publication_new_source_content, exact: true })
        ).toHaveText(body, { useInnerText: true })
    }
    await page
        .getByRole('textbox', { name: en.publication_new_source_content, exact: true })
        .fill(
            '## Update\n\n__Underlined__ **Bold** __*Both*__ ~~Outdated~~\nNext line\n\n- First\n- Second\n\n```\n__literal__\n```'
        )
    await page.getByRole('button', { name: 'Destination discord', exact: true }).click()
    const messagePreview = page.locator('[data-preview-platform="discord"]')
    await expect(messagePreview).toContainText('Underlined')
    await expect(messagePreview).toContainText('Bold')
    await expect(messagePreview).toContainText('Both')
    await expect(messagePreview).toContainText('Outdated')
    await expect(messagePreview).toContainText('__literal__')
    for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await captureEvidenceScreenshot(
            messagePreview,
            testInfo,
            `preview-discord-rich-${width}.png`
        )
    }
    await switchTheme(page, 'light')
    await captureEvidenceScreenshot(messagePreview, testInfo, 'preview-discord-rich-light-390.png')
    await page.getByRole('button', { name: en.publication_new_common_tab, exact: true }).click()
    const source = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    const nativeBody =
        'Normal text\n-# **Small detail**\nNormal again\n\n>>> __Quoted text__\nnext line\n\nFinal paragraph'
    await source.fill(nativeBody)
    await page.getByRole('button', { name: 'Destination discord', exact: true }).click()
    await expect(messagePreview).toContainText('Final paragraph')
    await expect(messagePreview).toContainText('Small detail')
    await expect(messagePreview).toContainText('Quoted text')
    for (const theme of ['light', 'dark'] as const) {
        if (!(await page.locator('html').getAttribute('class'))?.split(' ').includes(theme)) {
            await switchTheme(page, theme)
        }
        for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await captureEvidenceScreenshot(
                messagePreview,
                testInfo,
                `preview-discord-native-${theme}-${width}.png`
            )
        }
    }
    await page.getByRole('button', { name: en.publication_new_common_tab, exact: true }).click()
    await expect(source).toHaveText(nativeBody, { useInnerText: true })
    await source.fill('Before ||**Secret**|| and ||Second|| after `||literal||`')
    await page.getByRole('button', { name: 'Destination discord', exact: true }).click()
    const spoilers = messagePreview.locator('[data-discord-spoiler]')
    await expect(spoilers).toHaveCount(2)
    await expect(spoilers.first()).toHaveAttribute('aria-expanded', 'false')
    await expect(spoilers.first().locator('span')).toBeHidden()
    await spoilers.first().focus()
    await spoilers.first().press('Enter')
    await expect(spoilers.first()).toHaveAttribute('aria-expanded', 'true')
    await expect(spoilers.first().locator('strong')).toBeVisible()
    await expect(spoilers.nth(1)).toHaveAttribute('aria-expanded', 'false')
    await spoilers.first().press('Space')
    await expect(spoilers.first()).toHaveAttribute('aria-expanded', 'false')
    await expect(spoilers.first().locator('span')).toBeHidden()
    await spoilers.nth(1).click()
    await expect(spoilers.nth(1)).toHaveAttribute('aria-expanded', 'true')
    await expect(spoilers.nth(1).getByText('Second', { exact: true })).toBeVisible()
    await expect(spoilers.nth(1)).toHaveAccessibleName(`Second ${en.publication_spoiler_hide}`)
    await expectNoAccessibilityViolations(page)
    await captureEvidenceScreenshot(messagePreview, testInfo, 'preview-discord-spoilers-390.png')
    await page.getByRole('button', { name: en.publication_new_common_tab, exact: true }).click()
    await expect(source).toHaveText('Before ||**Secret**|| and ||Second|| after `||literal||`')
    await source.fill('Before ||**Secret**|| and ||Second|| after `||literal||` updated')
    await page.getByRole('button', { name: 'Destination discord', exact: true }).click()
    await expect(spoilers.nth(1)).toHaveAttribute('aria-expanded', 'false')

    const mosaicBody = 'Mosaic order check'
    await page.getByRole('button', { name: en.publication_new_common_tab, exact: true }).click()
    await source.fill(mosaicBody)
    await page.getByRole('button', { name: 'Destination bluesky', exact: true }).click()
    const mosaic = page.locator('[data-preview-platform="bluesky"]')
    const mosaicGrid = mosaic.locator('[data-publication-preview-media]')
    let releaseFirst!: () => void
    const released = new Promise<void>(resolve => {
        releaseFirst = resolve
    })
    let firstReached!: () => void
    const held = new Promise<void>(resolve => {
        firstReached = resolve
    })
    let finalizations = 0
    await page.route('**/media/uploads/*/finalize', async route => {
        if (++finalizations === 1) {
            firstReached()
            await released
        }
        await route.continue()
    })
    for (const [index, color] of ['#cd5268', '#63a06b', '#488fc4'].entries()) {
        const png = await page.evaluate(
            ([fill, digit]) => {
                const canvas = document.createElement('canvas')
                canvas.width = 600
                canvas.height = 400
                const context = canvas.getContext('2d')!
                context.fillStyle = fill
                context.fillRect(0, 0, 600, 400)
                context.fillStyle = 'white'
                context.font = 'bold 120px sans-serif'
                context.fillText(digit, 240, 240)
                return canvas.toDataURL().split(',')[1]!
            },
            [color, String(index + 1)] as const
        )
        const secondFinished =
            index === 1
                ? page.waitForResponse(
                      response => response.url().endsWith('/finalize') && response.ok()
                  )
                : null
        await page.locator('input[type=file]').setInputFiles({
            name: `mosaic-${index}.png`,
            mimeType: 'image/png',
            buffer: Buffer.from(png, 'base64'),
        })
        if (index === 0) {
            await held
            continue
        }
        if (index === 1) {
            await (await secondFinished!).finished()
            releaseFirst()
        }
        await expect(mosaicGrid.locator(':scope > div img')).toHaveCount(index + 1)
        await expect
            .poll(() =>
                mosaicGrid.locator(':scope > div img').evaluateAll(images =>
                    images.every(element => {
                        const image = element as HTMLImageElement
                        return image.complete && image.naturalWidth > 0
                    })
                )
            )
            .toBe(true)
    }
    await expect(mosaicGrid.locator(':scope > div img')).toHaveCount(3)
    await page.getByRole('button', { name: en.publication_new_common_tab, exact: true }).click()
    await expect(
        page.getByRole('textbox', { name: en.publication_new_source_content, exact: true })
    ).toHaveText(mosaicBody)
    await page.getByRole('button', { name: 'Destination bluesky', exact: true }).click()
    await expect(mosaicGrid.locator(':scope > div img')).toHaveCount(3)
    for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 })
        const renderedOrder = await mosaicGrid.locator(':scope > div img').evaluateAll(images =>
            images.map(element => {
                const image = element as HTMLImageElement
                const canvas = document.createElement('canvas')
                canvas.width = 1
                canvas.height = 1
                const context = canvas.getContext('2d')!
                context.drawImage(image, 0, 0, 1, 1)
                const [red, green, blue] = context.getImageData(0, 0, 1, 1).data
                if (red! >= green! && red! >= blue!) return 'red'
                if (green! >= red! && green! >= blue!) return 'green'
                return 'blue'
            })
        )
        expect(renderedOrder).toEqual(['red', 'green', 'blue'])
        await captureEvidenceScreenshot(mosaic, testInfo, `preview-bluesky-mosaic-${width}.png`)
    }
    const previewIds = await mosaicGrid
        .locator('img')
        .evaluateAll(images =>
            images.map(image => (image as HTMLImageElement).src.split('/media/')[1]!.split('/')[0])
        )
    await expect
        .poll(async () => {
            const response = await page.request.get(
                `/api/projects/${projectId}/publication-composer-draft`
            )
            const body = await response.json()
            return body.draft?.content?.sourceMedia?.map(
                (media: { assetId: string }) => media.assetId
            )
        })
        .toEqual(previewIds)
    for (const profileId of ['x', 'mastodon']) {
        await page.getByRole('button', { name: en.publication_new_common_tab, exact: true }).click()
        await page.getByRole('button', { name: `Destination ${profileId}`, exact: true }).click()
        const preview = page.locator(`[data-preview-platform="${profileId}"]`)
        await expect(preview).toBeVisible()
    }
})

test('keeps performance refresh failures local and cached metrics truthful', async ({
    page,
}, testInfo) => {
    test.setTimeout(90_000)
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    const channels: { id: string; name: string }[] = []
    for (const profile of ['devto', 'bluesky', 'manual-message']) {
        const response = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name: `Performance ${profile}`, profile },
        })
        expect(response.ok()).toBe(true)
        channels.push((await response.json()).channel)
    }
    const now = Date.now()
    const publications = channels.map((channel, index) => ({
        ...publicationFixture({
            channelName: channel.name,
            errorMessage: '',
            id: `performance-${index}`,
            postTitle: `Provider publication ${index}`,
            projectId,
            scheduledAt: now,
            state: 'failed',
        }),
        channelId: channel.id,
        state: 'published',
        publishedAt: now,
        errorMessage: null,
    }))
    await page.route(`**/api/projects/${projectId}/publications?*`, route =>
        route.fulfill({ json: { publications, nextCursor: null } })
    )
    let availability: 'measured' | 'not_configured' | 'empty' = 'empty'
    await page.route(`**/api/projects/${projectId}/analytics/provider/*/latest?*`, route => {
        const devto = route.request().url().includes('/devto/latest?')
        return route.fulfill({
            json: {
                observations:
                    availability === 'empty'
                        ? []
                        : [
                              {
                                  id: devto ? 'devto-views' : 'bluesky-likes',
                                  projectId,
                                  provider: devto ? 'devto' : 'bluesky',
                                  subjectType: 'content',
                                  providerSubjectId: 'provider-content',
                                  providerSubjectLabel: null,
                                  providerContentRevisionId: null,
                                  postdotEntityType: 'publication',
                                  postdotEntityId: publications[devto ? 0 : 1]!.id,
                                  metricName: devto ? 'page_views' : 'likeCount',
                                  value: availability === 'measured' ? (devto ? 123 : 0) : null,
                                  unit: 'count',
                                  aggregation: 'total',
                                  reportingPeriodStart: null,
                                  reportingPeriodEnd: null,
                                  observedAt: now,
                                  fetchedAt: now,
                                  availability,
                                  freshness: 'fresh',
                                  provenance: 'isolated browser fixture',
                              },
                          ],
                nextCursor: null,
            },
        })
    })
    let collectSucceeds = false
    await page.route(`**/api/projects/${projectId}/analytics/provider/*/collect`, route =>
        route.fulfill({
            status: collectSucceeds ? 200 : 503,
            json: collectSucceeds
                ? {}
                : { error: { code: 'provider_unavailable', message: 'Collection failed' } },
        })
    )
    const visit = () => page.goto(`/dashboard/projects/${projectId}/report`)
    await visit()
    const first = page.locator('[data-performance-publication="performance-0"]')
    const second = page.locator('[data-performance-publication="performance-1"]')
    // No reading yet: the row says so once and lists no metric names or dashes.
    await expect(first.getByText(en.performance_no_reading_yet, { exact: true })).toBeVisible()
    await expect(first.getByText('-', { exact: true })).toHaveCount(0)
    await expect(page.locator('[data-performance-publication="performance-2"]')).toHaveCount(0)
    availability = 'not_configured'
    await page.reload()
    await expect(
        first.getByText(en.performance_status_not_configured, { exact: true })
    ).toBeVisible()
    await expect(first.getByText('-', { exact: true })).toHaveCount(0)
    availability = 'measured'
    await page.reload()
    await expect(first.getByText('123', { exact: true })).toBeVisible()
    await expect(second.getByText('0', { exact: true })).toBeVisible()
    // Only measures with a value are listed; the rest stay unlisted, not dashed.
    await expect(second.getByText('-', { exact: true })).toHaveCount(0)
    await first
        .getByRole('button', {
            name: `${en.performance_refresh}: Performance devto`,
            exact: true,
        })
        .click()
    await expect(first.getByRole('alert')).toHaveText(
        `${en.performance_refresh_failed} ${en.api_provider_unavailable}`
    )
    await expect(second.getByRole('alert')).toHaveCount(0)
    await expect(first.getByText('123', { exact: true })).toBeVisible()
    await second
        .getByRole('button', {
            name: `${en.performance_refresh}: Performance bluesky`,
            exact: true,
        })
        .click()
    await expect(second.getByRole('alert')).toHaveText(
        `${en.performance_refresh_failed} ${en.api_provider_unavailable}`
    )
    await expect(first.getByRole('alert')).toBeVisible()
    collectSucceeds = true
    await first
        .getByRole('button', {
            name: `${en.performance_refresh}: Performance devto`,
            exact: true,
        })
        .click()
    await expect(first.getByRole('alert')).toHaveCount(0)
    await expect(second.getByRole('alert')).toBeVisible()
    await expect(first.getByText('123', { exact: true })).toBeVisible()
    for (const theme of ['light', 'dark'] as const) {
        if (!(await page.locator('html').getAttribute('class'))?.split(' ').includes(theme)) {
            await switchTheme(page, theme)
        }
        for (const width of [1280, 820, 390]) {
            await page.setViewportSize({ width, height: 844 })
            if (width === 390) {
                const refresh = second.getByRole('button', {
                    name: `${en.performance_refresh}: Performance bluesky`,
                    exact: true,
                })
                await expect(refresh).toBeVisible()
            }
            await expectNoAccessibilityViolations(page)
            await captureEvidenceScreenshot(page, testInfo, `performance-${theme}-${width}.png`)
        }
    }
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(second.getByRole('alert')).toHaveText(
        `${fr.performance_refresh_failed} ${en.api_provider_unavailable}`
    )
})

async function createAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E-124 project ${suffix}`,
    })
    return projectId
}

test('keeps manual channel images compact without internal scrolling', async ({ page }, info) => {
    const id = await createAccountAndProject(page, randomUUID().slice(0, 8))
    await createTestChannel(page, id, 'Manual preview')
    await page.goto(`/dashboard/projects/${id}/publications/new`)
    await page.getByRole('button', { name: 'Manual preview', exact: true }).click()
    for (let index = 0; index < 4; index++) {
        const png = await page.evaluate(index => {
            const canvas = document.createElement('canvas')
            canvas.width = 600
            canvas.height = 400
            const context = canvas.getContext('2d')!
            context.fillStyle = ['#cd5268', '#488fc4', '#63a06b', '#cc983b'][index]!
            context.fillRect(0, 0, 600, 400)
            return canvas.toDataURL().split(',')[1]!
        }, index)
        await page.locator('input[type=file]').setInputFiles({
            name: `manual-${index}.png`,
            mimeType: 'image/png',
            buffer: Buffer.from(png, 'base64'),
        })
        await expect(page.locator('[data-publication-preview-media] img')).toHaveCount(index + 1)
    }
    for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 })
        const preview = page.locator('[data-composer-preview]')
        await expect(preview.locator('[data-publication-preview-media] img')).toHaveCount(4)
        await captureEvidenceScreenshot(page, info, `manual-preview-layout-${width}.png`)
    }
})
test('keeps article images compact and clear of delivery settings', async ({ page }, info) => {
    test.setTimeout(60000)
    const id = await createAccountAndProject(page, randomUUID().slice(0, 8))
    expect(
        (
            await page.request.post(`/api/projects/${id}/channels`, {
                data: { name: 'Article preview', profile: 'devto' },
            })
        ).ok()
    ).toBe(true)
    await page.goto(`/dashboard/projects/${id}/publications/new`)
    await page.getByRole('button', { name: 'Article preview', exact: true }).click()
    const description = 'A landscape at sunset'
    await page.route(`**/api/projects/${id}/media/uploads`, async route => {
        const request = route.request()
        const data = request.postDataJSON()
        await route.continue({
            postData: JSON.stringify({
                ...data,
                ...(data.originalFilename === 'article-0.png'
                    ? { defaultAccessibilityText: description }
                    : {}),
            }),
        })
    })
    for (let index = 0; index < 4; index++) {
        const png = await page.evaluate(index => {
            const canvas = document.createElement('canvas')
            canvas.width = 600
            canvas.height = 400
            const context = canvas.getContext('2d')!
            context.fillStyle = ['#cd5268', '#488fc4', '#63a06b', '#cc983b'][index]!
            context.fillRect(0, 0, 600, 400)
            context.fillStyle = 'white'
            context.font = 'bold 120px sans-serif'
            context.fillText(String(index + 1), 240, 240)
            return canvas.toDataURL().split(',')[1]!
        }, index)
        await page.locator('input[type=file]').setInputFiles({
            name: `article-${index}.png`,
            mimeType: 'image/png',
            buffer: Buffer.from(png, 'base64'),
        })
        await expect(page.locator('[data-publication-preview-media] img')).toHaveCount(index + 1)
    }
    await expect(page.locator('[data-publication-preview-media] img').first()).toHaveAttribute(
        'alt',
        description
    )
    for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await captureEvidenceScreenshot(page, info, `article-preview-layout-${width}.png`)
        await page.getByRole('button', { name: 'View article-0.png', exact: true }).click()
        const viewer = page.locator('[data-media-viewer="true"]')
        const descriptionField = viewer.getByRole('textbox', {
            name: en.media_accessibility_text,
            exact: true,
        })
        await expect(descriptionField).toHaveValue(
            width === 1280 ? description : 'First image at sunset'
        )
        await descriptionField.fill('First image at sunset')
        await descriptionField.press('ArrowRight')
        await expect(
            viewer.getByRole('heading', { name: 'article-0.png', exact: true })
        ).toBeVisible()
        await viewer.locator('[data-media-viewer-next]').click()
        await expect(
            viewer.getByRole('heading', { name: 'article-1.png', exact: true })
        ).toBeVisible()
        await expect(descriptionField).toHaveValue('')
        await viewer.locator('[data-media-viewer-previous]').click()
        await expect(descriptionField).toHaveValue('First image at sunset')
        await expect(viewer.locator('[data-media-viewer-image-stage] img')).toHaveCount(1)
        await expect(viewer.locator('[data-media-viewer-image-stage] img').first()).toHaveAttribute(
            'alt',
            'First image at sunset'
        )
        await captureEvidenceScreenshot(page, info, `article-description-editor-${width}.png`)
        await viewer.locator('[data-media-viewer-close]').click()
        await expect(viewer).toHaveCount(0)
        await expect(page.locator('[data-publication-preview-media] img').first()).toHaveAttribute(
            'alt',
            'First image at sunset'
        )
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.getByLabel(en.builder_title_required, { exact: true }).fill('Media adaptation')
    const created = page.waitForResponse(
        response => response.url().endsWith('/posts') && response.request().method() === 'POST'
    )
    await page.getByRole('button', { name: en.publication_new_create_draft, exact: true }).click()
    const result = (await (await created).json()) as {
        post: { id: string }
        publications: { id: string }[]
    }
    const publicationId = result.publications[0]!.id
    await expect(page).toHaveURL(new RegExp(`/posts/${result.post.id}$`))
    await page
        .locator(`a[data-publication-edit-link][href$="/publications/${publicationId}"]`)
        .click()
    await expect(page).toHaveURL(new RegExp(`/publications/${publicationId}$`))
    const endpoint = `/api/projects/${id}/publications/${publicationId}`
    const editorResponse = await page.request.get(`${endpoint}/editor`)
    const { editor } = (await editorResponse.json()) as {
        editor: {
            post: { sourceContent: Record<string, unknown> & { media: { assetId: string }[] } }
            draft: {
                revision: number
                content: Record<string, unknown> & { media: { assetId: string }[] }
            }
        }
    }
    const adaptedDescription = 'The destination image description'
    const adapted = await page.request.patch(`${endpoint}/draft`, {
        data: {
            expectedRevision: editor.draft.revision,
            sourceContent: {
                ...editor.post.sourceContent,
                media: [editor.post.sourceContent.media[0]],
            },
            targetContent: {
                ...editor.draft.content,
                media: [
                    {
                        assetId: editor.draft.content.media[1]!.assetId,
                        accessibilityText: adaptedDescription,
                    },
                ],
            },
        },
    })
    expect(adapted.ok()).toBe(true)
    const targetAssetId = editor.draft.content.media[1]!.assetId
    await page.route(new RegExp(`/api/projects/${id}/media(?:\\?.*)?$`), async route => {
        const response = await route.fetch()
        const payload = (await response.json()) as { media: { asset: { id: string } }[] }
        await route.fulfill({
            response,
            json: {
                ...payload,
                media: payload.media.filter(asset => asset.asset.id !== targetAssetId),
            },
        })
    })
    const loadedTarget = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === `/api/projects/${id}/media/${targetAssetId}`
    )
    await page.reload()
    expect((await loadedTarget).ok()).toBe(true)
    await expect(page.locator('[data-publication-preview-media] img')).toHaveCount(1)
    await expect(page.locator('[data-publication-preview-media] img')).toHaveAttribute(
        'alt',
        adaptedDescription
    )
    const adaptedEditor = (await adapted.json()) as {
        editor: { draft: { revision: number; content: Record<string, unknown> } }
    }
    expect(
        (
            await page.request.patch(`${endpoint}/draft`, {
                data: {
                    expectedRevision: adaptedEditor.editor.draft.revision,
                    targetContent: { ...adaptedEditor.editor.draft.content, media: [] },
                },
            })
        ).ok()
    ).toBe(true)
    await page.reload()
    await expect(page.locator('[data-publication-preview-media] img')).toHaveCount(0)
})

// Folded from web-124-ambiguous-recovery.spec.ts.

test('resolves an ambiguous publication without retrying the provider', async ({ page }) => {
    test.setTimeout(45_000)

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createRecoveryAccountAndProject(page, suffix)
    const channelName = `E2E-124 recovery channel ${suffix}`

    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    const addChannelButton = page.getByRole('button', { name: 'Add channel', exact: true })
    await expect(addChannelButton).toBeEnabled()
    await addChannelButton.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('radio', { name: 'Other (publish by hand)', exact: true }).click()
    await page.getByLabel('Channel name').fill(channelName)
    // Exercise optional manual content configuration before creation.
    await page.getByRole('button', { name: 'Content rules', exact: true }).click()
    await page.getByRole('button', { name: 'Create channel', exact: true }).click()
    await expect(page.getByRole('paragraph').filter({ hasText: channelName }).first()).toBeVisible()

    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await page.getByLabel('Content', { exact: true }).fill('E2E recovery content')
    const scheduleButton = page.locator('button[name="publication-action"][value="schedule"]')
    await Promise.all([
        page.waitForResponse(
            response =>
                response.url().endsWith(`/api/projects/${projectId}/posts`) &&
                response.request().method() === 'POST' &&
                response.ok()
        ),
        scheduleButton.click(),
    ])
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/posts/[^/]+$`))

    await page.getByRole('link', { name: 'Queue', exact: true }).click()
    const publicationLink = page.locator('a[data-publication-edit-link="true"]').first()
    await expect(publicationLink).toBeVisible()
    const publicationHref = await publicationLink.getAttribute('href')
    if (publicationHref === null) throw new Error('Expected a publication editor link')
    const publicationId = publicationHref.split('/').at(-1)
    if (publicationId === undefined || publicationId.length === 0) {
        throw new Error(`Expected a publication id in ${publicationHref}`)
    }

    let resolvedPublication: Record<string, unknown> | undefined
    let editorResponse: { editor: Record<string, unknown> } | undefined
    await page.route(
        // The page names its account when it reads again: the address then carries a query.
        url => url.pathname === `/api/projects/${projectId}/publications/${publicationId}/editor`,
        async route => {
            if (route.request().method() !== 'GET') {
                await route.continue()
                return
            }

            const response = await route.fetch()
            const body = (await response.json()) as { editor: Record<string, unknown> }
            const publication = body.editor.publication as Record<string, unknown>
            editorResponse = body
            const responsePublication = resolvedPublication ?? {
                ...publication,
                errorMessage: 'The provider response was lost',
                state: 'ambiguous',
            }
            if (responsePublication.state === 'published') publishedRereads++
            await route.fulfill({
                status: response.status(),
                contentType: 'application/json',
                body: JSON.stringify({
                    editor: {
                        ...body.editor,
                        publication: responsePublication,
                    },
                }),
            })
        }
    )

    let reconcileCalls = 0
    let publishedRereads = 0
    await page.route(
        `**/api/projects/${projectId}/publications/${publicationId}/reconcile`,
        async route => {
            const requestBody = route.request().postDataJSON() as {
                readonly errorMessage?: string
                readonly externalUrl?: string
                readonly resolution: string
            }
            reconcileCalls += 1
            if (reconcileCalls === 1) {
                expect(requestBody).toMatchObject({ resolution: 'failed' })
                await route.fulfill({
                    status: 503,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        error: { code: 'request_failed', message: 'Temporary test failure' },
                    }),
                })
                return
            }

            expect(requestBody).toEqual({
                externalId: 'provider-publication-124',
                externalUrl: 'https://example.test/postdot/recovery',
                resolution: 'published',
            })
            const publication = editorResponse?.editor.publication
            if (publication === undefined) throw new Error('Editor fixture was not loaded')
            resolvedPublication = {
                ...publication,
                errorMessage: null,
                externalId: 'provider-publication-124',
                externalUrl: requestBody.externalUrl,
                publishedAt: Date.now(),
                state: 'published',
            }
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    publication: resolvedPublication,
                }),
            })
        }
    )

    try {
        await publicationLink.click()
        await expect(page.getByRole('alert')).toContainText(/published/i)
        await expect(
            page.getByRole('button', { name: 'Mark as published', exact: true })
        ).toBeVisible()
        await expect(
            page.getByRole('button', { name: 'Mark as failed', exact: true })
        ).toBeVisible()

        await page.getByRole('button', { name: 'Mark as failed', exact: true }).click()
        // A declared outage reads in the catalog and invites a retry, without blaming the
        // connection and without splicing the server's sentence or its code into the line
        // (QA2A-15).
        const outage = page.getByRole('alert')
        await expect(outage).toContainText(en.api_error_unavailable)
        await expect(outage).not.toContainText('Temporary test failure')
        await expect(outage).not.toContainText('request_failed')
        await expect(
            page.getByRole('button', { name: 'Mark as published', exact: true })
        ).toBeVisible()

        // Fill through a retrying poll: on a cold production page the
        // inputs render before their handlers attach, and a single fill
        // can land in the DOM without ever reaching component state.
        const externalIdInput = page.getByLabel('Provider publication ID')
        await expect
            .poll(async () => {
                await externalIdInput.fill('provider-publication-124')
                return externalIdInput.inputValue()
            })
            .toBe('provider-publication-124')
        const publishedUrlInput = page.getByLabel('Link to the published post (optional)')
        await expect
            .poll(async () => {
                await publishedUrlInput.fill('https://example.test/postdot/recovery')
                return publishedUrlInput.inputValue()
            })
            .toBe('https://example.test/postdot/recovery')
        await page.getByRole('button', { name: 'Mark as published', exact: true }).click()
        // Bounded by the test budget, not the 5 s default: under load the
        // reconcile response, editor reread and render take longer.
        await expect.poll(() => publishedRereads, { timeout: 20_000 }).toBeGreaterThan(0)
        await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 20_000 })
        expect(reconcileCalls).toBe(2)
    } finally {
        // Let in-flight route.fetch/fulfill handlers settle before context disposal.
        await page.unrouteAll({ behavior: 'wait' })
    }
})

async function createRecoveryAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E-124 recovery project ${suffix}`,
        navigateToOverview: true,
    })
    return projectId
}
