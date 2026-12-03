import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { composerText } from './support/post-editor'

test.use({ timezoneId: 'UTC' })

// CONTENT-764 (ADR-107): deleting a post moves it to a trash it can be restored from, cancels
// what is still scheduled, says a published post stays on the platform, and a post link to a
// deleted post says where it went.
test('moves posts to the trash, restores them and deletes them permanently', async ({ page }) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    await page.goto('/')
    const account = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Morgan Ellis',
            email: `morgan-trash-${suffix}@postdot.local`,
            password: 'broadcast-password',
        },
    })
    expect(account.ok()).toBe(true)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Spring campaign', timeZone: 'UTC' },
    })
    const { project } = await created.json()
    const api = `/api/projects/${project.id}`
    const names = ['Product announcements', 'Community newsletter']
    const channels: string[] = []
    for (const name of names) {
        const response = await page.request.post(`${api}/channels`, {
            data: { name, profile: 'manual-message' },
        })
        expect(response.ok()).toBe(true)
        channels.push((await response.json()).channel.id)
    }
    const at = Date.UTC(2028, 3, 14, 9)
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
    const scheduled = await createPost('The spring catalogue opens on Monday.')
    const published = await createPost('Our spring catalogue is live.')
    const publishedUrl = 'https://social.example/@postdot/spring'
    const recorded = await page.request.post(
        `${api}/publications/${published.publications[0]!.id}/publish`,
        { data: { externalUrl: publishedUrl } }
    )
    expect(recorded.ok()).toBe(true)

    // The post page names the scheduled channels the deletion cancels.
    await page.goto(`/dashboard/projects/${project.id}/posts/${scheduled.post.id}`)
    await expect(composerText(page)).toBeVisible()
    await page.getByRole('button', { name: 'Delete post', exact: true }).click()
    const dialog = page.locator('[data-post-delete-dialog]')
    await expect(dialog.getByRole('heading')).toHaveText('Move this post to the trash?')
    await expect(dialog).toContainText('These 2 scheduled channels are cancelled:')
    for (const name of names) await expect(dialog.getByText(name, { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Move to trash', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/projects/${project.id}/queue`))
    await expect(
        page.locator('[data-slot="toast"]').getByText('Post moved to the trash.')
    ).toBeVisible()
    await expect(page.locator(`[data-queue-post-group="${scheduled.post.id}"]`)).toHaveCount(0)

    // The trash lists it with Restore; restoring keeps its cancelled channels cancelled.
    await page.getByRole('tab', { name: /^Deleted/ }).click()
    const trashed = page.locator(`[data-post-trash-item="${scheduled.post.id}"]`)
    await expect(trashed).toContainText('The spring catalogue opens on Monday.')
    await expect(trashed).toContainText('Deleted by Morgan Ellis')
    await trashed.getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(page.locator('[data-slot="toast"]').getByText('Post restored.')).toBeVisible()
    await expect(trashed).toHaveCount(0)
    await page.getByRole('tab', { name: /^Cancelled/ }).click()
    await expect(page.locator(`[data-queue-post-group="${scheduled.post.id}"]`)).toBeVisible()

    // A published post: the confirmation says it stays on the platform and links to it.
    await page.goto(`/dashboard/projects/${project.id}/queue?filter=published`)
    // UX-774: post actions are in the row's menu.
    await page
        .locator(`[data-queue-post-group="${published.post.id}"] [data-publication-row-actions]`)
        .click()
    await page.locator(`[data-queue-delete-post="${published.post.id}"]`).click()
    const publishedDialog = page.locator('[data-post-delete-dialog]')
    await expect(publishedDialog).toContainText('Published on this channel:')
    await expect(publishedDialog).toContainText('The post stays on the platform.')
    await expect(
        publishedDialog.getByRole('link', { name: 'View on the platform' })
    ).toHaveAttribute('href', publishedUrl)
    await publishedDialog.getByRole('button', { name: 'Move to trash', exact: true }).click()
    await expect(publishedDialog).toHaveCount(0)

    // A link to a deleted post says where it went and offers Restore.
    await page.goto(`/dashboard/projects/${project.id}/posts/${published.post.id}`)
    await expect(page.locator('[data-post-in-trash]')).toContainText('This post is in the trash')
    await page.getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Our spring catalogue is live.'
    )

    // Deleting permanently is confirmed and cannot be undone.
    const removed = await page.request.delete(`${api}/posts/${published.post.id}`, {
        data: { expectedPublishedPublicationIds: [published.publications[0]!.id] },
    })
    expect(removed.ok()).toBe(true)
    await page.goto(`/dashboard/projects/${project.id}/queue?filter=deleted`)
    const item = page.locator(`[data-post-trash-item="${published.post.id}"]`)
    await item.getByRole('button', { name: 'Delete permanently', exact: true }).click()
    const purgeDialog = page.locator('[data-post-purge-dialog]')
    await expect(purgeDialog.getByRole('heading')).toHaveText('Delete this post permanently?')
    await expect(purgeDialog).toContainText('it stays on that platform')
    await purgeDialog.getByRole('button', { name: 'Delete permanently', exact: true }).click()
    await expect(
        page.locator('[data-slot="toast"]').getByText('Post deleted permanently.')
    ).toBeVisible()
    await expect(page.locator('[data-post-trash-empty]')).toBeVisible()
})

test('lets owners open published post removal to editors', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await page.goto('/')
    const account = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Sam Porter',
            email: `sam-policy-${suffix}@postdot.local`,
            password: 'broadcast-password',
        },
    })
    expect(account.ok()).toBe(true)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Policy project', timeZone: 'UTC' },
    })
    const { project } = await created.json()
    await page.goto(`/dashboard/projects/${project.id}/access`)
    const toggle = page.locator('[data-project-policy-editors-remove-published]')
    await expect(page.getByText('Editors can remove published posts from Postdot')).toBeVisible()
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
    const policy = await page.request.get(`/api/projects/${project.id}/policy`)
    expect((await policy.json()).policy).toEqual({ editorsCanRemovePublishedPosts: true })
})
