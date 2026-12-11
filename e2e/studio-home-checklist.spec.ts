import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { authenticateAsAdmin } from './support/session'

test('walks the first-run checklist, then lands on the all-projects home', async ({ page }) => {
    test.setTimeout(90_000)
    const suffix = randomUUID().slice(0, 8)
    const firstProjectName = `Alpha launch ${suffix}`
    const secondProjectName = `Beta launch ${suffix}`
    const channelName = `Release notes ${suffix}`

    // A fresh signup joins the shared default workspace as an operator, which
    // would make the checklist steps read other tests' data. Isolate this user
    // in a fresh workspace and scope the journey to it.
    const { page: userPage, context, workspaceId } = await createIsolatedUserPage(page, suffix)
    const page2 = userPage
    await page2.goto(`/dashboard?workspaceId=${workspaceId}&projectId=none`)

    // A brand-new user sees the checklist with creating a project as the one action.
    const checklist = page2.getByRole('region', { name: en.checklist_title, exact: true })
    await expect(checklist).toBeVisible()
    await checklist.getByRole('button', { name: en.checklist_step_project, exact: true }).click()

    const dialog = page2.getByRole('dialog', { name: en.nav_new_project_title, exact: true })
    await expect(dialog).toBeVisible()
    await dialog.getByPlaceholder(en.nav_project_name, { exact: true }).fill(firstProjectName)
    await dialog.getByRole('button', { name: en.nav_add_project, exact: true }).click()

    // The new project's calendar asks for a channel first; the checklist waits on Overview.
    await expect(page2.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
    await expect(page2.getByText('Add your first channel', { exact: true })).toBeVisible()
    const firstProjectId = page2.url().match(/\/projects\/([^/]+)\/overview/)?.[1]
    expect(firstProjectId).toBeTruthy()

    const channelId = await createManualChannel(page2, firstProjectId!, channelName)
    await page2.goto(`/dashboard/projects/${firstProjectId}/overview`)
    await expect(page2.getByRole('region', { name: en.checklist_title, exact: true })).toBeVisible()
    // Every step stays listed so the header count matches the visible rows;
    // the waiting step is the draft with its action at the row's right edge.
    const afterChannel = page2.getByRole('region', { name: en.checklist_title, exact: true })
    for (const label of [
        en.checklist_step_project,
        en.checklist_step_channel,
        en.checklist_step_draft,
        en.checklist_step_scheduled,
        en.agent_connect_title,
    ]) {
        await expect(afterChannel.getByText(label, { exact: true })).toBeVisible()
    }
    await expect(afterChannel.getByText(en.checklist_step_draft, { exact: true })).toBeVisible()
    const draftAction = afterChannel.getByRole('button', {
        name: en.checklist_action_draft,
        exact: true,
    })
    await expect(draftAction).toBeVisible()
    const draftActionBox = await draftAction.boundingBox()
    const checklistBox = await afterChannel.boundingBox()
    expect(draftActionBox).not.toBeNull()
    expect(checklistBox).not.toBeNull()
    expect(draftActionBox!.x + draftActionBox!.width).toBeGreaterThan(
        checklistBox!.x + checklistBox!.width - 40
    )
    // With no publications yet, the checklist replaces the empty status guidance.
    await expect(page2.locator('[data-overview-status="true"]')).toHaveCount(0)

    // Writing a draft ticks the draft step; a scheduled post ticks the next one.
    await createDraft(page2, firstProjectId!, channelId, false)
    await page2.goto(`/dashboard/projects/${firstProjectId}/overview`)
    const afterDraft = page2.getByRole('region', { name: en.checklist_title, exact: true })
    await expect(afterDraft.getByText(en.checklist_step_scheduled, { exact: true })).toBeVisible()
    await expect(
        afterDraft.getByRole('button', { name: en.checklist_action_schedule, exact: true })
    ).toBeVisible()

    await createDraft(page2, firstProjectId!, channelId, true)
    await page2.goto(`/dashboard/projects/${firstProjectId}/overview`)
    const afterSchedule = page2.getByRole('region', { name: en.checklist_title, exact: true })
    await expect(afterSchedule.getByText(en.agent_connect_title, { exact: true })).toBeVisible()
    // Once work is scheduled, the status summary stays beside the checklist.
    await expect(page2.locator('[data-overview-status="true"]')).toBeVisible()

    // The optional agent step opens the existing connect dialog from the checklist.
    await afterSchedule
        .getByRole('button', { name: en.checklist_action_connect, exact: true })
        .click()
    const agentDialog = page2.getByRole('dialog', { name: en.agent_connect_title, exact: true })
    await expect(agentDialog).toBeVisible()
    await page2.keyboard.press('Escape')
    await expect(agentDialog).toBeHidden()

    // Dismissing the checklist keeps the overview status guidance.
    await afterSchedule.getByRole('button', { name: en.checklist_dismiss, exact: true }).click()
    await expect(page2.getByRole('region', { name: en.checklist_title, exact: true })).toHaveCount(
        0
    )
    await expect(page2.locator('[data-overview-status="true"]')).toBeVisible()

    // A second project turns the bare dashboard into the all-projects home.
    const secondCreated = await page2.request.post('/api/projects', {
        data: { name: secondProjectName, workspaceId },
    })
    expect(secondCreated.status()).toBe(201)

    await page2.goto(`/dashboard?workspaceId=${workspaceId}`)
    await expect(
        page2.getByRole('heading', { name: en.nav_all_projects, exact: true })
    ).toBeVisible()
    await expect(
        page2.getByText(en.projects_home_next_label, { exact: false }).first()
    ).toBeVisible()
    const firstRow = page2.getByRole('link', { name: new RegExp(firstProjectName) })
    await expect(firstRow).toBeVisible()
    await expect(page2.getByRole('link', { name: new RegExp(secondProjectName) })).toBeVisible()

    // The explicit all-projects entry the links back to the project list
    // send (projectId=none) shows the same home rows, not the plain picker.
    await page2.goto(`/dashboard?workspaceId=${workspaceId}&projectId=none`)
    await expect(
        page2.getByRole('heading', { name: en.nav_all_projects, exact: true })
    ).toBeVisible()
    await expect(
        page2.getByText(en.projects_home_next_label, { exact: false }).first()
    ).toBeVisible()
    await expect(page2.getByRole('link', { name: new RegExp(firstProjectName) })).toBeVisible()

    // A row opens that project's usual calendar view.
    await firstRow.click()
    await expect(page2).toHaveURL(new RegExp(`/dashboard/projects/${firstProjectId}/overview$`))
    await expect(page2.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
    await context.close()
})

test('shows one empty-state row on an empty overview after the checklist is dismissed', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const suffix = randomUUID().slice(0, 8)
    const { page: userPage, context, workspaceId } = await createIsolatedUserPage(page, suffix)

    const created = await userPage.request.post('/api/projects', {
        data: { name: `Empty launch ${suffix}`, workspaceId },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    await createManualChannel(userPage, project.id, `Release notes ${suffix}`)

    await userPage.goto(`/dashboard/projects/${project.id}/overview`)
    const checklist = userPage.getByRole('region', { name: en.checklist_title, exact: true })
    await expect(checklist).toBeVisible()
    // While the checklist guides, neither empty row duplicates it.
    await expect(userPage.locator('[data-overview-status="true"]')).toHaveCount(0)
    await expect(userPage.getByText(en.overview_no_publications, { exact: true })).toHaveCount(0)

    await checklist.getByRole('button', { name: en.checklist_dismiss, exact: true }).click()
    await expect(checklist).toHaveCount(0)
    // Exactly one guidance row remains: the empty state with its action.
    await expect(userPage.getByText(en.overview_no_publications, { exact: true })).toBeVisible()
    await expect(
        userPage
            .locator('main [data-empty-state]')
            .getByRole('button', { name: en.overview_new_publication, exact: true })
    ).toBeVisible()
    await expect(userPage.locator('[data-overview-status="true"]')).toHaveCount(0)
    await expect(userPage.getByText(en.overview_status_nothing_next, { exact: true })).toHaveCount(
        0
    )

    // The phone calendar reads as an agenda. It keeps its controls but never
    // repeats the page's message with an empty illustration of its own.
    await userPage.setViewportSize({ width: 390, height: 844 })
    await userPage.goto(`/dashboard/projects/${project.id}/overview?view=agenda`)
    await expect(userPage.getByText(en.overview_no_publications, { exact: true })).toBeVisible()
    await expect(userPage.getByText(en.calendar_no_events, { exact: true })).toHaveCount(0)
    await expect(userPage.locator('main [data-empty-state]')).toHaveCount(1)

    // Switching to month keeps the grid, guidance row and all.
    await userPage.goto(`/dashboard/projects/${project.id}/overview?view=month`)
    await expect(userPage.getByText(en.overview_no_publications, { exact: true })).toBeVisible()
    await expect(userPage.getByRole('gridcell').first()).toBeVisible()
    await context.close()
})

async function createIsolatedUserPage(adminPage: Page, suffix: string) {
    await authenticateAsAdmin(adminPage)
    const email = `home-checklist-${suffix}@postdot.local`
    const password = 'home-checklist-password'
    const workspace = await adminPage.request.post('/api/workspaces', {
        data: { name: `Isolated home ${suffix}` },
    })
    expect(workspace.status()).toBe(201)
    const workspaceBody = (await workspace.json()) as { workspace: { id: string } }

    const member = await adminPage.request.post('/api/access/members', {
        data: { email, name: `Home checklist ${suffix}`, password, joinDefaultWorkspace: false },
    })
    expect(member.status()).toBe(201)

    const invitation = await adminPage.request.post(
        `/api/workspaces/${workspaceBody.workspace.id}/invitations`,
        { data: { email, role: 'admin' } }
    )
    expect(invitation.status()).toBe(201)
    const invitationBody = (await invitation.json()) as { invitation: { id: string } }

    const context = await adminPage.context().browser()!.newContext()
    const userPage = await context.newPage()
    const signIn = await userPage.request.post('/api/auth/sign-in/email', {
        data: { email, password },
    })
    expect(signIn.status()).toBe(200)
    const accepted = await userPage.request.post('/api/auth/organization/accept-invitation', {
        data: { invitationId: invitationBody.invitation.id },
    })
    expect(accepted.status()).toBe(200)
    return { page: userPage, context, workspaceId: workspaceBody.workspace.id }
}

async function createManualChannel(page: Page, projectId: string, name: string): Promise<string> {
    const created = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name, profile: 'manual-message' },
    })
    expect(created.status()).toBe(201)
    const listed = await page.request.get(`/api/projects/${projectId}/channels`)
    expect(listed.status()).toBe(200)
    const body = (await listed.json()) as { channels: Array<{ id: string; name: string }> }
    const channel = body.channels.find(item => item.name === name)
    expect(channel).toBeTruthy()
    return channel!.id
}

async function createDraft(
    page: Page,
    projectId: string,
    channelId: string,
    scheduled: boolean
): Promise<string> {
    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            title: scheduled ? 'Scheduled announcement' : 'Launch announcement',
            sourceContent: {
                body: { text: 'Our launch announcement goes here.', format: 'plain_text' },
                media: [],
            },
            publications: [
                {
                    channelId,
                    deliveryMode: 'manual',
                    ...(scheduled ? { scheduledAt: Date.now() + 60 * 60 * 1000 } : {}),
                },
            ],
        },
    })
    expect(created.status()).toBe(201)
    const body = (await created.json()) as { publications: Array<{ id: string }> }
    expect(body.publications).toHaveLength(1)
    return body.publications[0]!.id
}
