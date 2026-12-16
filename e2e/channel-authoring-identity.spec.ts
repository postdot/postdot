import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { frenchTranslation, openLanguageMenu, switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { renderCatalogMessage } from './support/catalog'
import { captureEvidenceScreenshot } from './support/evidence'
import { editActiveChannel } from './support/post-editor'
import { fulfillEditedJson } from './support/route'
import { createAuthenticatedProject } from './support/session'

// Creating a channel from the composition and what the dialog says when it cannot: provider
// setup explained before a connection, repeated platforms kept apart, per-form connection
// errors, and a readiness check that cannot run.

const fill = (template: string, values: Record<string, string>) =>
    template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '')

test('creates manual channels with defaults and explains provider setup before connection', async ({
    page,
}, info) => {
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: en.channel_add, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('[role="radio"][aria-checked="true"]')).toHaveCount(0)
    await expect(
        dialog.getByRole('button', { name: en.channel_create_button, exact: true })
    ).toBeDisabled()
    await dialog.getByRole('radio', { name: en.channel_manual_profile, exact: true }).click()
    await expect(dialog).toContainText(en.channel_manual_creation_help)
    await expect(dialog.getByRole('group', { name: 'Body', exact: true })).toHaveCount(0)
    await dialog.getByLabel(en.channel_name).fill('Manual announcements')
    await captureEvidenceScreenshot(page, info, 'manual-defaults.png')
    await dialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const channels = (await (await page.request.get(`/api/projects/${projectId}/channels`)).json())
        .channels
    const manual = channels.find(
        (channel: { name: string }) => channel.name === 'Manual announcements'
    )
    expect(manual.execution).toEqual({ kind: 'manual' })
    await page.getByRole('button', { name: en.channel_add, exact: true }).click()
    await dialog.getByRole('radio', { name: en.channel_x_profile, exact: true }).click()
    // Audit F2: the sentence names the platform and carries the action.
    await expect(dialog).toContainText(fill(en.channel_platform_setup_missing, { platform: 'X' }))
    await dialog.getByLabel(en.channel_name).fill('X setup test')
    await dialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    const row = page.getByRole('article').filter({ hasText: 'X setup test' })
    // The row states the missing setup and offers it directly to the administrator.
    await expect(row.getByText(en.publisher_setup_required, { exact: true })).toBeVisible()
    const settings = row.getByRole('link', {
        name: fill(en.channel_setup_platform, { platform: 'X' }),
        exact: true,
    })
    await expect(settings).toHaveAttribute('href', /settings\/provider-applications/)
    for (const width of [1280, 820, 390]) {
        await page.setViewportSize({ width, height: 844 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
            false
        )
        await captureEvidenceScreenshot(page, info, `provider-setup-${width}.png`)
    }
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await settings.click()
    await expect(page).toHaveURL(/settings\/provider-applications/)
    await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'fr'))
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await expect(
        page
            .getByRole('article')
            .filter({ hasText: 'X setup test' })
            .getByRole('link', {
                name: fill(fr.channel_setup_platform, { platform: 'X' }),
                exact: true,
            })
    ).toBeVisible()
    await captureEvidenceScreenshot(page, info, 'provider-setup-fr-390.png')
})

test('explains missing provider setup to a project owner without installation administration', async ({
    page,
}) => {
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    // The E2E signup seam grants administration. Exercise the non-admin
    // presentation with the same server payload, changing only that capability.
    await page.route('**/api/access', route =>
        fulfillEditedJson(route, body => ({ ...body, isAdmin: false }))
    )
    expect(
        (
            await page.request.post(`/api/projects/${projectId}/channels`, {
                data: { name: 'Needs administrator', profile: 'x' },
            })
        ).status()
    ).toBe(201)
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    const row = page.getByRole('article').filter({ hasText: 'Needs administrator' })
    await expect(row.getByText(en.publisher_setup_required, { exact: true })).toBeVisible()
    await expect(row).toContainText(fill(en.channel_setup_waiting, { platform: 'X' }))
    await expect(row.getByRole('link')).toHaveCount(0)
})

