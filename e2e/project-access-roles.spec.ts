import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { captureEvidenceScreenshot } from './support/evidence'
import { createAuthenticatedProject, signUpAndAcceptInvitation } from './support/session'

// What a project member may do and what happens when that changes under an open page: roles
// keep a viewer read-only, an owner invites, updates and removes members, and project
// content survives a technical access failure, a real downgrade, a restoration or a late
// creation acknowledgement.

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

// Folded from web-598-project-access.spec.ts.
for (const route of ['overview', 'queue', 'media', 'channels', 'access']) {
    test(`open ${route} removes project content after membership removal`, async ({
        page,
    }, testInfo) => {
        test.setTimeout(90_000)
        const suffix = randomUUID().slice(0, 8)
        const owner = await createComposerAccessAccount(page, suffix)
        const publication = await createPublication(page, owner.projectId, suffix)
        const email = `e2e-598-${suffix}@postdot.local`
        const invitation = await inviteComposerMember(page, owner.projectId, email)
        const context = await page.context().browser()!.newContext()
        try {
            const tab = await context.newPage()
            await acceptComposerInvitation(
                tab,
                invitation,
                owner.projectId,
                email,
                `Member ${suffix}`,
                'access-598-password'
            )
            const memberId = await waitForProjectMember(page, owner.projectId, email)
            await tab.goto(`/dashboard/projects/${owner.projectId}/${route}`)
            if (route === 'access')
                await expect(
                    tab.getByRole('heading', { name: 'People', exact: true, level: 1 })
                ).toBeVisible()
            else
                await expect(tab.getByRole('link', { name: 'New post', exact: true })).toBeVisible()
            if (route === 'queue')
                await expect(tab.locator('[data-queue-publication-list="true"]')).toContainText(
                    publication.title
                )
            const response = await page.request.delete(
                `/api/projects/${owner.projectId}/members/${memberId}`
            )
            expect(response.status()).toBe(200)
            await expect(tab.getByText('Project access removed', { exact: true })).toBeVisible({
                timeout: 25_000,
            })
            await expect(tab.getByRole('link', { name: 'New post', exact: true })).toHaveCount(0)
            await expect(tab.getByText(publication.title, { exact: true })).toHaveCount(0)
            await expect(
                tab.getByRole('combobox', { name: 'Select project', exact: true })
            ).toHaveCount(0)
            if (route === 'access')
                await captureEvidenceScreenshot(tab, testInfo, 'access-removed.png')
        } finally {
            await context.close()
        }
    })
}

for (const route of ['queue', 'media', 'channels']) {
    test(`open ${route} applies role narrowing and restoration without navigation`, async ({
        page,
    }) => {
        test.setTimeout(100_000)
        const suffix = randomUUID().slice(0, 8)
        const owner = await createComposerAccessAccount(page, suffix)
        await createPublication(page, owner.projectId, suffix)
        const email = `e2e-598-role-${suffix}@postdot.local`
        const invitation = await inviteComposerMember(page, owner.projectId, email)
        const context = await page.context().browser()!.newContext()
        try {
            const tab = await context.newPage()
            await acceptComposerInvitation(
                tab,
                invitation,
                owner.projectId,
                email,
                `Member ${suffix}`,
                'access-598-password'
            )
            const memberId = await waitForProjectMember(page, owner.projectId, email)
            await tab.goto(`/dashboard/projects/${owner.projectId}/${route}`)
            const create = tab.getByRole('link', { name: 'New post', exact: true })
            await expect(create).toBeVisible()
            const url = tab.url()
            expect(
                (
                    await page.request.patch(
                        `/api/projects/${owner.projectId}/members/${memberId}`,
                        { data: { role: 'viewer' } }
                    )
                ).status()
            ).toBe(200)
            await expect(create).toHaveCount(0, { timeout: 25_000 })
            await expect(tab.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0)
            expect(tab.url()).toBe(url)
            expect(
                (
                    await page.request.patch(
                        `/api/projects/${owner.projectId}/members/${memberId}`,
                        { data: { role: 'editor' } }
                    )
                ).status()
            ).toBe(200)
            await expect(create).toBeVisible({ timeout: 25_000 })
            expect(tab.url()).toBe(url)
        } finally {
            await context.close()
        }
    })
}

