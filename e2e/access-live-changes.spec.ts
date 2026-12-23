import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { composerText } from './support/post-editor'
import { createAuthenticatedProject, signUpAndAcceptInvitation } from './support/session'

// Project access that changes while a page is open: an open session keeps the last known
// project state after access is removed or a role is downgraded, and the Overview withholds
// the create and bulk actions a viewer never had.

test.use({ timezoneId: 'UTC' })

// WEB-312 is a diagnosis mission. This spec pins the behavior that exists today
// when project access disappears in the middle of a session, so a later
// correction can be proved against a known starting point. Nothing here asserts
// that the current behavior is desirable.
//
// Correction recorded by SSE-318, which supersedes what this comment originally
// said. The original text blamed the dev proxy for repeatedly tearing the stream
// down and made the open tab refetch more often than production would. That was a
// misattribution: Bun ended any connection idle for ten seconds while the SSE
// heartbeat interval was fifteen, so quiet streams died upstream and the proxy
// reported the reset as a 502. The runtime ceiling is now lifted for these two
// requests and the stream stays open, so the extra refetches described above no
// longer happen. The end state asserted below is unchanged and is now reached the
// way production reaches it, through the in-band `project.access-revoked` signal.

test('an open session keeps the last known project state after access is removed', async ({
    page,
}) => {
    test.setTimeout(300_000)

    const suffix = randomUUID().slice(0, 8)
    const owner = await createAccountAndProject(page, suffix)
    const publication = await createPublication(page, owner.projectId, suffix)

    const editorEmail = `e2e-312-editor-${suffix}@postdot.local`
    const editorInvitation = await createProjectInvitation(page, owner.projectId, editorEmail)

    const browser = page.context().browser()
    expect(browser).not.toBeNull()
    if (browser === null) throw new Error('The WEB-312 browser was not created')

    const editorContext = await browser.newContext()
    const editorPage = await editorContext.newPage()

    try {
        await acceptProjectInvitation(
            editorPage,
            editorInvitation,
            owner.projectId,
            editorEmail,
            `E2E-312 editor ${suffix}`,
            'e2e-312-editor-password'
        )
        const memberId = await waitForProjectMember(page, owner.projectId, editorEmail)

        // Both reading surfaces are populated before access is lost.
        await editorPage.goto(`/dashboard/projects/${owner.projectId}/calendar`)
        await expect(editorPage.locator('[data-calendar="reui"]')).toBeVisible()
        await expect(editorPage.getByRole('link', { name: 'New post', exact: true })).toBeVisible()
        await editorPage.goto(`/dashboard/projects/${owner.projectId}/queue`)
        await expect(editorPage.locator('[data-queue-publication-list="true"]')).toContainText(
            publication.title
        )

        // The editor is open with unsaved local work when access disappears.
        await editorPage.goto(
            `/dashboard/projects/${owner.projectId}/publications/${publication.id}`
        )
        const sourceBody = composerText(editorPage)
        await expect(sourceBody).toBeVisible()
        await sourceBody.click()
        await editorPage.keyboard.type('Unsaved work that only exists in this browser')
        await editorPage.keyboard.press('Tab')
        await expect
            .poll(() => countRecoveryBuffers(editorPage), { timeout: 15_000 })
            .toBeGreaterThan(0)
        expect(await countRecoveryBuffers(editorPage)).toBe(1)

        // The revocation happens in the other isolated session.
        const removalResponse = await page.request.delete(
            `/api/projects/${owner.projectId}/members/${memberId}`
        )
        expect(removalResponse.status()).toBe(200)

        // 1. Server protection is immediate and does not depend on the open tab.
        //    Reads are masked as a missing project and writes are refused.
        expect(
            (await editorPage.request.get(`/api/projects/${owner.projectId}/membership`)).status()
        ).toBe(404)
        expect(
            (await editorPage.request.get(`/api/projects/${owner.projectId}/publications`)).status()
        ).toBe(404)
        expect(
            (
                await editorPage.request.get(
                    `/api/projects/${owner.projectId}/publications/${publication.id}/editor`
                )
            ).status()
        ).toBe(404)
        const writeResponse = await editorPage.request.post(
            `/api/projects/${owner.projectId}/posts`,
            {
                data: {
                    publications: [{ channelId: publication.channelId, deliveryMode: 'manual' }],
                    sourceContent: {
                        body: { format: 'plain_text', text: 'Revoked write' },
                        media: [],
                    },
                },
            }
        )
        expect([403, 404]).toContain(writeResponse.status())
        const draftResponse = await editorPage.request.patch(
            `/api/projects/${owner.projectId}/publications/${publication.id}/draft`,
            { data: { content: {}, expectedRevision: 1 } }
        )
        expect([403, 404]).toContain(draftResponse.status())

        // 2. The open editor page now answers with an explicit removal
        //    surface instead of an armed editor: WEB-314 freezes new writes on
        //    the first refused request, verifies once, and replaces the editor
        //    when the refusal is confirmed.
        await expect(editorPage.getByText('Project access removed')).toBeVisible({
            timeout: 90_000,
        })
        await expect(
            editorPage.getByRole('link', { name: 'Select project', exact: true })
        ).toBeVisible()
        await expect(composerText(editorPage)).toHaveCount(0)

        // 3. Local work is preserved, which is what the bounded correction
        //    keeps: the recovery buffer still holds the unsaved copy.
        expect(await countRecoveryBuffers(editorPage)).toBe(1)

        // 4. A later navigation drops the project from the interface entirely,
        //    because the loader no longer finds it among the user's projects.
        await editorPage.goto(`/dashboard/projects/${owner.projectId}/queue`)
        await expect(
            editorPage.getByRole('heading', { name: 'Projects', exact: true })
        ).toBeVisible()
        await expect(editorPage.getByText(publication.title, { exact: true })).toHaveCount(0)
    } finally {
        await editorContext.close()
    }
})