test('distinguishes repeated platforms and creates a channel without leaving the composition', async ({
    page,
}, testInfo) => {
    test.setTimeout(90_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    for (const [name, profile] of [
        ['Community announcements', 'manual-message'],
        ['X.com', 'x'],
        ['X.com', 'x'],
        ['LinkedIn', 'linkedin'],
        ['Discord', 'discord'],
        ['Mastodon', 'mastodon'],
    ]) {
        expect(
            (
                await page.request.post(`/api/projects/${projectId}/channels`, {
                    data: { name, profile },
                })
            ).status()
        ).toBe(201)
    }
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await expect(page.getByRole('heading', { name: en.nav_channels, exact: true })).toBeVisible()
    for (const theme of ['light', 'dark'] as const) {
        if (!(await page.locator('html').getAttribute('class'))?.split(' ').includes(theme)) {
            await switchTheme(page, theme)
        }
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        await captureEvidenceScreenshot(page, testInfo, `channels-surfaces-${theme}.png`)
    }
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await expect(page.locator('[data-new-publication-form]')).toHaveAttribute('aria-busy', 'false')
    for (const theme of ['light', 'dark'] as const) {
        await switchTheme(page, theme)
        await captureEvidenceScreenshot(page, testInfo, `compose-surfaces-${theme}.png`)
    }

    const content = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    const body = 'Keep this composition while choosing another destination.'
    await content.fill(body)
    const sidebar = page.locator('[data-slot="sidebar-inner"]')
    await expect(sidebar.getByRole('link', { name: en.nav_channels, exact: true })).toHaveCount(1)
    await expect(sidebar.locator('[data-channel-avatar]')).toHaveCount(0)
    const rail = page.locator('[data-publication-channel-selection]')
    const xA = renderCatalogMessage(en.publication_new_add_channel_named, 'en', {
        channel: 'X.com (A)',
    })
    const xB = renderCatalogMessage(en.publication_new_add_channel_named, 'en', {
        channel: 'X.com (B)',
    })
    await rail.getByRole('button', { name: xA, exact: true }).click()
    await rail.getByRole('button', { name: xB, exact: true }).click()
    await expect(rail.getByRole('button', { name: 'X.com (A)', exact: true })).toBeVisible()
    await expect(rail.getByRole('button', { name: 'X.com (B)', exact: true })).toBeVisible()
    await rail.getByRole('button', { name: 'X.com (B)', exact: true }).click()
    await expect(rail.getByRole('button', { name: 'X.com (B)', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    await rail.getByRole('button', { name: en.channel_new_ellipsis, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: en.channel_x_profile, exact: true }).click()
    await expect(dialog.getByRole('textbox', { name: en.channel_name, exact: true })).toHaveValue(
        'X.com C'
    )
    const order = await dialog.evaluate(element => {
        const choices = element.querySelector('[role="radiogroup"]')!
        const name = element.querySelector('#new-channel-name')!
        return choices.getBoundingClientRect().bottom <= name.getBoundingClientRect().top
    })
    expect(order).toBe(true)
    await dialog.getByRole('textbox', { name: en.channel_name, exact: true }).fill('X.com')
    await dialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    await expect(dialog).toContainText(en.channel_name_exists)
    await dialog.getByRole('textbox', { name: en.channel_name, exact: true }).fill('X.com C')
    await dialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: en.publication_new_common_tab, exact: true }).click()
    await expect(content).toHaveText(body)
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/publications/new$`))
    await expect(
        rail.getByRole('button', {
            name: renderCatalogMessage(en.publication_new_add_channel_named, 'en', {
                channel: 'X.com C (C)',
            }),
            exact: true,
        })
    ).toBeVisible()
    const createControl = await rail
        .getByRole('button', { name: en.channel_new_ellipsis, exact: true })
        .boundingBox()
    const availableControl = await rail.locator('[data-channel-available]').first().boundingBox()
    expect(createControl).not.toBeNull()
    expect(availableControl).not.toBeNull()
    expect(Math.abs(createControl!.y - availableControl!.y)).toBeLessThanOrEqual(1)
    expect(createControl!.height).toBe(availableControl!.height)
    for (const name of ['LinkedIn', 'Discord', 'Mastodon', 'X.com C (C)']) {
        await rail
            .getByRole('button', {
                name: renderCatalogMessage(en.publication_new_add_channel_named, 'en', {
                    channel: name,
                }),
                exact: true,
            })
            .click()
    }
    for (const width of [1280, 820, 390]) {
        await page.setViewportSize({ width, height: 900 })
        expect(
            await page
                .locator('[data-dashboard-scroll]')
                .evaluate(element => element.scrollWidth <= element.clientWidth + 1)
        ).toBe(true)
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        await captureEvidenceScreenshot(page, testInfo, `channel-rail-${width}.png`)
    }
    await rail.getByRole('button', { name: 'X.com (A)', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(rail.getByRole('button', { name: 'X.com (A)', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    // The X destination declares no headline, so its scope renders no title field.
    await expect(page.locator('#new-post-title')).toHaveCount(0)
    await expect(page.getByText(en.composer_constraints_loading, { exact: true })).toHaveCount(0)
    const editorTop = await page
        .locator('#new-post-content')
        .evaluate(element => element.getBoundingClientRect().top)
    await page.getByRole('button', { name: en.publication_new_common_tab, exact: true }).click()
    // The common scope resolves to the first destination, whose profile declares an
    // optional title, so the scopes legitimately differ in the fields they render.
    await expect(page.locator('#new-post-title')).toHaveCount(1)
    await expect(page.getByLabel(en.builder_title_optional, { exact: true })).toBeVisible()
    await expect(content).toHaveText(body)
    await rail.getByRole('button', { name: 'X.com (A)', exact: true }).click()
    // Returning to the same destination restores the same composition geometry.
    await expect(page.locator('#new-post-title')).toHaveCount(0)
    expect(
        await page
            .locator('#new-post-content')
            .evaluate(element => element.getBoundingClientRect().top)
    ).toBe(editorTop)
    await expect(
        rail.getByRole('button', {
            name: renderCatalogMessage(en.publication_new_remove_channel, 'en', {
                channel: 'X.com (B)',
            }),
            exact: true,
        })
    ).toHaveCount(0)
    const channelCopy = page.getByRole('textbox', {
        name: en.publication_new_channel_copy,
        exact: true,
    })
    await channelCopy.fill(`${body} A destination-only sentence.`)
    const removeA = rail.getByRole('button', {
        name: renderCatalogMessage(en.publication_new_remove_channel, 'en', {
            channel: 'X.com (A)',
        }),
        exact: true,
    })
    await removeA.click()
    const removal = page.getByRole('dialog')
    await expect(removal).toContainText(en.publication_remove_customized_description)
    await removal
        .getByRole('button', { name: en.publication_remove_customized_cancel, exact: true })
        .click()
    await expect(channelCopy).toHaveText(`${body} A destination-only sentence.`)
    await removeA.click()
    await removal
        .getByRole('button', { name: en.publication_remove_customized_confirm, exact: true })
        .click()
    await expect(rail.getByRole('button', { name: 'X.com (A)', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: en.publication_new_common_tab, exact: true }).click()
    await expect(content).toHaveText(body)
})

async function createAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E-124 project ${suffix}`,
    })
    return projectId
}

test('keeps Bluesky connection failures inside the dialog and preserves the handle', async ({
    page,
}) => {
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    expect(
        (
            await page.request.post(`/api/projects/${projectId}/channels`, {
                data: { name: 'Bluesky test', profile: 'bluesky' },
            })
        ).status()
    ).toBe(201)
    await page.route('**/publisher/bluesky/connect', route =>
        route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({
                error: { code: 'provider_unavailable', message: 'Unavailable' },
            }),
        })
    )
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await expect(
        page
            .getByRole('article')
            .filter({ hasText: 'Bluesky test' })
            .getByText(en.publisher_setup_required, { exact: true })
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Connect Bluesky', exact: true })).toHaveCount(0)
    await page.route('**/publishers', route =>
        fulfillEditedJson(route, body => ({
            ...body,
            oauthReadiness: { ...body.oauthReadiness, bluesky: 'ready' },
        }))
    )
    await page.reload()
    await page.getByRole('button', { name: 'Connect Bluesky', exact: true }).click()
    const dialog = page.getByRole('dialog')
    const handle = dialog.getByLabel(en.provider_handle, { exact: true })
    await handle.fill('test.bsky.social')
    await dialog.getByRole('button', { name: en.provider_continue, exact: true }).click()
    await expect(dialog.getByRole('alert')).toHaveText(en.api_provider_unavailable)
    await expect(handle).toHaveValue('test.bsky.social')
    await expect(page.getByText(en.api_provider_unavailable, { exact: true })).toHaveCount(1)
    await handle.fill('other.bsky.social')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
})

