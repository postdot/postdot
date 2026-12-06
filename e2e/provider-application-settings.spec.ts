import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu, switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
const DIALOG_SELECTOR = '[role="alertdialog"], [role="dialog"]:not([data-slot="toast"])'

async function maybeScreenshot(page: Page, filename: string) {
    const directory = process.env.POSTDOT_DIALOG_SCREENSHOT_DIR
    if (!directory) return
    const dialog = page.locator(DIALOG_SELECTOR).first()
    if ((await dialog.count()) > 0) {
        await dialog.evaluate(element =>
            Promise.all(element.getAnimations().map(animation => animation.finished))
        )
    }
    mkdirSync(directory, { recursive: true })
    await page.screenshot({ path: join(directory, filename) })
}

test('configures an Instagram application with distinct credentials and retains its encrypted secret', async ({
    page,
}) => {
    const suffix = randomUUID().slice(0, 8)
    const initialName = `Instagram settings ${suffix}`
    const renamedName = `Instagram renamed ${suffix}`
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Instagram operator',
            email: `instagram-${suffix}@postdot.local`,
            password: 'instagram-fixture-password',
        },
    })
    await page.goto('/dashboard/settings/provider-applications?projectId=none')
    await page.getByRole('button', { name: en.provider_apps_new, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: en.provider_apps_provider, exact: true }).click()
    await page.getByRole('option', { name: 'Instagram', exact: true }).click()
    await dialog.getByLabel(en.provider_apps_name, { exact: true }).fill(initialName)
    await dialog.getByLabel(en.provider_instagram_app_id, { exact: true }).fill('123456789')
    await dialog
        .getByLabel(en.provider_instagram_app_secret, { exact: true })
        .fill('synthetic-instagram-secret')
    await expect(dialog.getByLabel(en.provider_apps_callback_uri, { exact: true })).toHaveValue(
        /\/api\/oauth\/instagram\/callback$/
    )
    await expect(dialog.getByLabel(en.provider_apps_callback_uri, { exact: true })).toHaveAttribute(
        'readonly',
        ''
    )
    await expect(dialog).toContainText(en.provider_instagram_https_required)
    const saved = page.waitForResponse(
        response =>
            response.url().endsWith('/api/settings/provider-applications') &&
            response.request().method() === 'POST'
    )
    await dialog.getByRole('button', { name: en.provider_apps_create, exact: true }).click()
    const response = await saved
    expect(response.status()).toBe(201)
    const { application } = await response.json()
    expect(application).toMatchObject({
        providerId: 'instagram',
        clientId: '123456789',
        hasClientSecret: true,
    })
    expect(application).not.toHaveProperty('clientSecret')
    await expect(dialog).toHaveCount(0)
    const row = page
        .locator('article')
        .filter({ has: page.getByRole('heading', { name: initialName, exact: true }) })
    await row.getByRole('button', { name: en.common_edit, exact: true }).click()
    await expect(dialog.getByLabel(en.provider_instagram_app_secret, { exact: true })).toHaveValue(
        ''
    )
    await expect(dialog).toContainText(en.provider_apps_secret_keep)
    await dialog.getByLabel(en.provider_apps_name, { exact: true }).fill(renamedName)
    await dialog.getByRole('button', { name: en.provider_apps_save, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const retained = await (await page.request.get('/api/settings/provider-applications')).json()
    expect(
        retained.applications.find((item: { id: string }) => item.id === application.id)
    ).toMatchObject({ name: renamedName, hasClientSecret: true })
    expect(JSON.stringify(retained)).not.toContain('synthetic-instagram-secret')
})

