import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'
test('project roles keep viewer read-only and editor actions available', async ({ page }) => {
    test.setTimeout(120_000)

    const suffix = randomUUID().slice(0, 8)
    const owner = await createAccountAndProject(page, suffix)
    const browser = page.context().browser()
    expect(browser).not.toBeNull()
    if (browser === null) throw new Error('The role test browser was not created')

    const viewerEmail = `e2e-136-viewer-${suffix}@postdot.local`
    const viewerInvitation = await createProjectInvitation(
        page,
        owner.projectId,
        viewerEmail,
        'viewer'
    )
    const viewerContext = await browser.newContext()
    const viewerPage = await viewerContext.newPage()

    try {
        await acceptProjectInvitation(
            viewerPage,
            viewerInvitation,
            owner.projectId,
            viewerEmail,
            `E2E-136 viewer ${suffix}`,
            'e2e-136-viewer-password'
        )

        const viewerMembershipResponse = await viewerPage.request.get(
            `/api/projects/${owner.projectId}/membership`
        )
        expect(viewerMembershipResponse.status()).toBe(200)
        expect(await viewerMembershipResponse.json()).toMatchObject({
            membership: { role: 'viewer' },
        })

        await viewerPage.goto(`/dashboard/projects/${owner.projectId}/queue`)
        await expect(viewerPage.getByRole('button', { name: 'New post', exact: true })).toHaveCount(
            0
        )
        await expect(
            viewerPage.getByRole('button', { name: 'Add channel', exact: true })
        ).toHaveCount(0)

        await viewerPage.goto(`/dashboard/projects/${owner.projectId}/publications/new`)
        await expect(viewerPage).toHaveURL(
            new RegExp(`/dashboard/projects/${owner.projectId}/queue(?:\\?.*)?$`)
        )

        await viewerPage.goto(`/dashboard/projects/${owner.projectId}/media`)
        await expect(viewerPage.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0)
        await expect(viewerPage.locator('[data-media-import-menu-trigger="true"]')).toHaveCount(0)
        await expect(viewerPage.getByRole('button', { name: 'Select', exact: true })).toHaveCount(0)

        const viewerCreateChannelResponse = await viewerPage.request.post(
            `/api/projects/${owner.projectId}/channels`,
            { data: { name: 'Viewer must not create' } }
        )
        expect(viewerCreateChannelResponse.status()).toBe(403)
    } finally {
        await viewerContext.close()
    }

    const editorEmail = `e2e-136-editor-${suffix}@postdot.local`
    const editorInvitation = await createProjectInvitation(
        page,
        owner.projectId,
        editorEmail,
        'editor'
    )
    const editorContext = await browser.newContext()
    const editorPage = await editorContext.newPage()

    try {
        await acceptProjectInvitation(
            editorPage,
            editorInvitation,
            owner.projectId,
            editorEmail,
            `E2E-136 editor ${suffix}`,
            'e2e-136-editor-password'
        )

        const editorMembershipResponse = await editorPage.request.get(
            `/api/projects/${owner.projectId}/membership`
        )
        expect(editorMembershipResponse.status()).toBe(200)
        expect(await editorMembershipResponse.json()).toMatchObject({
            membership: { role: 'editor' },
        })

        await editorPage.goto(`/dashboard/projects/${owner.projectId}/queue`)
        await expect(
            editorPage.getByRole('button', { name: 'Add channel', exact: true })
        ).toBeVisible()

        await editorPage.goto(`/dashboard/projects/${owner.projectId}/media`)
        await expect(
            editorPage
                .locator('[data-page-header="true"]')
                .getByRole('button', { name: 'Import', exact: true })
        ).toBeVisible()
        await expect(editorPage.locator('[data-media-import-menu-trigger="true"]')).toBeVisible()
        await expect(editorPage.getByRole('button', { name: 'Select', exact: true })).toHaveCount(0)

        const pngBytes = Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
            'base64'
        )
        const uploadReservation = await editorPage.request.post(
            `/api/projects/${owner.projectId}/media/uploads`,
            {
                data: {
                    originalFilename: `editor-role-${suffix}.png`,
                    contentType: 'image/png',
                    expectedSize: pngBytes.length,
                },
            }
        )
        expect(uploadReservation.status()).toBe(201)
        const { upload } = (await uploadReservation.json()) as {
            upload: { intentId: string }
        }
        expect(
            (
                await editorPage.request.put(
                    `/api/projects/${owner.projectId}/media/uploads/${upload.intentId}`,
                    { data: pngBytes }
                )
            ).status()
        ).toBe(200)
        expect(
            (
                await editorPage.request.post(
                    `/api/projects/${owner.projectId}/media/uploads/${upload.intentId}/finalize`
                )
            ).status()
        ).toBe(200)

        await editorPage.reload()
        await expect(editorPage.getByRole('button', { name: 'Select', exact: true })).toHaveCount(0)
        await expect(editorPage.locator('[data-media-bulk-selection-toggle="true"]')).toHaveCount(1)

        await editorPage.goto(`/dashboard/projects/${owner.projectId}/channels`)
        await expect(
            editorPage.getByRole('button', { name: 'Add channel', exact: true })
        ).toBeVisible()

        const editorCreateChannelResponse = await editorPage.request.post(
            `/api/projects/${owner.projectId}/channels`,
            { data: { name: `Editor channel ${suffix}` } }
        )
        expect(editorCreateChannelResponse.status()).toBe(201)
    } finally {
        await editorContext.close()
    }
})

