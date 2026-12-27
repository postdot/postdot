import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import { openLanguageMenu } from './locale'
import { captureEvidenceScreenshot } from './support/evidence'
import { createAuthenticatedProject, openPlanningList } from './support/session'

// The Studio shell itself: the workspace navigation stays reachable when reduced and on a
// phone, every entry keeps its route, heading and project context, and the new-publication
// flow keeps its narrow layout with long channel names while an interrupted composition is
// resolved before a new one can replace it.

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
        ['Planning', 'calendar'],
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
    // Planning opens on the list or on the calendar, whichever the width said when the link was drawn.
    await mobileDrawer.getByRole('link', { name: 'Planning', exact: true }).click()
    await expect(page).toHaveURL(/\/(?:queue|calendar)$/)
    await expect(workNavigation).toBeHidden()
    await expectNoHorizontalOverflow(page)
})

test('names the workspace scope instead of an empty project on the project picker', async ({
    page,
}) => {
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
    // The workspace-wide context is a scope with a name, not a missing project (audit).
    await page.getByRole('option', { name: 'All projects', exact: true }).click()

    await expect(page).toHaveURL(/\/dashboard\?[^#]*projectId=none/)
    await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Select project', exact: true })).toHaveText(
        'All projects'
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
    // header controls must still work, proven by operating the picker, not
    // by measuring where the header sits.
    await page.setViewportSize({ width: 1280, height: 420 })
    // Scroll the window itself rather than wheeling over a point: the pointer may sit
    // over a region that consumes the wheel without scrolling the window.
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight }))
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
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight }))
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
    await expect(page.getByRole('link', { name: 'Planning', exact: true })).toHaveCount(0)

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
    // The workspace left the header: switching lives in the settings sidebar now.
    await expect(
        page
            .locator('[data-dashboard-header="true"]')
            .getByRole('combobox', { name: 'Select workspace', exact: true })
    ).toHaveCount(0)
    await expect(page.locator('[data-workspace-switcher="true"]')).toBeVisible()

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

// Folded from design-121-navigation-matrix.spec.ts.