test('keeps connection errors and retries in each form without losing entered details', async ({
    page,
}, testInfo) => {
    test.setTimeout(90_000)
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    const providers = [
        {
            profile: 'mastodon',
            name: 'Mastodon',
            fields: [[en.provider_instance, 'https://mastodon.example']],
            submit: en.provider_continue_mastodon,
        },
        {
            profile: 'discord',
            name: 'Discord',
            fields: [
                [en.provider_discord_channel_id, '123456789012345678'],
                [en.provider_bot_token, 'fake-test-token-with-at-least-32-characters'],
            ],
            submit: en.provider_connect_discord,
        },
        {
            profile: 'devto',
            name: 'DEV.to',
            fields: [[en.provider_devto_api_key, 'fake-api-key']],
            submit: en.provider_connect_devto,
        },
        {
            profile: {
                id: 'connection-test-http',
                version: 1,
                origin: 'custom',
                contentSchema: {
                    $schema: 'https://json-schema.org/draft/2020-12/schema',
                    type: 'object',
                    properties: { body: { type: 'string', maxLength: 1000 } },
                    required: ['body'],
                    additionalProperties: false,
                },
                fieldBindings: [{ id: 'body', semantic: 'primary_text', path: '/body' }],
                capabilities: {
                    revision: 'v1',
                    textFields: [
                        {
                            bindingId: 'body',
                            acceptedSourceFormats: ['plain_text'],
                            maxLength: 1000,
                        },
                    ],
                    mediaFields: [],
                    relations: [],
                },
                execution: {
                    kind: 'declarative_http',
                    contractId: 'custom-webhook',
                    revision: 'v1',
                    mode: 'postdot_webhook',
                },
            },
            name: 'HTTP',
            fields: [
                [en.provider_endpoint_url, 'https://publisher.example'],
                [en.provider_connection_secret, 'fake-test-secret-with-at-least-32-characters'],
            ],
            submit: en.provider_connect_endpoint,
        },
    ] as const
    for (const provider of providers) {
        const created = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name: provider.name, profile: provider.profile },
        })
        expect(created.status(), await created.text()).toBe(201)
    }
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    const requests: Record<string, number> = {}
    let release: (() => void) | undefined
    await page.route('**/publisher/*/connect', async route => {
        const path = route.request().url()
        requests[path] = (requests[path] ?? 0) + 1
        await new Promise<void>(resolve => {
            release = resolve
        })
        await route.fulfill({
            status: 503,
            contentType: 'application/json',
            json: {
                error: {
                    code: 'provider_unavailable',
                    message: 'The provider is temporarily unavailable.',
                },
            },
        })
    })
    for (const provider of providers) {
        const label = renderCatalogMessage(en.provider_connect_title, 'en', {
            provider: provider.name,
        })
        await page.getByRole('button', { name: label, exact: true }).click()
        const dialog = page.getByRole('dialog')
        for (const [field, value] of provider.fields)
            await dialog.getByLabel(field, { exact: true }).fill(value)
        const sent = page.waitForRequest(
            request => request.url().includes('/publisher/') && request.url().endsWith('/connect')
        )
        await dialog
            .getByLabel(provider.fields[provider.fields.length - 1]![0], { exact: true })
            .press('Enter')
        const request = await sent
        await expect(
            dialog.getByRole('button', { name: provider.submit, exact: true })
        ).toBeDisabled()
        await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled()
        release!()
        await expect(dialog.getByRole('alert')).toContainText(
            'The provider is temporarily unavailable.'
        )
        expect(requests[request.url()]).toBe(1)
        for (const [field, value] of provider.fields)
            await expect(dialog.getByLabel(field, { exact: true })).toHaveValue(value)
        await expect(page.getByRole('alert')).toHaveCount(1)
        const first = dialog.getByLabel(provider.fields[0][0], { exact: true })
        await first.fill(provider.fields[0][1] + '1')
        await expect(dialog.getByRole('alert')).toHaveCount(0)
        await first.fill(provider.fields[0][1])
        const retry = page.waitForRequest(next => next.url() === request.url())
        await dialog.getByRole('button', { name: provider.submit, exact: true }).click()
        await retry
        release!()
        await expect(dialog.getByRole('alert')).toBeVisible()
        expect(requests[request.url()]).toBe(2)
        await page.setViewportSize({ width: 390, height: 844 })
        expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(
            true
        )
        await captureEvidenceScreenshot(page, testInfo, `connection-${provider.name}-narrow.png`)
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(dialog).toHaveCount(0)
        await page.getByRole('button', { name: label, exact: true }).click()
        for (const [field] of provider.fields)
            await expect(page.getByRole('dialog').getByLabel(field, { exact: true })).toHaveValue(
                ''
            )
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await page.setViewportSize({ width: 1280, height: 720 })
    }
    const linkedin = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'LinkedIn', profile: 'linkedin' },
    })
    expect(linkedin.status()).toBe(201)
    await page.route(`**/api/projects/${projectId}/publishers`, async route => {
        await fulfillEditedJson(route, data => {
            data.oauthReadiness.linkedin = 'ready'
        })
    })
    await page.reload()
    await page.getByRole('button', { name: 'Connect LinkedIn', exact: true }).click()
    const linkedinDialog = page.getByRole('dialog')
    await expect(
        linkedinDialog.getByRole('combobox', { name: en.publisher_destination })
    ).toContainText(en.publisher_personal_account)
    await linkedinDialog.getByRole('combobox', { name: en.publisher_destination }).click()
    await page.getByRole('option', { name: en.publisher_company_page, exact: true }).click()
    await linkedinDialog.getByLabel(en.publisher_organization_id, { exact: true }).fill('123456')
    const sentLinkedIn = page.waitForRequest(request =>
        request.url().endsWith('/publisher/linkedin/connect')
    )
    await linkedinDialog.getByRole('button', { name: 'Continue to LinkedIn', exact: true }).click()
    const request = await sentLinkedIn
    expect(request.postDataJSON()).toMatchObject({
        destination: { type: 'organization', id: '123456' },
    })
    release!()
    await expect(linkedinDialog.getByRole('alert')).toBeVisible()
    await expect(
        linkedinDialog.getByLabel(en.publisher_organization_id, { exact: true })
    ).toHaveValue('123456')
    await captureEvidenceScreenshot(page, testInfo, 'connection-linkedin-wide.png')
})

