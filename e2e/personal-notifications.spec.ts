import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'

test('configures a personal notification channel and turns on its alerts', async ({
    page,
}, testInfo) => {
    test.setTimeout(90_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const suffix = randomUUID().slice(0, 8)
    await page.goto('/')
    await page.getByRole('button', { name: en.auth_setup_postdot, exact: true }).click()
    await page.getByLabel('Name').fill(`Alerts ${suffix}`)
    await page.getByLabel('Email').fill(`alerts-${suffix}@postdot.local`)
    await page.getByLabel('Password', { exact: true }).fill('original-alerts-password')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard/)
    await page.goto('/dashboard/preferences/notifications?projectId=none')
    await expect(
        page.getByRole('heading', { name: en.notifications_title, exact: true })
    ).toBeVisible()

    const alertName = (event: string, channel: string) =>
        en.personal_notifications_alert_by.replace('{event}', event).replace('{channel}', channel)
    const approvalByEmail = page.getByRole('switch', {
        name: alertName(
            en.personal_notifications_event_approval,
            en.personal_notifications_channel_email
        ),
        exact: true,
    })
    const dueByNtfy = page.getByRole('switch', {
        name: alertName(
            en.personal_notifications_event_manual_due,
            en.personal_notifications_channel_ntfy
        ),
        exact: true,
    })
    await expect(approvalByEmail).toBeDisabled()
    await expect(dueByNtfy).toBeDisabled()
    await expect(
        page.getByText(en.personal_notifications_setup_needed, { exact: true })
    ).toBeVisible()

    await page
        .getByLabel(en.personal_notifications_ntfy_topic, { exact: true })
        .fill('postdot-alerts')
    await page
        .locator('[data-unsaved-changes-bar]')
        .getByRole('button', { name: en.common_save, exact: true })
        .click()
    await expect(dueByNtfy).toBeEnabled()
    await dueByNtfy.click()
    await expect(dueByNtfy).toBeChecked()

    await page.route('**/api/user/notification-settings/channels/ntfy/test', route =>
        route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
                error: {
                    code: 'invalid_input',
                    message:
                        'ntfy test failed. The notification server answered with status 401. Check the server URL, topic and access token.',
                },
            }),
        })
    )
    await page
        .locator('section')
        .filter({
            has: page.getByLabel(en.personal_notifications_ntfy_topic, { exact: true }),
        })
        .getByRole('button', { name: en.personal_notifications_send_test, exact: true })
        .click()
    await expect(page.getByRole('alert')).toContainText('ntfy test failed')
    await page.unroute('**/api/user/notification-settings/channels/ntfy/test')

    await page.reload()
    await expect(
        page.getByRole('heading', { name: en.notifications_title, exact: true })
    ).toBeVisible()
    await expect(
        page.getByRole('switch', {
            name: alertName(
                en.personal_notifications_event_manual_due,
                en.personal_notifications_channel_ntfy
            ),
            exact: true,
        })
    ).toBeChecked()
    await expect(
        page.getByLabel(en.personal_notifications_ntfy_topic, { exact: true })
    ).toHaveValue('postdot-alerts')

    for (const theme of ['light', 'dark'] as const) {
        if (!(await page.locator('html').getAttribute('class'))?.split(' ').includes(theme)) {
            await switchTheme(page, theme)
        }
        await page.setViewportSize({ width: 1280, height: 844 })
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        await captureEvidenceScreenshot(page, testInfo, `personal-notifications-${theme}.png`)
    }
})
