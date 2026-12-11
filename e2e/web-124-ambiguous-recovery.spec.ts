import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'
test('resolves an ambiguous publication without retrying the provider', async ({ page }) => {
    test.setTimeout(45_000)

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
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
    await expect(page.locator('[data-new-publication-form="true"]')).toHaveAttribute(
        'aria-busy',
        'false'
    )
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
    let publishedRereads = 0
    let editorResponse: { editor: Record<string, unknown> } | undefined
    await page.route(
        `**/api/projects/${projectId}/publications/${publicationId}/editor`,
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
            if (responsePublication.state === 'published') publishedRereads++
        }
    )

    let reconcileCalls = 0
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
        await expect(page.getByRole('alert')).toContainText('Did this get published?')
        await expect(
            page.getByRole('button', { name: 'Mark as published', exact: true })
        ).toBeVisible()
        await expect(
            page.getByRole('button', { name: 'Mark as failed', exact: true })
        ).toBeVisible()

        await page.getByRole('button', { name: 'Mark as failed', exact: true }).click()
        // A declared outage says why and invites a retry, without blaming the connection.
        await expect(page.getByRole('alert')).toContainText('Temporary test failure')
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
        const publishedUrlInput = page.getByLabel('Published URL (optional)')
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

async function createAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E-124 recovery project ${suffix}`,
        navigateToOverview: true,
    })
    return projectId
}