test('creates the first destination while preserving the first publication', async ({
    page,
}, info) => {
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    // An empty project's Overview leads to channel creation (SPEC-010 JRN-01); composition stays
    // reachable by writing first, from Queue or its address.
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/publications/new$`))
    await expect(page.locator('[data-new-publication-form]')).toHaveAttribute('aria-busy', 'false')
    const content = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    const body = 'Our first publication stays here while its destination is created.'
    await content.fill(body)
    await expect(page.locator('[data-publication-schedule-disclosure]')).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await captureEvidenceScreenshot(page, info, 'first-publication-empty.png')
    await page.getByRole('button', { name: en.channel_add, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(content).toHaveText(body)
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/publications/new$`))
    await page.getByRole('button', { name: en.channel_add, exact: true }).click()
    await dialog.getByRole('radio', { name: en.channel_manual_profile, exact: true }).click()
    await dialog
        .getByRole('textbox', { name: en.channel_name, exact: true })
        .fill('First destination')
    await dialog.getByRole('button', { name: en.builder_configure_channel, exact: true }).click()
    await dialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(content).toHaveText(body)
    await expect(page.locator('[data-channel-selected-button]')).toContainText('First destination')
    await expect(page.locator('[data-publication-schedule-disclosure]')).toBeVisible()
    await captureEvidenceScreenshot(page, info, 'first-publication-ready.png')
    const submit = page.locator('button[name="publication-action"][value="schedule"]')
    const created = page.waitForResponse(
        response =>
            response.url().endsWith(`/api/projects/${projectId}/posts`) &&
            response.request().method() === 'POST'
    )
    await submit.click()
    expect((await created).status()).toBe(201)
    const result = await page.request.get(`/api/projects/${projectId}/publications`)
    const publications = (await result.json()).publications
    expect(publications).toHaveLength(1)
    expect(publications[0].deliveryMode).toBe('manual')
    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await expect(page.locator('a[data-publication-edit-link]').first()).toBeVisible()
    await page.locator('a[data-publication-edit-link]').first().click()
    // The channel's tab shows the post text it follows; a channel published by hand opens in
    // its read view first (UX-774).
    await expect(await editActiveChannel(page)).toHaveText(body)
})

