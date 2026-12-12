import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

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
    await page.locator('[data-publication-action="record-published"]').click()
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
