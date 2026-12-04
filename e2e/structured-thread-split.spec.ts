import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'

// GH #147: a thread written as one text with markers can be split into thread messages, after a
// preview, and the split can be undone.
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
        publications: { id: string }[]
        structureWarnings: unknown[]
    }
    expect(created.structureWarnings).toHaveLength(1)

    await page.goto(`/dashboard/projects/${projectId}/publications/${created.publications[0]!.id}`)
    const suggestion = page.locator('[data-thread-split-suggestion]')
    await expect(suggestion).toContainText(en.thread_split_hint)
    await suggestion.getByRole('button', { name: en.thread_split_action, exact: true }).click()

    const dialog = page.locator('[data-thread-split-dialog]')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('[data-thread-split-message]')).toHaveCount(3)
    await expect(dialog.locator('[data-thread-split-reply]')).toContainText(
        en.thread_split_reply_last
    )
    await expect(dialog.locator('[data-thread-split-quote]')).toContainText(
        "the founder's personal account"
    )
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
    await expect(suggestion).toHaveCount(0)
    await expect(page.locator('[data-preview-platform="x"]')).not.toContainText(
        'Big milestone on Postdot'
    )

    await page.getByRole('button', { name: en.common_undo, exact: true }).click()
    await expect(page.locator('[data-thread-split-suggestion]')).toBeVisible()
    await expect(editor.locator('[data-thread-message]')).toHaveCount(0)
})
