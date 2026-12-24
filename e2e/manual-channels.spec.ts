import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { expect, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'

// A channel published by hand, with no publisher behind it: the rules it can inherit from a
// platform, the kit that copies text and media for a person to paste, recording a publication
// that already happened, and undoing a mistaken record from the queue or the publication page.

// ISSUE-208: a manual publication is recreated by hand, so its text and media leave Postdot in
// one action each, from the post page.
async function uploadImage(page: Page, projectId: string, filename: string) {
    const bytes = await readFile(
        new URL('../apps/web/src/assets/sample-social-portrait.jpg', import.meta.url)
    )
    const response = await page.request.post(`/api/projects/${projectId}/media/uploads`, {
        data: {
            originalFilename: filename,
            contentType: 'image/jpeg',
            expectedSize: bytes.length,
            defaultAccessibilityText: 'A portrait in warm light',
        },
    })
    expect(response.status()).toBe(201)
    const { upload } = await response.json()
    expect(
        (
            await page.request.put(`/api/projects/${projectId}/media/uploads/${upload.intentId}`, {
                data: bytes,
            })
        ).status()
    ).toBe(200)
    const finalized = await page.request.post(
        `/api/projects/${projectId}/media/uploads/${upload.intentId}/finalize`
    )
    expect(finalized.status()).toBe(200)
    return (await finalized.json()).media.asset.id as string
}

test('copies the text and media of a manual publication from the post page', async ({
    page,
    browserName,
}) => {
    test.setTimeout(60_000)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Hand publisher',
                    email: `kit-${randomUUID()}@example.test`,
                    password: 'hand-publisher-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Hand desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Hand channel' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    const assetId = await uploadImage(page, project.id, 'portrait.jpg')
    const text = 'First line\n\nSecond line with a link https://example.test'
    const postResponse = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            sourceContent: {
                body: { format: 'plain_text', text },
                media: [{ assetId }],
            },
            publications: [
                { channelId: channel.id, deliveryMode: 'manual', scheduledAt: Date.now() + 1_500 },
            ],
        },
    })
    expect(postResponse.ok()).toBe(true)
    const { publications } = (await postResponse.json()) as { publications: { id: string }[] }
    await expect
        .poll(async () => {
            const due = await page.request.get(`/api/projects/${project.id}/publications/due`)
            return ((await due.json()) as { publications: { id: string }[] }).publications.length
        })
        .toBe(1)

    if (browserName === 'chromium') {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    }
    await page.goto(`/dashboard/projects/${project.id}/publications/${publications[0]!.id}`)
    // UX-774: the content is shown once, as the platform shows it, and each block carries its
    // own copy action (no separate "content to copy" block).
    const view = page.locator('[data-channel-read-view]')
    await expect(view).toBeVisible()
    await expect(page.locator('[data-manual-publication-kit]')).toHaveCount(0)

    const accessibility = await new AxeBuilder({ page })
        .include('[data-channel-read-view]')
        .withRules(['label-content-name-mismatch'])
        .analyze()
    expect(accessibility.violations).toEqual([])

    // The copy action appears on hover and stays reachable from the keyboard.
    const copyText = view.getByRole('button', { name: 'Copy text', exact: true })
    await expect(copyText).toHaveCSS('opacity', '0')
    await copyText.focus()
    await expect(copyText).toHaveCSS('opacity', '1')
    await page.keyboard.press('Enter')
    await expect(view.getByRole('status').filter({ hasText: 'Copied' })).toHaveCount(1)
    if (browserName === 'chromium') {
        // Line breaks survive, so the post reads the same on the platform.
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text)
    }

    const item = view.locator(`[data-preview-media-tools="${assetId}"]`)
    await item.hover()
    const download = page.waitForEvent('download')
    await item.getByRole('button', { name: 'Download portrait.jpg' }).click()
    expect((await download).suggestedFilename()).toBe('portrait.jpg')

    await item.getByRole('button', { name: 'ALT, copy the description of portrait.jpg' }).click()
    if (browserName === 'chromium') {
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
            'A portrait in warm light'
        )
        await item.getByRole('button', { name: 'Copy image portrait.jpg' }).click()
        // The JPEG is converted, because the clipboard only carries PNG images reliably.
        await expect
            .poll(() =>
                page.evaluate(async () =>
                    (await navigator.clipboard.read()).flatMap(entry => [...entry.types])
                )
            )
            .toContain('image/png')
    }

    // One image: no "download all" in the channel menu, which would only repeat the download.
    await page.locator('[data-channel-active] [data-publication-row-actions]').click()
    // Escape pressed before the menu is there closes nothing, and the menu then covers the page.
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    await expect(page.locator('[data-manual-kit-action="download-all"]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    const pill = page.locator(`[data-publication-id="${publications[0]!.id}"]`)
    await page.locator('[data-publication-action="record-published"]').click()
    // The channel menu is built from the publication's state, so wait for the pill to turn
    // Published before opening it: opened earlier, it still offers the actions of the old state.
    await expect(pill).toContainText(/published/i)
    await page.locator('[data-channel-active] [data-publication-row-actions]').click()
    await expect(page.locator('[data-publication-action="undo-publish"]')).toBeVisible()
    await page.keyboard.press('Escape')
    // Published work is no longer copied by hand.
    await expect(view.locator('[data-preview-copy]')).toHaveCount(0)
})

