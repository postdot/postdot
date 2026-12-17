import { randomUUID } from 'node:crypto'

import { expect, type Locator, test } from '@playwright/test'

import de from '../apps/web/messages/de.json' with { type: 'json' }
import en from '../apps/web/messages/en.json' with { type: 'json' }
import es from '../apps/web/messages/es.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu, switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { signUpFreshAccount } from './support/session'

// Settings as one surface: the short /settings address opens its home, personal and
// installation settings stay open while the workspace context changes, and People keeps its
// aligned invitations apart from settings in every locale.

for (const [locale, copy] of [
    ['en', en],
    ['fr', fr],
    ['es', es],
    ['de', de],
] as const) {
    test(`keeps People and Settings separate with aligned invitations in ${locale}`, async ({
        page,
    }) => {
        const suffix = randomUUID().slice(0, 8)
        const ownerName = `Camille ${suffix}`
        const ownerEmail = `people-${suffix}@example.test`
        expect(
            (
                await page.request.post('/api/auth/sign-up/email', {
                    data: {
                        name: ownerName,
                        email: ownerEmail,
                        password: 'people-browser-password-123',
                    },
                })
            ).status()
        ).toBe(200)
        const { workspace } = await (
            await page.request.post('/api/workspaces', { data: { name: 'Editorial desk' } })
        ).json()
        const { project } = await (
            await page.request.post('/api/projects', {
                data: { name: 'Announcements', workspaceId: workspace.id },
            })
        ).json()
        await page.addInitScript(value => localStorage.setItem('PARAGLIDE_LOCALE', value), locale)
        await page.goto(`/dashboard/projects/${project.id}/invitations`)
        await expect(page).toHaveURL(new RegExp(`/projects/${project.id}/access$`))
        await expect(
            page.getByRole('heading', { name: copy.access_title, exact: true, level: 1 })
        ).toBeVisible()
        await expect(page.locator('main').getByText(ownerEmail, { exact: true })).toHaveCount(1)
        await expect(
            page.getByRole('region', { name: copy.lifecycle_title, exact: true })
        ).toHaveCount(0)
        await expect(page.locator('[data-page-header] button')).toHaveCount(1)
        await page
            .getByRole('button', { name: copy.access_project_invite_button, exact: true })
            .click()
        const dialog = page.locator('[role="dialog"]:not([data-slot="toast"])')
        await settled(dialog)
        const email = dialog.getByLabel(copy.access_project_invite_email, { exact: true })
        const role = dialog.getByLabel(copy.access_project_invite_role, { exact: true })
        const labels = dialog.locator('label')
        const emailLabel = await labels
            .filter({ hasText: copy.access_project_invite_email })
            .boundingBox()
        const roleLabel = await labels
            .filter({ hasText: copy.access_project_invite_role })
            .boundingBox()
        expect(Math.abs(emailLabel!.y - roleLabel!.y)).toBeLessThan(1)
        expect(
            Math.abs((await email.boundingBox())!.y - (await role.boundingBox())!.y)
        ).toBeLessThan(1)
        const endpoint = `**/api/projects/${project.id}/invitations`
        await page.route(endpoint, route =>
            route.request().method() === 'POST'
                ? route.fulfill({
                      status: 503,
                      json: { error: { code: 'unavailable', message: 'Temporarily unavailable' } },
                  })
                : route.continue()
        )
        await email.fill(`invited-${suffix}@example.test`)
        await dialog
            .getByRole('button', { name: copy.access_project_invite_button, exact: true })
            .click()
        await expect(dialog.getByRole('alert')).toBeVisible()
        await expect(email).toHaveValue(`invited-${suffix}@example.test`)
        await page.unroute(endpoint)
        await dialog
            .getByRole('button', { name: copy.access_project_invite_button, exact: true })
            .click()
        await expect(dialog).toHaveCount(0)
        // The heading above the list already says the invitation is pending, so the row
        // names who was invited and what they will be, and repeats no state of its own.
        await expect(
            page.locator('main').getByText(`invited-${suffix}@example.test`, { exact: true })
        ).toHaveCount(1)
        await expect(
            page.locator('main').getByText(copy.people_invited, { exact: true })
        ).toHaveCount(0)
        await page.goto(`/dashboard/projects/${project.id}/settings`)
        await expect(page.locator('[data-page-column="reading"]')).toBeVisible()
        await expect(
            page.getByRole('combobox', { name: copy.project_timezone_label, exact: true })
        ).toBeVisible()
        const danger = page.getByRole('region', { name: copy.lifecycle_title, exact: true })
        const archive = danger.getByRole('button', {
            name: copy.common_archive,
            exact: true,
        })
        const remove = danger.getByRole('button', { name: copy.common_delete, exact: true })
        await expect(archive).toBeVisible()
        expect((await remove.boundingBox())!.y).toBeGreaterThan(
            (await archive.boundingBox())!.y + (await archive.boundingBox())!.height
        )
        await page.goto(
            `/dashboard/settings/workspace?workspaceId=${workspace.id}&projectId=${project.id}`
        )
        await expect(page).toHaveURL(/\/settings\/workspace\/people\?/)
        await expect(
            page.getByRole('heading', { name: copy.access_workspace_title, exact: true, level: 1 })
        ).toBeVisible()
        await expect(page.locator('main').getByText(ownerEmail, { exact: true })).toHaveCount(1)
        await expect(
            page.getByRole('region', { name: copy.lifecycle_title, exact: true })
        ).toHaveCount(0)
        await page
            .locator('[data-page-header]')
            .getByRole('button', { name: copy.access_project_invite_button, exact: true })
            .click()
        const wsDialog = page.locator('[role="dialog"]:not([data-slot="toast"])')
        await settled(wsDialog)
        const wsEmail = wsDialog.getByLabel(copy.access_workspace_invite_email, { exact: true })
        const wsGroup = wsDialog.getByLabel(copy.access_workspace_invite_group, { exact: true })
        const wsLabels = wsDialog.locator('label')
        const wsEmailLabel = await wsLabels
            .filter({ hasText: copy.access_workspace_invite_email })
            .boundingBox()
        const wsGroupLabel = await wsLabels
            .filter({ hasText: copy.access_workspace_invite_group })
            .boundingBox()
        expect(Math.abs(wsEmailLabel!.y - wsGroupLabel!.y)).toBeLessThan(1)
        expect(
            Math.abs((await wsEmail.boundingBox())!.y - (await wsGroup.boundingBox())!.y)
        ).toBeLessThan(1)
        await page.keyboard.press('Escape')
        await expect(wsDialog).toHaveCount(0)
        await page.getByRole('link', { name: copy.nav_workspace_settings, exact: true }).click()
        await expect(
            page.getByRole('heading', { name: copy.nav_workspace_settings, exact: true })
        ).toBeVisible()
        const wsDanger = page.getByRole('region', { name: copy.lifecycle_title, exact: true })
        const wsArchive = wsDanger.getByRole('button', {
            name: copy.common_archive,
            exact: true,
        })
        const wsRemove = wsDanger.getByRole('button', {
            name: copy.common_delete,
            exact: true,
        })
        await expect(wsArchive).toBeVisible()
        expect((await wsRemove.boundingBox())!.y).toBeGreaterThan(
            (await wsArchive.boundingBox())!.y + (await wsArchive.boundingBox())!.height
        )
        expect(new URL(page.url()).searchParams.get('projectId')).toBe(project.id)
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 900 })
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
            ).toBe(true)
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        }
    })
}

