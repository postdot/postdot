import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { signUpFreshAccount } from './support/session'

test('telemetry stays a quiet settings row with the exact pulse behind one link', async ({
    page,
}) => {
    test.setTimeout(150_000)

    const account = await signUpFreshAccount(page, { name: 'Telemetry settings admin' })
    expect(account.email).toContain('@')

    await page.setViewportSize({ width: 1440, height: 960 })
    await page.goto('/dashboard')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // No header pill and no one-time popover: telemetry lives only in settings.
    await expect(
        page.getByRole('button', { name: en.usage_telemetry_title, exact: true })
    ).toHaveCount(0)

    await page.goto('/dashboard/settings/general')
    await expect(
        page.getByRole('heading', { name: en.usage_telemetry_title, exact: true })
    ).toBeVisible()
    const toggle = page.getByRole('switch', { name: en.usage_telemetry_enable, exact: true })
    await expect(toggle).toBeVisible()
    await expect(toggle).toBeChecked()

    await page
        .getByRole('button', { name: en.usage_telemetry_see_what_is_sent, exact: true })
        .click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('"schemaVersion": 1')).toBeVisible()
    await expect(dialog.getByText('"nonce": "<generated-at-send>"')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
})