// Folded from manual-platform-channels.spec.ts.

// GH #146: a channel published by hand keeps its platform's rules, preview and thread messages,
// and a generic one can take a platform without losing its text.
async function createAccountAndProject(page: Page) {
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Hand publisher',
                    email: `manual-platform-${randomUUID()}@example.test`,
                    password: 'hand-publisher-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Hand desk' } })
    expect(created.status()).toBe(201)
    return ((await created.json()) as { project: { id: string } }).project.id
}

const fill = (message: string, values: Record<string, string>) =>
    Object.entries(values).reduce(
        (text, [key, value]) => text.replaceAll(`{${key}}`, value),
        message
    )

test('creates an X channel published by hand and copies its thread message by message', async ({
    page,
    browserName,
}) => {
    test.setTimeout(90_000)
    const projectId = await createAccountAndProject(page)
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: en.channel_add, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: en.channel_x_profile, exact: true }).click()
    await expect(dialog.getByText(en.channel_publishing, { exact: true })).toBeVisible()
    await dialog.getByRole('radio', { name: en.channel_publishing_by_hand, exact: true }).click()
    await expect(
        dialog.getByText(fill(en.channel_by_hand_platform_help, { platform: 'X' }))
    ).toBeVisible()
    await expect(
        dialog.getByText(fill(en.channel_platform_setup_missing, { platform: 'X' }))
    ).toHaveCount(0)
    await dialog.getByLabel(en.channel_name, { exact: true }).fill('X.com (@postdotapp) (manual)')
    await dialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    await expect(dialog).toBeHidden()

    const row = page.locator('[id^="publisher-connection-"]').filter({
        hasText: 'X.com (@postdotapp) (manual)',
    })
    await expect(row).toContainText(fill(en.channel_platform_by_hand, { platform: 'X' }))
    await expect(row.locator('[data-channel-avatar]')).toHaveAttribute('data-channel-profile', 'x')
    await expect(row.getByRole('button', { name: /connect/i })).toHaveCount(0)

    const { channels } = (await (
        await page.request.get(`/api/projects/${projectId}/channels`)
    ).json()) as { channels: { id: string; executionMode: string; profileId: string }[] }
    const channel = channels.find(item => item.profileId === 'x')!
    expect(channel.executionMode).toBe('manual')

    const messages = ['First message', 'Second message', 'Third message']
    const post = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: messages[0] }, media: [] },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    targetContent: {
                        text: messages[0],
                        media: [],
                        thread: messages.slice(1).map(text => ({ text })),
                    },
                },
            ],
        },
    })
    expect(post.status()).toBe(201)
    const automatic = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Never automatic' }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
        },
    })
    expect(automatic.ok()).toBe(false)
    const { publications } = (await post.json()) as { publications: { id: string }[] }

    if (browserName === 'chromium') {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    }
    await page.goto(`/dashboard/projects/${projectId}/publications/${publications[0]!.id}`)
    const preview = page.locator('[data-preview-platform="x"]')
    await expect(preview).toBeVisible()
    // X's actions, drawn with Postdot's own icons and no counts.
    for (const action of ['reply', 'repost', 'like', 'views', 'bookmark', 'share'])
        await expect(preview.locator(`[data-preview-action="${action}"]`)).toHaveCount(3)
    await expect(preview.locator('[data-thread-message]')).toHaveCount(2)
    for (const [index, text] of messages.entries()) {
        const copy = preview.getByRole('button', {
            name: fill(en.preview_copy_message, { number: String(index + 1) }),
            exact: true,
        })
        await copy.focus()
        await page.keyboard.press('Enter')
        if (browserName === 'chromium')
            expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text)
    }
    const accessibility = await new AxeBuilder({ page })
        .include('[data-publication-draft-preview]')
        .analyze()
    expect(accessibility.violations).toEqual([])
})

