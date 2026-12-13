import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { openLanguageMenu } from './locale'
import { captureEvidenceScreenshot } from './support/evidence'
import { createAuthenticatedProject } from './support/session'
test('keeps the workspace navigation reachable when reduced and on mobile', async ({ page }) => {
    test.setTimeout(30_000)

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)

    await page.setViewportSize({ width: 1280, height: 720 })
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()

    const toggle = page.getByRole('button', { name: 'Hide menu', exact: true })
    await toggle.click()
    await expect(page.getByRole('link', { name: 'Overview', exact: true })).toBeVisible()

    // Collapsed navigation stays operable by keyboard and pointer alike, and
    // the collapsed state itself survives a reload.
    for (const [label, path] of [
        ['Queue', 'queue'],
        ['Media', 'media'],
    ] as const) {
        await page.getByRole('link', { name: label, exact: true }).click()
        await expect(page).toHaveURL(new RegExp(`/${path}$`))
        await page.goBack()
        await expect(page).toHaveURL(/\/overview$/)
        await expect(page.getByRole('link', { name: label, exact: true })).toBeVisible()
    }
    await page.reload()
    await expect(page.getByRole('button', { name: 'Show menu', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Overview', exact: true })).toBeVisible()

    await page.getByRole('link', { name: 'Overview', exact: true }).click()
    await expect(page).toHaveURL(/\/overview$/)
    await expect(page.locator('[data-calendar="reui"]')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add channel', exact: true })).toBeVisible()

    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Vue d’ensemble', exact: true })).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('heading', { name: 'Vue d’ensemble', exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page)

    await page.locator('[data-sidebar="trigger"]').click()
    const workNavigation = page.locator('nav').filter({ has: page.locator('a[href$="/channels"]') })
    await expect(workNavigation).toBeVisible()
    await expect(workNavigation.locator('a[href$="/channels"]')).toBeVisible()
    const mobileDrawer = page.locator('[data-slot="sidebar"][data-mobile="true"]')
    await expect(mobileDrawer).toBeVisible()
    const drawerClose = mobileDrawer.locator('[data-slot="sheet-close"]')
    await expect(drawerClose).toBeVisible()
    await drawerClose.click()
    await expect(workNavigation).toBeHidden()

    await page.locator('[data-sidebar="trigger"]').click()
    await expect(page.locator('[data-sidebar="menu-button"][href$="/channels"]')).toBeVisible()

    // Navigating from inside the phone drawer closes it behind the new page.
    await page.locator('[data-sidebar="menu-button"][href$="/queue"]').click()
    await expect(page).toHaveURL(/\/queue$/)
    await expect(workNavigation).toBeHidden()
    await expectNoHorizontalOverflow(page)
})

test('keeps the explicit no-project context on the project picker', async ({ page }) => {
    test.setTimeout(30_000)

    const suffix = randomUUID().slice(0, 8)
    // A fresh workspace holds this one project, so the explicit no-project
    // context shows the picker. The shared default workspace would also
    // hold other tests' projects and show the all-projects home instead.
    await createAuthenticatedProject(page, {
        name: `E2E-121 project ${suffix}`,
        freshWorkspaceName: `E2E-121 picker ${suffix}`,
        navigateToOverview: true,
    })
    const projectId = new URL(page.url()).pathname.split('/')[3]
    for (let index = 0; index < 6; index += 1) {
        const response = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: {
                name: `Card channel ${index + 1}`,
                profile: 'manual-message',
            },
        })
        expect(response.status()).toBe(201)
    }

    await page.getByRole('combobox', { name: 'Select project', exact: true }).click()
    await page.getByRole('option', { name: 'No project selected', exact: true }).click()

    await expect(page).toHaveURL(/\/dashboard\?[^#]*projectId=none/)
    await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Select project', exact: true })).toHaveText(
        'No project selected'
    )
    const projectCard = page
        .locator('main a[href$="/overview"]')
        .filter({ hasText: `E2E-121 project ${suffix}` })
    await expect(projectCard).toBeVisible()
})

test('keeps sticky navigation, readable menus and transient action feedback', async ({
    page,
}, info) => {
    test.setTimeout(60_000)
    await createAccountAndProject(page, randomUUID().slice(0, 8))
    await page.setViewportSize({ width: 1280, height: 600 })
    const projectId = new URL(page.url()).pathname.split('/')[3]
    for (let index = 0; index < 12; index += 1) {
        const response = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: {
                name: index === 0 ? 'Menu sizing destination' : `Additional destination ${index}`,
                profile: 'manual-message',
            },
        })
        expect(response.status()).toBe(201)
    }
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    // The browser window scrolls (ISSUE-224): after scrolling, the sticky
    // header controls must still work — proven by operating the picker, not
    // by measuring where the header sits.
    await page.setViewportSize({ width: 1280, height: 420 })
    await page.mouse.move(640, 300)
    await page.mouse.wheel(0, 2000)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    const projectPicker = page.getByRole('combobox', { name: 'Select project', exact: true })
    await expect(projectPicker).toBeVisible()
    await projectPicker.click()
    await expect(page.getByRole('option').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await captureEvidenceScreenshot(page, info, 'window-scrolled.png')
    await page.setViewportSize({ width: 1280, height: 720 })

    const { channels } = (await (
        await page.request.get(`/api/projects/${projectId}/channels`)
    ).json()) as { channels: { id: string }[] }
    const seededPost = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: {
                body: { format: 'plain_text', text: 'Shell filter sizing post' },
                media: [],
            },
            publications: [{ channelId: channels[0]!.id, deliveryMode: 'manual' }],
        },
    })
    expect(seededPost.status()).toBe(201)

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await page.locator('[data-filter-menu="true"]').click()
    await page.getByRole('menuitemradio', { name: 'By hand only', exact: true }).click()
    await page.locator('[data-filter-menu="true"]').click()
    const options = page.getByRole('menu')
    await expect(options).toBeVisible()
    await page.keyboard.press('Escape')
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    const trigger = page.getByRole('button', {
        name: 'Manage Menu sizing destination',
        exact: true,
    })
    await trigger.click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const item = page.getByRole('menuitem', { name: 'Content rules', exact: true })
    await expect(item).toBeVisible()
    await captureEvidenceScreenshot(page, info, 'intrinsic-menu.png')
    await page.getByRole('menuitem', { name: 'Archive', exact: true }).click()
    await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Archive channel', exact: true })
        .click()
    const message = page.locator('[data-slot="toast"]')
    await expect(message).toContainText(/archived/i)
    await expect(page.getByRole('dialog', { name: 'Archive channel', exact: true })).toHaveCount(0)
    await captureEvidenceScreenshot(page, info, 'action-toast.png')
    await page.keyboard.press('F6')
    await message.getByRole('button', { name: 'Dismiss message', exact: true }).click()
    await expect(message).toHaveCount(0)

    for (const width of [768, 390]) {
        await page.setViewportSize({ width, height: 844 })
        await trigger.click()
        await expect(menu).toBeVisible()
        // Visibility alone can pass on the previous exit animation while a
        // reopen is still committing; Escape in that window is lost and the
        // reopened menu then blocks the scroll below. Wait for the trigger
        // to report the open state, then prove Escape leaves no menu behind.
        await expect(trigger).toHaveAttribute('aria-expanded', 'true')
        await page.keyboard.press('Escape')
        await expect(menu).toHaveCount(0)
    }

    // At phone width the header stays operable after scrolling too.
    await page.setViewportSize({ width: 390, height: 420 })
    await page.mouse.move(195, 300)
    await page.mouse.wheel(0, 2000)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    const menuButton = page.getByRole('button', { name: 'Show menu', exact: true })
    // The decorative frame-edge layer must never sit over the sticky header:
    // a hit test at the toggle's centre lands on the toggle itself.
    const headerHit = await menuButton.evaluate(button => {
        const bounds = button.getBoundingClientRect()
        const hit = document.elementFromPoint(
            bounds.x + bounds.width / 2,
            bounds.y + bounds.height / 2
        )
        return hit !== null && (hit === button || button.contains(hit))
    })
    expect(headerHit).toBe(true)
    await menuButton.click()
    await expect(page.getByRole('link', { name: 'Channels', exact: true })).toBeVisible()
})

