import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'
import { createAuthenticatedProject } from './support/session'

// Who may join a project and what an invitation carries: an installation admin creates,
// copies, revokes and accepts invitations one at a time, a member cannot enter installation
// administration, a workspace invitation joins the selected group and unlocks its project
// access, and deleting a group names the projects whose access ends.

test('an installation admin can create, copy, revoke, and accept invitations', async ({
    browser,
    page,
}) => {
    test.setTimeout(120_000)

    const suffix = randomUUID().slice(0, 8)
    const account = await createAccountAndProject(page, suffix)
    await page.goto(`/dashboard/settings/access?projectId=${account.projectId}`)

    await expect(page.getByRole('heading', { name: 'Access', exact: true }).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Your access', exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Members', exact: true })).toBeVisible()
    await expect(page.getByText('Administrator', { exact: true }).first()).toBeVisible()
    await expect(page.getByText(account.email, { exact: true }).first()).toBeVisible()
    await expect(
        page.getByRole('group', { name: `Role for ${account.email}`, exact: true })
    ).toContainText('Administrator')
    await expect(page.getByRole('combobox', { name: `Role for ${account.email}` })).toHaveCount(0)
    await expect(
        page.getByRole('group', { name: `Status for ${account.email}`, exact: true })
    ).toContainText('Enabled')
    await expect(page.getByRole('combobox', { name: `Status for ${account.email}` })).toHaveCount(0)

    await expect(page.getByRole('form', { name: 'Invite to Postdot', exact: true })).toHaveCount(0)
    await expect(
        page.getByRole('heading', { name: 'Pending invitations', exact: true })
    ).toHaveCount(0)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.setViewportSize({ width: 1280, height: 844 })
    const pendingEmail = `pending-${suffix}@postdot.local`
    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill(pendingEmail)
    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await expect(page.getByText(`Invitation for ${pendingEmail}`, { exact: true })).toBeVisible()
    // The heading names the state of every row under it, so a waiting invitation carries no
    // marker of its own; only a lapsed one says something the heading does not.
    await expect(
        page.getByRole('heading', { name: 'Pending invitations', exact: true })
    ).toBeVisible()
    await expect(page.getByText('Invited', { exact: true })).toHaveCount(0)

    const pendingLink = await readInvitationLink(page)
    expect(pendingLink).toContain('/invite?token=')
    await page.getByRole('button', { name: 'Copy invitation link', exact: true }).click()

    // The link is shown once: a back-forward-cache restore after the page
    // was frozen drops it and the confirmation line instead of bringing
    // the secret back. (A plain reload remounts either way, so the
    // persisted pageshow is the assertion with teeth.)
    await page.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    )
    await expect(page.locator('code').filter({ hasText: '/invite?token=' })).toHaveCount(0)
    await expect(page.getByText(pendingLink, { exact: true })).toHaveCount(0)
    await expect(page.getByText('Invitation created.', { exact: true })).toHaveCount(0)

    const pendingInvitation = page.locator('li').filter({ hasText: pendingEmail })
    await pendingInvitation.getByRole('button', { name: /Actions for/ }).click()
    await page.getByRole('menuitem', { name: 'Revoke', exact: true }).click()
    await page.getByRole('button', { name: 'Revoke invitation', exact: true }).click()
    await expect(pendingInvitation).toHaveCount(0)
    await expect(page.locator('code')).toHaveCount(0)

    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill(account.email)
    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await expect(page.getByText(`Invitation for ${account.email}`, { exact: true })).toBeVisible()
    const selfLink = await readInvitationLink(page)

    // On an Android phone the invitation can go on in the app, which lives nowhere else.
    const inTheApp = { name: 'Continue in the app', exact: true }
    const phone = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/140 Mobile Safari/537.36',
    })
    const onPhone = await phone.newPage()
    await onPhone.goto(new URL(selfLink, page.url()).toString())
    await expect(onPhone.getByRole('heading', { name: 'Join Postdot', exact: true })).toBeVisible()
    await expect(onPhone.getByRole('button', inTheApp)).toBeVisible()
    await phone.close()

    await page.goto(selfLink)
    await expect(
        page.getByRole('heading', { name: 'Accept invitation', exact: true })
    ).toBeVisible()
    await expect(page.getByRole('button', inTheApp)).toHaveCount(0)
    await page.getByRole('button', { name: 'Accept invitation', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${account.projectId}/overview$`))
})

test('a member cannot enter installation administration', async ({ page }) => {
    test.setTimeout(45_000)

    const suffix = randomUUID().slice(0, 8)
    const account = await createAccountAndProject(page, suffix)
    await page.route('**/api/access', async route => {
        if (route.request().method() !== 'GET') {
            await route.continue()
            return
        }

        await fulfillEditedJson(route, body => ({
            ...(body as object),
            instance: {
                id: 'default',
                state: 'claimed',
                bootstrapBlocked: false,
                claimedByUserId: 'member-owner',
                claimedAt: Date.now(),
                createdAt: Date.now(),
                updatedAt: Date.now(),
            },
            membership: {
                id: 'member-membership',
                userId: 'member-user',
                email: account.email,
                name: 'Invited Postdot member',
                role: 'member',
                state: 'enabled',
                createdAt: Date.now(),
                updatedAt: Date.now(),
            },
            isAdmin: false,
        }))
    })

    await page.goto(`/dashboard/settings/access?projectId=${account.projectId}`)
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${account.projectId}/overview$`))
    await expect(page.getByRole('heading', { name: 'Access', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0)
})

