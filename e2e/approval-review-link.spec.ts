import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'

// A client without an account reviews one post. A solo owner shares their own
// draft from the post page, the reviewer opens it in a context that never signed
// in and approves, and the post page then says who approved it. This is the one
// path no unit test can prove: it crosses two people and an anonymous page.

test('a solo owner shares their own draft and the post shows who approved it', async ({
    browser,
    page,
}) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const suffix = randomUUID().slice(0, 8)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Review decision ${suffix}`,
    })

    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `Review channel ${suffix}` },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    const title = `Estuary survey ${suffix}`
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
    const postId = ((await draft.json()) as { post: { id: string } }).post.id

    // The owner's own draft: sharing it needs no second member and no approval request.
    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await page.getByRole('button', { name: 'Post actions' }).click()
    await page.getByRole('menuitem', { name: 'Share for review' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Reviewer name').fill('Camille Roux')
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
        await reviewPage.getByRole('button', { name: 'Approve', exact: true }).click()
        await expect(reviewPage.getByRole('heading', { name: 'Approved' })).toBeVisible()
    } finally {
        await reviewerContext.close()
    }

    // The decision is feedback on the post, so the destination names the reviewer.
    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await page
        .getByRole('button', { name: `Review channel ${suffix}`, exact: true })
        .first()
        .click()
    await expect(page.getByText(/Approved by Camille Roux/)).toBeVisible()
})
