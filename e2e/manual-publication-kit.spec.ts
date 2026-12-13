import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { expect, test, type Page } from '@playwright/test'

import AxeBuilder from './support/accessibility'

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
    await expect(page.locator('[data-manual-kit-action="download-all"]')).toHaveCount(0)
    await page.keyboard.press('Escape')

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