// rc-settings-09: at phone width the revoke confirmation must answer a raw
// centre tap, like every other footer button in the same dialog.
test('phone raw tap confirms invitation revocation', async ({ page }) => {
    test.setTimeout(120_000)

    const suffix = randomUUID().slice(0, 8)
    const account = await createAccountAndProject(page, suffix)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/dashboard/settings/access?projectId=${account.projectId}`)

    await expect(page.getByRole('heading', { name: 'Access', exact: true }).first()).toBeVisible()
    const pendingEmail = `phone-revoke-${suffix}@postdot.local`
    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill(pendingEmail)
    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await expect(page.getByText(`Invitation for ${pendingEmail}`, { exact: true })).toBeVisible()

    const pendingInvitation = page.locator('li').filter({ hasText: pendingEmail })
    await rawTap(page, pendingInvitation.getByRole('button', { name: /Actions for/ }))
    await page.getByRole('menuitem', { name: 'Revoke', exact: true }).click()
    const confirmDialog = page.getByRole('dialog', { name: 'Revoke this invitation?' })
    await expect(confirmDialog).toBeVisible()
    await rawTap(
        page,
        confirmDialog.getByRole('button', { name: 'Revoke invitation', exact: true })
    )
    await expect(pendingInvitation).toHaveCount(0)
})

async function rawTap(page: Page, locator: ReturnType<Page['getByRole']>) {
    await expect(locator).toBeVisible()
    await locator.scrollIntoViewIfNeeded()
    let box = await locator.boundingBox()
    if (box === null) {
        await expect(locator).toBeVisible()
        box = await locator.boundingBox()
    }
    if (box === null) throw new Error('The raw tap target has no bounding box')
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

async function readInvitationLink(page: Page) {
    const link = await page.locator('code').filter({ hasText: '/invite?token=' }).textContent()
    if (link === null) throw new Error('The invitation link was not rendered')
    return link
}

async function createAccountAndProject(page: Page, suffix: string) {
    const email = `e2e-132-admin-${suffix}@postdot.local`
    const { projectId } = await createAuthenticatedProject(page, {
        freshAccount: true,
        accountName: `E2E-132 admin ${suffix}`,
        email,
        password: 'e2e-132-admin-password',
        name: `E2E-132 access project ${suffix}`,
    })
    return { email, projectId }
}

// Folded from access-135-workspace-invitation.spec.ts.
test('a workspace invitation joins the selected group and unlocks its project access', async ({
    page,
}, testInfo) => {
    test.setTimeout(150_000)

    const suffix = randomUUID().slice(0, 8)
    const owner = await createWorkspaceInvitationAccount(page, suffix)

    await page.goto(`/dashboard/projects/${owner.projectId}/access`)
    await expect(page.getByRole('heading', { name: 'Group access', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Add group', exact: true }).click()
    await page.getByRole('combobox', { name: 'Add a workspace group', exact: true }).click()
    await page.getByRole('option', { name: 'Editors', exact: true }).click()
    await page.getByRole('button', { name: 'Add group', exact: true }).click()
    await expect(page.getByText('Member updated.', { exact: true })).toBeVisible()

    await page.goto(`/dashboard/settings/workspace?projectId=${owner.projectId}`)
    await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible()

    // Workspace switching lives in the settings sidebar, not the header.
    await expect(page.locator('[data-workspace-switcher="true"]')).toBeVisible()
    await expect(
        page
            .locator('[data-dashboard-header="true"]')
            .getByRole('combobox', { name: 'Select workspace', exact: true })
    ).toHaveCount(0)
    await expect(page.getByText('No pending workspace invitations.', { exact: true })).toHaveCount(
        0
    )
    await page.setViewportSize({ width: 390, height: 844 })
    expect(
        await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    ).toBe(false)
    await page.setViewportSize({ width: 1280, height: 844 })

    await page.getByRole('tab', { name: 'Groups', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Groups', exact: true })).toHaveCount(0)
    await expect(page.getByText('No custom groups yet', { exact: true })).toBeVisible()
    const editorsGroup = page.getByRole('article', { name: 'Editors', exact: true })
    await expect(
        editorsGroup.getByText(`${owner.projectName} (Editor)`, { exact: true })
    ).toBeVisible()

    await expect(page.getByLabel('Group name', { exact: true })).toHaveCount(0)
    await page
        .locator('[data-page-header]')
        .getByRole('button', { name: 'Create group', exact: true })
        .click()
    const groupDialog = page.locator('[role="dialog"]:not([data-slot="toast"])')
    await groupDialog.getByLabel('Group name', { exact: true }).fill('Communications')
    await page.keyboard.press('Escape')
    await expect(groupDialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Create group', exact: true })).toBeFocused()
    await page.getByRole('button', { name: 'Create group', exact: true }).click()
    await expect(groupDialog.getByLabel('Group name', { exact: true })).toHaveValue(
        'Communications'
    )
    await groupDialog.getByRole('button', { name: 'Create group', exact: true }).click()
    await expect(groupDialog).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Communications', exact: true })).toBeVisible()

    await expect(page.getByText('No custom groups yet', { exact: true })).toHaveCount(0)
    const renameEditors = editorsGroup.getByRole('button', { name: 'Rename Editors', exact: true })
    await renameEditors.hover()
    await expect(page.locator('[data-slot="tooltip-content"][data-open]')).toHaveText(
        'Rename Editors'
    )

    const memberEmail = `e2e-135-member-${suffix}@postdot.local`
    const invitationResponsePromise = page.waitForResponse(response => {
        const url = new URL(response.url())
        return (
            response.request().method() === 'POST' &&
            response.status() === 201 &&
            /^\/api\/workspaces\/[^/]+\/invitations$/.test(url.pathname)
        )
    })

    await page.getByRole('tab', { name: 'Members', exact: true }).click()
    await page
        .locator('[data-page-header="true"]')
        .getByRole('button', { name: 'Invite', exact: true })
        .click()
    const inviteDialog = page.locator('[role="dialog"]:not([data-slot="toast"])')
    await inviteDialog.getByLabel('Email address', { exact: true }).fill(memberEmail)
    await page.getByRole('combobox', { name: 'Group', exact: true }).click()
    await page.getByRole('option', { name: 'Editors', exact: true }).click()
    const invitationEndpoint = /\/api\/workspaces\/[^/]+\/invitations$/
    await page.route(invitationEndpoint, async route => {
        if (route.request().method() === 'POST') {
            await route.fulfill({ status: 503, json: { error: 'workspace_operation_failed' } })
        } else await route.continue()
    })
    await inviteDialog.getByRole('button', { name: 'Send invite', exact: true }).click()
    await expect(inviteDialog.getByRole('alert')).toBeVisible()
    await expect(inviteDialog.getByLabel('Email address', { exact: true })).toHaveValue(memberEmail)
    await expect(inviteDialog.getByRole('combobox', { name: 'Group', exact: true })).toContainText(
        'Editors'
    )
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, testInfo, 'workspace-invite-error.png')
    await page.unroute(invitationEndpoint)
    await inviteDialog.getByRole('button', { name: 'Send invite', exact: true }).click()

    const invitationResponse = await invitationResponsePromise
    const invitationBody = (await invitationResponse.json()) as {
        invitation: { id: string; teamId?: string; status: string }
    }
    expect(invitationBody.invitation).toMatchObject({ status: 'pending' })
    expect(invitationBody.invitation.teamId).toBeTruthy()
    await expect(page.getByText(memberEmail, { exact: true })).toBeVisible()
    await expect(inviteDialog).toHaveCount(0)
    for (const theme of ['light', 'dark'] as const) {
        if (!(await page.locator('html').getAttribute('class'))?.split(' ').includes(theme)) {
            await switchTheme(page, theme)
        }
        for (const width of [1280, 820, 390]) {
            await page.setViewportSize({ width, height: 844 })
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
            ).toBe(false)
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            await captureEvidenceScreenshot(page, testInfo, `workspace-${theme}-${width}.png`, {
                fullPage: true,
            })
            await page.getByRole('tab', { name: 'Groups', exact: true }).click()
            await expect(page.getByRole('tab', { name: 'Groups', exact: true })).toHaveAttribute(
                'aria-selected',
                'true'
            )
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
            ).toBe(false)
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            await captureEvidenceScreenshot(page, testInfo, `groups-${theme}-${width}.png`, {
                fullPage: true,
            })
            await page.getByRole('tab', { name: 'Members', exact: true }).click()
        }
    }
    await page
        .locator('[data-page-header="true"]')
        .getByRole('button', { name: 'Invite', exact: true })
        .click()
    await expect(inviteDialog).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, testInfo, 'workspace-mobile-invite.png')
    await page.keyboard.press('Escape')
    await expect(inviteDialog).toHaveCount(0)
    await expect(
        page
            .locator('[data-page-header="true"]')
            .getByRole('button', { name: 'Invite', exact: true })
    ).toBeFocused()
    await page.setViewportSize({ width: 1280, height: 844 })

    const browser = page.context().browser()
    expect(browser).not.toBeNull()
    if (browser === null) throw new Error('The member browser context was not created')
    const memberContext = await browser.newContext()
    const memberPage = await memberContext.newPage()

    try {
        await memberPage.goto(`/invite?invitationId=${invitationBody.invitation.id}`)
        await expect(memberPage).toHaveURL(/\/login\?continue=/)
        await memberPage.getByRole('button', { name: 'Create an account instead' }).click()
        await memberPage.getByLabel('Name', { exact: true }).fill(`E2E-135 member ${suffix}`)
        await memberPage.getByLabel('Email', { exact: true }).fill(memberEmail)
        await memberPage.getByLabel('Password', { exact: true }).fill('e2e-135-member-password')
        await Promise.all([
            memberPage.waitForResponse(
                response => response.url().includes('/api/auth/sign-up/email') && response.ok()
            ),
            memberPage.getByRole('button', { name: 'Create account', exact: true }).click(),
        ])

        await expect(memberPage).toHaveURL(/\/invite\?invitationId=/)
        await expect(
            memberPage.getByRole('heading', { name: 'Workspace invitation', exact: true })
        ).toBeVisible()
        await memberPage.getByRole('button', { name: 'Join workspace', exact: true }).click()
        await expect(memberPage).toHaveURL(
            new RegExp(`/dashboard/projects/${owner.projectId}/overview$`)
        )

        await memberPage.goto(`/dashboard/projects/${owner.projectId}/overview`)
        await expect(memberPage).toHaveURL(
            new RegExp(`/dashboard/projects/${owner.projectId}/overview$`)
        )
        await expect(
            memberPage.getByRole('heading', { name: 'Overview', exact: true })
        ).toBeVisible()

        await memberPage.getByRole('combobox', { name: 'Select project', exact: true }).click()
        await expect(memberPage.locator('a[href*="/settings/workspace/people"]')).toHaveCount(0)
        await memberPage.keyboard.press('Escape')
        await memberPage.goto('/dashboard/settings/workspace')
        await expect(memberPage).toHaveURL(/\/dashboard\/projects\/[^/]+\/overview$/)

        await page.reload()
        await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible()
        const memberName = `E2E-135 member ${suffix}`
        await page.getByRole('tab', { name: 'Groups', exact: true }).click()
        const refreshedEditorsGroup = page.getByRole('article', { name: 'Editors', exact: true })
        await expect(refreshedEditorsGroup.getByText(memberName, { exact: true })).toBeVisible()
        await captureEvidenceScreenshot(page, testInfo, 'workspace-populated-members.png', {
            fullPage: true,
        })
        await refreshedEditorsGroup
            .getByRole('button', {
                name: `Remove ${memberName} from this group`,
                exact: true,
            })
            .click()
        await expect(
            page.getByText('Member removed from the group.', { exact: true })
        ).toBeVisible()

        const memberProjectsAfterRemoval = await memberPage.request.get('/api/projects')
        expect(memberProjectsAfterRemoval.status()).toBe(200)
        expect(await memberProjectsAfterRemoval.json()).toEqual({ projects: [] })

        await memberPage.goto(`/dashboard/projects/${owner.projectId}/overview`)
        await expect(
            memberPage.getByRole('heading', { name: 'Projects', exact: true })
        ).toBeVisible()
        await expect(memberPage).toHaveURL(/\/dashboard\?projectId=none$/)
        await refreshedEditorsGroup
            .getByRole('button', { name: 'Add a member', exact: true })
            .click()
        await refreshedEditorsGroup
            .getByRole('combobox', { name: 'Add a group member', exact: true })
            .click()
        await page.getByRole('option', { name: memberName, exact: true }).click()
        await expect(
            refreshedEditorsGroup.getByRole('combobox', { name: 'Add a group member', exact: true })
        ).toContainText(memberName)
        await refreshedEditorsGroup.getByRole('button', { name: 'Add', exact: true }).click()
        await expect(refreshedEditorsGroup.getByText(memberName, { exact: true })).toBeVisible()
        const restoredProjects = await memberPage.request.get('/api/projects')
        expect(restoredProjects.status()).toBe(200)
        expect(await restoredProjects.json()).toMatchObject({ projects: [{ id: owner.projectId }] })
    } finally {
        await memberContext.close()
    }
})

test('deleting a group names the projects its access will end', async ({ page }) => {
    test.setTimeout(150_000)

    const suffix = randomUUID().slice(0, 8)
    const owner = await createWorkspaceInvitationAccount(page, suffix)

    const listResponse = await page.request.get('/api/projects')
    expect(listResponse.status()).toBe(200)
    const { projects } = (await listResponse.json()) as {
        projects: readonly { id: string; workspaceId: string }[]
    }
    const project = projects.find(candidate => candidate.id === owner.projectId)
    if (!project) throw new Error('The created project was not listed')

    const groupName = `Communications ${suffix}`
    const teamResponse = await page.request.post(`/api/workspaces/${project.workspaceId}/teams`, {
        data: { name: groupName },
    })
    expect(teamResponse.status()).toBe(201)
    const { team } = (await teamResponse.json()) as { team: { id: string } }

    const grantResponse = await page.request.post(`/api/projects/${owner.projectId}/team-grants`, {
        data: { teamId: team.id, role: 'viewer' },
    })
    expect(grantResponse.status()).toBe(201)

    await page.goto(`/dashboard/settings/workspace?projectId=${owner.projectId}`)
    await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible()
    await page.getByRole('tab', { name: 'Groups', exact: true }).click()

    const group = page.getByRole('article', { name: groupName, exact: true })
    await expect(group.getByText(`${owner.projectName} (Viewer)`, { exact: true })).toBeVisible()

    await group.getByRole('button', { name: `Delete ${groupName}`, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(`Its access to ${owner.projectName} will end.`)
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog).toHaveCount(0)
})

async function createWorkspaceInvitationAccount(page: Page, suffix: string) {
    const projectName = `E2E-135 project ${suffix}`
    const { projectId } = await createAuthenticatedProject(page, {
        freshAccount: true,
        accountName: `E2E-135 owner ${suffix}`,
        email: `e2e-135-owner-${suffix}@postdot.local`,
        password: 'e2e-135-owner-password',
        name: projectName,
    })
    return { projectId, projectName }
}
