import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { frenchTranslation, openLanguageMenu } from './locale'
import { createAuthenticatedProject } from './support/session'
test('directs administrators to Diagnostics if platform readiness cannot be checked', async ({
    page,
}) => {
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    await page.route('**/api/settings/provider-applications', route =>
        route.fulfill({
            status: 503,
            json: { error: { code: 'unavailable', message: 'Unavailable' } },
        })
    )
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: en.channel_add, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: en.channel_x_profile, exact: true }).click()
    await expect(dialog.getByText(en.channel_platform_setup_unavailable)).toBeVisible()
    await expect(dialog.getByRole('link', { name: en.diagnostics_title })).toHaveAttribute(
        'href',
        /\/dashboard\/settings\/diagnostics/
    )
    await expect(dialog.getByText(en.channel_platform_setup_missing)).toBeHidden()
})

test('projects custom channel definition errors in the creation dialog', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await expect(page.getByRole('heading', { name: en.nav_channels, exact: true })).toBeVisible()

    const channelsUrl = `/api/projects/${projectId}/channels`
    const count = async () =>
        ((await (await page.request.get(channelsUrl)).json()) as { channels: unknown[] }).channels
            .length
    const before = await count()

    await page.route(
        url => url.pathname === channelsUrl,
        async route => {
            if (route.request().method() !== 'POST') {
                await route.continue()
                return
            }
            await route.fulfill({
                status: 400,
                contentType: 'application/json',
                body: JSON.stringify({
                    error: {
                        code: 'invalid_content',
                        message: 'FAKE_SENTINEL raw diagnostic',
                        issues: [
                            {
                                path: '/capabilities/textFields/0/bindingId',
                                code: 'capability.binding_missing',
                            },
                        ],
                        issueCount: 1,
                    },
                }),
            })
        }
    )

    await page.getByRole('button', { name: en.channel_add, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(en.channel_create_title)
    await dialog.getByRole('radio', { name: en.channel_custom_profile, exact: true }).click()
    await dialog.getByRole('textbox', { name: en.channel_name, exact: true }).fill('UX332 probe')
    await dialog.getByRole('button', { name: en.builder_configure_channel, exact: true }).click()
    const body = dialog.getByRole('group', { name: 'Body', exact: true })
    const maximum = body.getByLabel('Maximum length', { exact: true })

    await dialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    const alert = dialog.getByRole('alert')
    await expect(alert).toContainText(en.profile_definition_invalid)
    await expect(alert).not.toContainText('/capabilities/textFields/0/bindingId')
    await expect(alert).toContainText(en.profile_issue_binding)
    await expect(alert).not.toContainText('FAKE_SENTINEL')
    // Definition errors stay inside the dialog: no second, generic page banner.
    await expect(page.getByText(en.channels_action_failed, { exact: true })).toHaveCount(0)
    expect(await count()).toBe(before)

    // The refusal survives the wizard step but is cleared by a profile change.
    await dialog.getByRole('button', { name: en.builder_back, exact: true }).click()
    await expect(alert).toHaveCount(1)
    await expect(alert).toBeVisible()
    await dialog.getByRole('radio', { name: en.channel_manual_profile, exact: true }).click()
    await expect(alert).toHaveCount(0)
    await dialog.getByRole('radio', { name: en.channel_custom_profile, exact: true }).click()
    await expect(alert).toHaveCount(0)

    // The same refusal is cleared by editing the definition.
    await dialog.getByRole('button', { name: en.builder_configure_channel, exact: true }).click()
    await dialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    await expect(alert).toContainText(en.profile_definition_invalid)
    await maximum.fill('900')
    await expect(alert).toHaveCount(0)
    expect(await count()).toBe(before)

    await page.setViewportSize({ width: 390, height: 844 })
    await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await page.getByRole('button', { name: frenchTranslation('channel_add'), exact: true }).click()
    const frenchDialog = page.getByRole('dialog')
    await frenchDialog
        .getByRole('radio', { name: frenchTranslation('channel_custom_profile'), exact: true })
        .click()
    await frenchDialog
        .getByRole('textbox', { name: frenchTranslation('channel_name'), exact: true })
        .fill('UX332 sonde')
    await frenchDialog
        .getByRole('button', { name: frenchTranslation('builder_configure_channel'), exact: true })
        .click()
    await frenchDialog
        .getByRole('button', { name: frenchTranslation('channel_create_button'), exact: true })
        .click()
    const frenchAlert = frenchDialog.getByRole('alert')
    await expect(frenchAlert).toContainText(frenchTranslation('profile_definition_invalid'))
    await expect(frenchAlert).not.toContainText('/capabilities/textFields/0/bindingId')
    await expect(frenchAlert).toContainText(frenchTranslation('profile_issue_binding'))
    await expect(frenchAlert).not.toContainText('FAKE_SENTINEL')
    expect(await count()).toBe(before)
})

async function createAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E-332 project ${suffix}`,
    })
    return projectId
}