test('a role downgrade withdraws the create affordances without an announcement', async ({
    page,
}) => {
    test.setTimeout(300_000)

    const suffix = randomUUID().slice(0, 8)
    const owner = await createAccountAndProject(page, suffix)
    await createPublication(page, owner.projectId, suffix)

    const editorEmail = `e2e-312-downgrade-${suffix}@postdot.local`
    const editorInvitation = await createProjectInvitation(page, owner.projectId, editorEmail)

    const browser = page.context().browser()
    expect(browser).not.toBeNull()
    if (browser === null) throw new Error('The WEB-312 browser was not created')

    const editorContext = await browser.newContext()
    const editorPage = await editorContext.newPage()

    try {
        await acceptProjectInvitation(
            editorPage,
            editorInvitation,
            owner.projectId,
            editorEmail,
            `E2E-312 editor ${suffix}`,
            'e2e-312-editor-password'
        )
        const memberId = await waitForProjectMember(page, owner.projectId, editorEmail)

        await editorPage.goto(`/dashboard/projects/${owner.projectId}/calendar`)
        await expect(editorPage.locator('[data-calendar="reui"]')).toBeVisible()
        await expect(editorPage.getByRole('link', { name: 'New post', exact: true })).toBeVisible()

        const downgradeResponse = await page.request.patch(
            `/api/projects/${owner.projectId}/members/${memberId}`,
            { data: { role: 'viewer' } }
        )
        expect(downgradeResponse.status()).toBe(200)

        // Reads keep working, so the role is re-read through the ordinary project
        // data refresh and the create affordances leave the interface on their own.
        await expect(editorPage.getByRole('link', { name: 'New post', exact: true })).toHaveCount(0)
        await expect(editorPage.getByRole('button', { name: 'Select', exact: true })).toHaveCount(0)

        const membershipResponse = await editorPage.request.get(
            `/api/projects/${owner.projectId}/membership`
        )
        expect(membershipResponse.status()).toBe(200)
        expect(await membershipResponse.json()).toMatchObject({
            membership: { role: 'viewer' },
        })

        // Server protection still holds: consultation reads succeed, writes do not.
        const channelResponse = await editorPage.request.post(
            `/api/projects/${owner.projectId}/channels`,
            { data: { name: `Downgraded ${suffix}` } }
        )
        expect(channelResponse.status()).toBe(403)
        await editorPage.goto(`/dashboard/projects/${owner.projectId}/queue`)
        await expect(editorPage.getByRole('link', { name: 'New post', exact: true })).toHaveCount(0)
    } finally {
        await editorContext.close()
    }
})

async function countRecoveryBuffers(page: Page) {
    return page.evaluate(
        () =>
            Object.keys(window.localStorage).filter(key =>
                key.startsWith('postdot:post-composition:')
            ).length
    )
}

async function waitForProjectMember(page: Page, projectId: string, email: string) {
    let memberId: string | undefined
    await expect
        .poll(
            async () => {
                // This setup read is idempotent; retry connection resets only.
                const response = await page.request.get(`/api/projects/${projectId}/members`, {
                    maxRetries: 2,
                })
                if (!response.ok()) return null
                const body = (await response.json()) as { members: { email: string; id: string }[] }
                memberId = body.members.find(member => member.email === email)?.id
                return memberId ?? null
            },
            { timeout: 15_000 }
        )
        .not.toBeNull()
    if (memberId === undefined) throw new Error(`No project member found for ${email}`)
    return memberId
}

