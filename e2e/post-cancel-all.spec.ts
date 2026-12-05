import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { composerText, openAllChannels } from './support/post-editor'

test.use({ timezoneId: 'UTC' })

// UX-743: one step cancels a post on every channel, the cancelled post is shown rather than
// edited, it leaves the active queue, and an empty post is told inline only on save.
test('cancels a whole post, settles it read-only and moves it out of the active queue', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const suffix = randomUUID().slice(0, 8)
    await page.goto('/')
    const account = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Riley Chen',
            email: `riley-cancel-${suffix}@postdot.local`,
            password: 'broadcast-password',
        },
    })
    expect(account.ok()).toBe(true)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Launch communications', timeZone: 'UTC' },
    })
    const { project } = await created.json()
    const api = `/api/projects/${project.id}`
    const names = ['Product announcements', 'Community newsletter', 'Field notes']
    const channels: string[] = []
    for (const name of names) {
        const response = await page.request.post(`${api}/channels`, {
            data: { name, profile: 'manual-message' },
        })
        expect(response.ok()).toBe(true)
        channels.push((await response.json()).channel.id)
    }
    const at = Date.UTC(2028, 10, 22, 10)
    const createPost = async (text: string) => {
        const response = await page.request.post(`${api}/posts`, {
            data: {
                sourceContent: { body: { format: 'plain_text', text }, media: [] },
                publications: channels.map((channelId, index) => ({
                    channelId,
                    deliveryMode: 'manual',
                    targetContent: { body: text, media: [] },
                    scheduledAt: at + index * 3_600_000,
                })),
            },
        })
        expect(response.ok()).toBe(true)
        return (await response.json()) as {
            post: { id: string }
            publications: { id: string }[]
        }
    }
    const cancelled = await createPost('The autumn release opens on Monday.')
    const kept = await createPost('Join the launch briefing on Tuesday.')

    // An empty post is a normal state while writing; it is refused inline only on save.
    await page.goto(`/dashboard/projects/${project.id}/posts/${kept.post.id}`)
    const keptText = await openAllChannels(page)
    await keptText.fill('')
    await page.waitForTimeout(1_200)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await page.locator('[data-post-save]').click()
    await expect(page.locator('[data-post-source-required]')).toHaveText(
        'Add content or at least one media attachment.'
    )
    await keptText.fill('Join the launch briefing on Wednesday.')
    await expect(page.locator('[data-post-source-required]')).toHaveCount(0)
    await page.locator('[data-publication-discard-action]').click()

    await page.goto(`/dashboard/projects/${project.id}/posts/${cancelled.post.id}`)
    await expect(composerText(page)).toBeVisible()
    await page.getByRole('button', { name: 'Cancel all', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading')).toHaveText('Cancel 3 scheduled channels?')
    for (const name of names) await expect(dialog.getByText(name, { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel 3 channels', exact: true }).click()
    await expect(
        page.locator('[data-slot="toast"]').getByText('3 channels cancelled.')
    ).toBeVisible()

    // Nothing on "All channels" can reach a channel: the text is shown, not edited.
    await expect(page.locator('[data-post-locked-notice]')).toContainText(
        'cancelled on every channel'
    )
    await expect(page.locator('[data-editor-scope]:not([hidden]) [contenteditable]')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Cancel all', exact: true })).toHaveCount(0)
    for (const name of names)
        await expect(
            page.locator('[data-channel-selected]').filter({ hasText: name })
        ).toContainText('Cancelled')

    // Cancelled work leaves the active queue and stays under its own filter.
    await page.goto(`/dashboard/projects/${project.id}/queue`)
    await expect(page.locator(`[data-queue-post-group="${kept.post.id}"]`)).toBeVisible()
    await expect(page.locator(`[data-queue-post-group="${cancelled.post.id}"]`)).toHaveCount(0)
    await page.getByRole('tab', { name: /^Cancelled/ }).click()
    await expect(page.locator(`[data-queue-post-group="${cancelled.post.id}"]`)).toBeVisible()
    await expect(page.locator(`[data-queue-post-group="${kept.post.id}"]`)).toHaveCount(0)

    // A channel filter shows part of a post; Cancel all still names every scheduled channel.
    await page.goto(`/dashboard/projects/${project.id}/queue?channelId=${channels[0]}`)
    // UX-774: post actions are in the row's menu.
    await page
        .locator(`[data-queue-post-group="${kept.post.id}"] [data-publication-row-actions]`)
        .click()
    await page.locator(`[data-queue-cancel-post="${kept.post.id}"]`).click()
    const queueDialog = page.getByRole('dialog')
    await expect(queueDialog.getByRole('heading')).toHaveText('Cancel 3 scheduled channels?')
    for (const name of names)
        await expect(queueDialog.getByText(name, { exact: true })).toBeVisible()
    await queueDialog.getByRole('button', { name: 'Keep scheduled', exact: true }).click()
    await expect(queueDialog).toHaveCount(0)

    // The cancelled post is reused as a new draft post; the original is unchanged.
    await page.goto(`/dashboard/projects/${project.id}/posts/${cancelled.post.id}`)
    await page.getByRole('button', { name: 'Duplicate as draft', exact: true }).click()
    await expect(page).not.toHaveURL(new RegExp(cancelled.post.id))
    await expect(composerText(page)).toHaveText('The autumn release opens on Monday.')
    for (const name of names)
        await expect(
            page.locator('[data-channel-selected]').filter({ hasText: name })
        ).toContainText('Draft')
})
