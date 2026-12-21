import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { renderCatalogMessage } from './support/catalog'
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
    await page.goto('/dashboard/preferences/notifications')
    await expect(
        page.getByRole('heading', { name: en.notifications_title, exact: true })
    ).toBeVisible()

    // Nothing is set up yet, so the Events section is one muted line saying how to get a table.
    // It used to be a boxed notice repeating the `Not set up` rows, above a table with no events.
    await expect(
        page.getByText(en.personal_notifications_events_empty, { exact: true })
    ).toBeVisible()
    await expect(
        page.locator('section[aria-labelledby="personal-notifications-events"]').getByRole('switch')
    ).toHaveCount(0)

    const alertName = (event: string, channel: string) =>
        renderCatalogMessage(en.personal_notifications_alert_by, 'en', {
            event: event,
            channel: channel,
        })
    const dueByNtfy = page.getByRole('switch', {
        name: alertName(
            en.personal_notifications_event_manual_due,
            en.personal_notifications_channel_ntfy_label
        ),
        exact: true,
    })
    // QA2A-14, QA2B-14: a channel that is not set up has nothing to switch, so the table offers
    // no dead grey mark for it, and its row states the fact in words instead of a hover.
    await expect(dueByNtfy).toHaveCount(0)
    const emailRegion = page.getByRole('region', {
        name: en.personal_notifications_channel_email,
        exact: true,
    })
    await expect(
        emailRegion.getByText(en.personal_notifications_not_set_up_label, { exact: true })
    ).toBeVisible()
    // One entry point per channel: the row's own control, never a second `Set up` in the header.
    await expect(
        emailRegion.getByRole('button', {
            name: en.personal_notifications_set_up_button,
            exact: true,
        })
    ).toHaveCount(1)

    const ntfyRegion = page.getByRole('region', {
        name: en.personal_notifications_channel_ntfy_label,
        exact: true,
    })
    await ntfyRegion
        .getByRole('button', { name: en.personal_notifications_set_up_button, exact: true })
        .click()
    await page
        .getByLabel(en.personal_notifications_ntfy_topic_label, { exact: true })
        .fill('postdot-alerts')
    await ntfyRegion.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(dueByNtfy).toBeEnabled()
    // One channel configured is enough for the table: the line that said nothing was set up goes.
    await expect(
        page.getByText(en.personal_notifications_events_empty, { exact: true })
    ).toHaveCount(0)
    await dueByNtfy.click()
    await expect(dueByNtfy).toBeChecked()

    await ntfyRegion.getByRole('button', { name: en.common_edit, exact: true }).click()
    await page.route('**/api/user/notification-settings/channels/ntfy/test', route =>
        route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
                error: {
                    code: 'notification_test_failed',
                    message:
                        'Test failed for ntfy. The notification server answered with status 401. Check the server URL, topic and access token.',
                },
            }),
        })
    )
    await ntfyRegion
        .getByRole('button', { name: en.personal_notifications_send_test, exact: true })
        .click()
    // QA2A-15: the line a person reads is the catalog sentence; the server's report waits
    // behind `Details from the server`, where the machine code is not repeated either.
    const refusal = page.getByRole('alert')
    await expect(refusal).toContainText(en.personal_notifications_test_failed)
    await expect(refusal).not.toContainText('Test failed for ntfy')
    await ntfyRegion.getByText(en.api_error_details_summary, { exact: true }).click()
    await expect(ntfyRegion.getByText(/Test failed for ntfy/u)).toBeVisible()
    await page.unroute('**/api/user/notification-settings/channels/ntfy/test')

    await page.reload()
    await expect(
        page.getByRole('heading', { name: en.notifications_title, exact: true })
    ).toBeVisible()
    await expect(
        page.getByRole('switch', {
            name: alertName(
                en.personal_notifications_event_manual_due,
                en.personal_notifications_channel_ntfy_label
            ),
            exact: true,
        })
    ).toBeChecked()
    for (const theme of ['light', 'dark'] as const) {
        if (!(await page.locator('html').getAttribute('class'))?.split(' ').includes(theme)) {
            await switchTheme(page, theme)
        }
        await page.setViewportSize({ width: 1280, height: 844 })
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        await captureEvidenceScreenshot(page, testInfo, `personal-notifications-${theme}.png`)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, testInfo, 'personal-notifications-phone.png')

    await page
        .getByRole('region', { name: en.personal_notifications_channel_ntfy_label, exact: true })
        .getByRole('button', { name: en.common_edit, exact: true })
        .click()
    await expect(
        page.getByLabel(en.personal_notifications_ntfy_topic_label, { exact: true })
    ).toHaveValue('postdot-alerts')

    await expect(
        page.getByLabel(en.personal_notifications_ntfy_topic_label, { exact: true })
    ).toHaveValue('postdot-alerts')
})

/**
 * The empty-setup defect: a blank ntfy row left Studio, the server refused it, and the person
 * read a generic failure with the reason behind a disclosure. A required field is refused here,
 * beside the input, and no request is sent for a setup that cannot work (ADR-103 §1).
 */
test('an empty ntfy setup is refused beside its own field, before any request', async ({
    page,
}, testInfo) => {
    test.setTimeout(90_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const suffix = randomUUID().slice(0, 8)
    const saves: string[] = []
    page.on('request', request => {
        const url = new URL(request.url())
        if (
            url.pathname.endsWith('/notification-settings/channels/ntfy') &&
            request.method() === 'PUT'
        )
            saves.push(url.pathname)
    })

    await page.goto('/')
    await page.getByRole('button', { name: en.auth_setup_postdot, exact: true }).click()
    await page.getByLabel('Name').fill(`Blank ${suffix}`)
    await page.getByLabel('Email').fill(`blank-${suffix}@postdot.local`)
    await page.getByLabel('Password', { exact: true }).fill('original-alerts-password')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard/)
    await page.goto('/dashboard/preferences/notifications')

    const ntfyRegion = page.getByRole('region', {
        name: en.personal_notifications_channel_ntfy_label,
        exact: true,
    })
    await ntfyRegion
        .getByRole('button', { name: en.personal_notifications_set_up_button, exact: true })
        .click()
    const topic = page.getByLabel(en.personal_notifications_ntfy_topic_label, { exact: true })
    await ntfyRegion.getByRole('button', { name: en.common_save, exact: true }).click()

    // The sentence sits under the field it is about, in the reader's language.
    await expect(topic).toHaveAttribute('aria-invalid', 'true')
    await expect(ntfyRegion.getByText(en.personal_notifications_ntfy_topic_required)).toBeVisible()
    await expect(topic).toBeFocused()
    expect(saves).toEqual([])
    await captureEvidenceScreenshot(page, testInfo, 'personal-notifications-empty-ntfy.png')

    // Typing clears the sentence, and a filled row sends the save.
    await topic.fill('postdot-alerts')
    await expect(ntfyRegion.getByText(en.personal_notifications_ntfy_topic_required)).toHaveCount(0)
    await ntfyRegion.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(
        ntfyRegion.getByRole('button', { name: en.common_edit, exact: true })
    ).toBeVisible()
    expect(saves).toHaveLength(1)
})
