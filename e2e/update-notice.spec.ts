import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type BrowserContext, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { switchTheme } from './locale'

// A fixed answer from the Releases API, so no test ever reaches GitHub.
const release = {
    tag_name: 'v0.5.1',
    html_url: 'https://github.com/postdot/postdot/releases/tag/v0.5.1',
    body: 'The top bar now says when a newer release exists.\n\n`postdot doctor` explains a broken pairing.',
    prerelease: false,
    draft: false,
}

const password = 'update-notice-password'

/** Mocks the running version and the Releases API for one browser context. */
async function mockReleaseChecks(context: BrowserContext, requested: string[]) {
    await context.route('**/api/version', route =>
        route.fulfill({ json: { version: '0.5.0', revision: null } })
    )
    await context.route('https://api.github.com/**', route => {
        requested.push(route.request().url())
        return route.fulfill({ json: release })
    })
}

async function signUp(context: BrowserContext, email: string, name: string) {
    const signup = await context.request.post('/api/auth/sign-up/email', {
        data: { name, email, password },
    })
    expect(signup.status()).toBe(200)
}

async function capture(page: Page, state: string) {
    const directory = process.env.POSTDOT_UPDATE_SCREENSHOT_DIR
    if (directory === undefined) return
    mkdirSync(directory, { recursive: true })
    // Finish the open animation first, so the evidence shows the settled popover surface.
    await page.screenshot({ path: join(directory, `update-${state}.png`), animations: 'disabled' })
}

/** The popover line for a running version and the latest one. */
function jumpLine(running: string, latest: string) {
    return en.update_notice_jump.replace('{running}', running).replace('{latest}', latest)
}

test('an administrator sees the update notice and a dismissal persists', async ({ page }) => {
    test.setTimeout(150_000)

    const suffix = randomUUID().slice(0, 8)
    const adminRequests: string[] = []
    const available = en.update_notice_available.replace('{version}', '0.5.1')
    const jump = jumpLine('0.5.0', '0.5.1')

    await page.setViewportSize({ width: 1440, height: 960 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await page.goto('/')
    await mockReleaseChecks(page.context(), adminRequests)
    await signUp(page.context(), `update-admin-${suffix}@example.test`, 'Update admin')
    const created = await page.request.post('/api/projects', { data: { name: 'Update desk' } })
    expect(created.status()).toBe(201)

    await page.goto('/dashboard')
    const notice = page.getByRole('button', { name: available, exact: true })
    await expect(notice).toBeVisible()
    expect(adminRequests.length).toBeGreaterThan(0)
    await capture(page, 'pill-light')

    // Hover reveals the title, the one short line, the collapsed summary, both links and the dismissal.
    await notice.hover()
    await expect(
        page.getByText(en.update_notice_available_title.replace('{version}', '0.5.1'), {
            exact: true,
        })
    ).toBeVisible()
    await expect(page.getByText(jump, { exact: true })).toBeVisible()
    await expect(page.locator('[data-update-summary]')).toContainText(
        'The top bar now says when a newer release exists.'
    )
    await page.getByText(en.update_notice_whats_new_title, { exact: true }).click()
    await expect(page.locator('[data-update-summary]')).toBeVisible()
    await expect(page.getByRole('link', { name: en.update_notice_notes })).toHaveAttribute(
        'href',
        release.html_url
    )
    await expect(page.getByRole('link', { name: en.update_notice_guide })).toHaveAttribute(
        'href',
        'https://postdot.app/docs/releases'
    )
    await capture(page, 'popover-light')

    await page.mouse.move(0, 0)
    await switchTheme(page, 'dark')
    // A fresh pointer entry is what opens a hover popover, so leave before hovering again.
    await notice.hover()
    await expect(page.getByText(jump, { exact: true })).toBeVisible()
    await capture(page, 'popover-dark')
    await page.keyboard.press('Escape')
    await expect(page.getByText(jump, { exact: true })).toHaveCount(0)
    await page.mouse.move(0, 0)
    await capture(page, 'pill-dark')

    // Dismissing hides this version for this person, and the choice survives a reload.
    await notice.hover()
    await page.getByRole('button', { name: en.update_notice_dismiss, exact: true }).click()
    await expect(notice).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: available, exact: true })).toHaveCount(0)
    expect(adminRequests.length).toBeLessThanOrEqual(2)
})

