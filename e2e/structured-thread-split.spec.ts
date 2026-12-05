import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'

// GH #147: a thread written as one text with markers can be split into thread messages, after a
// preview, and the split can be undone. GH #155: the post text is cleaned too, and the quote waits
// on the post instead of leaving with the undo.
const markedText = `[Post 1/3 - attach cover.png]
Most social schedulers glue an "AI rewrite" button onto a text box.

[Post 2/3]
The hard part isn't connecting a model. It's keeping a live queue safe.

[Post 3/3]
Same image, from one container to several replicas. Links in reply.

[Reply]
Docs & install: https://postdot.app/docs/installation/

---

[Quote-tweet from the founder's personal account]
Big milestone on Postdot: connect your own model providers inside Studio.`

test('splits a marked thread into messages after a preview, and undoes it', async ({ page }) => {
    test.setTimeout(90_000)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Thread writer',
                    email: `thread-split-${randomUUID()}@example.test`,
                    password: 'thread-writer-password',
                },
            })
        ).status()
    ).toBe(200)
    const project = await page.request.post('/api/projects', { data: { name: 'Threads' } })
    const projectId = ((await project.json()) as { project: { id: string } }).project.id
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'X.com (@postdotapp)', profile: 'x', executionMode: 'manual' },
    })
    const channelId = ((await channel.json()) as { channel: { id: string } }).channel.id
    const post = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: markedText }, media: [] },
            publications: [{ channelId, deliveryMode: 'manual' }],
        },
    })
    expect(post.status()).toBe(201)
    const created = (await post.json()) as {
        post: { id: string }
        publications: { id: string }[]
        structureWarnings: unknown[]
    }
    expect(created.structureWarnings).toHaveLength(1)

    // GH #155: "All channels" points to the channel written as a thread.
    await page.goto(`/dashboard/projects/${projectId}/posts/${created.post.id}`)
    const hint = page.locator('[data-shared-thread-hint]')
    await expect(hint).toContainText(en.thread_split_hint)
    await hint.locator(`[data-shared-thread-split="${created.publications[0]!.id}"]`).click()

    const dialog = page.locator('[data-thread-split-dialog]')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('[data-thread-split-message]')).toHaveCount(3)
    await expect(dialog.locator('[data-thread-split-reply]')).toContainText(
        en.thread_split_reply_last
    )
    await expect(dialog.locator('[data-thread-split-quote]')).toContainText(
        "the founder's personal account"
    )
    const postTextOption = dialog.locator('[data-thread-split-post-text]')
    await expect(postTextOption.getByRole('checkbox')).toBeChecked()
    const accessibility = await new AxeBuilder({ page })
        .include('[data-thread-split-dialog]')
        .analyze()
    expect(accessibility.violations).toEqual([])
    await dialog.locator('[data-thread-split-apply]').click()
    await expect(dialog).toBeHidden()

    // Published by hand, so the reply closes the thread: messages 2, 3 and 4 follow the text.
    const editor = page.locator('[data-thread-editor]')
    await expect(editor.locator('[data-thread-message]')).toHaveCount(3)
    await expect(editor.locator('textarea').last()).toHaveValue(
        'Docs & install: https://postdot.app/docs/installation/'
    )
    const suggestion = page.locator('[data-thread-split-suggestion]')
    await expect(suggestion).toHaveCount(0)
    await expect(page.locator('[data-preview-platform="x"]')).not.toContainText(
        'Big milestone on Postdot'
    )
    // The quote is not lost: it waits on the post until it is posted from the other account.
    const quotes = page.locator('[data-post-pending-quotes]')
    await expect(quotes).toContainText('Big milestone on Postdot')
    await expect(quotes).toContainText(en.pending_quote_waiting)
    expect(
        (
            (await (
                await page.request.get(
                    `/api/projects/${projectId}/posts/${created.post.id}/pending-quotes`
                )
            ).json()) as { pendingQuotes: unknown[] }
        ).pendingQuotes
    ).toHaveLength(1)

    // The post text lost its markers too, so a channel added later starts clean.
    await page.getByRole('button', { name: en.publication_new_common_tab, exact: true }).click()
    const sharedText = page.locator('[data-editor-scope]:not([hidden])')
    await expect(sharedText).toContainText('Most social schedulers glue')
    await expect(sharedText).not.toContainText('[Post 1/3')
    await expect(hint).toHaveCount(0)

    await page.getByRole('button', { name: en.common_undo, exact: true }).click()
    await expect(sharedText).toContainText('[Post 1/3')
    await expect(quotes).toHaveCount(0)
    // The channel has its markers back, so "All channels" offers the split again.
    await hint.locator(`[data-shared-thread-split="${created.publications[0]!.id}"]`).click()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
    await expect(page.locator('[data-thread-split-suggestion]')).toBeVisible()
    await expect(editor.locator('[data-thread-message]')).toHaveCount(0)
})

// GH #158: "Remove the markers" saves the quote first, then rewrites the post text as it is by then.
// Text typed while the quote saves stays, and another open tab sees the quote without a reload.
test('keeps text typed while the quote saves before the markers are removed', async ({
    page,
    context,
}) => {
    test.setTimeout(90_000)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Marker cleaner',
                    email: `thread-clean-${randomUUID()}@example.test`,
                    password: 'marker-cleaner-password',
                },
            })
        ).status()
    ).toBe(200)
    const project = await page.request.post('/api/projects', { data: { name: 'Markers' } })
    const projectId = ((await project.json()) as { project: { id: string } }).project.id
    // LinkedIn takes no thread, so "All channels" offers to remove the markers.
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'LinkedIn', profile: 'linkedin', executionMode: 'manual' },
    })
    const channelId = ((await channel.json()) as { channel: { id: string } }).channel.id
    const post = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: markedText }, media: [] },
            publications: [{ channelId, deliveryMode: 'manual' }],
        },
    })
    expect(post.status()).toBe(201)
    const postId = ((await post.json()) as { post: { id: string } }).post.id
    const postUrl = `/dashboard/projects/${projectId}/posts/${postId}`

    const other = await context.newPage()
    await other.goto(postUrl)
    await expect(other.locator('[data-shared-thread-hint]')).toBeVisible()
    await expect(other.locator('[data-post-pending-quotes]')).toHaveCount(0)

    await page.goto(postUrl)
    const editor = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    await expect(editor).toHaveAttribute('contenteditable', 'true')
    // The quote is held on its way to the server until the typing below is done.
    let release!: () => void
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    let quoteRequested!: () => void
    const requested = new Promise<void>(resolve => {
        quoteRequested = resolve
    })
    await page.route(`**/api/projects/${projectId}/posts/${postId}/pending-quotes`, async route => {
        if (route.request().method() !== 'POST') return route.continue()
        quoteRequested()
        await held
        await route.continue()
    })
    await page.locator('[data-shared-thread-clean]').click()
    await requested
    await editor.getByText('onto a text box.', { exact: false }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Typed while saving.')
    release()

    await expect(editor).not.toContainText('[Post 1/3')
    await expect(editor).toContainText('onto a text box. Typed while saving.')
    await expect(editor).toContainText('Links in reply.')
    await expect(editor).not.toContainText('Big milestone on Postdot')
    await expect(page.locator('[data-post-pending-quotes]')).toContainText(
        'Big milestone on Postdot'
    )
    // The other tab is told through the post's live updates.
    await expect(other.locator('[data-post-pending-quotes]')).toContainText(
        'Big milestone on Postdot'
    )
    await other.close()
})