async function createPublication(page: Page, projectId: string, suffix: string) {
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `E2E-312 destination ${suffix}`, profile: 'manual-message' },
    })
    expect(channelResponse.status()).toBe(201)
    const channel = (await channelResponse.json()) as { channel: { id: string } }
    const title = `E2E-312 scheduled ${suffix}`
    const postResponse = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            publications: [{ channelId: channel.channel.id, deliveryMode: 'manual' }],
            sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
        },
    })
    expect(postResponse.status()).toBe(201)
    const created = (await postResponse.json()) as { publications: { id: string }[] }
    const publication = created.publications[0]
    if (publication === undefined) throw new Error('The publication was not created')
    return { channelId: channel.channel.id, id: publication.id, title }
}

async function createProjectInvitation(page: Page, projectId: string, email: string) {
    const response = await page.request.post(`/api/projects/${projectId}/invitations`, {
        data: { email, role: 'editor' },
    })
    expect(response.status()).toBe(201)
    const body = (await response.json()) as {
        invitation: { id: string; organizationId: string }
    }
    return body.invitation
}

async function acceptProjectInvitation(
    page: Page,
    invitation: { id: string; organizationId: string },
    _projectId: string,
    email: string,
    name: string,
    password: string
) {
    await signUpAndAcceptInvitation(page, invitation.id, { email, name, password })
}

async function createAccountAndProject(page: Page, suffix: string) {
    const { projectId } = await createAuthenticatedProject(page, {
        freshWorkspaceName: `E2E-312 workspace ${suffix}`,
        name: `E2E-312 ${suffix}`,
    })
    return { projectId }
}

// Folded from web-310-overview-viewer-actions.spec.ts.
// Compare permissions in the same calendar day for every actor, independent of the host zone.