async function createAccountAndProject(page: Page, suffix: string): Promise<void> {
    await createAuthenticatedProject(page, {
        name: `E2E-121 project ${suffix}`,
        navigateToOverview: true,
    })
}
async function expectNoHorizontalOverflow(page: Page) {
    const layout = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
    }))
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth)
}

test('keeps installation settings separate from project navigation', async ({ page }) => {
    test.setTimeout(30_000)

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createScopedAccountAndProject(page, suffix)

    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(`/dashboard/settings/general?projectId=${projectId}`)

    await expect(page).toHaveURL(/\/dashboard\/settings\/general(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'General', exact: true })).toBeVisible()
    await expect(
        page.getByRole('navigation', { name: 'Installation administration', exact: true })
    ).toBeVisible()
    await expect(
        page.getByRole('navigation', { name: 'Work navigation', exact: true })
    ).toHaveCount(0)
    await expect(
        page.getByRole('navigation', { name: 'Project management navigation', exact: true })
    ).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Platforms', exact: true })).toBeVisible()

    await page.getByRole('link', { name: 'Platforms', exact: true }).click()

    await page.goto('/dashboard/settings/provider-applications')

    await expect(page).toHaveURL(/\/dashboard\/settings\/provider-applications(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'Platforms', exact: true })).toBeVisible()
    await expect(
        page.getByRole('navigation', { name: 'Installation administration', exact: true })
    ).toBeVisible()
    await expect(
        page.getByRole('navigation', { name: 'Work navigation', exact: true })
    ).toHaveCount(0)
    await expect(
        page.getByRole('navigation', { name: 'Project management navigation', exact: true })
    ).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Calendar', exact: true })).toHaveCount(0)

    await page.goto('/dashboard/settings/workspace')

    await expect(page).toHaveURL(/\/dashboard\/settings\/workspace\/people(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible()
    await expect(
        page.getByRole('navigation', { name: 'Workspace navigation', exact: true })
    ).toBeVisible()
    await expect(
        page.getByRole('navigation', { name: 'Installation administration', exact: true })
    ).toBeVisible()
    await expect(
        page.getByRole('navigation', { name: 'Work navigation', exact: true })
    ).toHaveCount(0)
    await expect(
        page.getByRole('navigation', { name: 'Project management navigation', exact: true })
    ).toHaveCount(0)
    await expect(
        page
            .locator('[data-dashboard-header="true"]')
            .getByRole('combobox', { name: 'Select workspace', exact: true })
    ).toBeVisible()

    await page.goto(`/dashboard/projects/${projectId}/overview`)
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/overview$/)
    await expect(
        page.getByRole('navigation', { name: 'Work navigation', exact: true })
    ).toBeVisible()
    await expect(page.getByRole('link', { name: 'Overview', exact: true })).toBeVisible()
})