test('turns X quote posts on for an X application and keeps them off by default', async ({
    page,
}, info) => {
    const suffix = randomUUID().slice(0, 8)
    const name = `X quotes ${suffix}`
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'X operator',
            email: `x-quotes-${suffix}@postdot.local`,
            password: 'x-quotes-fixture-password',
        },
    })
    await page.goto('/dashboard/settings/provider-applications?projectId=none')
    await page.getByRole('button', { name: en.provider_apps_new, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: en.provider_apps_provider, exact: true }).click()
    await page.getByRole('option', { name: en.provider_apps_provider_x, exact: true }).click()
    await dialog.getByLabel(en.provider_apps_name, { exact: true }).fill(name)
    await dialog.getByLabel(en.provider_apps_client_id, { exact: true }).fill('x-client')
    await dialog.getByLabel(en.provider_apps_client_secret, { exact: true }).fill('x-secret')
    const quotes = dialog.getByRole('switch', { name: en.provider_apps_x_quote_posts })
    const meteredReads = dialog.getByRole('switch', {
        name: en.provider_apps_x_metered_reads_enabled,
    })
    await expect(quotes).not.toBeChecked()
    await expect(meteredReads).not.toBeChecked()
    await expect(dialog).toContainText(en.provider_apps_x_quote_posts_help)
    const created = page.waitForResponse(
        response =>
            response.url().endsWith('/api/settings/provider-applications') &&
            response.request().method() === 'POST'
    )
    await dialog.getByRole('button', { name: en.provider_apps_create, exact: true }).click()
    const { application } = await (await created).json()
    expect(application).toMatchObject({
        providerId: 'x',
        quotePostsEnabled: false,
        meteredReadsEnabled: false,
    })
    await expect(dialog).toHaveCount(0)

    const row = page
        .locator('article')
        .filter({ has: page.getByRole('heading', { name, exact: true }) })
    await row.getByRole('button', { name: en.common_edit, exact: true }).click()
    await quotes.click()
    await meteredReads.click()
    await expect(quotes).toBeChecked()
    await captureEvidenceScreenshot(page, info, 'x-quote-posts.png')
    await dialog.getByRole('button', { name: en.provider_apps_save, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const stored = async () =>
        (
            (await (await page.request.get('/api/settings/provider-applications')).json())
                .applications as { id: string; quotePostsEnabled: boolean }[]
        ).find(item => item.id === application.id)?.quotePostsEnabled
    expect(await stored()).toBe(true)
    await row.getByRole('button', { name: en.common_edit, exact: true }).click()
    await expect(quotes).toBeChecked()
    await expect(meteredReads).toBeChecked()
    await quotes.click()
    await dialog.getByRole('button', { name: en.provider_apps_save, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(await stored()).toBe(false)
})

test('keeps publisher application configuration in a focused and recoverable form', async ({
    page,
}, testInfo) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const suffix = randomUUID().slice(0, 8)
    const applicationName = `Publishing application ${suffix}`
    const renamedApplication = `Renamed application ${suffix}`
    await page.goto('/')
    await page.getByRole('button', { name: en.auth_setup_postdot, exact: true }).click()
    await page.getByLabel('Name').fill(`OAuth settings ${suffix}`)
    await page.getByLabel('Email').fill(`oauth-settings-${suffix}@postdot.local`)
    await page.getByLabel('Password', { exact: true }).fill('oauth-settings-password')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard/)
    await page.goto('/dashboard/settings/provider-applications?projectId=none')
    await expect(
        page.getByRole('heading', { name: en.provider_apps_title, exact: true })
    ).toBeVisible()
    await page.getByRole('button', { name: en.provider_apps_new, exact: true }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('combobox', { name: en.provider_apps_provider, exact: true }).click()
    await page.getByRole('option', { name: en.provider_apps_provider_x, exact: true }).click()
    await expect(
        dialog.getByLabel(en.provider_apps_x_callback_uri, { exact: true })
    ).toHaveAttribute('readonly', '')
    await dialog.getByRole('combobox', { name: en.provider_apps_provider, exact: true }).click()
    await page.getByRole('option', { name: en.provider_apps_provider_bluesky, exact: true }).click()
    await expect(dialog.getByLabel(en.provider_apps_client_secret, { exact: true })).toHaveCount(0)
    await dialog.getByRole('combobox', { name: en.provider_apps_provider, exact: true }).click()
    await page
        .getByRole('option', { name: en.provider_apps_provider_linkedin, exact: true })
        .click()
    const community = dialog.getByRole('switch', {
        name: en.provider_apps_linkedin_community_management_enabled,
    })
    const memberFeed = dialog.getByRole('switch', {
        name: en.provider_apps_linkedin_member_feed_read_enabled,
    })
    await expect(community).not.toBeChecked()
    await expect(memberFeed).toBeDisabled()
    await community.click()
    await memberFeed.click()
    await dialog.getByLabel(en.provider_apps_name, { exact: true }).fill(applicationName)
    await dialog.getByLabel(en.provider_apps_client_id, { exact: true }).fill('synthetic-client')
    await dialog
        .getByLabel(en.provider_apps_client_secret, { exact: true })
        .fill('synthetic-secret')
    const endpoint = '/api/settings/provider-applications'
    await page.route(endpoint, async route => {
        if (route.request().method() === 'POST')
            await route.fulfill({ status: 503, json: { error: 'internal_error' } })
        else await route.continue()
    })
    await dialog.getByRole('button', { name: en.provider_apps_create, exact: true }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.getByLabel(en.provider_apps_name, { exact: true })).toHaveValue(
        applicationName
    )
    await expect(dialog.getByLabel(en.provider_apps_client_secret, { exact: true })).toHaveValue(
        'synthetic-secret'
    )
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.unroute(endpoint)
    await dialog.getByRole('button', { name: en.provider_apps_create, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const row = page
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: applicationName, exact: true }) })
    await expect(row).toBeVisible()
    await row.getByRole('button', { name: en.provider_apps_edit_action, exact: true }).click()
    await expect(dialog.getByLabel(en.provider_apps_client_secret, { exact: true })).toHaveValue('')
    await expect(
        dialog.getByRole('combobox', { name: en.provider_apps_provider, exact: true })
    ).toBeDisabled()
    await dialog.getByLabel(en.provider_apps_name, { exact: true }).fill(renamedApplication)
    await dialog.getByRole('button', { name: en.provider_apps_save, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const response = await page.request.get(endpoint)
    expect(response.status()).toBe(200)
    const body = await response.json()
    expect(body.applications).toEqual(
        expect.arrayContaining([
            expect.objectContaining({
                name: renamedApplication,
                hasClientSecret: true,
                communityManagementEnabled: true,
                memberFeedReadEnabled: true,
            }),
        ])
    )
    expect(JSON.stringify(body)).not.toContain('synthetic-secret')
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
            await captureEvidenceScreenshot(page, testInfo, `oauth-list-${theme}-${width}.png`)
            await page.getByRole('button', { name: en.provider_apps_new, exact: true }).click()
            await expect(
                dialog.getByLabel(en.provider_apps_client_secret, { exact: true })
            ).toHaveValue('')
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            await captureEvidenceScreenshot(page, testInfo, `oauth-form-${theme}-${width}.png`)
            await page.keyboard.press('Escape')
            await expect(dialog).toHaveCount(0)
            await expect(
                page.getByRole('button', { name: en.provider_apps_new, exact: true })
            ).toBeFocused()
        }
    }
    await page.route(endpoint, route =>
        route.fulfill({ status: 503, json: { error: 'internal_error' } })
    )
    await page.reload()
    await expect(page.getByRole('alert')).toBeVisible()
    await page.unroute(endpoint)
    await page.getByRole('button', { name: en.common_retry, exact: true }).click()
    await expect(page.getByRole('heading', { name: renamedApplication, exact: true })).toBeVisible()
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await page.getByRole('button', { name: fr.provider_apps_new, exact: true }).click()
    await expect(dialog.getByLabel(fr.provider_apps_client_secret, { exact: true })).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, testInfo, 'oauth-form-fr-mobile.png')
})