test('gives a generic channel published by hand the rules of a platform', async ({ page }) => {
    test.setTimeout(90_000)
    const projectId = await createAccountAndProject(page)
    const created = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'X.com (@postdotapp) (manuel)' },
    })
    expect(created.status()).toBe(201)
    const channelId = ((await created.json()) as { channel: { id: string } }).channel.id
    const text = 'One post, every channel.'
    const post = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text }, media: [] },
            publications: [{ channelId, deliveryMode: 'manual' }],
        },
    })
    expect(post.status()).toBe(201)
    const { publications } = (await post.json()) as { publications: { id: string }[] }

    await page.goto(`/dashboard/projects/${projectId}/channels`)
    const row = page.locator(`#publisher-connection-${channelId}`)
    // Never initials cut from punctuation: a neutral mark until a platform is chosen.
    await expect(row.locator('[data-channel-avatar]')).toHaveAttribute(
        'data-channel-fallback',
        'neutral'
    )
    await row
        .getByRole('button', {
            name: fill(en.channel_manage, { channel: 'X.com (@postdotapp) (manuel)' }),
        })
        .click()
    await page.getByRole('menuitem', { name: en.channel_choose_platform, exact: true }).click()
    // The confirmation toast is a dialog too.
    const dialog = page.locator('[data-slot="dialog-content"]')
    await expect(dialog.getByText(en.channel_choose_platform_description)).toBeVisible()
    await dialog.getByRole('radio', { name: en.channel_x_profile, exact: true }).click()
    await dialog
        .getByRole('button', {
            name: fill(en.channel_choose_platform_confirm, { platform: 'X' }),
            exact: true,
        })
        .click()
    await expect(dialog).toBeHidden()
    await expect(
        page.getByText(
            fill(en.channel_choose_platform_done, {
                channel: 'X.com (@postdotapp) (manuel)',
                platform: 'X',
            })
        )
    ).toBeVisible()
    await expect(row).toContainText(fill(en.channel_platform_by_hand, { platform: 'X' }))
    await expect(row.locator('[data-channel-avatar]')).toHaveAttribute('data-channel-profile', 'x')

    const editor = (await (
        await page.request.get(
            `/api/projects/${projectId}/publications/${publications[0]!.id}/editor`
        )
    ).json()) as { editor: { draft: { content: unknown } } }
    expect(editor.editor.draft.content).toEqual({ text, media: [] })
    await page.goto(`/dashboard/projects/${projectId}/publications/${publications[0]!.id}`)
    await expect(page.locator('[data-preview-platform="x"]')).toContainText(text)
})

// Folded from manual-publish-undo.spec.ts.