test('opens and closes the notice from the keyboard on a phone-sized window', async ({ page }) => {
    test.setTimeout(120_000)

    const suffix = randomUUID().slice(0, 8)
    // A phone has no room for the pill, so the notice is an icon button with a spoken name.
    const available = en.update_notice_available_title.replace('{version}', '0.5.1')
    const jump = jumpLine('0.5.0', '0.5.1')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await page.goto('/')
    await mockReleaseChecks(page.context(), [])
    await signUp(page.context(), `update-keyboard-${suffix}@example.test`, 'Update keyboard')
    const created = await page.request.post('/api/projects', { data: { name: 'Phone desk' } })
    expect(created.status()).toBe(201)

    // The projects home lists every project; choose the one this test made, so the header
    // carries its name and the chip can be measured against it.
    await page.goto('/dashboard')
    await page.getByRole('combobox', { name: en.nav_select_project, exact: true }).click()
    await page.getByRole('option', { name: /^Phone desk/u }).click()
    await expect(page.getByRole('heading', { name: en.overview_title, level: 1 })).toBeVisible()
    const notice = page.getByRole('button', { name: available, exact: true })
    await expect(notice).toBeVisible()
    // The icon leaves the project name its width; a crushed chip cuts the label short.
    const projectName = page.getByRole('banner').getByText('Phone desk', { exact: true })
    await expect(projectName).toBeVisible()
    expect(await projectName.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
    await capture(page, 'pill-390')

    // Keyboard only: the trigger takes focus, Enter opens, Escape closes, Enter opens again.
    await notice.focus()
    const popover = page.getByText(jump, { exact: true })
    await expect(popover).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(popover).toBeVisible()
    await capture(page, 'popover-390')

    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
    await expect(notice).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(popover).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
})

test('turning the check off in settings takes the pill with it, without a reload', async ({
    page,
}) => {
    test.setTimeout(150_000)

    const suffix = randomUUID().slice(0, 8)
    const available = en.update_notice_available.replace('{version}', '0.5.1')

    await page.setViewportSize({ width: 1440, height: 960 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await page.goto('/')
    await mockReleaseChecks(page.context(), [])
    await signUp(page.context(), `update-toggle-${suffix}@example.test`, 'Update toggle')
    const created = await page.request.post('/api/projects', { data: { name: 'Toggle desk' } })
    expect(created.status()).toBe(201)

    await page.goto('/dashboard/settings/general')
    const notice = page.getByRole('button', { name: available, exact: true })
    await expect(notice).toBeVisible()

    const check = page.getByRole('switch', { name: en.installation_updates_check_for_updates })
    await expect(check).toBeChecked()
    await check.click()
    await expect(check).not.toBeChecked()
    // One save pattern: the toggle joins the page's unsaved-changes bar, and
    // only the save applies it.
    await page
        .locator('[data-unsaved-changes-bar]')
        .getByRole('button', { name: en.common_save, exact: true })
        .click()
    await expect(page.locator('[data-unsaved-changes-bar]')).toHaveCount(0)
    // The header drops the pill in place, so the setting is not a reload-later promise.
    await expect(notice).toHaveCount(0)

    // A browser that has never cached an answer asks GitHub nothing while the check is off.
    const browser = page.context().browser()
    const offContext = await browser!.newContext({ baseURL: new URL(page.url()).origin })
    try {
        const offPage = await offContext.newPage()
        const offRequests: string[] = []
        await offPage.setViewportSize({ width: 1440, height: 960 })
        await offPage.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
        await mockReleaseChecks(offContext, offRequests)
        await offContext.addCookies(await page.context().cookies())
        await offPage.goto('/dashboard/settings/general')
        await expect(
            offPage.getByRole('switch', { name: en.installation_updates_check_for_updates })
        ).not.toBeChecked()
        await expect(offPage.getByRole('button', { name: available, exact: true })).toHaveCount(0)
        expect(offRequests).toEqual([])
    } finally {
        await offContext.close()
    }

    await check.click()
    await expect(check).toBeChecked()
    await page
        .locator('[data-unsaved-changes-bar]')
        .getByRole('button', { name: en.common_save, exact: true })
        .click()
    await expect(notice).toBeVisible()
})
