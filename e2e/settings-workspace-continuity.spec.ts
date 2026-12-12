import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu, switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { signUpFreshAccount } from './support/session'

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
        await expect(workspaceSelector).toContainText(first!.name)
        await workspaceSelector.click()
        await page.getByRole('option', { name: new RegExp(second!.name) }).click()
        await expect(page).toHaveURL(new RegExp(`${path.replaceAll('/', '\\/')}\\?`))
        await expect(workspaceSelector).toContainText(second!.name)
        expect(new URL(page.url()).searchParams.get('workspaceId')).toBe(second!.id)
        expect(new URL(page.url()).searchParams.get('projectId')).toBe('none')
        await expect(
            page.getByRole('combobox', { name: en.nav_select_project, exact: true })
        ).toContainText(en.nav_no_project_selected)
        await page.reload()
        await expect(workspaceSelector).toContainText(second!.name)
        expect(new URL(page.url()).pathname).toBe(path)
        // The settings list opens with its return row; workspace channels is a product page.
        await expect(page.locator('[data-settings-return="true"]')).toHaveCount(
            path === '/dashboard/channels' ? 0 : 1
        )
        // NAV-03: the same context survives a fresh link with optional context omitted.
        await page.goto(path)
        await expect(workspaceSelector).toContainText(second!.name)
        expect(new URL(page.url()).searchParams.get('workspaceId')).toBe(second!.id)
        await expect(
            page.getByRole('combobox', { name: en.nav_select_project, exact: true })
        ).toContainText(en.nav_no_project_selected)
    }
    await page.goto(`/dashboard/projects/${first!.projectId}/overview`)
    await expect(
        page.getByRole('combobox', { name: en.nav_select_workspace, exact: true })
    ).toContainText(first!.name)
    await page.reload()
    await expect(
        page.getByRole('combobox', { name: en.nav_select_workspace, exact: true })
    ).toContainText(first!.name)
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