async function createProjectInvitation(
    page: Page,
    projectId: string,
    email: string,
    role: 'viewer' | 'editor'
) {
    const response = await page.request.post(`/api/projects/${projectId}/invitations`, {
        data: { email, role },
    })
    expect(response.status()).toBe(201)
    const body = (await response.json()) as {
        invitation: { id: string; organizationId: string }
    }
    return body.invitation
}

async function acceptProjectInvitation(
    page: Page,
    invitation: { id: string; organizationId: string },
    projectId: string,
    email: string,
    name: string,
    password: string
) {
    await page.goto(
        `/invite?invitationId=${invitation.id}&organizationId=${invitation.organizationId}&projectId=${projectId}`
    )
    await expect(page).toHaveURL(/\/login\?continue=/)
    await page.getByRole('button', { name: 'Create an account instead' }).click()
    await page.getByLabel('Name', { exact: true }).fill(name)
    await page.getByLabel('Email', { exact: true }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await Promise.all([
        page.waitForResponse(
            response => response.url().includes('/api/auth/sign-up/email') && response.ok()
        ),
        page.getByRole('button', { name: 'Create account', exact: true }).click(),
    ])

    await expect(page).toHaveURL(/\/invite\?invitationId=/)
    await expect(
        page.getByRole('heading', { name: 'Project invitation', exact: true })
    ).toBeVisible()
    await page.getByRole('button', { name: 'Join project', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/[^/]+/overview$`))
}

async function createAccountAndProject(page: Page, suffix: string) {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E-136 project ${suffix}`,
    })
    return { projectId }
}

test('an owner can invite, update, and remove project members', async ({ page }) => {
    test.setTimeout(60_000)

    const suffix = randomUUID().slice(0, 8)
    const owner = await createOwnerProject(page, suffix)
    await page.goto(`/dashboard/projects/${owner.projectId}/access`)

    await expect(page.getByRole('heading', { name: 'People', exact: true, level: 1 })).toBeVisible()
    await expect(
        page.getByRole('heading', { name: 'Pending invitations', exact: true })
    ).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(
        await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    ).toBe(false)
    await page.setViewportSize({ width: 1280, height: 844 })
    const memberContext = await page.context().browser()?.newContext()
    expect(memberContext).toBeDefined()
    if (memberContext === undefined) throw new Error('The member browser context was not created')
    const memberPage = await memberContext.newPage()
    const memberEmail = `e2e-134-member-${suffix}@postdot.local`

    try {
        await page.getByRole('button', { name: 'Invite', exact: true }).click()
        await page.getByLabel('Email', { exact: true }).fill(memberEmail)
        await page.getByRole('button', { name: 'Invite', exact: true }).click()
        await expect(page.getByText(`Invitation for ${memberEmail}`, { exact: true })).toBeVisible()

        const initialInvitationLink = await page
            .locator('code')
            .filter({ hasText: 'invitationId=' })
            .textContent()
        expect(initialInvitationLink).toMatch(
            new RegExp(
                `/invite\\?invitationId=[^&]+&organizationId=[^&]+&projectId=${owner.projectId}`
            )
        )
        if (initialInvitationLink === null)
            throw new Error('The project invitation link was not rendered')

        await page.getByRole('button', { name: `Actions for ${memberEmail}`, exact: true }).click()
        await page.getByRole('menuitem', { name: 'Resend', exact: true }).click()
        await expect(page.getByText('Invitation resent.', { exact: true })).toBeVisible()
        const invitationLink = await page
            .locator('code')
            .filter({ hasText: 'invitationId=' })
            .textContent()
        expect(invitationLink).toMatch(
            new RegExp(
                `/invite\\?invitationId=[^&]+&organizationId=[^&]+&projectId=${owner.projectId}`
            )
        )
        expect(invitationLink).not.toBe(initialInvitationLink)
        if (invitationLink === null)
            throw new Error('The resent project invitation link was not rendered')

        // Shown once also across a back-forward-cache restore: the frozen
        // page must not bring the link back.
        await page.evaluate(() =>
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
        )
        await expect(page.locator('code').filter({ hasText: 'invitationId=' })).toHaveCount(0)
        await expect(page.getByText(invitationLink, { exact: true })).toHaveCount(0)

        await memberPage.goto(invitationLink)
        await expect(memberPage).toHaveURL(/\/login\?continue=/)
        await memberPage.getByRole('button', { name: 'Create an account instead' }).click()
        await memberPage.getByLabel('Name', { exact: true }).fill(`E2E-134 member ${suffix}`)
        await memberPage.getByLabel('Email', { exact: true }).fill(memberEmail)
        await memberPage.getByLabel('Password', { exact: true }).fill('e2e-134-member-password')
        await Promise.all([
            memberPage.waitForResponse(
                response => response.url().includes('/api/auth/sign-up/email') && response.ok()
            ),
            memberPage.getByRole('button', { name: 'Create account', exact: true }).click(),
        ])
        await expect(memberPage).toHaveURL(/\/invite\?/, {
            timeout: 15_000,
        })
        const invitationUrl = new URL(memberPage.url())
        expect(invitationUrl.searchParams.get('projectId')).toBe(owner.projectId)
        expect(invitationUrl.searchParams.get('invitationId')).toEqual(expect.any(String))
        await expect(
            memberPage.getByRole('heading', { name: 'Project invitation', exact: true })
        ).toBeVisible({ timeout: 15_000 })
        await memberPage.getByRole('button', { name: 'Join project', exact: true }).click()
        await expect(memberPage).toHaveURL(
            new RegExp(`/dashboard/projects/${owner.projectId}/overview$`)
        )
        await expect(
            memberPage.getByRole('heading', { name: 'Overview', exact: true })
        ).toBeVisible()

        await page.goto(`/dashboard/projects/${owner.projectId}/access`)
        await page.reload()
        await expect(page.getByText(memberEmail, { exact: true }).first()).toBeVisible()
        await expect(page.getByText(memberEmail, { exact: true })).toHaveCount(1)
        const row = page.getByRole('listitem').filter({ hasText: memberEmail })
        await expect(row.getByText('Editor', { exact: true })).toBeVisible()
        await row.getByRole('button', { name: /^Actions for/ }).click()
        await page.getByRole('menuitem', { name: 'Change role to Viewer', exact: true }).click()
        await expect(row.getByText('Viewer', { exact: true })).toBeVisible()
        await row.getByRole('button', { name: /^Actions for/ }).click()
        await page.getByRole('menuitem', { name: 'Remove access', exact: true }).click()
        await expect(
            page.getByRole('heading', { name: 'Remove this member?', exact: true })
        ).toBeVisible()
        await page.getByRole('button', { name: 'Remove access', exact: true }).click()
        await expect(page.getByText(memberEmail, { exact: true })).toHaveCount(0)
    } finally {
        await memberContext.close()
    }
})

async function createOwnerProject(page: Page, suffix: string) {
    const email = `e2e-134-owner-${suffix}@postdot.local`
    const { projectId } = await createAuthenticatedProject(page, {
        freshAccount: true,
        accountName: `E2E-134 owner ${suffix}`,
        email,
        password: 'e2e-134-owner-password',
        name: `E2E-134 project ${suffix}`,
    })
    return { email, projectId }
}