test('confirms before disabling an active platform application and shows channel impact', async ({
    page,
}) => {
    const suffix = randomUUID().slice(0, 8)
    const appName = `LinkedIn production ${suffix}`
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Platform disable operator',
            email: `platform-disable-${suffix}@postdot.local`,
            password: 'platform-disable-password',
        },
    })
    const created = await page.request.post('/api/settings/provider-applications', {
        data: {
            providerId: 'linkedin',
            name: appName,
            clientId: 'linkedin-client-id',
            clientSecret: 'linkedin-client-secret',
        },
    })
    expect(created.status()).toBe(201)
    const { application } = (await created.json()) as {
        application: { id: string; state: string }
    }

    await page.goto('/dashboard/settings/provider-applications?projectId=none')
    const row = page
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: appName, exact: true }) })
    await expect(row).toBeVisible()

    // Case 1: no connected channels (real API usage endpoint)
    await row.getByRole('button', { name: en.provider_apps_disable, exact: true }).click()
    const dialog = page.locator(DIALOG_SELECTOR)
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(appName)
    await expect(dialog).toContainText(en.provider_apps_disable_confirm_unused)

    // Nothing is saved until confirmed.
    const beforeConfirm = await (
        await page.request.get('/api/settings/provider-applications')
    ).json()
    expect(
        beforeConfirm.applications.find((item: { id: string }) => item.id === application.id)?.state
    ).toBe('active')

    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await maybeScreenshot(page, 'provider-app-disable-unused-en.png')
    await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
    await expect(dialog).toHaveCount(0)

    const afterCancel = await (await page.request.get('/api/settings/provider-applications')).json()
    expect(
        afterCancel.applications.find((item: { id: string }) => item.id === application.id)?.state
    ).toBe('active')

    // Case 2: connected channels with short project names
    const usageUrl = `**/api/settings/provider-applications/${application.id}/usage`
    await page.route(usageUrl, route =>
        route.fulfill({
            status: 200,
            json: {
                usage: {
                    connectedChannelCount: 2,
                    projectCount: 2,
                    projectNames: ['Launch', 'Docs'],
                },
            },
        })
    )
    await row.getByRole('button', { name: en.provider_apps_disable, exact: true }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('2 channels use this application in Launch and Docs.')
    await expect(dialog).toContainText(en.provider_apps_disable_confirm_consequence)
    await expect(dialog).toContainText(en.provider_apps_disable_confirm_undo)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await maybeScreenshot(page, 'provider-app-disable-affected-en.png')
    await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
    await expect(dialog).toHaveCount(0)

    // Case 3: many projects falls back to a project count
    await page.unroute(usageUrl)
    await page.route(usageUrl, route =>
        route.fulfill({
            status: 200,
            json: {
                usage: {
                    connectedChannelCount: 5,
                    projectCount: 4,
                    projectNames: ['Launch', 'Docs', 'Community', 'Changelog'],
                },
            },
        })
    )
    await row.getByRole('button', { name: en.provider_apps_disable, exact: true }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('5 channels use this application across 4 projects.')
    await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
    await expect(dialog).toHaveCount(0)

    // Case 4: French copy with connected channels
    await page.unroute(usageUrl)
    await page.route(usageUrl, route =>
        route.fulfill({
            status: 200,
            json: {
                usage: {
                    connectedChannelCount: 2,
                    projectCount: 2,
                    projectNames: ['Launch', 'Docs'],
                },
            },
        })
    )
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await row.getByRole('button', { name: fr.provider_apps_disable, exact: true }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(
        fr.provider_apps_disable_impact_other_named
            .replace('{count}', '2')
            .replace(
                '{projects}',
                new Intl.ListFormat('fr', { style: 'long', type: 'conjunction' }).format([
                    'Launch',
                    'Docs',
                ])
            )
    )
    await expect(dialog).toContainText(fr.provider_apps_disable_confirm_consequence)
    await expect(dialog).toContainText(fr.provider_apps_disable_confirm_undo)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await maybeScreenshot(page, 'provider-app-disable-affected-fr.png')

    // Confirm disable saves the change.
    await dialog.getByRole('button', { name: fr.provider_apps_disable, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(row).toContainText(fr.provider_apps_disabled)

    const afterConfirm = await (
        await page.request.get('/api/settings/provider-applications')
    ).json()
    expect(
        afterConfirm.applications.find((item: { id: string }) => item.id === application.id)?.state
    ).toBe('disabled')

    // Re-enabling works directly without confirmation.
    await row.getByRole('button', { name: fr.provider_apps_enable, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(row).toContainText(fr.provider_apps_active)
})