test('a technical access failure preserves composer work and resumes only after Retry', async ({
    page,
}, testInfo) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => {
        const Native = window.EventSource
        window.EventSource = class extends Native {
            constructor(url: string | URL, options?: EventSourceInit) {
                super(url, options)
                if (String(url).includes('/api/projects/'))
                    Object.assign(window, { accessSource: this })
            }
        }
    })
    const suffix = randomUUID().slice(0, 8)
    const owner = await createComposerAccessAccount(page, suffix)
    await createPublication(page, owner.projectId, suffix)
    await page.goto(`/dashboard/projects/${owner.projectId}/publications/new`)
    const content = page.getByRole('textbox', { name: 'Content', exact: true })
    await expect(content).toBeVisible()
    await content.fill('Local work survives an unavailable access check')
    await expect
        .poll(() =>
            page.evaluate(() =>
                Object.values(localStorage).some(value => value.includes('Local work survives'))
            )
        )
        .toBe(true)
    await page.route('**/api/projects/*/membership', route =>
        route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({
                error: { code: 'unavailable', message: 'Temporarily unavailable' },
            }),
        })
    )
    await page.evaluate(projectId => {
        const source = (window as unknown as { accessSource: EventSource }).accessSource
        source.dispatchEvent(
            new MessageEvent('project.access-revoked', { data: JSON.stringify({ projectId }) })
        )
    }, owner.projectId)
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
    await expect(page.getByText('Project access removed', { exact: true })).toHaveCount(0)
    await expect(content).toHaveCount(0)
    expect(
        await page.evaluate(() =>
            Object.values(localStorage).some(value => value.includes('Local work survives'))
        )
    ).toBe(true)
    await captureEvidenceScreenshot(page, testInfo, 'access-unconfirmed.png')
    await page.unroute('**/api/projects/*/membership')
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(content).toBeVisible()
    await expect(content).toHaveText('Local work survives an unavailable access check')
    await expect(page).toHaveURL(
        new RegExp(`/dashboard/projects/${owner.projectId}/publications/new$`)
    )
})

test('composer content survives a real downgrade and restoration', async ({ page }) => {
    test.setTimeout(100_000)
    const suffix = randomUUID().slice(0, 8)
    const owner = await createComposerAccessAccount(page, suffix)
    await createPublication(page, owner.projectId, suffix)
    const email = `e2e-598-draft-${suffix}@postdot.local`
    const invitation = await inviteComposerMember(page, owner.projectId, email)
    const context = await page.context().browser()!.newContext()
    try {
        const tab = await context.newPage()
        await acceptComposerInvitation(
            tab,
            invitation,
            owner.projectId,
            email,
            `Member ${suffix}`,
            'access-598-password'
        )
        const memberId = await waitForProjectMember(page, owner.projectId, email)
        await tab.goto(`/dashboard/projects/${owner.projectId}/publications/new`)
        const content = tab.getByRole('textbox', { name: 'Content', exact: true })
        await expect(content).toBeVisible()
        await content.fill('Keep this local composition across role changes')
        await expect
            .poll(() =>
                tab.evaluate(() =>
                    Object.values(localStorage).some(value =>
                        value.includes('Keep this local composition')
                    )
                )
            )
            .toBe(true)
        expect(
            (
                await page.request.patch(`/api/projects/${owner.projectId}/members/${memberId}`, {
                    data: { role: 'viewer' },
                })
            ).status()
        ).toBe(200)
        await expect(tab).toHaveURL(
            new RegExp(`/dashboard/projects/${owner.projectId}/queue(?:\\?.*)?$`),
            { timeout: 25_000 }
        )
        expect(
            await tab.evaluate(() =>
                Object.values(localStorage).some(value =>
                    value.includes('Keep this local composition')
                )
            )
        ).toBe(true)
        expect(
            (
                await page.request.patch(`/api/projects/${owner.projectId}/members/${memberId}`, {
                    data: { role: 'editor' },
                })
            ).status()
        ).toBe(200)
        await expect(tab.getByRole('link', { name: 'New post', exact: true })).toBeVisible({
            timeout: 25_000,
        })
        await tab.getByRole('link', { name: 'New post', exact: true }).click()
        await expect(content).toHaveText('Keep this local composition across role changes')
    } finally {
        await context.close()
    }
})

