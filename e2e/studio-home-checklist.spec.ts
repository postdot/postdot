import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { switchTheme } from './locale'
import { renderCatalogMessage } from './support/catalog'
import { captureEvidencePath } from './support/evidence'
import { fromStudio } from './support/origin'
import { authenticateAsAdmin } from './support/session'

// The home above the projects: the first-run checklist that walks a new installation to its
// first publication, and a search palette that crosses projects, people and invitation rows
// without leaving where the person is.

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

    // A brand-new user sees the checklist with creating a project as the one action:
    // the page header's button (QA1B-26), not a second button inside the checklist.
    const checklist = page2.getByRole('region', { name: en.checklist_title, exact: true })
    await expect(checklist).toBeVisible()
    await page2.getByRole('button', { name: en.nav_create_project, exact: true }).click()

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
    // Inside the project the guide rides along as a floating launcher with
    // its progress; opening it shows every step, the waiting draft step
    // carrying the one action.
    const afterChannel = await openGettingStarted(page2, 2)
    for (const label of [
        en.checklist_step_project,
        en.checklist_step_channel,
        en.checklist_step_draft,
        en.checklist_step_scheduled,
        en.agent_connect_title,
    ]) {
        await expect(afterChannel.getByText(label, { exact: true })).toBeVisible()
    }
    await expect(
        afterChannel.getByRole('button', { name: en.checklist_action_draft, exact: true })
    ).toBeVisible()
    await page2.keyboard.press('Escape')

    // Writing a draft ticks the draft step; a scheduled post ticks the next one.
    await createDraft(page2, firstProjectId!, channelId, false)
    await page2.goto(`/dashboard/projects/${firstProjectId}/overview`)
    const afterDraft = await openGettingStarted(page2, 3)
    await expect(afterDraft.getByText(en.checklist_step_scheduled, { exact: true })).toBeVisible()
    await expect(
        afterDraft.getByRole('button', { name: en.checklist_action_schedule, exact: true })
    ).toBeVisible()
    await page2.keyboard.press('Escape')

    await createDraft(page2, firstProjectId!, channelId, true)
    await page2.goto(`/dashboard/projects/${firstProjectId}/overview`)
    const afterSchedule = await openGettingStarted(page2, 4)
    await expect(afterSchedule.getByText(en.agent_connect_title, { exact: true })).toBeVisible()
    // Once work is scheduled, the page shows what goes out next beside the guide.
    await expect(
        page2.getByRole('region', { name: en.home_next_title, exact: true }).getByRole('link')
    ).toHaveCount(1)

    // The optional agent step opens the existing connect dialog from the checklist.
    await afterSchedule
        .getByRole('button', { name: en.checklist_action_connect, exact: true })
        .click()
    const agentDialog = page2.getByRole('dialog', { name: en.agent_connect_title, exact: true })
    await expect(agentDialog).toBeVisible()
    await page2.keyboard.press('Escape')
    await expect(agentDialog).toBeHidden()

    // Dismissing the checklist leaves the overview as it was.
    const reopened = await openGettingStarted(page2, 4)
    await reopened.getByRole('button', { name: en.checklist_dismiss, exact: true }).click()
    await expect(gettingStartedLauncher(page2)).toHaveCount(0)
    await expect(page2.getByRole('region', { name: en.home_next_title, exact: true })).toBeVisible()

    // A second project turns the bare dashboard into the all-projects home.
    const secondCreated = await page2.request.post('/api/projects', {
        data: { name: secondProjectName, workspaceId },
    })
    expect(secondCreated.status()).toBe(201)

    await page2.goto(`/dashboard?workspaceId=${workspaceId}`)
    await expect(
        page2.getByRole('region', { name: en.nav_all_projects, exact: true })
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
        page2.getByRole('region', { name: en.nav_all_projects, exact: true })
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
    const checklist = await openGettingStarted(userPage, 2)
    // The overview no longer fetches checklist state: its empty guidance
    // row shows whether or not the guide is up, and no status strip does.
    await expect(
        userPage.getByRole('region', { name: en.home_attention_title, exact: true })
    ).toHaveCount(0)
    await expect(userPage.getByText(en.overview_no_publications, { exact: true })).toBeVisible()

    await checklist.getByRole('button', { name: en.checklist_dismiss, exact: true }).click()
    await expect(gettingStartedLauncher(userPage)).toHaveCount(0)
    // Exactly one guidance row remains: the empty state with its action.
    await expect(userPage.getByText(en.overview_no_publications, { exact: true })).toBeVisible()
    await expect(
        userPage
            .locator('main [data-empty-state]')
            .getByRole('button', { name: en.overview_new_publication, exact: true })
    ).toBeVisible()
    await expect(
        userPage.getByRole('region', { name: en.home_attention_title, exact: true })
    ).toHaveCount(0)

    // The phone calendar reads as an agenda. It keeps its controls but never
    // repeats the page's message with an empty illustration of its own.
    await userPage.setViewportSize({ width: 390, height: 844 })
    await userPage.goto(`/dashboard/projects/${project.id}/calendar?view=agenda`)
    await expect(userPage.getByText(en.overview_no_publications, { exact: true })).toBeVisible()
    await expect(userPage.getByText(en.calendar_no_events, { exact: true })).toHaveCount(0)
    await expect(userPage.locator('main [data-empty-state]')).toHaveCount(1)

    // Switching to month keeps the grid, guidance row and all.
    await userPage.goto(`/dashboard/projects/${project.id}/calendar?view=month`)
    await expect(userPage.getByText(en.overview_no_publications, { exact: true })).toBeVisible()
    await expect(userPage.getByRole('gridcell').first()).toBeVisible()
    await context.close()
})

