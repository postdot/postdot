import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { renderCatalogMessage } from './support/catalog'
import { captureEvidenceScreenshot } from './support/evidence'
import { composerText } from './support/post-editor'
import { authenticateAsAdmin, signUpFreshAccount } from './support/session'

// How work is retired without losing it: a project is retired, restored and then confirmed
// permanently gone, and a post moves to a trash it can be restored from, cancelling what it
// still had scheduled and telling a deleted-post link where it went.

test.use({ timezoneId: 'UTC' })

for (const [locale, messages] of [
    ['en', en],
    ['fr', fr],
] as const) {
    test(`retires and restores a project, then confirms permanent removal in ${locale}`, async ({
        page,
    }, info) => {
        const signup = await page.request.post('/api/auth/sign-up/email', {
            data: {
                name: 'Lifecycle operator',
                email: `lifecycle-${randomUUID()}@example.test`,
                password: 'lifecycle-browser-password-123',
            },
        })
        expect(signup.status()).toBe(200)
        const name = `Disposable ${randomUUID().slice(0, 8)}`
        const created = await page.request.post('/api/projects', { data: { name } })
        expect(created.status()).toBe(201)
        const { project } = await created.json()
        const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name: 'Retained manual channel' },
        })
        expect(channelResponse.status()).toBe(201)
        const { channel } = await channelResponse.json()
        const postResponse = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                sourceContent: {
                    body: { format: 'plain_text', text: 'Retained publication' },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            },
        })
        expect(postResponse.status()).toBe(201)
        const { publications } = await postResponse.json()
        await page.addInitScript(value => localStorage.setItem('PARAGLIDE_LOCALE', value), locale)
        await page.goto(`/dashboard/projects/${project.id}/settings`)
        const section = page.getByRole('region', { name: messages.lifecycle_title })
        await section.getByRole('button', { name: messages.common_archive, exact: true }).click()
        const dialog = page.locator('[data-slot="dialog-content"]')
        await expect(
            dialog.getByText(messages.lifecycle_no_scheduled, { exact: true })
        ).toBeVisible()
        await dialog
            .getByRole('button', { name: messages.lifecycle_archive_project, exact: true })
            .click()
        await expect(
            page.getByRole('status').filter({ hasText: messages.lifecycle_archived_notice })
        ).toBeVisible()
        expect(
            (
                await page.request.post(`/api/projects/${project.id}/channels`, {
                    data: { name: 'Blocked' },
                })
            ).status()
        ).toBe(409)
        await page.goto(`/dashboard/projects/${project.id}/publications/${publications[0].id}`)
        // A locked publication shows its content once, in the channel preview.
        await expect(page.locator('[data-composer-editor="true"]')).toContainText(
            'Retained publication'
        )
        await expect(page.locator('[contenteditable="true"]')).toHaveCount(0)
        await page.goto(`/dashboard/projects/${project.id}/publications/new`)
        await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${project.id}/queue`))
        await page.getByRole('link', { name: messages.lifecycle_manage, exact: true }).click()
        const archived = page
            .getByRole('region', { name: messages.lifecycle_title })
            .filter({ hasText: name })
        await archived
            .getByRole('button', { name: messages.lifecycle_restore, exact: true })
            .click()
        await dialog.getByRole('button', { name: messages.lifecycle_restore, exact: true }).click()
        await expect(archived).toHaveCount(0)
        await page.goto(`/dashboard/projects/${project.id}/settings`)
        await section.getByRole('button', { name: messages.common_delete, exact: true }).click()
        await expect(
            dialog.getByRole('heading', { name: messages.lifecycle_delete, exact: true })
        ).toBeVisible()
        await expect(dialog.getByText(name, { exact: true })).toBeVisible()
        await expect(
            dialog.getByText(messages.lifecycle_no_scheduled, { exact: true })
        ).toBeVisible()
        await expect(dialog).not.toContainText(/audit|grant|pending work|the resource/i)
        await expect(
            dialog.getByRole('button', { name: messages.lifecycle_delete, exact: true })
        ).toBeDisabled()
        await dialog
            .getByLabel(
                renderCatalogMessage(messages.lifecycle_confirm_name, locale, { name: name }),
                { exact: true }
            )
            .fill(name)
        await page.setViewportSize({ width: 390, height: 844 })
        await captureEvidenceScreenshot(page, info, `deletion-${locale}-mobile.png`)
        await dialog.getByRole('button', { name: messages.lifecycle_delete, exact: true }).click()
        await expect(dialog).toHaveCount(0)
        await expect
            .poll(async () =>
                (await page.request.get('/api/projects?includeArchived=true'))
                    .json()
                    .then(body =>
                        body.projects.some((item: { id: string }) => item.id === project.id)
                    )
            )
            .toBe(false)
    })
}

for (const [locale, copy] of [
    ['en', en],
    ['fr', fr],
] as const) {
    test(`deletes a workspace with publication consequences and a typed name in ${locale}`, async ({
        page,
    }) => {
        const suffix = randomUUID().slice(0, 8)
        expect(
            (
                await page.request.post('/api/auth/sign-up/email', {
                    data: {
                        name: 'Workspace owner',
                        email: `workspace-delete-${suffix}@example.test`,
                        password: 'lifecycle-browser-password-123',
                    },
                })
            ).status()
        ).toBe(200)
        const name = `Disposable workspace ${suffix}`
        const { workspace } = await (
            await page.request.post('/api/workspaces', { data: { name } })
        ).json()
        const { project } = await (
            await page.request.post('/api/projects', {
                data: { name: 'Editorial', workspaceId: workspace.id },
            })
        ).json()
        const { channel } = await (
            await page.request.post(`/api/projects/${project.id}/channels`, {
                data: { name: 'Daily news' },
            })
        ).json()
        expect(
            (
                await page.request.post(`/api/projects/${project.id}/posts`, {
                    data: {
                        sourceContent: {
                            body: { format: 'plain_text', text: 'Scheduled news' },
                            media: [],
                        },
                        publications: [
                            {
                                channelId: channel.id,
                                deliveryMode: 'manual',
                                scheduledAt: Date.now() + 86_400_000,
                            },
                        ],
                    },
                })
            ).status()
        ).toBe(201)
        await page.addInitScript(value => localStorage.setItem('PARAGLIDE_LOCALE', value), locale)
        await page.goto(
            `/dashboard/settings/workspace/settings?workspaceId=${workspace.id}&projectId=${project.id}`
        )
        await page.getByRole('button', { name: copy.common_delete, exact: true }).click()
        const dialog = page.locator('[data-slot="dialog-content"]')
        const consequences = dialog.locator('[data-lifecycle-consequences] > p')
        await expect(consequences).toHaveCount(3)
        await expect(consequences.first()).toHaveText(
            renderCatalogMessage(copy.lifecycle_scheduled_pending, locale, { count: 1, total: 1 })
        )
        await expect(consequences.nth(1)).toHaveText(
            renderCatalogMessage(copy.lifecycle_workspace_channels_deleted, locale, {
                count: 1,
                total: 1,
            })
        )
        await expect(dialog).not.toContainText(/audit|grant|pending work|the resource/i)
        const confirm = dialog.getByRole('button', { name: copy.lifecycle_delete, exact: true })
        await expect(confirm).toBeDisabled()
        await dialog
            .getByLabel(renderCatalogMessage(copy.lifecycle_confirm_name, locale, { name: name }), {
                exact: true,
            })
            .fill(name)
        await expect(confirm).toBeDisabled()
        await dialog
            .getByRole('checkbox', { name: copy.lifecycle_cancel_pending, exact: true })
            .check()
        await expect(consequences.first()).toHaveText(
            renderCatalogMessage(copy.lifecycle_scheduled_cancelled, locale, { count: 1, total: 1 })
        )
        await expect(confirm).toBeEnabled()
        await confirm.click()
        await expect(dialog).toHaveCount(0)
        await expect(page).toHaveURL(/\/dashboard\/settings\/archives\?/)
        await expect
            .poll(async () =>
                (await (await page.request.get('/api/workspaces')).json()).workspaces.some(
                    (item: { id: string }) => item.id === workspace.id
                )
            )
            .toBe(false)
    })
}

// Folded from post-trash.spec.ts.
// CONTENT-764 (ADR-107): deleting a post moves it to a trash it can be restored from, cancels
// what is still scheduled, says a published post stays on the platform, and a post link to a
// deleted post says where it went.
test('moves posts to the trash, restores them and deletes them permanently', async ({ page }) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    await signUpFreshAccount(page, {
        name: 'Morgan Ellis',
        email: `morgan-trash-${suffix}@postdot.local`,
        password: 'broadcast-password',
    })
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
    const undone = await createPost('The catalogue needs one more proof.')
    const published = await createPost('Our spring catalogue is live.')
    const publishedUrl = 'https://social.example/@postdot/spring'
    const recorded = await page.request.post(
        `${api}/publications/${published.publications[0]!.id}/publish`,
        { data: { externalUrl: publishedUrl } }
    )
    expect(recorded.ok()).toBe(true)

    // Undoing right away brings back what was scheduled as drafts, never as cancelled in silence.
    await page.goto(`/dashboard/projects/${project.id}/posts/${undone.post.id}`)
    await page.getByRole('button', { name: 'Post actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Move to trash', exact: true }).click()
    await page
        .locator('[data-post-delete-dialog]')
        .getByRole('button', { name: 'Move to trash', exact: true })
        .click()
    await page
        .locator('[data-slot="toast"]')
        .getByRole('button', { name: 'Undo', exact: true })
        .click()
    await expect(
        page.locator('[data-slot="toast"]').getByText(en.publication_restored)
    ).toBeVisible()
    const back = await page.request.get(`${api}/publications?limit=100`)
    const states = ((await back.json()).publications as { postId: string; state: string }[])
        .filter(item => item.postId === undone.post.id)
        .map(item => item.state)
    expect(states).toEqual(['draft', 'draft'])

    // The post page names the scheduled channels the deletion cancels.
    await page.goto(`/dashboard/projects/${project.id}/posts/${scheduled.post.id}`)
    await expect(composerText(page)).toBeVisible()
    // Deleting is in the page menu, beside the next step rather than at its weight
    // (ADR-103 §5, audit D4).
    await page.getByRole('button', { name: 'Post actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Move to trash', exact: true }).click()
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

    // A published post: the confirmation says it stays on the platform and links to it. The
    // queue lists it once with its channels (QA1A-25), so it is reached from All rather than
    // from a state tab that would count the post in one place only.
    await page.goto(`/dashboard/projects/${project.id}/queue`)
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
    await authenticateAsAdmin(page)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Policy project', timeZone: 'UTC' },
    })
    const { project } = await created.json()
    // A policy acts on the project, so it lives in Project settings, not on People (audit T4).
    await page.goto(`/dashboard/projects/${project.id}/settings`)
    const toggle = page.locator('[data-project-policy-editors-remove-published]')
    await expect(page.getByText('Editors can remove published posts from Postdot')).toBeVisible()
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
    const policy = await page.request.get(`/api/projects/${project.id}/policy`)
    expect((await policy.json()).policy).toEqual({
        editorsCanRemovePublishedPosts: true,
        latePostLimitMinutes: 360,
    })

    // How late a post may still leave sits in the same policy, and changes alone.
    const limit = page.locator('#project-policy-late')
    await expect(limit).toHaveText('6 hours')
    await limit.click()
    await page.getByRole('option', { name: 'Always publish', exact: true }).click()
    await expect(limit).toHaveText('Always publish')
    await expect
        .poll(
            async () =>
                (await (await page.request.get(`/api/projects/${project.id}/policy`)).json()).policy
        )
        .toEqual({ editorsCanRemovePublishedPosts: true, latePostLimitMinutes: null })
    await page.reload()
    await expect(limit).toHaveText('Always publish')
})
