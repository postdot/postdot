import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { openChannelOption } from './support/post-editor'
import { authenticateAsAdmin } from './support/session'

// Authoring one post that carries several messages: a thread with per-message validation on
// each channel that supports one, the same text split from markers with a preview and undo
// (GH #147, GH #155), and a post that quotes another channel post from the published picks.

for (const profile of ['x', 'bluesky', 'mastodon']) {
    test(`authors, reorders and retains a ${profile} thread with per-message validation`, async ({
        page,
    }, info) => {
        await page.addInitScript(() => {
            localStorage.setItem('PARAGLIDE_LOCALE', 'en')
            localStorage.setItem('postdot-theme', 'dark')
        })
        await authenticateAsAdmin(page)
        const { project } = await (
            await page.request.post('/api/projects', {
                data: { name: 'Thread authoring', timeZone: 'UTC' },
            })
        ).json()
        const { channel } = await (
            await page.request.post(`/api/projects/${project.id}/channels`, {
                data: { name: profile, profile },
            })
        ).json()
        const made = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: 'A complete thread',
                sourceContent: {
                    body: { text: 'The first message', format: 'plain_text' },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            },
        })
        expect(made.status()).toBe(201)
        const publication = (await made.json()).publications[0]
        const base = `/api/projects/${project.id}/publications/${publication.id}`
        await page.setViewportSize({ width: 1440, height: 1000 })
        await page.goto(`/dashboard/projects/${project.id}/publications/${publication.id}`)
        // The thread continues the first message inside the writing card (GH #50).
        const thread = page.locator('[data-thread-editor]')
        await expect(thread).toBeVisible()
        await thread.getByRole('button', { name: 'Add to thread', exact: true }).click()
        if (profile === 'mastodon') {
            // The visibility chip opens its control; an unset value reads "Not set", never the
            // internal sentinel value.
            const visibility = await openChannelOption(page, '/visibility')
            await expect(visibility.getByRole('combobox', { name: 'Visibility' })).toHaveText(
                'Not set'
            )
            await visibility.getByRole('combobox', { name: 'Visibility' }).click()
            await page.getByRole('option', { name: 'Public', exact: true }).click()
            await page.keyboard.press('Escape')
            await expect(page.locator('[data-channel-option="/visibility"]')).toContainText(
                'Public'
            )
        }
        await expect(thread.getByLabel('Message 2', { exact: true })).toHaveAttribute(
            'aria-invalid',
            'true'
        )
        const overLimit =
            profile === 'x'
                ? '日'.repeat(141)
                : profile === 'bluesky'
                  ? 'é'.repeat(301)
                  : 'a'.repeat(501)
        await thread.getByLabel('Message 2', { exact: true }).fill(overLimit)
        await expect(thread.getByLabel('Message 2', { exact: true })).toHaveAttribute(
            'aria-invalid',
            'true'
        )
        await expect
            .poll(async () =>
                (
                    await (await page.request.get(`${base}/editor`)).json()
                ).editor.draft.validationIssues.some((issue: { path: string }) =>
                    issue.path.startsWith('/thread')
                )
            )
            .toBe(true)
        const invalid = (await (await page.request.get(`${base}/editor`)).json()).editor
        const selection = await page.request.post(`${base}/draft/promote`, {
            data: { expectedRevision: invalid.draft.revision },
        })
        expect(selection.status()).toBe(400)
        await thread.getByLabel('Message 2', { exact: true }).fill('The second message')
        await thread.getByRole('button', { name: 'Add to thread', exact: true }).click()
        await thread.getByLabel('Message 3', { exact: true }).fill('The third message')
        const preview = page.locator('[data-thread-preview]')
        await expect(preview).toContainText('The second message')
        await expect(preview).toContainText('The third message')
        await thread.getByRole('button', { name: 'Move message 3 up', exact: true }).focus()
        await page.keyboard.press('Enter')
        await expect(thread.getByLabel('Message 2', { exact: true })).toHaveValue(
            'The third message'
        )
        // UX-774: replies follow the first post as a connected conversation, unnumbered.
        await expect(preview.locator('[data-thread-message]').first()).toContainText(
            'The third message'
        )
        await expect(preview.locator('[data-thread-line]')).toHaveCount(2)
        await expect(preview).not.toContainText('Message 2')
        await expect
            .poll(
                async () =>
                    (await (await page.request.get(`${base}/editor`)).json()).editor.draft.content
                        .thread
            )
            .toEqual([{ text: 'The third message' }, { text: 'The second message' }])
        await expect(page.getByText(/^(Saved|Changes pending|Not applied yet)$/)).toBeVisible()
        await page.reload()
        await expect(thread.getByLabel('Message 2', { exact: true })).toHaveValue(
            'The third message'
        )
        await expect(thread.getByLabel('Message 3', { exact: true })).toHaveValue(
            'The second message'
        )
        await captureEvidenceScreenshot(page, info, `${profile}-thread-desktop.png`, {
            fullPage: true,
        })
        await page.setViewportSize({ width: 390, height: 844 })
        await thread.scrollIntoViewIfNeeded()
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        )
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        await captureEvidenceScreenshot(page, info, `${profile}-thread-mobile.png`, {
            fullPage: true,
        })
        await thread.getByRole('button', { name: 'Remove message 2', exact: true }).click()
        await expect(thread.getByLabel('Message 2', { exact: true })).toHaveValue(
            'The second message'
        )
        await thread.getByRole('button', { name: 'Remove message 2', exact: true }).click()
        await expect(thread.getByRole('textbox')).toHaveCount(0)
        await expect(preview).toHaveCount(0)
        await expect
            .poll(
                async () =>
                    (await (await page.request.get(`${base}/editor`)).json()).editor.draft.content
                        .thread ?? null
            )
            .toBeNull()
    })
}