test('Overview withholds viewer create and bulk actions while keeping consultation', async ({
    page,
}) => {
    test.setTimeout(180_000)

    const suffix = randomUUID().slice(0, 8)
    const owner = await createOverviewAccount(page, suffix)
    await createChannel(page, owner.projectId, `E2E-310 channel ${suffix}`)

    // Anchor the publication inside the currently focused civil day so the
    // week, day and agenda readings all contain it.
    const scheduledAt = await page.evaluate(() => {
        const scheduledDate = new Date()
        scheduledDate.setHours(10, 5, 0, 0)
        if (scheduledDate.getTime() < Date.now()) scheduledDate.setHours(16, 5, 0, 0)
        return scheduledDate.getTime()
    })
    await mockCalendarPublications(page, owner.projectId, scheduledAt, suffix)

    const browser = page.context().browser()
    expect(browser).not.toBeNull()
    if (browser === null) throw new Error('The WEB-310 browser was not created')

    // Owner: the create and selection entry points are offered.
    await page.goto(`/dashboard/projects/${owner.projectId}/calendar`)
    await expect(page.locator('[data-calendar="reui"]')).toBeVisible()
    await expect(page.getByRole('link', { name: 'New post', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Reschedule', exact: true })).toHaveCount(0)
    await expect(
        page.getByRole('button', { name: 'Cancel publications', exact: true })
    ).toHaveCount(0)

    const viewerEmail = `e2e-310-viewer-${suffix}@postdot.local`
    const viewerInvitation = await inviteOverviewViewer(
        page,
        owner.projectId,
        viewerEmail,
        'viewer'
    )
    const viewerContext = await browser.newContext({ timezoneId: 'UTC' })
    const viewerPage = await viewerContext.newPage()
    await mockCalendarPublications(viewerPage, owner.projectId, scheduledAt, suffix)

    try {
        await acceptOverviewInvitation(
            viewerPage,
            viewerInvitation,
            owner.projectId,
            viewerEmail,
            `E2E-310 viewer ${suffix}`,
            'e2e-310-viewer-password'
        )

        await viewerPage.goto(`/dashboard/projects/${owner.projectId}/calendar`)

        // The calendar must be rendered before absence assertions mean
        // anything, otherwise they pass against a page that has not loaded yet.
        await expect(viewerPage.locator('[data-calendar="reui"]')).toBeVisible()

        // Forbidden actions are not offered at all.
        await expect(viewerPage.getByRole('link', { name: 'New post', exact: true })).toHaveCount(0)
        await expect(viewerPage.getByRole('button', { name: 'New post', exact: true })).toHaveCount(
            0
        )
        await expect(viewerPage.getByRole('button', { name: 'Select', exact: true })).toHaveCount(0)
        await expect(viewerPage.getByRole('button', { name: 'New post', exact: true })).toHaveCount(
            0
        )
        await expect(
            viewerPage.getByRole('button', { name: 'Reschedule', exact: true })
        ).toHaveCount(0)
        await expect(
            viewerPage.getByRole('button', { name: 'Cancel publications', exact: true })
        ).toHaveCount(0)

        // Every reading mode stays readable and offers no create entry.
        for (const view of ['month', 'week', 'day', 'agenda'] as const) {
            await viewerPage.goto(`/dashboard/projects/${owner.projectId}/calendar?view=${view}`)
            await expect(viewerPage.locator('[data-calendar="reui"]')).toBeVisible()
            await expect(
                viewerPage.getByRole('link', { name: 'New post', exact: true })
            ).toHaveCount(0)
            await expect(
                viewerPage.getByRole('button', { name: 'New post', exact: true })
            ).toHaveCount(0)
            await expect(
                viewerPage.getByRole('button', { name: 'Select', exact: true })
            ).toHaveCount(0)
            await expect(
                viewerPage.getByRole('button', { name: /^Create publication/ })
            ).toHaveCount(0)
            await expect(
                viewerPage.getByRole('button', { name: 'Reschedule', exact: true })
            ).toHaveCount(0)
            await expect(
                viewerPage.getByRole('button', { name: 'Cancel publications', exact: true })
            ).toHaveCount(0)

            // Period navigation stays available.
            const previous = viewerPage.getByRole('button', {
                name: 'Previous period',
                exact: true,
            })
            await expect(previous).toBeEnabled()
            const next = viewerPage.getByRole('button', { name: 'Next period', exact: true })
            await expect(next).toBeEnabled()
            await expect(
                viewerPage.getByRole('button', { name: 'Today', exact: true })
            ).toBeEnabled()

            // The publication stays readable in every reading mode, and the
            // click stays inside the calendar rather than the summary widget.
            const calendar = viewerPage.locator('[data-calendar="reui"]')
            const viewerEvent = calendar
                .getByText(`E2E-310 scheduled ${suffix}`, { exact: true })
                .first()
            await expect(viewerEvent).toBeVisible()
            await viewerEvent.click()
            const previewSheet = viewerPage.getByRole('dialog')
            await expect(
                previewSheet.getByRole('button', { name: 'View', exact: true })
            ).toBeVisible()
            await expect(
                previewSheet.getByRole('button', { name: 'Edit', exact: true })
            ).toHaveCount(0)
            // A viewer's menu only reads and shares: nothing that changes the post.
            await previewSheet.getByRole('button', { name: 'Post actions', exact: true }).click()
            await expect(viewerPage.getByRole('menuitem', { name: 'View post' })).toBeVisible()
            await expect(viewerPage.getByRole('menuitem', { name: 'Move to trash' })).toHaveCount(0)
            await viewerPage.keyboard.press('Escape')
            await viewerPage.keyboard.press('Escape')
        }

        // Consultation is unchanged: the publication is still readable and
        // opens in context.
        const viewerEvent = viewerPage
            .locator('[data-calendar="reui"]')
            .getByText(`E2E-310 scheduled ${suffix}`, { exact: true })
            .first()
        await expect(viewerEvent).toBeVisible()
        await viewerEvent.click()
        const monthPreviewSheet = viewerPage.getByRole('dialog')
        await expect(monthPreviewSheet.getByText(`E2E-310 scheduled ${suffix}`)).toBeVisible()
        await expect(
            monthPreviewSheet.getByText('E2E-310 destination', { exact: true })
        ).toBeVisible()
        await viewerPage.keyboard.press('Escape')

        // The server refuses the same operations for this role, which is
        // exactly why the interface no longer offers them.
        const viewerScheduleResponse = await viewerPage.request.patch(
            `/api/projects/${owner.projectId}/publications/schedule`,
            { data: { publicationIds: ['e2e-310-scheduled'], scheduledAt: Date.now() + 60_000 } }
        )
        expect(viewerScheduleResponse.status()).toBe(403)
        const viewerCancelResponse = await viewerPage.request.patch(
            `/api/projects/${owner.projectId}/publications/cancel`,
            { data: { publicationIds: ['e2e-310-scheduled'] } }
        )
        expect(viewerCancelResponse.status()).toBe(403)
        const viewerChannelResponse = await viewerPage.request.post(
            `/api/projects/${owner.projectId}/channels`,
            { data: { name: `E2E-310 viewer channel ${suffix}` } }
        )
        expect(viewerChannelResponse.status()).toBe(403)
    } finally {
        await viewerContext.close()
    }

    const editorEmail = `e2e-310-editor-${suffix}@postdot.local`
    const editorInvitation = await inviteOverviewViewer(
        page,
        owner.projectId,
        editorEmail,
        'editor'
    )
    const editorContext = await browser.newContext({ timezoneId: 'UTC' })
    const editorPage = await editorContext.newPage()
    await mockCalendarPublications(editorPage, owner.projectId, scheduledAt, suffix)

    try {
        await acceptOverviewInvitation(
            editorPage,
            editorInvitation,
            owner.projectId,
            editorEmail,
            `E2E-310 editor ${suffix}`,
            'e2e-310-editor-password'
        )

        await editorPage.goto(`/dashboard/projects/${owner.projectId}/calendar`)
        await expect(editorPage.locator('[data-calendar="reui"]')).toBeVisible()
        await expect(editorPage.getByRole('link', { name: 'New post', exact: true })).toBeVisible()

        // Selection stays available and reveals the bulk actions.
        await editorPage.getByRole('button', { name: 'Select', exact: true }).click()
        await editorPage
            .locator('[data-calendar="reui"]')
            .getByText(`E2E-310 scheduled ${suffix}`, { exact: true })
            .first()
            .click()
        const bulkActions = editorPage.getByRole('toolbar', {
            name: 'Calendar publication actions',
        })
        await expect(bulkActions).toBeVisible()
        await expect(
            bulkActions.getByRole('button', { name: 'Reschedule', exact: true })
        ).toBeEnabled()
        await expect(
            bulkActions.getByRole('button', { name: 'Cancel publications', exact: true })
        ).toBeEnabled()

        // The month day-add affordance creates for editors.
        await expect(
            editorPage.getByRole('button', { name: 'New post', exact: true }).first()
        ).toBeVisible()
    } finally {
        await editorContext.close()
    }
})

async function mockCalendarPublications(
    page: Page,
    projectId: string,
    scheduledAt: number,
    suffix: string
) {
    const publications = [
        {
            channelId: `e2e-310-channel-${suffix}`,
            channelName: 'E2E-310 destination',
            createdAt: 1,
            createdByActorId: 'e2e-310-actor',
            deliveryMode: 'automatic' as const,
            draftDiffersFromTarget: false,
            draftReviewState: 'compatible' as const,
            draftRevision: 1,
            errorMessage: null,
            externalId: null,
            externalUrl: null,
            id: 'e2e-310-scheduled',
            lastAssessedProfileVersionId: 'e2e-310-profile',
            postId: `e2e-310-post-${suffix}`,
            postTitle: `E2E-310 scheduled ${suffix}`,
            profileAssessmentIssues: [],
            publishedAt: null,
            publishedByActorId: null,
            projectId,
            reviewState: 'compatible' as const,
            scheduledAt,
            scheduledByActorId: 'e2e-310-actor',
            state: 'scheduled' as const,
            stateChangedByActorId: 'e2e-310-actor',
            tags: [],
            updatedAt: 1,
        },
    ]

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
                    publications,
                    summary: {
                        total: 1,
                        manual: 0,
                        automatic: 1,
                        scheduled: 1,
                        draft: 0,
                        posts: {
                            total: 1,
                            active: 1,
                            manual: 0,
                            automatic: 1,
                            scheduled: 1,
                            draft: 0,
                            published: 0,
                            cancelled: 0,
                        },
                    },
                }),
            })
        }
    )
}

async function createChannel(page: Page, projectId: string, name: string) {
    const response = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name },
    })
    expect(response.status()).toBe(201)
}

async function inviteOverviewViewer(
    page: Page,
    projectId: string,
    email: string,
    role: 'viewer' | 'editor'
) {
    const response = await page.request.post(`/api/projects/${projectId}/invitations`, {
        data: { email, role },
    })
    expect(response.status()).toBe(201)
    const body = (await response.json()) as {
        invitation: { id: string; organizationId: string }
    }
    return body.invitation
}

async function acceptOverviewInvitation(
    page: Page,
    invitation: { id: string; organizationId: string },
    _projectId: string,
    email: string,
    name: string,
    password: string
) {
    await signUpAndAcceptInvitation(page, invitation.id, { email, name, password })
}

async function createOverviewAccount(page: Page, suffix: string) {
    const { projectId } = await createAuthenticatedProject(page, {
        freshWorkspaceName: `E2E-310 workspace ${suffix}`,
        name: `E2E-310 project ${suffix}`,
    })
    return { projectId }
}