test('a late creation acknowledgement cannot clear recovery after access removal', async ({
    page,
}) => {
    test.setTimeout(100_000)
    const suffix = randomUUID().slice(0, 8)
    const owner = await createComposerAccessAccount(page, suffix)
    await createPublication(page, owner.projectId, suffix)
    const email = `e2e-598-late-${suffix}@postdot.local`
    const invitation = await inviteComposerMember(page, owner.projectId, email)
    const context = await page.context().browser()!.newContext()
    let release!: () => void
    const gate = new Promise<void>(resolve => {
        release = resolve
    })
    let accepted!: () => void
    const acceptedGate = new Promise<void>(resolve => {
        accepted = resolve
    })
    let delivered!: () => void
    const deliveredGate = new Promise<void>(resolve => {
        delivered = resolve
    })
    let creates = 0
    try {
        const tab = await context.newPage()
        await acceptComposerInvitation(
            tab,
            invitation,
            owner.projectId,
            email,
            `Member ${suffix}`,
            'access-598-password'
        )
        const memberId = await waitForProjectMember(page, owner.projectId, email)
        await tab.goto(`/dashboard/projects/${owner.projectId}/publications/new`)
        const content = tab.getByRole('textbox', { name: 'Content', exact: true })
        await expect(content).toBeVisible()
        await content.fill('Keep the local copy after a late creation acknowledgement')
        await expect
            .poll(() =>
                tab.evaluate(() =>
                    Object.values(localStorage).some(value => value.includes('Keep the local copy'))
                )
            )
            .toBe(true)
        await tab.route('**/api/projects/*/posts', async route => {
            creates++
            const response = await route.fetch()
            expect(response.status()).toBe(201)
            accepted()
            await gate
            await route.fulfill({ response })
            delivered()
        })
        await tab.getByRole('button', { name: 'Save as draft', exact: true }).click()
        await acceptedGate
        expect(
            (
                await page.request.delete(`/api/projects/${owner.projectId}/members/${memberId}`)
            ).status()
        ).toBe(200)
        await expect(tab.getByText('Project access removed', { exact: true })).toBeVisible({
            timeout: 25_000,
        })
        release()
        await deliveredGate
        await expect
            .poll(() =>
                tab.evaluate(() =>
                    Object.values(localStorage).some(value => value.includes('Keep the local copy'))
                )
            )
            .toBe(true)
        // Allow the delivered response continuation to settle, then inspect the retained author-scoped recovery.
        await tab.evaluate(
            () =>
                new Promise<void>(resolve =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
                )
        )
        expect(
            await tab.evaluate(() =>
                Object.values(localStorage).some(value => value.includes('Keep the local copy'))
            )
        ).toBe(true)
        expect(creates).toBe(1)
    } finally {
        release()
        await context.close()
    }
})

async function waitForProjectMember(page: Page, projectId: string, email: string) {
    let memberId: string | undefined
    await expect
        .poll(
            async () => {
                // This setup read is idempotent; retry connection resets only.
                const response = await page.request.get(`/api/projects/${projectId}/members`, {
                    maxRetries: 2,
                })
                if (!response.ok()) return null
                const body = (await response.json()) as { members: { email: string; id: string }[] }
                memberId = body.members.find(member => member.email === email)?.id
                return memberId ?? null
            },
            { timeout: 15_000 }
        )
        .not.toBeNull()
    if (memberId === undefined) throw new Error(`No project member found for ${email}`)
    return memberId
}

async function createPublication(page: Page, projectId: string, suffix: string) {
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `E2E-312 destination ${suffix}`, profile: 'manual-message' },
    })
    expect(channelResponse.status()).toBe(201)
    const channel = (await channelResponse.json()) as { channel: { id: string } }
    const title = `E2E-312 scheduled ${suffix}`
    const postResponse = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            publications: [{ channelId: channel.channel.id, deliveryMode: 'manual' }],
            sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
        },
    })
    expect(postResponse.status()).toBe(201)
    const created = (await postResponse.json()) as { publications: { id: string }[] }
    const publication = created.publications[0]
    if (publication === undefined) throw new Error('The publication was not created')
    return { channelId: channel.channel.id, id: publication.id, title }
}

async function inviteComposerMember(page: Page, projectId: string, email: string) {
    const response = await page.request.post(`/api/projects/${projectId}/invitations`, {
        data: { email, role: 'editor' },
    })
    expect(response.status()).toBe(201)
    const body = (await response.json()) as {
        invitation: { id: string; organizationId: string }
    }
    return body.invitation
}

async function acceptComposerInvitation(
    page: Page,
    invitation: { id: string; organizationId: string },
    _projectId: string,
    email: string,
    name: string,
    password: string
) {
    await signUpAndAcceptInvitation(page, invitation.id, { email, name, password })
}

async function createComposerAccessAccount(page: Page, suffix: string) {
    const { projectId } = await createAuthenticatedProject(page, {
        freshWorkspaceName: `E2E-312 workspace ${suffix}`,
        name: `E2E-312 ${suffix}`,
    })
    return { projectId }
}