test('keeps the workspace administration error state actionable', async ({ page }) => {
    test.setTimeout(30_000)

    const suffix = randomUUID().slice(0, 8)
    await createScopedAccountAndProject(page, suffix)

    const workspaceSummaryRoute = '**/api/workspaces/**'
    await page.route(workspaceSummaryRoute, async route => {
        const pathname = new URL(route.request().url()).pathname
        if (route.request().method() === 'GET' && pathname.split('/').length === 4) {
            await route.fulfill({
                status: 500,
                contentType: 'application/json',
                body: JSON.stringify({
                    error: { code: 'internal_error', message: 'Workspace load failed' },
                }),
            })
            return
        }
        await route.continue()
    })

    await page.goto('/dashboard/settings/workspace')
    await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible()
    // An unexpected server failure names its code and points administrators to Diagnostics.
    await expect(page.getByRole('alert')).toContainText(
        'Postdot hit an error on its side (internal_error).'
    )
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
    await expect(page.locator('main').getByRole('status')).toHaveCount(0)

    await page.unroute(workspaceSummaryRoute)
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(page.getByRole('tab', { name: 'Members', exact: true })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
})

async function createScopedAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        freshAccount: true,
        accountName: `E2E-121 scope ${suffix}`,
        email: `e2e-121-scope-${suffix}@postdot.local`,
        password: 'e2e-121-scope-password',
        name: `E2E-121 scope project ${suffix}`,
    })
    return projectId
}
