import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { authenticateAsAdmin } from './support/session'

// What the composer owes the copy a person already typed: autosave is a server draft listed
// in Drafts while the composition is unfinished, saving or scheduling promotes it into one
// post instead of leaving a second same-titled copy behind, and a draft with no channel
// survives a workspace switch and asks before Escape discards it.

test.use({ timezoneId: 'UTC' })

// PUB-10 / onboarding-10: the composer autosave is a server draft on this Postdot (per
// user and project), honestly labelled "Draft saved", a recovery copy, not a queue
// draft. It survives leaving and returning (also across workspaces), and Escape asks
// before discarding instead of silently losing work.
test('keeps a no-channel draft across a workspace switch and asks before discarding', async ({
    page,
}) => {
    test.setTimeout(120_000)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Draft lifecycle reviewer',
                    email: `draft-life-${randomUUID()}@example.test`,
                    password: 'draft-lifecycle-password',
                },
            })
        ).status()
    ).toBe(200)

    const { workspaces } = (await (await page.request.get('/api/workspaces')).json()) as {
        workspaces: { id: string; name: string }[]
    }
    const workspace = workspaces[0]!
    const otherCreatedWorkspace = await page.request.post('/api/workspaces', {
        data: { name: 'Elsewhere desk' },
    })
    expect(otherCreatedWorkspace.status()).toBe(201)
    const { workspace: otherWorkspace } = (await otherCreatedWorkspace.json()) as {
        workspace: { id: string }
    }
    expect(otherWorkspace.id).not.toBe(workspace.id)

    const created = await page.request.post('/api/projects', {
        data: { name: 'No channel desk', workspaceId: workspace.id },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const otherCreated = await page.request.post('/api/projects', {
        data: { name: 'Other workspace desk', workspaceId: otherWorkspace.id },
    })
    expect(otherCreated.status()).toBe(201)
    const { project: otherProject } = (await otherCreated.json()) as {
        project: { id: string }
    }
    expect(otherProject.id.length).toBeGreaterThan(0)

    const draftPath = `/api/projects/${project.id}/publication-composer-draft`
    await page.goto(`/dashboard/projects/${project.id}/publications/new`)
    const editor = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })

    const saved = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === draftPath &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await editor.fill('A draft with nowhere to go yet')
    await saved
    // The label says where the copy lives: this browser and this Postdot, not the queue.
    await expect(page.getByText(en.publication_new_autosave_saved, { exact: true })).toBeVisible()
    const { draft } = (await (await page.request.get(draftPath)).json()) as {
        draft: { content: { postContent: string } } | null
    }
    expect(draft?.content.postContent).toBe('A draft with nowhere to go yet')
    const queueDrafts = await page.request.get(
        `/api/projects/${project.id}/publications?state=draft&limit=100`
    )
    expect(queueDrafts.status()).toBe(200)
    expect(((await queueDrafts.json()) as { publications: unknown[] }).publications).toHaveLength(0)

    // Switching workspace through the project picker's workspace section, away
    // and back, restores the text.
    const projectSelector = page.getByRole('combobox', {
        name: en.nav_select_project,
        exact: true,
    })
    const firstWorkspaceName = workspaces[0]!.name
    await projectSelector.click()
    await expect(page.locator('[data-picker-workspace="true"]')).toContainText(firstWorkspaceName)
    await page.getByRole('button', { name: en.nav_switch_workspace, exact: true }).click()
    await page.getByRole('button', { name: /Elsewhere desk/ }).click()

    await projectSelector.click()
    await expect(page.locator('[data-picker-workspace="true"]')).toContainText('Elsewhere desk')
    await page.getByRole('button', { name: en.nav_switch_workspace, exact: true }).click()
    await page.getByRole('button', { name: new RegExp(firstWorkspaceName) }).click()
    await projectSelector.click()
    await expect(page.locator('[data-picker-workspace="true"]')).toContainText(firstWorkspaceName)
    await page.keyboard.press('Escape')
    await projectSelector.click()
    await page.getByRole('option', { name: /No channel desk/ }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${project.id}/`))
    await page.goto(`/dashboard/projects/${project.id}/publications/new`)
    await expect(editor).toHaveText('A draft with nowhere to go yet')

    // Escape asks. Keeping leaves everything where it was.
    await editor.click()
    await page.keyboard.press('Escape')
    const dialog = page.getByRole('dialog', { name: en.publication_new_discard_title })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(en.publication_new_discard_description)
    await dialog.getByRole('button', { name: en.editor_keep_changes, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(editor).toHaveText('A draft with nowhere to go yet')

    // Discarding from Escape removes the copy and leaves a blank composer.
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: en.editor_discard_changes, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(editor).toHaveText('')
    await expect
        .poll(
            async () =>
                ((await (await page.request.get(draftPath)).json()) as { draft: unknown }).draft
        )
        .toBeNull()
    await page.reload()
    await expect(editor).toHaveText('')
})

// Folded from composer-single-post.spec.ts.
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

// The phone app writes the same draft. What it says for one network alone has no field in the
// new-post page yet: Studio keeps it while the person writes, and publishes it with the rest.
test('a draft begun on the phone keeps its GIF and what it says for one network until it is posted', async ({
    page,
}) => {
    await authenticateAsAdmin(page)
    const made = await page.request.post('/api/projects', { data: { name: 'Two screens desk' } })
    expect(made.status()).toBe(201)
    const { project } = (await made.json()) as { project: { id: string } }
    const base = `/api/projects/${project.id}`
    const channelMade = await page.request.post(`${base}/channels`, {
        data: { name: 'Community desk', profile: 'mastodon' },
    })
    expect(channelMade.status()).toBe(201)
    const { channel } = (await channelMade.json()) as { channel: { id: string } }
    const poll = { options: ['Tutorials', 'Stories'], expiresIn: 604_800 }
    const gif = {
        provider: 'klipy',
        id: 'cat-1',
        url: 'https://klipy.example/cat.gif',
        title: 'A dancing cat',
        previewUrl: 'https://klipy.example/cat-small.gif',
    }
    const saved = await page.request.put(`${base}/publication-composer-draft`, {
        data: {
            expectedRevision: 0,
            content: {
                postTitle: '',
                postContent: 'Begun on the phone',
                sourceMedia: [],
                sourceGif: gif,
                publicationTargets: [
                    {
                        id: `phone-${channel.id}`,
                        channelId: channel.id,
                        content: '',
                        thread: [{ text: 'And a reply' }],
                        deliveryMode: 'manual',
                        scheduledAt: '2099-01-07T09:00',
                        fields: { '/poll': poll },
                    },
                ],
                publicationTagIds: [],
                defaultDeliveryMode: 'manual',
                defaultScheduledAt: '2099-01-07T12:00',
                customizedTargetIds: [`phone-${channel.id}`],
                customizedContentTargetIds: [],
                activePublicationTabId: `phone-${channel.id}`,
                publishNow: true,
            },
        },
    })
    expect(saved.status()).toBe(200)

    await page.goto(`/dashboard/projects/${project.id}/publications/new`)
    const editor = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    await expect(editor).toHaveText('Begun on the phone')
    await expect(page.locator('[data-post-gif-tile]')).toBeVisible()
    const written = page.waitForResponse(
        response =>
            response.url().endsWith('/publication-composer-draft') &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await editor.fill('Finished in Studio')
    const updated = await (await written).json()
    expect(updated.draft.content).toMatchObject({
        publishNow: true,
        defaultScheduledAt: '2099-01-07T12:00',
        customizedTargetIds: [`phone-${channel.id}`],
        publicationTargets: [{ scheduledAt: '2099-01-07T09:00' }],
    })

    // An idea only carries the shared words. The channel's reply and poll still need the draft.
    await page.getByRole('button', { name: en.composer_more_actions_label }).click()
    await page.getByRole('menuitem', { name: new RegExp(en.composer_save_as_idea_label) }).click()
    await expect(page).toHaveURL(/\/ideas$/)
    const retained = await page.request.get(`${base}/publication-composer-draft`)
    expect((await retained.json()).draft?.content.publicationTargets[0]).toMatchObject({
        thread: [{ text: 'And a reply' }],
        fields: { '/poll': poll },
    })
    await page.goto(`/dashboard/projects/${project.id}/publications/new`)
    await expect(editor).toHaveText('Finished in Studio')

    const created = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === `${base}/posts` &&
            response.request().method() === 'POST'
    )
    await page.getByRole('button', { name: en.publication_new_create_draft, exact: true }).click()
    const answer = await created
    expect(answer.status()).toBe(201)
    const { post, publications } = (await answer.json()) as {
        post: { sourceContent: { gif?: unknown } }
        publications: { id: string }[]
    }
    expect(post.sourceContent.gif).toEqual(gif)
    const { editor: stored } = (await (
        await page.request.get(`${base}/publications/${publications[0]!.id}/editor`)
    ).json()) as { editor: { draft: { content: object } } }
    expect(stored.draft.content).toMatchObject({
        text: 'Finished in Studio',
        thread: [{ text: 'And a reply' }],
        poll,
    })
})