// Folded from structured-thread-split.spec.ts.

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

const overflowText = [
    'Field notes from launch week: the queue now schedules every channel on its own clock.',
    'A thread can follow a launch without waking anyone up at three in the morning.',
    "We also cut the composer's server round trips by keeping the draft in the browser.",
    'The next step is a calendar that reads the queue back to you, one channel at a time.',
    'Every part keeps its own media, its own count and its own place in the queue.',
    'Nothing is split silently: you choose it, you see it, and you can undo it.',
    'Replies carry their own attachments now, so a screenshot lands on the message it belongs to.',
    'The splitter reads sentence ends in every script we ship, from French to Arabic to Japanese.',
].join(' ')

// A text longer than one message on a channel that publishes threads: the composer offers
// the split, never applies it, keeps every part inside the platform's own limit, ends each
// part at a sentence, and previews the parts as the thread they become. Undo takes it back.
test('splits a text longer than one message into a thread on demand and previews every part', async ({
    page,
}) => {
    test.setTimeout(90_000)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Overflow writer',
                    email: `thread-overflow-${randomUUID()}@example.test`,
                    password: 'thread-overflow-password',
                },
            })
        ).status()
    ).toBe(200)
    const project = await page.request.post('/api/projects', { data: { name: 'Overflow' } })
    const projectId = ((await project.json()) as { project: { id: string } }).project.id
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'X.com (@postdotapp)', profile: 'x', executionMode: 'manual' },
    })
    const channelId = ((await channel.json()) as { channel: { id: string } }).channel.id
    const post = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: overflowText }, media: [] },
            publications: [{ channelId, deliveryMode: 'manual' }],
        },
    })
    expect(post.status()).toBe(201)
    const publication = ((await post.json()) as { publications: { id: string }[] }).publications[0]!
    const base = `/api/projects/${projectId}/publications/${publication.id}`
    const draft = async () =>
        (
            (await (await page.request.get(`${base}/editor`)).json()) as {
                editor: { draft: { content: Record<string, unknown> } }
            }
        ).editor.draft

    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/dashboard/projects/${projectId}/publications/${publication.id}`)
    const overflow = page.locator('[data-thread-overflow-split]')
    await expect(overflow).toContainText(en.thread_overflow_hint)
    const editor = page.locator('[data-thread-editor]')
    // Nothing is split for the writer: the thread still has no second message.
    await expect(editor.locator('[data-thread-message]')).toHaveCount(0)
    await expect(page.locator('[data-thread-preview]')).toHaveCount(0)

    await overflow.getByRole('button', { name: en.thread_overflow_action, exact: true }).click()
    await expect(overflow).toHaveCount(0)

    // Every part is an ordinary message of the thread, still inside X's own limit.
    const parts = await page
        .locator('[data-thread-editor] textarea')
        .evaluateAll(nodes => nodes.map(node => (node as HTMLTextAreaElement).value))
    expect(parts.length).toBeGreaterThan(1)
    // The messages are the tail of the text, in order and without a lost character: the first
    // message keeps the head.
    expect(overflowText.endsWith(parts.join(' '))).toBe(true)
    // Each part ends at a sentence, so nothing reads as cut mid-thought.
    expect(parts.every(part => part.endsWith('.'))).toBe(true)
    await expect(editor).not.toContainText(en.thread_message_invalid)
    await expect.poll(async () => (await draft()).content.thread).toHaveLength(parts.length)

    // The preview draws the same messages, each as its own post of the thread.
    const preview = page.locator('[data-thread-preview]')
    await expect(preview.locator('li[data-thread-message]')).toHaveCount(parts.length)
    await expect(preview).toContainText('Field notes from launch week')
    for (const part of parts) await expect(preview).toContainText(part)
    await expect(page.locator('[data-preview-left-out]')).toHaveCount(0)

    // Undo takes the whole change back in one step.
    await page.getByRole('button', { name: en.common_undo, exact: true }).click()
    await expect(editor.locator('[data-thread-message]')).toHaveCount(0)
    await expect(overflow).toContainText(en.thread_overflow_hint)
    await expect.poll(async () => (await draft()).content.thread ?? null).toBeNull()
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

// Folded from quote-posts.spec.ts.

const quotedUrl = 'https://x.com/postdot/status/1790000000000000001'

test('quotes a channel post picked from its published posts and previews the quoted card', async ({
    page,
}, info) => {
    await page.addInitScript(() => {
        localStorage.setItem('PARAGLIDE_LOCALE', 'en')
        localStorage.setItem('postdot-theme', 'dark')
    })
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Quote editor',
                    email: `quote-${randomUUID()}@example.test`,
                    password: 'quote-editor-password',
                },
            })
        ).status()
    ).toBe(200)
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'Quotes', timeZone: 'UTC' } })
    ).json()
    const { channel } = await (
        await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name: 'X', profile: 'x' },
        })
    ).json()
    const post = (title: string, text: string, scheduledAt?: number) =>
        page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title,
                sourceContent: { body: { text, format: 'plain_text' }, media: [] },
                publications: [
                    {
                        channelId: channel.id,
                        deliveryMode: 'manual',
                        ...(scheduledAt === undefined ? {} : { scheduledAt }),
                    },
                ],
            },
        })
    // An earlier post on the channel, published by hand, is offered as a quote target.
    const earlier = await post('Launch', 'We launched today', Date.now() + 60_000)
    expect(earlier.status(), await earlier.text()).toBe(201)
    const published = (await earlier.json()).publications[0]
    expect(
        (
            await page.request.post(
                `/api/projects/${project.id}/publications/${published.id}/publish`,
                { data: { externalUrl: quotedUrl, externalId: '1790000000000000001' } }
            )
        ).status()
    ).toBe(200)
    const made = await post('Follow-up', 'One week later')
    expect(made.status()).toBe(201)
    const publication = (await made.json()).publications[0]
    const base = `/api/projects/${project.id}/publications/${publication.id}`
    const draft = async () => (await (await page.request.get(`${base}/editor`)).json()).editor.draft

    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/dashboard/projects/${project.id}/publications/${publication.id}`)
    const chip = page.locator('[data-channel-option="/quoteUrl"]')
    await expect(chip).toHaveText('Post to quote')

    const popover = await openChannelOption(page, '/quoteUrl')
    const field = popover.getByRole('textbox', { name: 'Post to quote', exact: true })
    await expect(field).toHaveValue('')
    await popover.getByRole('button', { name: /We launched today/ }).click()
    await expect(field).toHaveValue(quotedUrl)
    const card = page.locator('[data-quote-preview]')
    await expect(card).toContainText('Quoted post')
    await expect(card).toContainText('@postdot')
    await expect(card).toHaveAttribute('href', quotedUrl)
    await expect.poll(async () => (await draft()).content.quoteUrl).toBe(quotedUrl)

    // A link that names no X post is reported beside the option before scheduling.
    await field.fill('https://example.com/not-a-post')
    await expect
        .poll(async () =>
            (await draft()).validationIssues.map((issue: { code: string }) => issue.code)
        )
        .toContain('quote.url_invalid')
    await expect(card).toHaveCount(1)
    await field.fill(quotedUrl)
    await expect.poll(async () => (await draft()).validationIssues).toEqual([])
    await page.keyboard.press('Escape')
    await expect(chip).toContainText('x.com/postdot/status')

    await captureEvidenceScreenshot(page, info, 'quote-desktop.png', { fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await chip.scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, info, 'quote-mobile.png', { fullPage: true })

    const reopened = await openChannelOption(page, '/quoteUrl')
    await reopened.getByRole('button', { name: 'Remove quote', exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect.poll(async () => (await draft()).content.quoteUrl ?? null).toBeNull()
})

test('a refused first comment leaves the original reply in the marked thread', async ({ page }) => {
    await authenticateAsAdmin(page)
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'Split with reply' } })
    ).json()
    const base = `/api/projects/${project.id}`
    const { channel } = await (
        await page.request.post(`${base}/channels`, {
            data: { name: 'Community', profile: 'bluesky' },
        })
    ).json()
    const text = '[Post 1/2]\nOpening\n\n[Post 2/2]\nClosing\n\n[Reply]\nThe promised detail'
    const made = await page.request.post(`${base}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
        },
    })
    expect(made.status()).toBe(201)
    const { publications } = await made.json()
    const path = `${base}/publications/${publications[0].id}/first-comment`
    await page.route(
        url => url.pathname === path,
        route =>
            route.request().method() === 'PUT'
                ? route.fulfill({ status: 409, json: {} })
                : route.continue()
    )
    await page.goto(`/dashboard/projects/${project.id}/publications/${publications[0].id}`)
    await page.getByRole('button', { name: en.thread_split_action, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: en.thread_split_action })
    await expect(dialog).toContainText(en.thread_split_reply_comment)
    const refusal = page.waitForResponse(
        response => new URL(response.url()).pathname === path && response.status() === 409
    )
    await dialog.getByRole('button', { name: en.thread_split_action }).click()
    await refusal
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('textbox', { name: 'Channel content', exact: true })).toContainText(
        'The promised detail'
    )
})
