import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { authenticateAsAdmin } from './support/session'

test.use({ timezoneId: 'UTC' })

// journeys-01: one composition is one post. The composer autosave is a real server
// draft listed in Drafts, but saving or scheduling from the composer must promote
// that copy, never leave it behind as a second same-titled post.
test('one composition stays one post from autosave through save and schedule', async ({ page }) => {
    test.setTimeout(180_000)
    await authenticateAsAdmin(page)
    const suffix = randomUUID().slice(0, 8)
    const created = await page.request.post('/api/projects', {
        data: { name: `Single post project ${suffix}`, timeZone: 'UTC' },
    })
    expect(created.ok()).toBe(true)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelNames = ['Spring tide on Mastodon', 'Spring tide on LinkedIn']
    const channelIds: string[] = []
    for (const name of channelNames) {
        const response = await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name, profile: 'manual-message' },
        })
        expect(response.ok()).toBe(true)
        channelIds.push(((await response.json()) as { channel: { id: string } }).channel.id)
    }

    const title = `Single post journey ${suffix}`
    const body = 'One composition, one post, whatever the entry point.'
    const composerDraftPath = `/api/projects/${project.id}/publication-composer-draft`
    const readComposerDraft = async () =>
        ((await (await page.request.get(composerDraftPath)).json()) as { draft: unknown }).draft
    const postsWithTitle = async () => {
        const response = await page.request.get(
            `/api/projects/${project.id}/publications?limit=100`
        )
        expect(response.ok()).toBe(true)
        const { publications } = (await response.json()) as {
            publications: { postId: string; postTitle?: string | null }[]
        }
        return [
            ...new Set(
                publications.filter(item => item.postTitle === title).map(item => item.postId)
            ),
        ]
    }

    await page.goto(`/dashboard/projects/${project.id}/publications/new`)
    await page.getByRole('button', { name: `Add ${channelNames[1]}`, exact: true }).click()
    await page
        .getByRole('textbox', { name: en.publication_new_optional_source_title, exact: true })
        .fill(title)
    const editor = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    const autosaved = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === composerDraftPath &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await editor.fill(body)
    await autosaved
    await expect(page.getByText(en.publication_new_autosave_saved, { exact: true })).toBeVisible()
    expect(await readComposerDraft()).not.toBeNull()

    // The autosave is listed in Drafts while the composition is unfinished.
    await page.goto(`/dashboard/projects/${project.id}/queue`)
    await expect(page.getByRole('link', { name: title, exact: true })).toBeVisible()

    // Reopen, keep the restored copy, then save as a draft: the autosave is promoted.
    await page.goto(`/dashboard/projects/${project.id}/publications/new`)
    const keep = page.getByRole('button', { name: en.editor_keep_changes, exact: true })
    if (await keep.isVisible().catch(() => false)) await keep.click()
    await expect(editor).toHaveText(body)
    await page.getByRole('button', { name: en.publication_new_create_draft, exact: true }).click()
    await expect
        .poll(async () => readComposerDraft(), { message: 'autosave consumed by the save' })
        .toBeNull()
    await expect.poll(postsWithTitle).toHaveLength(1)
    const [postId] = await postsWithTitle()
    await expect(page).toHaveURL(new RegExp(`/posts/${postId}`))

    // Scheduling both channels of the saved draft stays on the same post.
    for (const [index, channelName] of channelNames.entries()) {
        await scheduleChannel(page, project.id, channelIds[index]!, channelName)
    }
    await expect.poll(postsWithTitle).toHaveLength(1)
    expect(await readComposerDraft()).toBeNull()

    // The queue row opens the scheduled post, not a stale draft copy.
    await page.goto(`/dashboard/projects/${project.id}/queue`)
    await page.getByRole('link').filter({ hasText: title }).first().click()
    await expect(page).toHaveURL(new RegExp(`/posts/${postId}`))
    await expect(page.getByText(en.publication_state_queued, { exact: true }).first()).toBeVisible()
})

async function scheduleChannel(
    page: Page,
    projectId: string,
    channelId: string,
    channelName: string
) {
    await page.getByRole('button', { name: `${channelName}: When and how`, exact: true }).click()
    // Both channels' triggers stay mounted; the one being scheduled is still unset.
    await page
        .getByRole('button', { name: en.editor_deliver_at, exact: true })
        .filter({ hasText: en.date_time_picker_placeholder })
        .click()
    // The calendar opens focused on today; two days ahead at 10:00 is always future.
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    const time = page
        .getByRole('dialog', { name: en.date_time_picker_date, exact: true })
        .getByRole('textbox', { name: en.date_time_picker_time, exact: true })
    await time.fill('10:00 am')
    await time.press('Enter')
    await expect
        .poll(async () => {
            const response = await page.request.get(
                `/api/projects/${projectId}/publications?channelId=${channelId}&limit=100`
            )
            const { publications } = (await response.json()) as {
                publications: { scheduledAt: number | null }[]
            }
            return publications[0]?.scheduledAt ?? null
        })
        .not.toBeNull()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
}
