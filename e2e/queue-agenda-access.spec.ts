import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'

test.use({ timezoneId: 'UTC' })

// A long queue must stay a real list: every loaded row is mounted, so
// find-in-page reaches far rows, Tab walks rows in order, and focus
// survives scrolling away and back. (Windowed rendering broke all three:
// unmounted rows are invisible to all of them.)

test('keeps far rows findable, tabbable in order, and focused across scrolling', async ({
    page,
}) => {
    test.setTimeout(60_000)

    const suffix = randomUUID().slice(0, 8)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E queue agenda access project ${suffix}`,
    })
    const base = Date.UTC(2028, 10, 22, 9)
    const titles = Array.from({ length: 60 }, (_, index) => `Agenda far title ${index} ${suffix}`)
    const publications = titles.map((postTitle, index) =>
        publicationFixture({
            id: `e2e-queue-agenda-${index}-${suffix}`,
            postTitle,
            projectId,
            scheduledAt: base + index * 60_000,
        })
    )
    const farTitle = titles[45]!

    await page.route(
        new RegExp(`/api/projects/${projectId}/publications(?:\\?.*)?$`),
        async route => {
            if (route.request().method() !== 'GET') {
                await route.continue()
                return
            }
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    nextCursor: null,
                    publications,
                    summary: {
                        total: publications.length,
                        manual: 0,
                        automatic: publications.length,
                        scheduled: publications.length,
                        posts: {
                            total: publications.length,
                            active: publications.length,
                            manual: 0,
                            automatic: publications.length,
                            scheduled: publications.length,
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
    const toggles = page.locator('[data-publication-selection-toggle="true"]')
    await expect(toggles).toHaveCount(60)
    await expect(page.getByText(titles[0]!, { exact: true })).toBeVisible()

    // Find-in-page reaches a far row that has never been scrolled near.
    const found = await page.evaluate(
        title => (window as unknown as { find(text: string): boolean }).find(title),
        farTitle
    )
    expect(found).toBe(true)
    await expect
        .poll(() => page.evaluate(() => document.getSelection()?.toString() ?? ''))
        .toContain(farTitle)

    // Tab walks the rows in queue order.
    await toggles.first().focus()
    const tabbedTitles: string[] = []
    for (let step = 0; step < 14; step++) {
        await page.keyboard.press('Tab')
        const text = await page.evaluate(() =>
            (document.activeElement?.textContent ?? '').replace(/\s+/g, ' ').trim()
        )
        const title = titles.find(candidate => text.includes(candidate))
        if (title !== undefined && tabbedTitles.at(-1) !== title) tabbedTitles.push(title)
    }
    expect(tabbedTitles.slice(0, 3)).toEqual(titles.slice(0, 3))

    // Focus survives scrolling away from the row and back to it.
    const farToggle = toggles.nth(30)
    await farToggle.focus()
    const farLabel = await farToggle.getAttribute('aria-label')
    expect(farLabel).not.toBeNull()
    await page.evaluate(() => {
        const container =
            document.querySelector<HTMLElement>('[data-dashboard-scroll]') ??
            document.scrollingElement
        if (container instanceof HTMLElement) container.scrollTop = 0
    })
    await expect
        .poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label')))
        .toBe(farLabel)
    await farToggle.scrollIntoViewIfNeeded()
    await expect
        .poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label')))
        .toBe(farLabel)
})

function publicationFixture(input: {
    readonly id: string
    readonly postTitle: string
    readonly projectId: string
    readonly scheduledAt: number
}) {
    return {
        channelId: `${input.id}-channel`,
        channelName: 'E2E agenda destination',
        createdAt: input.scheduledAt,
        createdByActorId: 'e2e-queue-agenda-actor',
        deliveryMode: 'automatic' as const,
        draftDiffersFromTarget: false,
        draftReviewState: 'compatible' as const,
        draftRevision: 1,
        errorMessage: null,
        externalId: null,
        externalUrl: null,
        id: input.id,
        lastAssessedProfileVersionId: 'e2e-queue-agenda-profile',
        postId: `${input.id}-post`,
        postTitle: input.postTitle,
        profileAssessmentIssues: [],
        publishedAt: null,
        publishedByActorId: null,
        projectId: input.projectId,
        reviewState: 'compatible' as const,
        scheduledAt: input.scheduledAt,
        scheduledByActorId: 'e2e-queue-agenda-actor',
        state: 'scheduled' as const,
        stateChangedByActorId: 'e2e-queue-agenda-actor',
        targetRevisionId: `${input.id}-target`,
        updatedAt: input.scheduledAt,
    }
}
