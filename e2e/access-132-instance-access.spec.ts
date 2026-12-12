import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'
import { createAuthenticatedProject } from './support/session'
test('an instance admin can create, copy, revoke, and accept invitations', async ({
    page,
}, testInfo) => {
    test.setTimeout(120_000)

    const suffix = randomUUID().slice(0, 8)
    const account = await createAccountAndProject(page, suffix)
    await page.goto(`/dashboard/settings/access?projectId=${account.projectId}`)

    await expect(page.getByRole('heading', { name: 'People', exact: true }).first()).toBeVisible()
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
    for (const width of [1280, 820, 390]) {
        await page.setViewportSize({ width, height: 844 })
        const geometry = await page.locator('main').evaluate(main => {
            // ADR-103 §2: the title starts the header row, left-aligned.
            const title = main.querySelector('h1')!.getBoundingClientRect()
            const bounds = main.querySelector('[data-page-header]')!.getBoundingClientRect()
            return {
                titleLeftDelta: Math.abs(title.x - bounds.x),
                overflow: document.documentElement.scrollWidth > window.innerWidth,
            }
        })
        expect(geometry.titleLeftDelta).toBeLessThan(2)
        expect(geometry.overflow).toBe(false)
    }
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.setViewportSize({ width: 1280, height: 844 })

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
            await captureEvidenceScreenshot(page, testInfo, `members-${theme}-${width}.png`, {
                fullPage: true,
            })
        }
    }
    await page.setViewportSize({ width: 1280, height: 844 })
    const pendingEmail = `pending-${suffix}@postdot.local`
    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill(pendingEmail)
    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await expect(page.getByText(`Invitation for ${pendingEmail}`, { exact: true })).toBeVisible()

    const pendingLink = await readInvitationLink(page)
    await captureEvidenceScreenshot(page, testInfo, 'members-invitation-link.png', {
        fullPage: true,
    })
    expect(pendingLink).toContain('/invite?token=')
    await page.getByRole('button', { name: 'Copy invitation link', exact: true }).click()

    // The link is shown once: leaving the page for good (a reload, or a
    // back-forward-cache restore after being frozen) drops it and the
    // confirmation line instead of bringing the secret back.
    await page.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    )
    await expect(page.locator('code')).toHaveCount(0)
    await expect(page.getByText(pendingLink, { exact: true })).toHaveCount(0)
    await expect(page.getByText('Invitation created.', { exact: true })).toHaveCount(0)
    await page.reload()
    await expect(page.locator('code')).toHaveCount(0)
    await expect(page.getByText(pendingLink, { exact: true })).toHaveCount(0)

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

    await page.goto(selfLink)
    await expect(
        page.getByRole('heading', { name: 'Accept invitation', exact: true })
    ).toBeVisible()
    await page.getByRole('button', { name: 'Accept invitation', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${account.projectId}/overview$`))
})

test('a member cannot enter instance administration', async ({ page }) => {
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
    await expect(page.getByRole('heading', { name: 'People', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0)
})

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