// Measure after the dialog's open animation: a scaling frame shifts aligned labels apart.
async function settled(dialog: Locator) {
    await expect(dialog).toBeVisible()
    await dialog.evaluate(element =>
        Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished))
    )
}

// Folded from settings-workspace-continuity.spec.ts.

test('the short /settings address opens the settings home', async ({ page }) => {
    test.setTimeout(120_000)

    await signUpFreshAccount(page, {
        name: `Settings address ${randomUUID().slice(0, 8)}`,
    })

    await page.goto('/settings')
    await expect(page).toHaveURL(/\/dashboard\/settings\/general$/)
    await expect(
        page.getByRole('heading', { name: en.installation_general_title, exact: true })
    ).toBeVisible()
    await expect(page.getByText(en.common_not_found_title, { exact: true })).toHaveCount(0)
})

test('keeps personal and installation settings open when changing workspace context', async ({
    page,
}, testInfo) => {
    // Seven routes each reload and reopen before the locale/theme/accessibility checks.
    test.setTimeout(180_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const suffix = randomUUID().slice(0, 8)
    await signUpFreshAccount(page, {
        name: `Settings ${suffix}`,
        email: `settings-${suffix}@postdot.local`,
        password: 'settings-context-password',
    })
    const workspaces: { id: string; name: string; projectId: string }[] = []
    for (const name of [`Workspace A ${suffix}`, `Workspace B ${suffix}`]) {
        const workspaceResponse = await page.request.post('/api/workspaces', { data: { name } })
        expect(workspaceResponse.ok()).toBe(true)
        const { workspace } = (await workspaceResponse.json()) as {
            workspace: { id: string; name: string }
        }
        const projectResponse = await page.request.post('/api/projects', {
            data: { name: `Project ${name}`, workspaceId: workspace.id },
        })
        expect(projectResponse.status()).toBe(201)
        const { project } = (await projectResponse.json()) as { project: { id: string } }
        workspaces.push({ ...workspace, projectId: project.id })
    }
    const [first, second] = workspaces
    for (const path of [
        '/dashboard/preferences/account',
        '/dashboard/preferences/api-keys',
        '/dashboard/settings/provider-applications',
        '/dashboard/settings/access',
        '/dashboard/settings/general',
        '/dashboard/settings/security',
        '/dashboard/settings/email',
        '/dashboard/settings/assistant',
        '/dashboard/settings/workspace/people',
        '/dashboard/settings/workspace/settings',
        '/dashboard/channels',
    ]) {
        const initialProject = path === '/dashboard/channels' ? 'none' : first!.projectId
        await page.goto(`${path}?workspaceId=${first!.id}&projectId=${initialProject}`)
        const workspaceSelector = page.getByRole('combobox', {
            name: en.nav_select_workspace,
            exact: true,
        })
        if (path === '/dashboard/channels') {
            // Product pages have no settings sidebar: switching goes through the
            // project picker's workspace section, which names the current workspace.
            await page.getByRole('combobox', { name: en.nav_select_project, exact: true }).click()
            await expect(page.locator('[data-picker-workspace="true"]')).toContainText(first!.name)
            await page.getByRole('button', { name: en.nav_switch_workspace, exact: true }).click()
            await page.getByRole('button', { name: new RegExp(second!.name) }).click()
        } else {
            await expect(workspaceSelector).toContainText(first!.name)
            await workspaceSelector.click()
            await page.getByRole('option', { name: new RegExp(second!.name) }).click()
        }
        await expect(page).toHaveURL(new RegExp(`${path.replaceAll('/', '\\/')}\\?`))
        if (path !== '/dashboard/channels') {
            await expect(workspaceSelector).toContainText(second!.name)
        }
        expect(new URL(page.url()).searchParams.get('workspaceId')).toBe(second!.id)
        expect(new URL(page.url()).searchParams.get('projectId')).toBe('none')
        await expect(
            page.getByRole('combobox', { name: en.nav_select_project, exact: true })
        ).toContainText(en.nav_all_projects)
        await page.reload()
        if (path === '/dashboard/channels') {
            await expect(
                page.getByRole('combobox', { name: en.nav_select_project, exact: true })
            ).toContainText(en.nav_all_projects)
        } else {
            await expect(workspaceSelector).toContainText(second!.name)
        }
        expect(new URL(page.url()).pathname).toBe(path)
        // The settings list opens with its return row; workspace channels is a product page.
        await expect(page.locator('[data-settings-return="true"]')).toHaveCount(
            path === '/dashboard/channels' ? 0 : 1
        )
        // NAV-03: the same context survives a fresh link with optional context omitted.
        await page.goto(path)
        if (path !== '/dashboard/channels') {
            await expect(workspaceSelector).toContainText(second!.name)
            expect(new URL(page.url()).searchParams.get('workspaceId')).toBe(second!.id)
        } else {
            // The bare channels address gains no scope param; the stored workspace
            // context shows in the links the page builds from it.
            await expect(
                page
                    .getByRole('navigation', {
                        name: en.nav_workspace_navigation,
                        exact: true,
                    })
                    .getByRole('link', { name: en.nav_channels, exact: true })
            ).toHaveAttribute('href', new RegExp(`workspaceId=${second!.id}`))
        }
        await expect(
            page.getByRole('combobox', { name: en.nav_select_project, exact: true })
        ).toContainText(en.nav_all_projects)
    }
    await page.goto(`/dashboard/projects/${first!.projectId}/overview`)
    // The header no longer names the workspace; the project picker's workspace
    // section does, and it follows the project in the page address.
    await page.getByRole('combobox', { name: en.nav_select_project, exact: true }).click()
    await expect(page.locator('[data-picker-workspace="true"]')).toContainText(first!.name)
    await page.keyboard.press('Escape')
    await page.reload()
    await page.getByRole('combobox', { name: en.nav_select_project, exact: true }).click()
    await expect(page.locator('[data-picker-workspace="true"]')).toContainText(first!.name)
    await page.keyboard.press('Escape')
    await page.goto('/dashboard/preferences/account')
    await expect(
        page.getByRole('combobox', { name: en.nav_select_workspace, exact: true })
    ).toContainText(first!.name)
    await expect(
        page.getByRole('combobox', { name: en.nav_select_project, exact: true })
    ).toContainText(`Project ${first!.name}`)
    await page.goto(
        `/dashboard/preferences/account?workspaceId=${first!.id}&projectId=${first!.projectId}`
    )
    await page.getByLabel(en.account_name, { exact: true }).fill('Unsaved personal name')
    await page.getByRole('combobox', { name: en.nav_select_workspace, exact: true }).click()
    await page.getByRole('option', { name: new RegExp(second!.name) }).click()
    await expect(page.getByLabel(en.account_name, { exact: true })).toHaveValue(
        'Unsaved personal name'
    )

    for (const locale of ['en', 'fr'] as const) {
        const copy = locale === 'en' ? en : fr
        if (locale === 'fr') {
            await openLanguageMenu(page)
            await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        }
        await page.goto(`/dashboard/preferences?workspaceId=${second!.id}&projectId=none`)
        await expect(
            page.getByRole('heading', { name: copy.nav_preferences_general, exact: true })
        ).toBeVisible()
        for (const theme of ['light', 'dark'] as const) {
            if (!(await page.locator('html').getAttribute('class'))?.split(' ').includes(theme)) {
                await switchTheme(page, theme)
            }
            for (const width of [1280, 820, 390]) {
                await page.setViewportSize({ width, height: 844 })
                expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
                await captureEvidenceScreenshot(
                    page,
                    testInfo,
                    `settings-${locale}-${theme}-${width}.png`
                )
            }
        }
    }
    await page.getByRole('button', { name: fr.nav_show_menu, exact: true }).click()
    await expect(
        page.getByRole('navigation', { name: fr.nav_personal_settings, exact: true })
    ).toBeVisible()
    await expect(
        page.getByRole('navigation', { name: fr.nav_instance_navigation, exact: true })
    ).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, testInfo, 'settings-fr-dark-mobile-navigation.png')
    await page.keyboard.press('Escape')
    await expect(
        page.getByRole('navigation', { name: fr.nav_personal_settings, exact: true })
    ).not.toBeVisible()
})
