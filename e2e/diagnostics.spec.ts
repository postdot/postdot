import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }

// OPS-704 (SPEC-016): an administrator runs the checks, reads recent problems and previews a
// report that names nobody.
test('runs the checks and previews a report without personal data', async ({ page }) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    const email = `diagnostics-${randomUUID()}@example.test`
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: { name: 'Diagnostics admin', email, password: 'diagnostics-password' },
            })
        ).status()
    ).toBe(200)

    await page.goto('/dashboard/settings/diagnostics')
    await expect(page.getByRole('heading', { name: en.diagnostics_title, level: 1 })).toBeVisible()
    const checks = page.locator('section[aria-labelledby="diagnostics-checks"]')
    await checks.getByRole('button', { name: en.diagnostics_checks_run, exact: true }).click()
    const database = checks.locator('[data-diagnostic-check="database"]')
    await expect(database).toContainText(en.diagnostics_check_database, { timeout: 30_000 })
    await expect(database).toContainText(en.diagnostics_status_ok)
    await expect(checks.locator('[data-diagnostic-check="assistant"]')).toContainText(
        en.assistant_title
    )
    await expect(checks.getByRole('status')).toBeVisible()

    await expect(page.locator('section[aria-labelledby="diagnostics-problems"]')).toBeVisible()

    await page
        .locator('section[aria-labelledby="diagnostics-report"]')
        .getByRole('button', { name: en.diagnostics_report_preview, exact: true })
        .click()
    const dialog = page.locator('[role="dialog"]:not([data-slot="toast"])')
    const report = dialog.getByLabel(en.diagnostics_report_title, { exact: true })
    await expect(report).toContainText('Postdot', { timeout: 30_000 })
    await expect(report).toContainText('Last error: none recorded.')
    await expect(report).not.toContainText(email)
    await expect(dialog.getByRole('button', { name: en.diagnostics_report_download })).toBeEnabled()
})