test('walks all five steps in My workspace without jumping context', async ({
    page: adminPage,
}) => {
    test.setTimeout(240_000)
    const suffix = randomUUID().slice(0, 8)
    const projectName = `First launch ${suffix}`
    const channelName = `Release notes ${suffix}`
    const account = {
        email: `fresh-walk-${suffix}@postdot.local`,
        name: `Fresh walk ${suffix}`,
        password: 'fresh-walk-password',
    }

    // A fresh signup joins the shared default workspace, whose steps would
    // read other tests' data. Create the account outside it instead, then
    // let it own a fresh workspace named "My workspace" plus a second one.
    await authenticateAsAdmin(adminPage)
    const member = await adminPage.request.post('/api/access/members', {
        data: {
            email: account.email,
            name: account.name,
            password: account.password,
            joinDefaultWorkspace: false,
        },
    })
    expect(member.status()).toBeLessThan(300)
    const context = await adminPage.context().browser()!.newContext()
    const page = await context.newPage()
    const initialSignIn = await page.request.post('/api/auth/sign-in/email', {
        headers: fromStudio,
        data: { email: account.email, password: account.password },
    })
    expect(initialSignIn.status()).toBe(200)

    const mineResponse = await page.request.post('/api/workspaces', {
        data: { name: 'My workspace' },
    })
    expect(mineResponse.status()).toBe(201)
    const mineBody = (await mineResponse.json()) as { workspace: { id: string; name: string } }
    expect(mineBody.workspace.name).toBe('My workspace')
    const myWorkspaceId = mineBody.workspace.id

    // A second workspace sits beside My workspace the whole walk; nothing
    // may ever land there or borrow its projects.
    const secondResponse = await page.request.post('/api/workspaces', {
        data: { name: `Second ${suffix}` },
    })
    expect(secondResponse.status()).toBe(201)
    const secondBody = (await secondResponse.json()) as { workspace: { id: string } }
    const secondWorkspaceId = secondBody.workspace.id

    // Step 1 acts in My workspace from its Projects page, where the guide
    // is the page's primary content with no empty state stacked under it.
    await page.goto(`/dashboard?workspaceId=${myWorkspaceId}&projectId=none`)
    const inline = page.getByRole('region', { name: en.checklist_title, exact: true })
    await expect(inline).toBeVisible()
    await expect(page.getByText(en.overview_no_projects, { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: en.nav_create_project, exact: true }).click()
    const createDialog = page.getByRole('dialog', { name: en.nav_new_project_title, exact: true })
    await expect(createDialog).toBeVisible()
    await createDialog.getByPlaceholder(en.nav_project_name, { exact: true }).fill(projectName)
    await createDialog.getByRole('button', { name: en.nav_add_project, exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/overview$/)
    const projectId = page.url().match(/\/projects\/([^/]+)\/overview/)?.[1]
    expect(projectId).toBeTruthy()
    // Let the new project shell settle before opening the guide popover.
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
    await expect(page.getByText('Add your first channel', { exact: true })).toBeVisible()

    // The guide followed into the new project even before any channel exists.
    const afterProject = await openGettingStarted(page, 1)
    await expect(afterProject.getByText(en.checklist_step_channel, { exact: true })).toBeVisible()
    await expect(
        afterProject.getByRole('button', { name: en.channel_add, exact: true })
    ).toBeVisible()
    await page.keyboard.press('Escape')

    // Step 2 with no project selected asks which project of this workspace;
    // cancelling returns to the origin page untouched.
    await page.goto(`/dashboard?workspaceId=${myWorkspaceId}&projectId=none`)
    const inlineAgain = page.getByRole('region', { name: en.checklist_title, exact: true })
    await expect(inlineAgain).toBeVisible()
    await inlineAgain.getByRole('button', { name: en.channel_add, exact: true }).click()
    const picker = page.getByRole('dialog', { name: en.checklist_step_channel, exact: true })
    await expect(picker).toBeVisible()
    await expect(picker).toContainText('My workspace')
    await picker.getByRole('button', { name: en.common_cancel, exact: true }).click()
    await expect(picker).toBeHidden()
    await expect(page).toHaveURL(/projectId=none/)
    await expect(inlineAgain).toBeVisible()

    await inlineAgain.getByRole('button', { name: en.channel_add, exact: true }).click()
    const pickerAgain = page.getByRole('dialog', { name: en.checklist_step_channel, exact: true })
    await expect(pickerAgain).toBeVisible()
    await pickerAgain
        .getByRole('combobox', { name: en.channel_transfer_choose, exact: true })
        .click()
    await page.getByRole('option', { name: projectName, exact: true }).click()
    await pickerAgain.getByRole('button', { name: en.channel_add, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/channels`))

    // The channel dialog names where the channel will land; the manual
    // name starts empty with its suggestion as a placeholder only.
    const channelDialog = page.getByRole('dialog', { name: en.channel_create_title, exact: true })
    await expect(channelDialog).toBeVisible()
    await expect(channelDialog).toContainText(
        renderCatalogMessage(en.channel_create_in_project, 'en', { project: projectName })
    )
    await channelDialog.getByRole('radio', { name: en.channel_manual_profile }).click()
    const nameInput = channelDialog.getByLabel(en.channel_name, { exact: true })
    await expect(nameInput).toHaveValue('')
    await nameInput.fill(channelName)
    await expect(nameInput).toHaveValue(channelName)
    await channelDialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    await expect(channelDialog).toBeHidden()
    await expect(page.getByText(channelName, { exact: true }).first()).toBeVisible()

    const listed = await page.request.get(`/api/projects/${projectId}/channels`)
    expect(listed.status()).toBe(200)
    const listedBody = (await listed.json()) as { channels: Array<{ id: string; name: string }> }
    const channelId = listedBody.channels.find(channel => channel.name === channelName)?.id
    expect(channelId).toBeTruthy()

    // Step 3 acts in the same project; the draft ticks it off.
    await page.goto(`/dashboard/projects/${projectId}/overview`)
    const afterChannel = await openGettingStarted(page, 2)
    await afterChannel.getByRole('button', { name: en.checklist_action_draft, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/publications/new`))
    await createDraft(page, projectId!, channelId!, false)

    // Step 4: scheduling in the same project ticks the next step.
    await page.goto(`/dashboard/projects/${projectId}/overview`)
    const afterDraft = await openGettingStarted(page, 3)
    await afterDraft
        .getByRole('button', { name: en.checklist_action_schedule, exact: true })
        .click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/queue`))
    await createDraft(page, projectId!, channelId!, true)

    // Progress is real server state: reload, a workspace round-trip and a
    // sign-out/sign-in all keep the guide at 4 of 5 in My workspace.
    await page.goto(`/dashboard/projects/${projectId}/overview`)
    await openGettingStarted(page, 4)
    await page.keyboard.press('Escape')
    await page.reload()
    await openGettingStarted(page, 4)
    await page.keyboard.press('Escape')

    await page.goto(`/dashboard?workspaceId=${secondWorkspaceId}&projectId=none`)
    await expect(page.getByRole('region', { name: en.checklist_title, exact: true })).toBeVisible()
    await page.goto(`/dashboard?workspaceId=${myWorkspaceId}&projectId=none`)
    const backHome = page.getByRole('region', { name: en.checklist_title, exact: true })
    await expect(backHome).toBeVisible()
    await expect(backHome).toContainText(/4 of 5/)

    expect((await page.request.post('/api/auth/sign-out', { headers: fromStudio })).status()).toBe(
        200
    )
    const signIn = await page.request.post('/api/auth/sign-in/email', {
        headers: fromStudio,
        data: { email: account.email, password: account.password },
    })
    expect(signIn.status()).toBe(200)
    await page.goto(`/dashboard/projects/${projectId}/overview`)
    await openGettingStarted(page, 4)
    await page.keyboard.press('Escape')

    // Dismissing hides the guide, and both the command palette and the
    // account menu reopen it.
    const guide = await openGettingStarted(page, 4)
    await guide.getByRole('button', { name: en.checklist_dismiss, exact: true }).click()
    await expect(gettingStartedLauncher(page)).toHaveCount(0)

    await page.getByRole('button', { name: en.search_open, exact: true }).click()
    const palette = page.getByRole('dialog', { name: en.search_open, exact: true })
    await expect(palette).toBeVisible()
    await palette
        .getByRole('combobox', { name: en.search_open, exact: true })
        .fill(en.checklist_title)
    await palette.getByText(en.checklist_title, { exact: true }).click()
    const reopenedByPalette = page.getByRole('dialog', { name: en.checklist_title, exact: true })
    await expect(reopenedByPalette).toBeVisible()
    await expect(reopenedByPalette).toContainText(/4 of 5/)
    await reopenedByPalette.getByRole('button', { name: en.checklist_dismiss, exact: true }).click()
    await expect(gettingStartedLauncher(page)).toHaveCount(0)

    await page.getByRole('button', { name: /account menu$/ }).click()
    await page.getByRole('menuitem', { name: en.checklist_title, exact: true }).click()
    const reopenedByMenu = page.getByRole('dialog', { name: en.checklist_title, exact: true })
    await expect(reopenedByMenu).toBeVisible()
    await expect(reopenedByMenu).toContainText(/4 of 5/)

    // Step 5 opens the connect wizard without leaving the project, and
    // the agent's first call with its key completes the guide for good.
    await reopenedByMenu
        .getByRole('button', { name: en.checklist_action_connect, exact: true })
        .click()
    const wizard = page.getByRole('dialog', { name: en.agent_connect_title, exact: true })
    await expect(wizard).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/overview$`))
    await wizard.getByRole('radio', { name: 'Claude Code' }).click()
    await wizard.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(wizard.getByText('Sign in with Postdot', { exact: true })).toBeVisible()
    await wizard.getByRole('tab', { name: en.agent_connect_method_api_key_tab }).click()
    await expect(wizard.locator('pre')).toContainText('postdot_pat_')
    await wizard.getByRole('button', { name: en.agent_connect_show_full_prompt }).click()
    // Minting alone no longer completes the step: the agent's first call does.
    const promptText = (await wizard.locator('pre').allTextContents()).join('\n')
    const token = /postdot_pat_[A-Za-z0-9_-]+/.exec(promptText)?.[0]
    expect(token).toBeTruthy()
    const firstUse = await page.request.get('/api/projects', {
        headers: { authorization: `Bearer ${token}`, 'user-agent': 'claude-code/2.0' },
    })
    expect(firstUse.status()).toBe(200)
    await page.keyboard.press('Escape')
    await expect(wizard).toBeHidden()

    await expect(gettingStartedLauncher(page)).toHaveCount(0)
    const finalState = await page.request.get(
        `/api/onboarding-checklist?workspaceId=${myWorkspaceId}`
    )
    expect(finalState.status()).toBe(200)
    const finalBody = (await finalState.json()) as { complete: boolean; dismissed: boolean }
    expect(finalBody.complete).toBe(true)
    expect(finalBody.dismissed).toBe(false)

    // Visiting the second workspace afterwards cannot resurrect or erase
    // the completed guide back in My workspace.
    await page.goto(`/dashboard?workspaceId=${secondWorkspaceId}&projectId=none`)
    await page.goto(`/dashboard?workspaceId=${myWorkspaceId}&projectId=none`)
    await expect(page.getByRole('region', { name: en.checklist_title, exact: true })).toHaveCount(0)
    await context.close()
})