test('keeps navigation entries aligned with their route and context', async ({ page }) => {
    test.setTimeout(60_000)

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createNavigationAccountAndProject(page, suffix)
    const projectEntries = [
        { heading: 'Overview', label: 'Overview', path: 'overview' },
        { heading: 'Performance', label: 'Performance', path: 'performance' },
        { heading: 'Planning', label: 'Planning', path: 'calendar' },
        { heading: 'Channels', label: 'Channels', path: 'channels' },
        { heading: 'Media', label: 'Media', path: 'media' },
    ] as const

    for (const entry of projectEntries) {
        const link = page.getByRole('link', { name: entry.label, exact: true })
        await expect(link).toBeVisible()
        await link.click()
        await expect(page).toHaveURL(
            new RegExp(`/dashboard/projects/${projectId}/${entry.path}(?:\\?.*)?$`)
        )
        await expect(page.getByRole('heading', { name: entry.heading, exact: true })).toBeVisible()
        await expect(link).toHaveAttribute('aria-current', 'page')

        for (const otherEntry of projectEntries) {
            if (otherEntry.label === entry.label) continue
            await expect(
                page.getByRole('link', { name: otherEntry.label, exact: true })
            ).not.toHaveAttribute('aria-current', 'page')
        }
    }

    // ADR-103 §4: project administration is reached from visible sidebar entries.
    const projectNavigation = page.getByRole('navigation', {
        name: 'Project navigation',
        exact: true,
    })
    await projectNavigation.getByRole('link', { name: 'Project settings', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/settings$`))
    const settingsTabs = page
        .getByRole('main')
        .getByRole('navigation', { name: 'Project settings', exact: true })
    await settingsTabs.getByRole('link', { name: 'People', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/access$`))
    await expect(page.getByRole('heading', { name: 'People', exact: true, level: 1 })).toBeVisible()
    await expect(settingsTabs.getByRole('link', { name: 'People', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
    )
    await expect(
        projectNavigation.getByRole('link', { name: 'Project settings', exact: true })
    ).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('link', { name: 'API keys', exact: true })).toHaveCount(0)
    // Old invitation links land on the People page.
    await page.goto(`/dashboard/projects/${projectId}/invitations`)
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/access$`))

    await projectNavigation.getByRole('link', { name: 'Project settings', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/settings$`))
    await expect(
        page.getByRole('heading', { name: 'Project settings', exact: true, level: 1 })
    ).toBeVisible()
    await expect(
        projectNavigation.getByRole('link', { name: 'Project settings', exact: true })
    ).toHaveAttribute('aria-current', 'page')
    // The page is a sidebar destination: no return control.
    await expect(page.locator('main a[aria-label^="Back to"]')).toHaveCount(0)
    await page.getByRole('combobox', { name: 'Select project', exact: true }).click()
    await expect(
        page.getByRole('link', { name: 'Project settings', exact: true }).last()
    ).toBeVisible()
    await page.keyboard.press('Escape')

    await page.getByRole('link', { name: 'Overview', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/overview$`))
    await page.getByRole('link', { name: 'Settings', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/preferences(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'Interface', exact: true })).toBeVisible()
    expect(new URL(page.url()).searchParams.get('projectId')).toBe(projectId)
    await expect(page.locator('[data-context-kind="project"]')).toContainText(
        `E2E navigation project ${suffix}`
    )
    await expect(page.getByRole('navigation', { name: 'Personal', exact: true })).toBeVisible()
    await page
        .getByRole('navigation', { name: 'Personal', exact: true })
        .getByRole('link', { name: 'API keys', exact: true })
        .first()
        .click()
    await expect(page).toHaveURL(/\/dashboard\/preferences\/api-keys(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'API keys', exact: true })).toBeVisible()
    await expect(
        page
            .getByRole('navigation', { name: 'Personal', exact: true })
            .getByRole('link', { name: 'API keys', exact: true })
            .first()
    ).toHaveAttribute('aria-current', 'page')

    await page.goto(`/dashboard/settings/general?projectId=${projectId}`)
    await expect(page).toHaveURL(/\/dashboard\/settings\/general(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'General', exact: true })).toBeVisible()
    await expect(
        page.getByRole('navigation', { name: 'Installation administration', exact: true })
    ).toBeVisible()
    await expect(
        page
            .getByRole('navigation', { name: 'Installation administration', exact: true })
            .getByRole('link', { name: 'Overview', exact: true })
    ).toHaveCount(0)
    // SPEC-010 NAV-05: the active sidebar item and the page title share one noun.
    await expect(
        page
            .getByRole('navigation', { name: 'Installation administration', exact: true })
            .getByRole('link', { name: 'General', exact: true })
    ).toHaveAttribute('aria-current', 'page')

    await page.getByRole('link', { name: 'Platforms', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/settings\/provider-applications(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'Platforms', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Platforms', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
    )
    await expect(
        page.getByRole('navigation', { name: 'Work navigation', exact: true })
    ).toHaveCount(0)

    await page
        .getByRole('navigation', { name: 'Installation administration', exact: true })
        .getByRole('link', { name: 'Access', exact: true })
        .click()
    await expect(page).toHaveURL(/\/dashboard\/settings\/access(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'Access', exact: true }).first()).toBeVisible()
    await expect(
        page
            .getByRole('navigation', { name: 'Installation administration', exact: true })
            .getByRole('link', { name: 'Access', exact: true })
    ).toHaveAttribute('aria-current', 'page')

    await page.goto(`/dashboard/projects/${projectId}/overview`)
    await page.getByRole('link', { name: 'Settings', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/preferences(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'Interface', exact: true })).toBeVisible()
    expect(new URL(page.url()).searchParams.get('projectId')).toBe(projectId)
    await expect(page.locator('[data-context-kind="project"]')).toContainText(
        `E2E navigation project ${suffix}`
    )
    await expect(page.getByRole('navigation', { name: 'Personal', exact: true })).toBeVisible()
    await expect(
        page.getByRole('navigation', { name: 'Personal', exact: true }).getByRole('link', {
            name: 'Interface',
            exact: true,
        })
    ).toHaveAttribute('aria-current', 'page')
    await expect(
        page.getByRole('navigation', { name: 'Work navigation', exact: true })
    ).toHaveCount(0)

    await page.goto(`/dashboard/projects/${projectId}/overview`)
    await page.getByRole('combobox', { name: 'Select project', exact: true }).click()
    // QA1B-16: the project picker carries no People shortcut; People is
    // reached as a settings destination instead. The shared account may hold
    // several workspaces, so open the workspace section when it is there.
    const switchWorkspace = page.getByRole('button', { name: 'Switch workspace', exact: true })
    if (await switchWorkspace.isVisible()) await switchWorkspace.click()
    await expect(page.locator('a[href*="/settings/workspace/people"]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.goto(`/dashboard/settings/workspace/people?projectId=${projectId}`)
    await expect(page).toHaveURL(/\/dashboard\/settings\/workspace\/people(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible()
    expect(new URL(page.url()).searchParams.get('projectId')).toBe(projectId)
    await expect(page.locator('[data-context-kind="project"]')).toContainText(
        `E2E navigation project ${suffix}`
    )
    await expect(
        page.getByRole('navigation', { name: 'Workspace navigation', exact: true })
    ).toBeVisible()
    await expect(
        page
            .getByRole('navigation', { name: 'Workspace navigation', exact: true })
            .getByRole('link', { name: 'People', exact: true })
    ).toHaveAttribute('aria-current', 'page')
    await expect(
        page.getByRole('navigation', { name: 'Installation administration', exact: true })
    ).toBeVisible()
    // The settings list opens with one return row naming the project.
    const returnToProject = page.locator('[data-settings-return="true"]')
    await expect(returnToProject).toContainText(`E2E navigation project ${suffix}`)
    await expect(returnToProject).toHaveAttribute(
        'href',
        `/dashboard/projects/${projectId}/overview`
    )
    await returnToProject.click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/overview$`))

    await page.goto(`/dashboard/preferences?projectId=${projectId}`)
    await expect(page.locator('[data-settings-return="true"]')).toHaveAttribute(
        'href',
        `/dashboard/projects/${projectId}/overview`
    )
    await page.goto('/dashboard/preferences?projectId=none')
    const returnToProjects = page.locator('[data-settings-return="true"]')
    await expect(returnToProjects).toHaveText('Back to projects')
    await expect(returnToProjects).toHaveAttribute('href', /projectId=none/)
})

