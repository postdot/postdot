import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'

// A client without an account reviews one post. The editor shares a link from the
// waiting request, the reviewer opens it in a context that never signed in, and
// the decision reaches the request: this is the one path no unit test can prove,
// because it crosses two people and an anonymous page.

test('a client without an account approves a post through a shared link', async ({
    browser,
    page,
}) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const suffix = randomUUID().slice(0, 8)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Review link ${suffix}`,
    })

    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `Review destination ${suffix}` },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    const title = `Estuary survey ${suffix}`
    const proposedScheduledAt = Date.now() + 2 * 60 * 60 * 1_000
    const draft = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            title,
            sourceContent: {
                body: { text: `Field notes ${suffix}`, format: 'plain_text' },
                media: [],
            },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        },
    })
    expect(draft.status()).toBe(201)
    const publicationId = ((await draft.json()) as { publications: { id: string }[] })
        .publications[0]!.id
    const submitted = await page.request.post(
        `/api/projects/${projectId}/publications/${publicationId}/approval-request`,
        { data: { expectedDraftRevision: 1, proposedScheduledAt } }
    )
    expect(submitted.status()).toBe(201)

    // The editor shares the waiting request with the client.
    await page.goto(`/dashboard/projects/${projectId}/queue`)
    const awaiting = page.getByRole('region', { name: 'Awaiting approval' })
    await expect(awaiting).toBeVisible()
    await awaiting.getByRole('button', { name: 'Share for review' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Reviewer name').fill('Camille Roux')
    await dialog.getByLabel('Link stays valid').click()
    await page.getByRole('option', { name: 'One week' }).click()
    await dialog.getByRole('button', { name: 'Create link' }).click()
    const linkField = dialog.getByRole('textbox', { name: 'Link', exact: true })
    await expect(linkField).toHaveValue(/\/review\/[A-Za-z0-9_-]{43}$/)
    const reviewPath = new URL(await linkField.inputValue()).pathname
    await expect(dialog).toContainText('Camille Roux')

    // The reviewer has no account in this context.
    const reviewerContext = await browser.newContext()
    try {
        const reviewPage = await reviewerContext.newPage()
        await reviewPage.goto(reviewPath)
        await expect(reviewPage.getByRole('heading', { name: 'Review this post' })).toBeVisible()
        await expect(reviewPage.getByText(title)).toBeVisible()
        await expect(reviewPage.getByText('Camille Roux')).toBeVisible()
        // The comment box is shut until somebody asks for changes.
        await expect(reviewPage.locator('#request-changes')).toBeHidden()
        await reviewPage.getByRole('link', { name: 'Request changes' }).click()
        await expect(reviewPage.locator('#request-changes')).toBeVisible()
        // The page leads nowhere: its only link is its own comment box.
        const hrefs = await reviewPage
            .locator('a')
            .evaluateAll(nodes => nodes.map(node => node.getAttribute('href') ?? ''))
        expect(hrefs.length).toBeGreaterThan(0)
        for (const href of hrefs) expect(href.startsWith('#')).toBe(true)
        await reviewPage.getByRole('button', { name: 'Approve', exact: true }).click()
        await expect(reviewPage.getByRole('heading', { name: 'Approved' })).toBeVisible()
    } finally {
        await reviewerContext.close()
    }

    // The decision reached the request: nothing waits, and the post is scheduled.
    await page.reload()
    await expect(page.getByRole('region', { name: 'Awaiting approval' })).toHaveCount(0)
    const scheduled = await page.request.get(
        `/api/projects/${projectId}/publications?state=scheduled`
    )
    expect(await scheduled.json()).toMatchObject({
        publications: [{ id: publicationId, scheduledAt: proposedScheduledAt }],
    })
})