test('resumes composition from channel setup and after an OAuth callback reload', async ({
    page,
}, info) => {
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    expect(
        (
            await page.request.post(`/api/projects/${projectId}/channels`, {
                data: { name: 'Unused destination', profile: 'manual-message' },
            })
        ).status()
    ).toBe(201)
    const response = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Connection destination', profile: 'bluesky' },
    })
    expect(response.status()).toBe(201)
    const channelId = (await response.json()).channel.id
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await expect(
        page.getByRole('heading', { name: en.nav_channels, exact: true, level: 1 })
    ).toBeVisible()
    await expect(
        page.getByRole('link', { name: en.publication_resume_composition, exact: true })
    ).toHaveCount(0)
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await expect(page.locator('[data-new-publication-form]')).toHaveAttribute('aria-busy', 'false')
    const content = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    await page.getByRole('button', { name: 'Remove Unused destination', exact: true }).click()
    await page.getByRole('button', { name: 'Add Connection destination', exact: true }).click()
    const body = 'Keep this text and destination through connection setup.'
    await content.fill(body)
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    // P10-01 / ADR-103 §2: sidebar destination Channels has no return control above its title.
    await expect(
        page.getByRole('link', { name: en.publication_resume_composition, exact: true })
    ).toHaveCount(0)
    await page.getByRole('link', { name: en.nav_new_publication, exact: true }).click()
    await expect(content).toHaveText(body)
    for (const result of ['authorization_denied', 'connected'] as const) {
        // A full navigation models the existing callback landing URL, not a provider exchange.
        await page.goto(
            `/dashboard/projects/${projectId}/channels?publisher=${result}&publisher_channel=${channelId}`
        )
        await expect(
            page.getByText(en[`publisher_callback_${result}_title`], { exact: true })
        ).toBeVisible()
        await page.setViewportSize({ width: 390, height: 844 })
        const resume = page.getByRole('link', {
            name: en.publication_resume_composition,
            exact: true,
        })
        await expect(resume).toBeVisible()
        await expect(
            page.getByRole('button', {
                name: en.publisher_callback_create_publication,
                exact: true,
            })
        ).toHaveCount(0)
        await captureEvidenceScreenshot(page, info, `resume-${result}.png`)
        await resume.click()
        // ADR-103 §6: the composition comes back without a question.
        await expect(page.locator('[data-new-publication-restored]')).toBeVisible()
        await expect(content).toHaveText(body)
        await expect(page.locator('[data-channel-selected-button]')).toHaveCount(1)
        await expect(page.locator('[data-channel-selected-button]')).toContainText(
            'Connection destination'
        )
    }
})

// Folded from channel-creation-feedback.spec.ts.

test('directs administrators to Diagnostics if platform readiness cannot be checked', async ({
    page,
}) => {
    const projectId = await createFeedbackAccountAndProject(page, randomUUID().slice(0, 8))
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
    await expect(
        dialog.getByText(fill(en.channel_platform_setup_missing, { platform: 'X' }))
    ).toBeHidden()
})

test('projects custom channel definition errors in the creation dialog', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    const projectId = await createFeedbackAccountAndProject(page, suffix)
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

async function createFeedbackAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E-332 project ${suffix}`,
    })
    return projectId
}
