import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { type BrowserContext, expect, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import type { ReleaseIdentity } from '../apps/web/src/lib/release-identity'
import { switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { renderCatalogMessage } from './support/catalog'
import { captureEvidenceScreenshot } from './support/evidence'

// Which build is running and whether a newer one exists: the Studio and API identity stay in
// agreement, and the update notice can be dismissed, closed from the keyboard, and switched
// off in settings without a reload.

const studio: ReleaseIdentity =
    process.env.POSTDOT_E2E_PRODUCTION_WEB === 'true'
        ? JSON.parse(
              readFileSync(new URL('../apps/web/dist/studio-build.json', import.meta.url), 'utf8')
          )
        : { version: null, revision: null }

for (const [locale, messages] of [
    ['en', en],
    ['fr', fr],
] as const) {
    test(`installation Studio/API identity comparison and recovery in ${locale}`, async ({
        page,
    }, testInfo) => {
        test.setTimeout(90_000)
        const signup = await page.request.post('/api/auth/sign-up/email', {
            data: {
                name: 'Release acceptance',
                email: `release-${randomUUID()}@example.test`,
                password: 'release-acceptance-password-123',
            },
        })
        expect(signup.status()).toBe(200)
        await page.addInitScript(value => {
            localStorage.setItem('PARAGLIDE_LOCALE', value)
            localStorage.setItem('postdot-theme', value === 'en' ? 'dark' : 'light')
        }, locale)
        // An operator may replace this HTTP file while an old tab remains open.
        // It must never relabel the JavaScript actually loaded by that tab.
        await page.route('**/studio-build.json', route =>
            route.fulfill({ json: { version: '999.0.0', revision: 'f'.repeat(40) } })
        )
        const initial: ReleaseIdentity = {
            version: studio.version ?? '0.1.0-alpha.3',
            revision: studio.revision ?? 'a'.repeat(40),
        }
        let api: ReleaseIdentity = { ...initial }
        let unavailable = false
        let waiting = true
        const gate = Promise.withResolvers<void>()
        await page.route('**/api/version', async route => {
            if (waiting) await gate.promise
            await route.fulfill(
                unavailable ? { status: 503, json: { error: 'Unavailable' } } : { json: api }
            )
        })
        await page.goto('/dashboard/settings/general')
        await expect(
            page.getByRole('heading', { name: messages.installation_general_title, exact: true })
        ).toBeVisible()
        const section = page.getByRole('region', { name: messages.release_title })
        // Studio shows each build as "version (short commit)", or "Unversioned build".
        const identity = (version: string | null, revision: string | null) => {
            const shortRevision = revision === null ? null : revision.slice(0, 7)
            if (version && shortRevision) return `${version} (${shortRevision})`
            return version ?? shortRevision ?? messages.release_unversioned
        }
        const studioCell = section.locator('[data-release-studio]')
        const apiCell = section.locator('[data-release-api]')
        const assertStudio = async () => {
            await expect(studioCell).toHaveText(identity(studio.version, studio.revision))
        }
        const capture = async (state: string) => {
            for (const width of [1440, 820, 390]) {
                await page.setViewportSize({ width, height: 960 })
                expect(
                    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
                ).toBe(false)
                await captureEvidenceScreenshot(section, testInfo, `release-${state}-${width}.png`)
            }
        }
        await assertStudio()
        await expect(section.getByRole('status')).toHaveText(messages.release_checking)
        await capture('loading')
        waiting = false
        gate.resolve()
        await expect(apiCell).toHaveText(identity(initial.version!, initial.revision!))
        await expect(section.getByRole('status')).toHaveText(
            studio.version && studio.revision ? messages.release_match : messages.release_unknown
        )
        await capture('initial')
        expect(
            (
                await new AxeBuilder({ page })
                    .include('section[aria-labelledby="release-title"]')
                    .analyze()
            ).violations
        ).toEqual([])

        if (studio.version !== null) {
            api = { ...initial, version: initial.version === '999.0.0' ? '998.0.0' : '999.0.0' }
            await section
                .getByRole('button', { name: messages.release_check_api, exact: true })
                .click()
            await expect(section.getByRole('alert')).toContainText(messages.release_mismatch_title)
            await expect(apiCell).toHaveText(identity(api.version!, api.revision!))
            await assertStudio()
            await capture('version-mismatch')
        }
        if (studio.revision !== null) {
            api = {
                ...initial,
                revision: studio.revision === 'b'.repeat(40) ? 'c'.repeat(40) : 'b'.repeat(40),
            }
            await section
                .getByRole('button', { name: messages.release_check_api, exact: true })
                .click()
            await expect(section.getByRole('alert')).toContainText(messages.release_mismatch_title)
            await expect(apiCell).toHaveText(identity(api.version!, api.revision!))
            await assertStudio()
            await capture('revision-mismatch')
            expect(
                (
                    await new AxeBuilder({ page })
                        .include('section[aria-labelledby="release-title"]')
                        .analyze()
                ).violations
            ).toEqual([])
        }
        if (studio.version !== null && studio.revision !== null) {
            api = { ...initial }
            await section
                .getByRole('button', { name: messages.release_check_api, exact: true })
                .click()
            await expect(section.getByRole('status')).toHaveText(messages.release_match)
            await expect(section.getByRole('alert')).toHaveCount(0)
            await assertStudio()
        }
        unavailable = true
        await section.getByRole('button', { name: messages.release_check_api, exact: true }).click()
        await expect(section.getByRole('alert')).toHaveText(messages.release_load_failed, {
            timeout: 15_000,
        })
        await assertStudio()
        await capture('error')
        unavailable = false
        api = { version: null, revision: null }
        await section.getByRole('button', { name: messages.common_retry, exact: true }).click()
        await expect(apiCell).toHaveText(messages.release_unversioned)
        await expect(section.getByRole('status')).toHaveText(messages.release_unknown)
        await expect(section.getByRole('alert')).toHaveCount(0)
        await assertStudio()
        await capture('unversioned')
    })
}

// Folded from update-notice.spec.ts.

// The answer this server's own update check would give, so no test reaches GitHub.
const latestRelease = {
    version: '0.5.1',
    notesUrl: 'https://github.com/postdot/postdot/releases/tag/v0.5.1',
    summary:
        'The top bar now says when a newer release exists. postdot doctor explains a broken pairing.',
}

const password = 'update-notice-password'

/**
 * Mocks the running version and the release this server checked for, and records every attempt
 * the page makes to reach GitHub itself. The Studio asks its own API, so `upstream` stays empty:
 * Chromium would refuse that request under `connect-src 'self'`.
 */
async function mockReleaseChecks(
    context: BrowserContext,
    checks: { readonly asked: string[]; readonly upstream: string[] }
) {
    await context.route('**/api/version', route =>
        route.fulfill({ json: { version: '0.5.0', revision: null } })
    )
    await context.route('**/api/settings/updates/latest', route => {
        checks.asked.push(route.request().url())
        return route.fulfill({ json: { latest: latestRelease } })
    })
    await context.route('https://api.github.com/**', route => {
        checks.upstream.push(route.request().url())
        return route.abort()
    })
}

/** Console and page errors Chromium wrote, so a refused request cannot pass unnoticed. */
function collectPageErrors(page: Page) {
    const errors: string[] = []
    page.on('console', message => {
        if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', error => errors.push(error.message))
    return errors
}

/** The Content Security Policy refusals among those errors: none belong in a working Studio. */
function policyRefusals(errors: readonly string[]) {
    return errors.filter(error => /content security policy|refused to connect/iu.test(error))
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
    return renderCatalogMessage(en.update_notice_jump, 'en', { running: running, latest: latest })
}

test('an administrator sees the update notice and a dismissal persists', async ({ page }) => {
    test.setTimeout(150_000)

    const suffix = randomUUID().slice(0, 8)
    const checks = { asked: [] as string[], upstream: [] as string[] }
    const pageErrors = collectPageErrors(page)
    const available = renderCatalogMessage(en.update_notice_available, 'en', { version: '0.5.1' })
    const jump = jumpLine('0.5.0', '0.5.1')

    await page.setViewportSize({ width: 1440, height: 960 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await page.goto('/')
    await mockReleaseChecks(page.context(), checks)
    await signUp(page.context(), `update-admin-${suffix}@example.test`, 'Update admin')
    const created = await page.request.post('/api/projects', { data: { name: 'Update desk' } })
    expect(created.status()).toBe(201)

    await page.goto('/dashboard')
    const notice = page.getByRole('button', { name: available, exact: true })
    await expect(notice).toBeVisible()
    expect(checks.asked.length).toBeGreaterThan(0)
    await capture(page, 'pill-light')

    // Hover reveals the title, the one short line, the collapsed summary, both links and the dismissal.
    await notice.hover()
    await expect(
        page.getByText(
            renderCatalogMessage(en.update_notice_available_title, 'en', { version: '0.5.1' }),
            {
                exact: true,
            }
        )
    ).toBeVisible()
    await expect(page.getByText(jump, { exact: true })).toBeVisible()
    await expect(page.locator('[data-update-summary]')).toContainText(/top bar now says/i)
    await page.getByText(en.update_notice_whats_new_title, { exact: true }).click()
    await expect(page.locator('[data-update-summary]')).toBeVisible()
    await expect(page.getByRole('link', { name: en.update_notice_notes })).toHaveAttribute(
        'href',
        latestRelease.notesUrl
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
    expect(checks.asked.length).toBeLessThanOrEqual(2)
    // The notice came from this server, so no page ever reached GitHub and nothing was refused.
    expect(checks.upstream).toEqual([])
    expect(policyRefusals(pageErrors)).toEqual([])
})

test('opens and closes the notice from the keyboard on a phone-sized window', async ({ page }) => {
    test.setTimeout(120_000)

    const suffix = randomUUID().slice(0, 8)
    // A phone has no room for the pill, so the notice is an icon button with a spoken name.
    const available = renderCatalogMessage(en.update_notice_available_title, 'en', {
        version: '0.5.1',
    })
    const jump = jumpLine('0.5.0', '0.5.1')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await page.goto('/')
    await mockReleaseChecks(page.context(), { asked: [], upstream: [] })
    await signUp(page.context(), `update-keyboard-${suffix}@example.test`, 'Update keyboard')
    const created = await page.request.post('/api/projects', { data: { name: 'Phone desk' } })
    expect(created.status()).toBe(201)

    await page.goto('/dashboard')
    await page.getByRole('combobox', { name: en.nav_select_project, exact: true }).click()
    await page.getByRole('option', { name: /^Phone desk/u }).click()
    await expect(page.getByRole('heading', { name: en.overview_title, level: 1 })).toBeVisible()
    const notice = page.getByRole('button', { name: available, exact: true })
    await expect(notice).toBeVisible()
    await expect(page.getByRole('banner').getByText('Phone desk', { exact: true })).toBeVisible()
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
    const available = renderCatalogMessage(en.update_notice_available, 'en', { version: '0.5.1' })

    await page.setViewportSize({ width: 1440, height: 960 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await page.goto('/')
    await mockReleaseChecks(page.context(), { asked: [], upstream: [] })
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
    // Switches apply at once (DESIGN.md): the toggle saves itself, with no
    // save bar, and the pill drops as soon as the save lands.
    await expect(page.locator('[data-unsaved-changes-bar]')).toHaveCount(0)
    // The header drops the pill in place, so the setting is not a reload-later promise.
    await expect(notice).toHaveCount(0)

    // Nothing asks this server for a release while the check is off, in any browser.
    const browser = page.context().browser()
    const offContext = await browser!.newContext({ baseURL: new URL(page.url()).origin })
    try {
        const offPage = await offContext.newPage()
        const offChecks = { asked: [] as string[], upstream: [] as string[] }
        await offPage.setViewportSize({ width: 1440, height: 960 })
        await offPage.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
        await mockReleaseChecks(offContext, offChecks)
        await offContext.addCookies(await page.context().cookies())
        await offPage.goto('/dashboard/settings/general')
        await expect(
            offPage.getByRole('switch', { name: en.installation_updates_check_for_updates })
        ).not.toBeChecked()
        await expect(offPage.getByRole('button', { name: available, exact: true })).toHaveCount(0)
        expect(offChecks.asked).toEqual([])
        expect(offChecks.upstream).toEqual([])
    } finally {
        await offContext.close()
    }

    await check.click()
    await expect(check).toBeChecked()
    await expect(notice).toBeVisible()
})
