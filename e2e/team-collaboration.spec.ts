import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { createAuthenticatedProject, signUpFreshAccount } from './support/session'

/**
 * Teams work on drafts together: a comment lands on the post thread, counts
 * in the queue until settled, an external reviewer's comment joins the same
 * thread marked as external, and the project activity feed names both.
 * None of this is provable below the browser: it crosses the post page, the
 * queue, an anonymous review page and the feed.
 */

/** A second project member, signed up in a throwaway context and granted editor access. */
async function addTeammate(page: Page, projectId: string) {
    const suffix = randomUUID().slice(0, 8)
    const browser = page.context().browser()
    expect(browser).not.toBeNull()
    const teammateContext = await browser!.newContext()
    try {
        const teammatePage = await teammateContext.newPage()
        const account = await signUpFreshAccount(teammatePage, {
            name: `Teammate ${suffix}`,
        })
        const grant = await page.request.post(`/api/projects/${projectId}/user-grants`, {
            data: { userId: account.userId, role: 'editor' },
        })
        expect(grant.status()).toBe(201)
    } finally {
        await teammateContext.close()
    }
}

async function createDraftPost(page: Page, options: { readonly teammate?: boolean } = {}) {
    const suffix = randomUUID().slice(0, 8)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Team thread ${suffix}`,
    })
    if (options.teammate ?? true) await addTeammate(page, projectId)
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `Thread channel ${suffix}` },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    const draft = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            title: `Thread draft ${suffix}`,
            sourceContent: {
                body: { text: `Field notes ${suffix}`, format: 'plain_text' },
                media: [],
            },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        },
    })
    expect(draft.status()).toBe(201)
    const postId = ((await draft.json()) as { post: { id: string } }).post.id
    return { projectId, postId }
}

test('a comment lands on the post thread, counts in the queue and settles there', async ({
    page,
}) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { projectId, postId } = await createDraftPost(page)

    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await expect(page.getByRole('heading', { name: 'Discussion' })).toBeVisible()
    await page.getByLabel('Your comment').fill('Does the headline hold up?')
    await page.getByRole('button', { name: 'Add comment' }).click()
    await expect(page.getByText('Does the headline hold up?')).toBeVisible()

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await expect(page.locator('[aria-label="1 unresolved comment"]')).toBeVisible()

    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await page.getByRole('button', { name: 'Resolve' }).click()
    await expect(page.getByText('Resolved')).toBeVisible()

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await expect(page.locator('[aria-label$="unresolved comment"]')).toHaveCount(0)
})

test('an external reviewer comment joins the thread and the activity feed names it', async ({
    browser,
    page,
}) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { projectId, postId } = await createDraftPost(page)

    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await page.getByRole('button', { name: 'Post actions' }).click()
    await page.getByRole('menuitem', { name: 'Share for review' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Reviewer name').fill('Camille Roux')
    await dialog.getByRole('button', { name: 'Create link' }).click()
    const linkField = dialog.getByRole('textbox', { name: 'Link', exact: true })
    await expect(linkField).toHaveValue(/\/review\/[A-Za-z0-9_-]{43}$/)
    const reviewPath = new URL(await linkField.inputValue()).pathname
    await page.keyboard.press('Escape')

    const reviewerContext = await browser.newContext()
    try {
        const reviewPage = await reviewerContext.newPage()
        await reviewPage.goto(reviewPath)
        await reviewPage.getByLabel('Your comment').fill('The middle repeats itself.')
        await reviewPage.getByRole('button', { name: 'Add comment' }).click()
        await expect(
            reviewPage.locator('p.comment-body').filter({ hasText: 'The middle repeats itself.' })
        ).toBeVisible()
    } finally {
        await reviewerContext.close()
    }

    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await expect(page.getByText('The middle repeats itself.')).toBeVisible()
    await expect(page.getByText('External reviewer')).toBeVisible()

    await page.goto(`/dashboard/projects/${projectId}/activity`)
    await expect(page.getByRole('heading', { name: 'Project activity' })).toBeVisible()
    await expect(page.getByText('Comment added')).toBeVisible()
    await expect(page.getByText('Camille Roux')).toBeVisible()
})

test('assigning a post narrows the queue to mine, and an idea becomes a post', async ({ page }) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { projectId, postId } = await createDraftPost(page)
    const session = await page.request.get('/api/auth/get-session')
    const { user } = (await session.json()) as { user: { name: string } }

    // Before assignment the Assigned-to-me queue is empty.
    await page.goto(`/dashboard/projects/${projectId}/queue?assignee=me`)
    await expect(page.getByText('Thread draft', { exact: false }).first()).toHaveCount(0)

    // Assign the post to myself from the post page picker.
    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await page.getByRole('combobox', { name: 'Assignee' }).click()
    await page.getByRole('option', { name: user.name }).click()
    await expect(page.getByRole('combobox', { name: 'Assignee' })).toContainText(user.name)

    // The filtered queue now shows it; the activity feed names the assignment.
    await page.goto(`/dashboard/projects/${projectId}/queue?assignee=me`)
    await expect(page.getByText('Thread draft', { exact: false }).first()).toBeVisible()
    await page.goto(`/dashboard/projects/${projectId}/activity`)
    await expect(page.getByText('Assigned to ')).toBeVisible()

    // Capture an idea, then open it as a post in the composer.
    await page.goto(`/dashboard/projects/${projectId}/ideas`)
    await expect(page.getByRole('heading', { name: 'Ideas' })).toBeVisible()
    await page.getByLabel('New idea').fill('Ask the pilot about the last crossing.')
    await page.getByRole('button', { name: 'Add' }).click()
    await expect(page.getByText('Ask the pilot about the last crossing.')).toBeVisible()
    await page.getByRole('link', { name: 'Turn into a post' }).click()
    await expect(page).toHaveURL(new RegExp(`/posts/[A-Za-z0-9-]+$`))
    await expect(page.getByText('Ask the pilot about the last crossing.').first()).toBeVisible()
})

test('a solo project shows no team machinery until an external reviewer comments', async ({
    browser,
    page,
}) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { projectId, postId } = await createDraftPost(page, { teammate: false })

    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await expect(page.getByRole('heading', { name: 'Discussion' })).toHaveCount(0)
    await expect(page.getByLabel('Your comment')).toHaveCount(0)
    // Project activity is always available in navigation, even for a solo author.
    await expect(page.getByRole('link', { name: 'Project activity' })).toHaveAttribute(
        'href',
        `/dashboard/projects/${projectId}/activity`
    )
    await expect(page.getByRole('combobox', { name: 'Assignee' })).toHaveCount(0)

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await page.getByRole('button', { name: 'Filter' }).click()
    await expect(page.getByText('Assigned to me', { exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await page.getByRole('button', { name: 'Post actions' }).click()
    await page.getByRole('menuitem', { name: 'Share for review' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Reviewer name').fill('Camille Roux')
    await dialog.getByRole('button', { name: 'Create link' }).click()
    const linkField = dialog.getByRole('textbox', { name: 'Link', exact: true })
    await expect(linkField).toHaveValue(/\/review\/[A-Za-z0-9_-]{43}$/)
    const reviewPath = new URL(await linkField.inputValue()).pathname
    await page.keyboard.press('Escape')

    const reviewerContext = await browser.newContext()
    try {
        const reviewPage = await reviewerContext.newPage()
        await reviewPage.goto(reviewPath)
        await reviewPage.getByLabel('Your comment').fill('The middle repeats itself.')
        await reviewPage.getByRole('button', { name: 'Add comment' }).click()
        await expect(
            reviewPage.locator('p.comment-body').filter({ hasText: 'The middle repeats itself.' })
        ).toBeVisible()
    } finally {
        await reviewerContext.close()
    }

    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await expect(page.getByRole('heading', { name: 'Discussion' })).toBeVisible()
    await expect(page.getByText('The middle repeats itself.')).toBeVisible()
    await expect(page.getByText('External reviewer')).toBeVisible()
})