// ADR-103 §6: a one-click "Mark published" can be undone, from the list and from the page.
test('undoes a mistaken manual publication record from the queue and the publication page', async ({
    page,
}) => {
    test.setTimeout(60_000)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Undo reviewer',
                    email: `undo-${randomUUID()}@example.test`,
                    password: 'undo-reviewer-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Undo desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Hand channel' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    const scheduledAt = Date.now() + 1_500
    const postResponse = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Undo me' }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'manual', scheduledAt }],
        },
    })
    expect(postResponse.ok()).toBe(true)
    const { publications } = (await postResponse.json()) as { publications: { id: string }[] }
    const publicationId = publications[0]!.id
    await expect
        .poll(async () => {
            const due = await page.request.get(`/api/projects/${project.id}/publications/due`)
            return ((await due.json()) as { publications: { id: string }[] }).publications.length
        })
        .toBe(1)

    await page.goto(`/dashboard/projects/${project.id}/queue`)
    await page.getByRole('button', { name: 'Mark published', exact: true }).click()
    const toastAction = page.getByRole('button', { name: /^undo$/i })
    await expect(toastAction).toBeVisible()
    await toastAction.click()
    await expect(page.getByRole('button', { name: 'Mark published', exact: true })).toBeVisible()

    // The history tab lists published work, newest first, with undo for manual records.
    await page.getByRole('button', { name: 'Mark published', exact: true }).click()
    await page.getByRole('tab', { name: /^Published/ }).click()
    await expect(page).toHaveURL(/filter=published/)
    // UX-774: the correction is in the row's menu.
    await page.locator('[data-publication-row-actions]').first().click()
    const historyUndo = page.getByRole('menuitem', { name: /not published/i })
    await expect(historyUndo).toBeVisible()
    await historyUndo.click()
    await expect(page.getByText(/nothing published/i)).toBeVisible()

    await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
    const record = page.locator('[data-publication-action="record-published"]')
    await record.click()
    // The menu says what the page knows when it opens.
    await expect(record).toBeHidden()
    // UX-774: the undo is a rare correction, in the channel's menu.
    await page.locator('[data-channel-active] [data-publication-row-actions]').click()
    const undo = page.getByRole('menuitem', { name: /not published/i })
    await expect(undo).toBeVisible()
    await undo.click()
    await expect(page.locator('[data-publication-action="record-published"]')).toBeVisible()

    // The same operation is public API surface.
    expect(
        (
            await page.request.post(
                `/api/projects/${project.id}/publications/${publicationId}/publish/undo`
            )
        ).status()
    ).toBe(404)
})

// PUB-22 / PUB-03: publishing a future-scheduled manual post asks first, and undoing
// from its toast puts the pill back, in the queue too, across a reload, with no toast
// surviving the reload.
test('confirms a future manual publication and undoes it on the detail page and after reload', async ({
    page,
}) => {
    test.setTimeout(60_000)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Future publish reviewer',
                    email: `future-${randomUUID()}@example.test`,
                    password: 'future-publish-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Future desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Hand channel' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    const scheduledAt = Date.now() + 86_400_000
    const postResponse = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            sourceContent: {
                body: { format: 'plain_text', text: 'Future manual post' },
                media: [],
            },
            publications: [{ channelId: channel.id, deliveryMode: 'manual', scheduledAt }],
        },
    })
    expect(postResponse.ok()).toBe(true)
    const { publications } = (await postResponse.json()) as { publications: { id: string }[] }
    const publicationId = publications[0]!.id

    await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
    const pill = page.locator(`[data-publication-id="${publicationId}"]`)
    await expect(pill).toContainText(/scheduled/i)
    await page.locator('[data-publication-action="record-published"]').click()

    // The scheduled time is named, and cancelling changes nothing.
    const dialog = page.getByRole('dialog', { name: 'Mark published' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(/scheduled for/i)
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(pill).toContainText(/scheduled/i)

    // A refused publish is told inside the dialog, not behind it, and changes nothing.
    let failPublish = true
    await page.route(
        `**/api/projects/${project.id}/publications/${publicationId}/publish`,
        route => {
            if (failPublish)
                return route.fulfill({
                    status: 409,
                    json: { error: { code: 'write_conflict', message: 'State changed' } },
                })
            return route.continue()
        }
    )
    await page.locator('[data-publication-action="record-published"]').click()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Mark published', exact: true }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(pill).toContainText(/scheduled/i)

    failPublish = false
    await dialog.getByRole('button', { name: 'Mark published', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(pill).toContainText(/published/i)

    // Undo from the toast reverts the pill on this page, without reopening it.
    const toastAction = page.getByRole('button', { name: /^undo$/i })
    await expect(toastAction).toBeVisible()
    await toastAction.click()
    await expect(pill).toContainText(/scheduled/i)

    // The queue agrees, and a reload keeps the reverted state with no zombie toast.
    await page.goto(`/dashboard/projects/${project.id}/queue`)
    await expect(page.getByText('Future manual post')).toBeVisible()
    await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
    await page.reload()
    await expect(pill).toContainText(/scheduled/i)
    await expect(page.locator('[data-slot="toast"]')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^undo$/i })).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await expectNoHorizontalOverflow(page)
})
async function expectNoHorizontalOverflow(page: Page) {
    const layout = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
    }))
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth)
}