async function createNavigationAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E navigation project ${suffix}`,
        navigateToOverview: true,
    })
    return projectId
}

// Folded from design-121-narrow-new-publication.spec.ts.
test('keeps failed publication feedback on its originating navigation entry', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await createNarrowAccountAndProject(page, suffix)
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await createChannel(page, `Feedback test ${suffix}`)
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await page.getByRole('button', { name: 'Save as draft', exact: true }).click()
    // The banner, not the empty composer's standing reason for the disabled actions.
    const message = page
        .getByRole('alert')
        .getByText('Add content or at least one media attachment.', { exact: true })
    await expect(message).toBeVisible()
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    await expect(message).toHaveCount(0)
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'New post', exact: true })).toBeVisible()
    await expect(message).toHaveCount(0)
})

test('resolves an interrupted composition before a new one can replace it', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await createNarrowAccountAndProject(page, suffix)
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await createChannel(page, `Recovery destination ${suffix}`)
    await page.getByRole('link', { name: 'New post', exact: true }).click()

    const editor = page.getByRole('textbox', { name: 'Content', exact: true })
    const original = `Previous composition ${suffix}`
    const firstSave = page.waitForResponse(
        response =>
            response.url().includes('/publication-composer-draft') &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await editor.fill(original)
    await firstSave
    await page.reload()

    // ADR-103 §6: the draft comes back without a question, with a way to start over.
    const restored = page.locator('[data-new-publication-restored="true"]')
    await expect(restored).toBeVisible()
    await expect(restored).toHaveAttribute('role', 'status')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(editor).toHaveText(original)
    await page.setViewportSize({ width: 390, height: 844 })

    const secondSave = page.waitForResponse(
        response =>
            response.url().includes('/publication-composer-draft') &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await editor.fill(`Current composition ${suffix}`)
    await secondSave
    await page.reload()
    await expect(editor).toHaveText(`Current composition ${suffix}`)
    await restored.getByRole('button', { name: 'Start over', exact: true }).click()
    // The banner asks before it throws the saved copy away, through the same
    // confirmation as the toolbar's (PUB-10).
    const discard = page.getByRole('dialog')
    await expect(discard).toBeVisible()
    await discard.getByRole('button', { name: 'Discard changes', exact: true }).click()
    await expect(restored).toHaveCount(0)
    await expect(editor).toHaveText('')
})

test('offers local recovery when composition autosave is unavailable', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await createNarrowAccountAndProject(page, suffix)
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await createChannel(page, `Local recovery ${suffix}`)
    await page.route('**/api/projects/*/publication-composer-draft', async route => {
        if (route.request().method() !== 'PUT') return route.continue()
        await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'unavailable', message: 'Unavailable' } }),
        })
    })
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    const editor = page.getByRole('textbox', { name: 'Content', exact: true })
    const text = `Locally saved composition ${suffix}`
    await editor.fill(text)
    await expect
        .poll(() =>
            page.evaluate(() =>
                Object.values(localStorage).some(value =>
                    value.includes('Locally saved composition')
                )
            )
        )
        .toBe(true)
    await page.reload()
    await expect(page.locator('[data-new-publication-restored="true"]')).toBeVisible()
    await expect(editor).toHaveText(text)
})

test('keeps narrow new-publication flow and queue usable with long channel names', async ({
    page,
}) => {
    test.setTimeout(45_000)

    const suffix = randomUUID().slice(0, 8)
    const firstChannelName = `E2E-121 long destination alpha ${suffix} for a publishing workspace`
    const secondChannelName = `E2E-121 long destination beta ${suffix} for a publishing workspace`

    await createNarrowAccountAndProject(page, suffix)

    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    await createChannel(page, firstChannelName)
    await createChannel(page, secondChannelName)

    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/publications\/new(?:\?.*)?$/)
    await expect(page.getByRole('link', { name: 'New post', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
    )

    // A second workspace makes the drawer switcher and the project picker's
    // workspace section real; setup goes through the API like the channels above.
    const secondWorkspace = await page.request.post('/api/workspaces', {
        data: { name: `E2E-121 second ${suffix}` },
    })
    expect(secondWorkspace.status()).toBe(201)
    // The drawer's workspace list comes from the loaded scope, so reload to
    // pick the new workspace up.
    await page.reload()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/publications\/new(?:\?.*)?$/)

    await page.setViewportSize({ width: 390, height: 844 })

    const firstDestination = page.getByRole('button', { name: firstChannelName, exact: true })
    const secondDestination = page.getByRole('button', { name: secondChannelName, exact: true })
    await expect(firstDestination).toBeVisible()
    await expect(secondDestination).toHaveCount(0)
    const availableDestination = page.getByRole('button', {
        name: `Add ${secondChannelName}`,
        exact: true,
    })
    await expect(availableDestination).toBeVisible()
    await expect(page.locator('[data-header-context="true"]')).toBeVisible()
    // At phone width the header keeps only the project: the workspace switcher is
    // one tap inside the drawer (audit S16).
    await expect(page.getByRole('combobox', { name: 'Select workspace' })).toHaveCount(0)
    await expect(page.getByRole('combobox', { name: 'Select project' })).toBeVisible()
    await page.locator('[data-slot="sidebar-trigger"]').click()
    const phoneDrawer = page.getByRole('dialog', { name: 'Postdot workspace', exact: true })
    await expect(phoneDrawer).toBeVisible()
    const drawerWorkspace = phoneDrawer.getByRole('combobox', {
        name: 'Select workspace',
        exact: true,
    })
    await expect(drawerWorkspace).toBeVisible()
    await drawerWorkspace.click()
    await expect(page.getByRole('combobox', { name: 'Find a workspace…' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create workspace' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('combobox', { name: 'Find a workspace…' })).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(phoneDrawer).toBeHidden()
    await page.getByRole('combobox', { name: 'Select project' }).click()
    await expect(page.getByRole('combobox', { name: 'Find a project…' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create project' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Project settings' })).toBeVisible()
    // The picker's workspace section names the current workspace once, and
    // "Switch workspace" opens the list.
    await expect(page.getByRole('button', { name: 'Switch workspace', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Switch workspace', exact: true }).click()
    await expect(
        page.getByRole('button', { name: new RegExp(`E2E-121 second ${suffix}`) })
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('combobox', { name: 'Find a project…' })).toBeHidden()
    await page.setViewportSize({ width: 320, height: 700 })
    await expect(page.getByRole('combobox', { name: 'Select project' })).toBeVisible()
    await page.getByRole('combobox', { name: 'Select project' }).click()
    await page.getByRole('link', { name: 'Project settings' }).click()
    await expect(page.getByRole('combobox', { name: 'Find a project…' })).toBeHidden()
    await expect(page.locator('[data-header-context="true"]')).toBeVisible()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/settings$/)
    await page.goto(page.url().replace(/\/settings$/, '/overview'))
    await page.getByRole('button', { name: 'New post', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })

    await expect(page.locator('[data-new-publication-workspace="true"]')).toBeVisible()
    await expectNarrowNoOverflow(page)
    const scheduleDetails = page.locator('[data-publication-schedule-disclosure="true"]')
    await expect(scheduleDetails.locator('> summary')).toBeVisible()
    await expect(scheduleDetails).toContainText(/publish by hand/i)

    await availableDestination.focus()
    await availableDestination.press('Enter')
    await expect(secondDestination).toBeVisible()
    await expect(secondDestination).toBeFocused()
    await expect(availableDestination).toHaveCount(0)

    const removeSecondDestination = page.getByRole('button', {
        name: `Remove ${secondChannelName}`,
        exact: true,
    })
    await secondDestination.click()
    await removeSecondDestination.focus()
    await removeSecondDestination.press('Enter')
    await expect(availableDestination).toBeVisible()
    await expect(availableDestination).toBeFocused()
    await availableDestination.press('Enter')
    await expect(secondDestination).toBeVisible()

    await page.getByRole('button', { name: 'All channels', exact: true }).click()
    const preview = page.locator('[data-publication-draft-preview="true"]')
    await expect(preview).toBeVisible()
    await expect(preview).toContainText(firstChannelName)
    // P14: a phone reads the preview before the buttons that submit the composition.
    // The actions bar is pinned to the bottom edge on narrow screens, so its viewport
    // position no longer expresses reading order; compare the reading order itself.
    const previewAboveActions = await page.evaluate(() => {
        const preview = document.querySelector('[data-composer-preview]')!
        const actions = document.querySelector('[data-composer-actions]')!
        return Boolean(preview.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING)
    })
    expect(previewAboveActions).toBe(true)
    await expect(page.getByRole('button', { name: 'All channels', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
    )

    // The manual destination declares an optional headline, so the composer
    // keeps the destination title control and labels it optional.
    await expect(page.getByLabel('Optional title', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Required title', { exact: true })).toHaveCount(0)
    const sharedContent = 'E2E-121 narrow new publication content'
    await page.getByLabel('Content', { exact: true }).fill(sharedContent)
    await expect(preview).toContainText(sharedContent)
    await expect(preview).toContainText(firstChannelName)

    await secondDestination.click()
    const targetOverride = page.getByRole('textbox', {
        name: 'Channel content',
        exact: true,
    })
    const overrideContent = 'E2E-121 second-channel adaptation'
    await targetOverride.fill(overrideContent)
    await page.waitForResponse(
        response =>
            response.url().includes('/publication-composer-draft') &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await expect(preview).toContainText(overrideContent)
    await expect(preview).toContainText(secondChannelName)

    // "New post" is a sidebar destination without a return control (ADR-103 §2).
    await page.goto(page.url().replace(/\/publications\/new(?:\?.*)?$/, '/overview'))
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/overview$/)
    await page.getByRole('button', { name: 'New post', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/publications\/new(?:\?.*)?$/)
    await expect(secondDestination).toHaveAttribute('aria-pressed', 'true')
    await expect(preview).toContainText(overrideContent)

    await firstDestination.click()
    await expect(preview).toContainText(firstChannelName)
    await expect(preview).toContainText(sharedContent)

    await scheduleDetails.locator('> summary').click()
    // P7: open, the panel's own field carries the time, so the summary names the section
    // instead of repeating the same date in a second format.
    await expect(scheduleDetails.locator('> summary')).toContainText(/when and how/i)
    await expect(page.locator('[data-publication-shared-settings]')).toBeVisible()
    // Both destinations are published by hand, so the mode is stated rather than offered as
    // the only choice of a menu.
    await expect(page.locator('#publication-default-delivery')).toHaveText(/publish by hand/i)
    await page.locator('#publication-default-schedule').click()
    const scheduleTime = page.locator('#publication-default-schedule-time')
    await scheduleTime.fill('23:59')
    await scheduleTime.press('Tab')

    const createResponse = await Promise.all([
        page.waitForResponse(
            response => response.url().includes('/posts') && response.request().method() === 'POST',
            { timeout: 10_000 }
        ),
        page.getByRole('button', { name: /^Schedule on 2 channels(?:\s*(?:Ctrl|⌘)↵)?$/ }).click(),
    ]).then(([response]) => response)
    expect(createResponse.status(), await createResponse.text()).toBe(201)
    const created = await createResponse.json()
    await expect(page).toHaveURL(new RegExp(`/posts/${created.post.id}$`))
    await expect(
        page.getByRole('heading', { level: 1, name: sharedContent, exact: true })
    ).toBeVisible()
    const destinations = page.getByRole('region', { name: 'Channels', exact: true })
    await expect(destinations.locator('a[data-publication-edit-link]')).toHaveCount(2)
    expect(
        created.publications.every((item: { state: string }) => item.state === 'scheduled')
    ).toBe(true)

    await page.getByRole('button', { name: 'Show menu', exact: true }).click()
    await openPlanningList(page)
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/queue$/)
    // Navigation from the drawer closes it (onboarding-13/PUB-12 fix).
    await expect(page.locator('[data-slot="sidebar"][data-mobile="true"]')).toBeHidden()
    const publicationLinks = page.locator('a[data-publication-edit-link="true"]')
    await expect(publicationLinks).toHaveCount(2)
    // UX-774: one agenda row per post; its channels are marks linking to each version.
    await expect(page.locator('[data-publication-selection-card]').first()).toContainText(
        'E2E-121 narrow new publication content'
    )

    await page.setViewportSize({ width: 768, height: 900 })
})

async function createChannel(page: Page, name: string): Promise<void> {
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    const addChannelButton = page.getByRole('button', { name: 'Add channel', exact: true })
    await expect(addChannelButton).toBeEnabled()
    await addChannelButton.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('radio', { name: 'Other (publish by hand)', exact: true }).click()
    await dialog.getByLabel('Channel name').fill(name)
    // Content configuration remains available as an optional step.
    await dialog.getByRole('button', { name: 'Content rules', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: 'Content rules', exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Create channel', exact: true }).click()
    await expect(page.getByRole('paragraph').filter({ hasText: name }).first()).toBeVisible()
}

async function createNarrowAccountAndProject(page: Page, suffix: string): Promise<void> {
    await createAuthenticatedProject(page, {
        name: `E2E-121 project ${suffix}`,
        navigateToOverview: true,
    })
}
async function expectNarrowNoOverflow(page: Page) {
    const layout = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
    }))
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth)
}
