import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }

// PUB-10 / onboarding-10: the composer autosave is a server draft on this Postdot (per
// user and project), honestly labelled "Draft saved" — a recovery copy, not a queue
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
    const form = page.locator('[data-new-publication-form="true"]')
    await expect(form).not.toHaveAttribute('inert', '')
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
    await expect(page.locator('#new-publication-autosave-status')).toHaveText(
        en.publication_new_autosave_saved
    )
    const { draft } = (await (await page.request.get(draftPath)).json()) as {
        draft: { content: { postContent: string } } | null
    }
    expect(draft?.content.postContent).toBe('A draft with nowhere to go yet')
    const queueDrafts = await page.request.get(
        `/api/projects/${project.id}/publications?state=draft&limit=100`
    )
    expect(queueDrafts.status()).toBe(200)
    expect(((await queueDrafts.json()) as { publications: unknown[] }).publications).toHaveLength(0)

    // Switching workspace through the header selector — away and back — restores the text.
    const workspaceSelector = page.getByRole('combobox', {
        name: en.nav_select_workspace,
        exact: true,
    })
    const firstWorkspaceName = workspaces[0]!.name
    await expect(workspaceSelector).toContainText(firstWorkspaceName)
    await workspaceSelector.click()
    await page.getByRole('option', { name: /Elsewhere desk/ }).click()
    await expect(workspaceSelector).toContainText('Elsewhere desk')
    await expect(page.locator('[data-context-kind="project"]')).not.toContainText('No channel desk')

    await workspaceSelector.click()
    await page.getByRole('option', { name: new RegExp(firstWorkspaceName) }).click()
    await expect(workspaceSelector).toContainText(firstWorkspaceName)
    const projectSelector = page.getByRole('combobox', {
        name: en.nav_select_project,
        exact: true,
    })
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