test('guide stays done after scheduling, counts live, reopens on Projects, yields to the composer', async ({
    page,
}) => {
    test.setTimeout(240_000)
    const suffix = randomUUID().slice(0, 8)
    const { page: userPage, context, workspaceId } = await createIsolatedUserPage(page, suffix)

    const created = await userPage.request.post('/api/projects', {
        data: { name: `Guide steps ${suffix}`, workspaceId },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelId = await createManualChannel(userPage, project.id, `Release notes ${suffix}`)

    await userPage.goto(`/dashboard/projects/${project.id}/overview`)
    await openGettingStarted(userPage, 2)
    await userPage.keyboard.press('Escape')

    // The guide popover closes behind the composer it opens (onboarding-22).
    const popover = await openGettingStarted(userPage, 2)
    await popover.getByRole('button', { name: en.checklist_action_draft, exact: true }).click()
    await expect(userPage).toHaveURL(
        new RegExp(`/dashboard/projects/${project.id}/publications/new`)
    )
    await expect(
        userPage.getByRole('dialog', { name: en.checklist_title, exact: true })
    ).toHaveCount(0)

    // A draft written elsewhere counts at once after in-app navigation,
    // no reload (onboarding-17).
    await userPage.goto(`/dashboard/projects/${project.id}/overview`)
    await openGettingStarted(userPage, 2)
    await userPage.keyboard.press('Escape')
    const publicationId = await createDraft(userPage, project.id, channelId, false)
    await userPage.locator('[data-navigation-destination="calendar"]').click()
    await expect(userPage).toHaveURL(new RegExp(`/dashboard/projects/${project.id}/calendar`))
    await userPage.locator('[data-navigation-destination="overview"]').click()
    await expect(userPage).toHaveURL(new RegExp(`/dashboard/projects/${project.id}/overview$`))
    await openGettingStarted(userPage, 3)
    await userPage.keyboard.press('Escape')

    // Scheduling that same draft keeps the draft step done (onboarding-16).
    // Follow the cadence-confirmation the promote endpoint asks for, like
    // the app's own client does.
    const publicationPath = `/api/projects/${project.id}/publications/${publicationId}`
    const editor = (await (await userPage.request.get(`${publicationPath}/editor`)).json()) as {
        editor: { draft: { revision: number } }
    }
    const scheduleAt = Date.now() + 3_600_000
    let scheduled = await userPage.request.post(`${publicationPath}/draft/promote`, {
        data: { expectedRevision: editor.editor.draft.revision, scheduledAt: scheduleAt },
    })
    if (scheduled.status() === 409) {
        const conflict = (await scheduled.json()) as {
            error?: { code?: string; confirmation?: string }
        }
        if (conflict.error?.code === 'cadence_conflict' && conflict.error.confirmation) {
            scheduled = await userPage.request.post(`${publicationPath}/draft/promote`, {
                data: {
                    expectedRevision: editor.editor.draft.revision,
                    scheduledAt: scheduleAt,
                    cadenceConfirmation: conflict.error.confirmation,
                },
            })
        }
    }
    expect(scheduled.status(), await scheduled.text()).toBe(200)
    await userPage.locator('[data-navigation-destination="calendar"]').click()
    await userPage.locator('[data-navigation-destination="overview"]').click()
    const atFour = await openGettingStarted(userPage, 4)
    await expect(atFour).toContainText('4 of 5 done')

    // After dismissal, the Projects page shows the slim reopen row (title
    // button plus progress) as the one way back, with no header ring
    // beside it, and the palette entry restores the guide there
    // (onboarding-19, rc-journeys-02).
    await atFour.getByRole('button', { name: en.checklist_dismiss, exact: true }).click()
    await expect(gettingStartedLauncher(userPage)).toHaveCount(0)
    await userPage.goto(`/dashboard?workspaceId=${workspaceId}&projectId=none`)
    await expect(
        userPage.getByRole('region', { name: en.checklist_title, exact: true })
    ).toHaveCount(0)
    await expect(
        userPage.getByRole('button', { name: en.checklist_title, exact: true })
    ).toBeVisible()
    await expect(userPage.getByText(/4 of 5 done/)).toBeVisible()
    await expect(userPage.getByRole('button', { name: /Get started\. \d+ of 5 done/ })).toHaveCount(
        0
    )
    await expect(gettingStartedLauncher(userPage)).toBeVisible()

    await userPage.getByRole('button', { name: en.search_open, exact: true }).click()
    const palette = userPage.getByRole('dialog', { name: en.search_open, exact: true })
    await palette
        .getByRole('combobox', { name: en.search_open, exact: true })
        .fill(en.checklist_title)
    await palette.getByText(en.checklist_title, { exact: true }).click()
    const restored = userPage.getByRole('region', { name: en.checklist_title, exact: true })
    await expect(restored).toBeVisible()
    await expect(restored).toContainText('4 of 5 done')
    await context.close()
})

test('workspace creation dialog closes on success and empty names keep submit disabled', async ({
    page,
}) => {
    test.setTimeout(180_000)
    const suffix = randomUUID().slice(0, 8)
    await authenticateAsAdmin(page)
    await page.goto('/dashboard?projectId=none')

    // Creating a workspace lands in it with the dialog closed
    // (onboarding-20). Creation starts from the settings sidebar, where
    // workspace switching lives now: a lone workspace offers it directly,
    // several offer it from the switcher's list.
    await page.getByRole('link', { name: en.nav_settings, exact: true }).click()
    const workspaceSwitcher = page.locator('[data-workspace-switcher="true"]')
    await expect(workspaceSwitcher).toBeVisible()
    const createInSwitcher = workspaceSwitcher.getByRole('button', {
        name: en.nav_create_workspace,
        exact: true,
    })
    if (await createInSwitcher.isVisible()) {
        await createInSwitcher.click()
    } else {
        await workspaceSwitcher
            .getByRole('combobox', { name: en.nav_select_workspace, exact: true })
            .click()
        await page.getByRole('button', { name: en.nav_create_workspace, exact: true }).click()
    }
    const workspaceDialog = page.getByRole('dialog', {
        name: en.nav_create_workspace,
        exact: true,
    })
    await expect(workspaceDialog).toBeVisible()
    await workspaceDialog
        .getByPlaceholder(en.nav_workspace_name, { exact: true })
        .fill(`Dialog workspace ${suffix}`)
    await workspaceDialog.getByRole('button', { name: en.nav_add_workspace, exact: true }).click()
    await expect(workspaceDialog).toBeHidden()
    await expect(page).toHaveURL(new RegExp(`workspaceId=[^&]+`))
    await page.goto('/dashboard?projectId=none')

    // An empty project name keeps the submit disabled (QA1B-21); typing a
    // name enables it and submitting closes the dialog.
    await page.getByRole('button', { name: en.nav_create_project, exact: true }).first().click()
    const projectDialog = page.getByRole('dialog', { name: en.nav_new_project_title, exact: true })
    await expect(projectDialog).toBeVisible()
    await expect(
        projectDialog.getByRole('button', { name: en.nav_add_project, exact: true })
    ).toBeDisabled()
    await projectDialog
        .getByPlaceholder(en.nav_project_name, { exact: true })
        .fill(`Dialog project ${suffix}`)
    await expect(
        projectDialog.getByRole('button', { name: en.nav_add_project, exact: true })
    ).toBeEnabled()
    await projectDialog.getByRole('button', { name: en.nav_add_project, exact: true }).click()
    await expect(projectDialog).toBeHidden()
})

test('workspace channels ask for the project in a dialog and carry it into creation', async ({
    page,
}) => {
    test.setTimeout(180_000)
    const suffix = randomUUID().slice(0, 8)
    const projectName = `Channel host ${suffix}`
    const channelName = `Workspace manual ${suffix}`
    const { page: userPage, context, workspaceId } = await createIsolatedUserPage(page, suffix)

    const created = await userPage.request.post('/api/projects', {
        data: { name: projectName, workspaceId },
    })
    expect(created.status()).toBe(201)

    await userPage.goto(
        `/dashboard/channels?workspaceId=${workspaceId}&projectId=none&scope=workspace`
    )
    await userPage.getByRole('button', { name: en.channel_add, exact: true }).click()

    // One pattern everywhere (onboarding-07): a dialog asks which project,
    // names the workspace, and the header button never flips to Cancel.
    const picker = userPage.getByRole('dialog', { name: en.channel_add, exact: true })
    await expect(picker).toBeVisible()
    await expect(picker).toContainText(`Isolated home ${suffix}`)
    await picker
        .getByRole('combobox', { name: en.workspace_channel_initial_project, exact: true })
        .click()
    await userPage.getByRole('option', { name: projectName, exact: true }).click()
    await picker.getByRole('button', { name: en.channel_add, exact: true }).click()

    const channelDialog = userPage.getByRole('dialog', {
        name: en.channel_create_title,
        exact: true,
    })
    await expect(channelDialog).toBeVisible()
    await expect(channelDialog).toContainText(
        renderCatalogMessage(en.channel_create_in_project, 'en', { project: projectName })
    )
    await channelDialog.getByRole('radio', { name: en.channel_manual_profile }).click()
    await channelDialog.getByLabel(en.channel_name, { exact: true }).fill(channelName)
    await channelDialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    await expect(channelDialog).toBeHidden()
    await expect(userPage.getByText(channelName, { exact: true }).first()).toBeVisible()
    await expect(userPage.getByRole('button', { name: en.channel_add, exact: true })).toBeVisible()
    await context.close()
})

test('notifications Escape closes with focus inside; phone drawer X closes and names the workspace', async ({
    page,
}) => {
    test.setTimeout(180_000)
    const suffix = randomUUID().slice(0, 8)
    const { page: userPage, context, workspaceId } = await createIsolatedUserPage(page, suffix)
    const created = await userPage.request.post('/api/projects', {
        data: { name: `Shell checks ${suffix}`, workspaceId },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }

    await userPage.goto(`/dashboard/projects/${project.id}/overview`)

    // Focus inside the panel on its Close button, then Escape
    // (onboarding-12).
    await userPage.getByRole('button', { name: en.notifications_open, exact: true }).click()
    await expect(userPage.getByText(en.notifications_title, { exact: true })).toBeVisible()
    await userPage.getByRole('button', { name: en.common_close, exact: true }).focus()
    await userPage.keyboard.press('Escape')
    await expect(userPage.getByText(en.notifications_title, { exact: true })).toBeHidden()

    // At phone width in the no-project context the header keeps only the project
    // scope; the workspace switcher rides in the drawer, naming the workspace
    // being worked in, and the drawer X closes it (onboarding-13, audit S16).
    await userPage.setViewportSize({ width: 390, height: 844 })
    await userPage.goto(`/dashboard?workspaceId=${workspaceId}&projectId=none`)
    await userPage.locator('[data-slot="sidebar-trigger"]').click()
    const sheet = userPage.getByRole('dialog', { name: en.nav_aria_label, exact: true })
    await expect(sheet).toBeVisible()
    const workspaceTrigger = sheet.getByRole('combobox', {
        name: en.nav_select_workspace,
        exact: true,
    })
    await expect(
        workspaceTrigger.getByText(`Isolated home ${suffix}`, { exact: true })
    ).toBeVisible()
    await sheet.getByRole('button', { name: en.common_close, exact: true }).click()
    await expect(sheet).toBeHidden()
    await context.close()
})

function gettingStartedLauncher(page: Page) {
    return page.getByRole('button', { name: new RegExp(en.checklist_title) })
}

async function openGettingStarted(page: Page, done: number) {
    const launcher = gettingStartedLauncher(page)
    await expect(launcher).toBeVisible()
    await expect(launcher).toHaveAccessibleName(new RegExp(`${done} of 5 done`))
    await launcher.click()
    const popover = page.getByRole('dialog', { name: en.checklist_title, exact: true })
    await expect(popover).toBeVisible()
    await expect(popover.getByText(en.checklist_step_project, { exact: true })).toBeVisible()
    return popover
}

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
        headers: fromStudio,
        data: { email, password },
    })
    expect(signIn.status()).toBe(200)
    const accepted = await userPage.request.post('/api/auth/organization/accept-invitation', {
        headers: fromStudio,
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

// Folded from dashboard-search.spec.ts.

test('searches across projects, opens source posts and keeps failures inside the palette', async ({
    page,
}) => {
    const suffix = randomUUID().slice(0, 8)
    await page.addInitScript(() => localStorage.setItem('postdot-theme', 'dark'))
    await page.goto('/')
    const signup = await page.request.post('/api/auth/sign-up/email', {
        headers: { origin: new URL(page.url()).origin },
        data: {
            name: 'Search operator',
            email: `search-${suffix}@postdot.local`,
            password: 'search-test-password',
        },
    })
    expect(signup.ok()).toBe(true)
    const projects: string[] = []
    let firstPostId = ''
    for (const name of ['First', 'Second']) {
        const created = await page.request.post('/api/projects', {
            data: { name: `${name} search project ${suffix}` },
        })
        expect(created.status()).toBe(201)
        const { project } = await created.json()
        projects.push(project.id)
        const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name: `Search destination ${suffix}` },
        })
        expect(channelResponse.status()).toBe(201)
        const { channel } = await channelResponse.json()
        const postResponse = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: `${name} searchable post ${suffix}`,
                sourceContent: {
                    body: { text: `A shared constellation source ${suffix}`, format: 'plain_text' },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            },
        })
        expect(postResponse.status()).toBe(201)
        if (name === 'First') firstPostId = (await postResponse.json()).post.id
    }
    const projectId = projects[0]!
    const mediaName = `search-photo-${suffix}.png`
    const mediaId = await createMediaAsset(page, projectId, mediaName)
    await page.goto(`/dashboard/projects/${projectId}/overview`)
    await page.getByRole('button', { name: 'Search Postdot', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Search Postdot', exact: true })
    const input = dialog.getByRole('combobox', { name: 'Search Postdot', exact: true })
    await expect(dialog.getByText(/Navigate/)).toBeVisible()
    const scopeChips = dialog.getByRole('radio')
    await expect(scopeChips.first()).toBeVisible()
    let releaseSearch!: () => void
    const pendingSearch = new Promise<void>(resolve => {
        releaseSearch = resolve
    })
    await page.route('**/api/search?*', async route => {
        await pendingSearch
        await route.continue()
    })
    await input.fill('constellation')
    const loading = dialog.getByRole('status', { name: 'Searching…', exact: true })
    await expect(loading).toBeVisible()
    await captureEvidencePath(page, { path: '/tmp/postdot-search-loading.png' })
    releaseSearch()
    await page.unrouteAll({ behavior: 'wait' })
    await expect(dialog.getByRole('option', { name: new RegExp('searchable post') })).toHaveCount(2)
    await dialog.getByRole('switch', { name: 'All projects', exact: true }).click()
    await expect(dialog.getByRole('option', { name: new RegExp('searchable post') })).toHaveCount(1)
    await expect(dialog.getByText(`First search project ${suffix}`, { exact: false })).toBeVisible()
    await input.fill('zzzz-not-found')
    await expect(dialog.getByText(/no results/i)).toBeVisible()
    await captureEvidencePath(page, { path: '/tmp/postdot-search-empty.png' })
    await input.fill('constellation')
    await expect(dialog.getByRole('option', { name: /searchable post/ })).toHaveCount(1)
    await captureEvidencePath(page, { path: '/tmp/postdot-search-wide.png' })
    await page.keyboard.press('Escape')
    await switchTheme(page, 'light')
    await page.keyboard.press('Control+k')
    await expect(dialog).toBeVisible()
    // Reopening starts with an empty query instead of the previous search.
    await expect(input).toHaveValue('')
    await input.fill('constellation')
    await expect(dialog.getByRole('option', { name: /searchable post/ })).toHaveCount(1)
    await captureEvidencePath(page, { path: '/tmp/postdot-search-light.png' })
    await page.keyboard.press('Escape')
    await switchTheme(page, 'dark')
    await page.keyboard.press('Control+k')
    await input.fill('constellation')
    await expect(dialog.getByRole('option', { name: /searchable post/ })).toHaveCount(1)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(dialog).toBeVisible()
    await captureEvidencePath(page, { path: '/tmp/postdot-search-narrow.png' })
    await input.focus()
    await input.press('ArrowDown')
    await input.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/posts/${firstPostId}$`))
    await expect(dialog).not.toBeVisible()
    await page.keyboard.press('Control+k')
    await expect(dialog).toBeVisible()
    await input.fill('api')
    await dialog.getByRole('option', { name: /^API keys/ }).click()
    await expect(page).toHaveURL(/\/preferences\/api-keys/)
    await expect(page.getByRole('heading', { name: 'API keys', exact: true })).toBeVisible()
    await page.keyboard.press('Control+k')
    await input.fill('zzzz-not-found')
    await expect(dialog.getByText(/no results/i)).toBeVisible()
    await page.route('**/api/search?*', async route => {
        await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'internal_error', message: 'Unavailable' } }),
        })
    })
    await input.fill('constellation')
    await expect(dialog.getByRole('alert')).toHaveText(/Search is unavailable/)
    await expect(dialog.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
    await page.unroute('**/api/search?*')
    await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(dialog.getByRole('option', { name: new RegExp('searchable post') })).toHaveCount(2)
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
    for (let attempt = 0; attempt < 2; attempt++) {
        await page.keyboard.press('Control+k')
        await input.fill(mediaName)
        const mediaResult = dialog.getByRole('option', { name: new RegExp(mediaName) })
        await expect(mediaResult.locator('img')).toBeVisible()
        await mediaResult.click()
        await expect(page).toHaveURL(new RegExp(`/media\\?assetId=${mediaId}$`))
        const information = page.locator('[data-media-viewer="true"]')
        await expect(
            information.getByRole('heading', { name: mediaName, exact: true })
        ).toBeVisible()
        await captureEvidencePath(page, { path: '/tmp/postdot-search-media.png' })
        await page.keyboard.press('Escape')
        await expect(information).not.toBeVisible()
        await expect(page).toHaveURL(new RegExp('/media$'))
    }
})

const previewPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
)

async function createMediaAsset(page: Page, projectId: string, filename: string): Promise<string> {
    const reserved = await page.request.post(`/api/projects/${projectId}/media/uploads`, {
        data: {
            originalFilename: filename,
            contentType: 'image/png',
            expectedSize: previewPng.byteLength,
            defaultAccessibilityText: `Alt text for ${filename}`,
        },
    })
    expect(reserved.status()).toBe(201)
    const intent = (await reserved.json()) as { upload: { intentId: string } }

    const uploaded = await page.request.put(
        `/api/projects/${projectId}/media/uploads/${intent.upload.intentId}`,
        { data: previewPng }
    )
    expect(uploaded.status()).toBe(200)

    const finalized = await page.request.post(
        `/api/projects/${projectId}/media/uploads/${intent.upload.intentId}/finalize`
    )
    expect(finalized.status()).toBe(200)
    const finalized_ = (await finalized.json()) as {
        status: 'ready' | 'failed'
        media: { asset: { id: string } }
    }
    expect(finalized_.status).toBe('ready')
    return finalized_.media.asset.id
}

test('filters to People and highlights project and workspace invitation rows', async ({ page }) => {
    const marker = `roster-${randomUUID().slice(0, 8)}`
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'People operator',
            email: `operator-${marker}@postdot.local`,
            password: 'search-test-password',
        },
    })
    expect(signup.status()).toBe(200)
    const createdWorkspace = await page.request.post('/api/workspaces', {
        data: { name: 'Editorial workspace' },
    })
    expect(createdWorkspace.status()).toBe(201)
    const { workspace } = await createdWorkspace.json()
    const createdProject = await page.request.post('/api/projects', {
        data: { name: `Project ${marker}`, workspaceId: workspace.id },
    })
    expect(createdProject.status()).toBe(201)
    const { project } = await createdProject.json()
    const projectEmail = `project-${marker}@postdot.local`
    const workspaceEmail = `workspace-${marker}@postdot.local`
    expect(
        (
            await page.request.post(`/api/projects/${project.id}/invitations`, {
                data: { email: projectEmail, role: 'viewer' },
            })
        ).status()
    ).toBe(201)
    expect(
        (
            await page.request.post(`/api/workspaces/${workspace.id}/invitations`, {
                data: { email: workspaceEmail },
            })
        ).status()
    ).toBe(201)

    await page.goto(`/dashboard/projects/${project.id}/overview`)
    const dialog = page.getByRole('dialog', { name: 'Search Postdot', exact: true })
    const input = dialog.getByRole('combobox', { name: 'Search Postdot', exact: true })
    await page.getByRole('button', { name: 'Search Postdot', exact: true }).click()
    await input.fill(marker)
    const projectResult = dialog.getByRole('option', {
        name: new RegExp(`^Project ${marker}`),
    })
    await expect(projectResult).toBeVisible()
    const people = dialog.getByRole('radio', { name: 'People', exact: true })
    await people.click()
    await expect(people).toBeChecked()
    const projectInvitation = dialog.getByRole('option', { name: new RegExp(projectEmail) })
    await expect(projectInvitation).toBeVisible()
    await expect(projectResult).toHaveCount(0)
    await projectInvitation.click()
    await expect(page).toHaveURL(/\/projects\/[^/]+\/access\?/)
    const projectRow = page.getByRole('listitem').filter({ hasText: projectEmail })
    await expect(projectRow).toHaveAttribute('aria-current', 'true')
    await expect(projectRow).toBeInViewport()

    await page.getByRole('button', { name: 'Search Postdot', exact: true }).click()
    await input.fill(workspaceEmail)
    await dialog.getByRole('option', { name: new RegExp(workspaceEmail) }).click()
    await expect(page).toHaveURL(/\/settings\/workspace\/people\?/)
    const workspaceRow = page.getByRole('listitem').filter({ hasText: workspaceEmail })
    await expect(workspaceRow).toHaveAttribute('aria-current', 'true')
    await expect(workspaceRow).toBeInViewport()
})
