import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu, switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { renderCatalogMessage } from './support/catalog'
import { captureEvidenceScreenshot } from './support/evidence'
test('edits personal identity and safely changes the password across settings layouts', async ({
    page,
}, testInfo) => {
    test.setTimeout(90_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const suffix = randomUUID().slice(0, 8)
    await page.goto('/')
    await page.getByRole('button', { name: en.auth_setup_postdot, exact: true }).click()
    await page.getByLabel('Name').fill(`Account ${suffix}`)
    await page.getByLabel('Email').fill(`account-${suffix}@postdot.local`)
    await page.getByLabel('Password', { exact: true }).fill('original-account-password')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard/)
    await page.goto('/dashboard/preferences/account?projectId=none')
    await expect(
        page.getByRole('heading', { name: en.nav_preferences_account, exact: true })
    ).toBeVisible()
    await page.getByLabel(en.account_name, { exact: true }).fill(`Updated ${suffix}`)
    await page
        .locator('[data-unsaved-changes-bar]')
        .getByRole('button', { name: en.common_save, exact: true })
        .click()
    await expect(page.getByRole('status')).toHaveText(en.account_saved)
    await expect(
        page.getByRole('button', {
            name: renderCatalogMessage(en.nav_account_menu, 'en', { name: `Updated ${suffix}` }),
            exact: true,
        })
    ).toContainText(`Updated ${suffix}`)
    const input = page.locator('input[type=file]')
    await input.setInputFiles({
        name: 'invalid.svg',
        mimeType: 'image/svg+xml',
        buffer: Buffer.from('<svg></svg>'),
    })
    await expect(page.getByRole('alert')).toHaveText(en.account_photo_format)
    const unsavedName = `Unsaved ${suffix}`
    await page.getByLabel(en.account_name, { exact: true }).fill(unsavedName)
    await page.route('**/api/account/avatar', route =>
        route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({
                error: { code: 'avatar_unavailable', message: 'Storage unavailable' },
            }),
        })
    )
    await input.setInputFiles({
        name: 'unavailable.png',
        mimeType: 'image/png',
        buffer: Buffer.from('fixture'),
    })
    // QA2A-15: a declared outage is read in the catalog; the server's own sentence and the
    // machine code stay out of the line a person reads.
    const outage = page.getByRole('alert')
    await expect(outage).toHaveText(en.api_error_unavailable)
    await expect(outage).not.toContainText('Storage unavailable')
    await expect(outage).not.toContainText('avatar_unavailable')
    await expect(page.getByLabel(en.account_name, { exact: true })).toHaveValue(unsavedName)
    await page.unroute('**/api/account/avatar')
    await input.setInputFiles({
        name: 'portrait.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=',
            'base64'
        ),
    })
    await expect(page.locator('#account-profile-form').getByRole('status')).toHaveText(
        en.account_photo_saved
    )
    await expect(page.getByLabel(en.account_name, { exact: true })).toHaveValue(unsavedName)
    await page.getByLabel(en.account_name, { exact: true }).fill(`Updated ${suffix}`)
    await expect(page.locator('main img[src^="/api/account/avatars/"]')).toBeVisible()
    await page.getByRole('button', { name: en.account_remove_photo, exact: true }).click()
    await expect(page.getByRole('status')).toHaveText(en.account_photo_removed)
    await page.reload()
    await expect(page.getByLabel(en.account_name, { exact: true })).toHaveValue(`Updated ${suffix}`)

    for (const locale of ['en', 'fr'] as const) {
        const copy = locale === 'en' ? en : fr
        if (locale === 'fr') {
            await openLanguageMenu(page)
            await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        }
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
                    `account-${locale}-${theme}-${width}.png`
                )
                await page
                    .getByRole('button', { name: copy.account_change_password, exact: true })
                    .click()
                const dialog = page.getByRole('dialog')
                await expect(dialog).toBeVisible()
                await expect(dialog).toHaveAttribute('data-open', '')
                const currentField = dialog.getByLabel(copy.account_current_password, {
                    exact: true,
                })
                await expect(currentField).toHaveAttribute('type', 'password')
                await dialog
                    .getByRole('button', {
                        name: `${copy.auth_show_password}: ${copy.account_current_password}`,
                        exact: true,
                    })
                    .click()
                await expect(currentField).toHaveAttribute('type', 'text')
                await expect(
                    dialog.getByLabel(copy.account_new_password, { exact: true })
                ).toHaveAttribute('type', 'password')
                await dialog
                    .getByRole('button', {
                        name: `${copy.auth_hide_password}: ${copy.account_current_password}`,
                        exact: true,
                    })
                    .click()
                await expect(currentField).toHaveAttribute('type', 'password')
                expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
                await captureEvidenceScreenshot(
                    page,
                    testInfo,
                    `password-${locale}-${theme}-${width}.png`
                )
                await dialog.getByRole('button', { name: copy.common_close, exact: true }).click()
                await expect(dialog).toHaveCount(0)
            }
        }
    }
    await page.getByRole('button', { name: fr.account_change_password, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(fr.account_current_password, { exact: true }).fill('wrong-password')
    await dialog.getByLabel(fr.account_new_password, { exact: true }).fill('replacement-password')
    await dialog
        .getByLabel(fr.account_confirm_password, { exact: true })
        .fill('replacement-password')
    await dialog.getByRole('button', { name: fr.common_save, exact: true }).click()
    await expect(dialog.getByRole('alert')).toHaveText(fr.account_password_invalid)
    await expect(dialog.getByLabel(fr.account_new_password, { exact: true })).toHaveValue(
        'replacement-password'
    )
    await dialog
        .getByRole('button', {
            name: `${fr.auth_show_password}: ${fr.account_new_password}`,
            exact: true,
        })
        .click()
    await expect(dialog.getByLabel(fr.account_new_password, { exact: true })).toHaveAttribute(
        'type',
        'text'
    )
    await expect(dialog.getByLabel(fr.account_confirm_password, { exact: true })).toHaveAttribute(
        'type',
        'password'
    )
    await dialog
        .getByLabel(fr.account_current_password, { exact: true })
        .fill('original-account-password')
    await dialog.getByRole('button', { name: fr.common_save, exact: true }).click()
    await expect(dialog).not.toBeVisible()
    await expect(page.getByRole('status')).toHaveText(fr.account_password_changed)
    await page.reload()
    await expect(page.getByLabel(fr.account_name, { exact: true })).toHaveValue(`Updated ${suffix}`)
})
