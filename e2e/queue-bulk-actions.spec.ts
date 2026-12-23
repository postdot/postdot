import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import { captureEvidencePath } from './support/evidence'
import { composerText, openAllChannels } from './support/post-editor'
import { authenticateAsAdmin, createAuthenticatedProject } from './support/session'

test.use({ timezoneId: 'UTC' })

// What Queue offers on a selection and on a whole post: reschedule or cancel the selected
// publications, and cancel one post on every channel so it settles read-only and leaves the
// active queue (UX-743).

test('reschedules and cancels selected publications from Queue', async ({ page }) => {
    test.setTimeout(30_000)

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
    let currentScheduledAt = Date.now() + 60 * 60 * 1_000
    let reschedulePayload: { publicationIds: string[]; scheduledAt: number } | null = null
    let cancelPayload: { publicationIds: string[] } | null = null
    const cancelledPublicationIds = new Set<string>()
    const publications = [
        publicationFixture({
            id: `e2e-queue-bulk-scheduled-1-${suffix}`,
            postTitle: `E2E bulk scheduled one ${suffix}`,
            projectId,
            scheduledAt: currentScheduledAt,
            state: 'scheduled',
        }),
        publicationFixture({
            id: `e2e-queue-bulk-scheduled-2-${suffix}`,
            postTitle: `E2E bulk scheduled two ${suffix}`,
            projectId,
            scheduledAt: currentScheduledAt,
            state: 'scheduled',
        }),
        publicationFixture({
            id: `e2e-queue-bulk-draft-${suffix}`,
            postTitle: `E2E bulk draft ${suffix}`,
            projectId,
            scheduledAt: null,
            state: 'draft',
        }),
    ]
    publications[2]!.postId = publications[0]!.postId
    publications[2]!.postTitle = publications[0]!.postTitle
    const [firstPublication, secondPublication] = publications
    if (firstPublication === undefined || secondPublication === undefined) {
        throw new Error('Expected two scheduled publications')
    }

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
                    nextCursor: null,
                    publications: publications
                        .filter(publication => {
                            const state = requestUrl.searchParams.get('state')
                            return state === null || publication.state === state
                        })
                        .map(publication => {
                            if (cancelledPublicationIds.has(publication.id)) {
                                return {
                                    ...publication,
                                    scheduledAt: currentScheduledAt,
                                    state: 'cancelled',
                                }
                            }
                            return publication.state === 'scheduled'
                                ? { ...publication, scheduledAt: currentScheduledAt }
                                : publication
                        }),
                    summary: {
                        total: 3,
                        manual: 0,
                        automatic: 3,
                        scheduled: 2 - cancelledPublicationIds.size,
                        posts: {
                            total: 3,
                            active: 3,
                            manual: 0,
                            automatic: 3,
                            scheduled: 2 - cancelledPublicationIds.size,
                            draft: 0,
                            published: 0,
                            cancelled: cancelledPublicationIds.size,
                        },
                    },
                }),
            })
        }
    )
    await page.route(`**/api/projects/${projectId}/publications/schedule`, async route => {
        if (route.request().method() !== 'PATCH') {
            await route.continue()
            return
        }

        const body = route.request().postDataJSON() as {
            publicationIds: string[]
            scheduledAt: number
        }
        reschedulePayload = body
        currentScheduledAt = body.scheduledAt
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                publications: publications
                    .filter(publication => body.publicationIds.includes(publication.id))
                    .map(publication => ({ ...publication, scheduledAt: body.scheduledAt })),
            }),
        })
    })
    await page.route(`**/api/projects/${projectId}/publications/cancel`, async route => {
        if (route.request().method() !== 'PATCH') {
            await route.continue()
            return
        }

        const body = route.request().postDataJSON() as { publicationIds: string[] }
        cancelPayload = body
        for (const publicationId of body.publicationIds) cancelledPublicationIds.add(publicationId)
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                publications: publications
                    .filter(publication => body.publicationIds.includes(publication.id))
                    .map(publication => ({
                        ...publication,
                        scheduledAt: currentScheduledAt,
                        state: 'cancelled',
                    })),
            }),
        })
    })

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    const selectionToggles = page.locator('[data-publication-selection-toggle="true"]')
    // UX-774: a row is a post; its checkbox selects every visible channel of it.
    await expect(selectionToggles).toHaveCount(2)
    // ADR-103 §3: the queue lists a post once with its channels by default.
    const view = page.getByRole('group', { name: 'Queue view', exact: true })
    await expect(view.getByRole('button', { name: 'Per post', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    await expect(page).not.toHaveURL(/view=/)
    const groups = page.locator('[data-queue-post-group]')
    await expect(groups).toHaveCount(2)
    await expect(groups.first().locator('[data-publication-selection-toggle="true"]')).toHaveCount(
        1
    )
    // Each channel is its mark with a state dot, named in full for assistive technology.
    await expect(groups.first().locator('[data-queue-channel-state="scheduled"]')).toHaveCount(1)
    await expect(groups.first().locator('[data-queue-channel-state="draft"]')).toHaveCount(1)
    // QA1B-1: the state sections already say what a row is, so a scheduled row repeats no
    // pill; the state stays in the row's data attribute and in each channel mark.
    await expect(groups.first()).toHaveAttribute('data-queue-row-state', 'scheduled')
    await expect(groups.first().locator('[data-queue-state-chip="true"]')).toHaveCount(0)
    // Audit Q2: a dense row, so a desktop list shows far more than eight per screen.
    expect(
        await groups.first().evaluate(row => Math.round(row.getBoundingClientRect().height))
    ).toBeLessThanOrEqual(48)
    await expect(groups.first().locator('[data-queue-row-link]')).toHaveAttribute(
        'href',
        `/dashboard/projects/${projectId}/posts/${firstPublication.postId}`
    )
    await groups.first().locator('[data-publication-selection-toggle="true"]').first().click()
    await expect(page.locator('[data-publication-selection-active="true"]')).toHaveCount(1)
    await view.getByRole('button', { name: 'Per channel', exact: true }).click()
    await expect(page).toHaveURL(/view=channels/)
    // The selection is of channels: the post's two channels stay selected one by one.
    await expect(page.locator('[data-publication-selection-active="true"]')).toHaveCount(2)
    await page.locator('[data-bulk-clear-selection="true"]').click()
    await view.getByRole('button', { name: 'Per post', exact: true }).click()
    await page.reload()
    await expect(groups).toHaveCount(2)
    // QA1A-25: the tab lists the rows counted in it. The post above carries a draft channel
    // beside a scheduled one, so it leads with Scheduled and Drafts holds no row of its own.
    await page.getByRole('tab', { name: /^Drafts/ }).click()
    await expect(groups).toHaveCount(0)
    await expect(page.locator('[data-publication-empty-state="true"]')).toBeVisible()
    await expect(selectionToggles).toHaveCount(0)
    await page.getByRole('tab', { name: /^Scheduled/ }).click()
    await expect(groups).toHaveCount(2)
    await expect(selectionToggles).toHaveCount(2)
    await page.getByRole('tab', { name: /^All / }).click()
    await expect(groups).toHaveCount(2)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(groups.first().locator('[data-queue-row-link]')).toBeVisible()
    expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
    // Audit Q6: a narrow page keeps its row checkboxes, so a pointer still starts a
    // selection there. A phone and a desktop pane squeezed beside the Assistant reach
    // the same width, and only one of them must lose the box.
    await expect(selectionToggles.first()).toBeVisible()
    await selectionToggles.first().click()
    await expect(page.locator('[data-publication-selection-active="true"]')).toHaveCount(1)
    await page.locator('[data-bulk-clear-selection="true"]').click()
    await expect(page.locator('[data-publication-selection-active="true"]')).toHaveCount(0)
    await captureEvidencePath(page, { path: '/tmp/postdot-content382-narrow.png', fullPage: true })
    await page.setViewportSize({ width: 1280, height: 900 })
    await captureEvidencePath(page, { path: '/tmp/postdot-content382-wide.png', fullPage: true })
    await view.getByRole('button', { name: 'Per channel', exact: true }).click()
    await expect(groups).toHaveCount(0)
    await expect(selectionToggles).toHaveCount(3)
    const queueBulkActionBar = page.locator('[data-bulk-action-bar="true"]')
    // Nothing selected: no selection bar, and the toolbar keeps its shape.
    await expect(queueBulkActionBar).toHaveCount(0)
    const agenda = page.locator('[data-queue-agenda]')
    const initialListTop = await agenda.evaluate(element => element.getBoundingClientRect().top)
    // A row's checkbox appears for the pointer or the keyboard, never as a faint box on every
    // row (QA1A-11); "Select all" lives in the floating bar. The toggle itself is the
    // focusable checkbox, so a keyboard user lands on it rather than on a hidden input.
    await expect(selectionToggles.first()).toHaveCSS('opacity', '0')
    await selectionToggles.first().focus()
    await expect(selectionToggles.first()).toHaveCSS('opacity', '1')
    await selectionToggles.first().click()
    const selectAllControl = queueBulkActionBar.locator('[data-bulk-select-all="true"]')
    await selectAllControl.click()
    await expect(page.locator('[data-publication-selection-active="true"]')).toHaveCount(3)
    await expect(selectAllControl).toHaveAttribute('aria-pressed', 'true')
    await expect
        .poll(async () =>
            Math.abs(
                (await agenda.evaluate(element => element.getBoundingClientRect().top)) -
                    initialListTop
            )
        )
        .toBeLessThanOrEqual(1)
    await queueBulkActionBar.locator('[data-bulk-clear-selection="true"]').click()
    await expect(page.locator('[data-publication-selection-active="true"]')).toHaveCount(0)
    await expect(
        queueBulkActionBar.getByRole('button', { name: 'Reschedule', exact: true })
    ).toHaveCount(0)

    await selectionToggles.nth(0).click()
    await selectionToggles.nth(1).click()
    await expect(page.locator('[data-bulk-action-bar="true"]')).toContainText('2 selected')
    const rescheduleButton = page.getByRole('button', { name: 'Reschedule', exact: true })
    await expect(rescheduleButton).toBeEnabled()

    await selectionToggles.nth(2).click()
    await expect(rescheduleButton).toBeDisabled()
    await selectionToggles.nth(2).click()
    await rescheduleButton.click()

    // P3: the dialog names what the bar counted (posts), and reconciles channel
    // copies in a muted line only when the counts differ. Here two selected
    // channel rows are two posts, so no reconciliation line appears.
    await expect(
        page.getByRole('heading', { name: 'Reschedule 2 posts', exact: true })
    ).toBeVisible()
    await expect(page.getByText('channel publications move together')).toHaveCount(0)
    await page.getByLabel('Publish on', { exact: true }).click()
    await expect(page.getByLabel('Time', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Apply schedule', exact: true }).click()

    await expect
        .poll(() => reschedulePayload)
        .toEqual({
            publicationIds: [firstPublication.id, secondPublication.id],
            scheduledAt: expect.any(Number),
        })
    // A successful action clears the selection, so the floating bar leaves with it.
    await expect(queueBulkActionBar).toHaveCount(0)

    await selectionToggles.nth(0).click()
    const cancelButton = page.getByRole('button', { name: 'Cancel publications', exact: true })
    await expect(cancelButton).toBeEnabled()
    await cancelButton.click()
    await expect(
        page.getByRole('heading', { name: 'Cancel 1 publication', exact: true })
    ).toBeVisible()
    await expect.poll(() => cancelPayload).toBeNull()
    await page.getByRole('button', { name: 'Cancel publications', exact: true }).click()
    await expect
        .poll(() => cancelPayload)
        .toEqual({
            publicationIds: [firstPublication.id],
        })
    // A successful action clears the selection, so the floating bar leaves with it.
    await expect(queueBulkActionBar).toHaveCount(0)
})

function publicationFixture(input: {
    readonly id: string
    readonly postTitle: string
    readonly projectId: string
    readonly scheduledAt: number | null
    readonly state: 'draft' | 'scheduled'
}) {
    return {
        channelId: `${input.id}-channel`,
        channelName: 'E2E queue destination',
        createdAt: input.scheduledAt ?? 1,
        createdByActorId: 'e2e-queue-bulk-actor',
        deliveryMode: 'automatic' as const,
        draftDiffersFromTarget: false,
        draftReviewState: 'compatible' as const,
        draftRevision: 1,
        errorMessage: null,
        externalId: null,
        externalUrl: null,
        id: input.id,
        lastAssessedProfileVersionId: 'e2e-queue-bulk-profile',
        postId: `${input.id}-post`,
        postTitle: input.postTitle,
        profileAssessmentIssues: [],
        publishedAt: null,
        publishedByActorId: null,
        projectId: input.projectId,
        reviewState: 'compatible' as const,
        scheduledAt: input.scheduledAt,
        scheduledByActorId: 'e2e-queue-bulk-actor',
        state: input.state,
        stateChangedByActorId: 'e2e-queue-bulk-actor',
        targetRevisionId: `${input.id}-target`,
        updatedAt: input.scheduledAt ?? 1,
    }
}

async function createAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E queue bulk project ${suffix}`,
    })
    return projectId
}

// Folded from post-cancel-all.spec.ts.

// UX-743: one step cancels a post on every channel, the cancelled post is shown rather than
// edited, it leaves the active queue, and an empty post is told inline only on save.
test('cancels a whole post, settles it read-only and moves it out of the active queue', async ({
    page,
}) => {
    test.setTimeout(90_000)
    await authenticateAsAdmin(page)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Launch communications', timeZone: 'UTC' },
    })
    const { project } = await created.json()
    const api = `/api/projects/${project.id}`
    const names = ['Product announcements', 'Community newsletter', 'Field notes']
    const channels: string[] = []
    for (const name of names) {
        const response = await page.request.post(`${api}/channels`, {
            data: { name, profile: 'manual-message' },
        })
        expect(response.ok()).toBe(true)
        channels.push((await response.json()).channel.id)
    }
    const at = Date.UTC(2028, 10, 22, 10)
    const createPost = async (text: string) => {
        const response = await page.request.post(`${api}/posts`, {
            data: {
                sourceContent: { body: { format: 'plain_text', text }, media: [] },
                publications: channels.map((channelId, index) => ({
                    channelId,
                    deliveryMode: 'manual',
                    targetContent: { body: text, media: [] },
                    scheduledAt: at + index * 3_600_000,
                })),
            },
        })
        expect(response.ok()).toBe(true)
        return (await response.json()) as {
            post: { id: string }
            publications: { id: string }[]
        }
    }
    const cancelled = await createPost('The autumn release opens on Monday.')
    const kept = await createPost('Join the launch briefing on Tuesday.')

    // An empty post is a normal state while writing; it is refused inline only on save.
    await page.goto(`/dashboard/projects/${project.id}/posts/${kept.post.id}`)
    const keptText = await openAllChannels(page)
    await keptText.fill('')
    await page.waitForTimeout(1_200)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await page.locator('[data-post-save]').click()
    await expect(page.locator('[data-post-source-required]')).toHaveText(
        'Add content or at least one media attachment.'
    )
    await keptText.fill('Join the launch briefing on Wednesday.')
    await expect(page.locator('[data-post-source-required]')).toHaveCount(0)
    await page.locator('[data-publication-discard-action]').click()

    await page.goto(`/dashboard/projects/${project.id}/posts/${cancelled.post.id}`)
    await expect(composerText(page)).toBeVisible()
    // Cancelling every channel is a rare, destructive action: it lives in the page menu
    // (ADR-103 §5, audit D4).
    await page.getByRole('button', { name: 'Post actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Cancel all', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading')).toHaveText('Cancel 3 scheduled channels?')
    for (const name of names) await expect(dialog.getByText(name, { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel 3 channels', exact: true }).click()
    await expect(
        page.locator('[data-slot="toast"]').getByText('3 channels cancelled.')
    ).toBeVisible()

    // Nothing on "All channels" can reach a channel: the text is shown, not edited.
    await expect(page.locator('[data-post-locked-notice]')).toContainText(
        'cancelled on every channel'
    )
    await expect(page.locator('[data-editor-scope]:not([hidden]) [contenteditable]')).toHaveCount(0)
    await page.getByRole('button', { name: 'Post actions', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: 'Cancel all', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    for (const name of names)
        await expect(
            page.locator('[data-channel-selected]').filter({ hasText: name })
        ).toContainText('Cancelled')

    // Cancelled work leaves the active queue and stays under its own filter.
    await page.goto(`/dashboard/projects/${project.id}/queue`)
    await expect(page.locator(`[data-queue-post-group="${kept.post.id}"]`)).toBeVisible()
    await expect(page.locator(`[data-queue-post-group="${cancelled.post.id}"]`)).toHaveCount(0)
    await page.getByRole('tab', { name: /^Cancelled/ }).click()
    await expect(page.locator(`[data-queue-post-group="${cancelled.post.id}"]`)).toBeVisible()
    await expect(page.locator(`[data-queue-post-group="${kept.post.id}"]`)).toHaveCount(0)

    // A channel filter shows part of a post; Cancel all still names every scheduled channel.
    await page.goto(`/dashboard/projects/${project.id}/queue?channelId=${channels[0]}`)
    // UX-774: post actions are in the row's menu.
    await page
        .locator(`[data-queue-post-group="${kept.post.id}"] [data-publication-row-actions]`)
        .click()
    await page.locator(`[data-queue-cancel-post="${kept.post.id}"]`).click()
    const queueDialog = page.getByRole('dialog')
    await expect(queueDialog.getByRole('heading')).toHaveText('Cancel 3 scheduled channels?')
    for (const name of names)
        await expect(queueDialog.getByText(name, { exact: true })).toBeVisible()
    await queueDialog.getByRole('button', { name: 'Keep scheduled', exact: true }).click()
    await expect(queueDialog).toHaveCount(0)

    // The cancelled post is reused as a new draft post; the original is unchanged.
    await page.goto(`/dashboard/projects/${project.id}/posts/${cancelled.post.id}`)
    await page.getByRole('button', { name: 'Post actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Duplicate as draft', exact: true }).click()
    await expect(page).not.toHaveURL(new RegExp(cancelled.post.id))
    await expect(composerText(page)).toHaveText('The autumn release opens on Monday.')
    for (const name of names)
        await expect(
            page.locator('[data-channel-selected]').filter({ hasText: name })
        ).toContainText('Draft')
})
