import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { expect, test, type Locator, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu, switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { renderCatalogMessage } from './support/catalog'
import { captureEvidenceScreenshot } from './support/evidence'
import { openChannelOption } from './support/post-editor'

// What a platform application and a channel profile ask a person to decide: credentials kept
// encrypted and recoverable, quote posts off until they are turned on, ordered images for a
// native profile, a Bluesky link card that refuses credentialed URLs, and DEV.to article
// metadata that never assumes an AI disclosure.

const DIALOG_SELECTOR = '[role="alertdialog"], [role="dialog"]:not([data-slot="toast"])'

/**
 * Step 1 of the application wizard: the platform is a card, not a dropdown.
 * Card names are the platform names; the subtitle is only a description.
 */
async function choosePlatform(dialog: Locator, name: string) {
    await dialog.getByRole('radio', { name, exact: true }).click()
    await dialog.getByRole('button', { name: en.common_continue, exact: true }).click()
}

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
    await choosePlatform(dialog, 'Instagram')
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
    await dialog.getByRole('button', { name: en.common_continue, exact: true }).click()
    await expect(dialog).toContainText(initialName)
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
    await choosePlatform(dialog, en.provider_apps_provider_x)
    await dialog.getByLabel(en.provider_apps_name, { exact: true }).fill(name)
    await dialog.getByLabel(en.provider_apps_client_id, { exact: true }).fill('x-client')
    await dialog.getByLabel(en.provider_apps_client_secret, { exact: true }).fill('x-secret')
    await dialog.getByRole('button', { name: en.common_continue, exact: true }).click()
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
    await choosePlatform(dialog, en.provider_apps_provider_x)
    await expect(
        dialog.getByLabel(en.provider_apps_x_callback_uri, { exact: true })
    ).toHaveAttribute('readonly', '')
    await dialog
        .getByRole('button', { name: en.provider_apps_change_platform, exact: true })
        .click()
    await choosePlatform(dialog, en.provider_apps_provider_bluesky)
    await expect(dialog.getByLabel(en.provider_apps_client_secret, { exact: true })).toHaveCount(0)
    await dialog
        .getByRole('button', { name: en.provider_apps_change_platform, exact: true })
        .click()
    await choosePlatform(dialog, en.provider_apps_provider_linkedin)
    await dialog.getByLabel(en.provider_apps_name, { exact: true }).fill(applicationName)
    await dialog.getByLabel(en.provider_apps_client_id, { exact: true }).fill('synthetic-client')
    await dialog
        .getByLabel(en.provider_apps_client_secret, { exact: true })
        .fill('synthetic-secret')
    await dialog.getByRole('button', { name: en.common_continue, exact: true }).click()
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
    const endpoint = '/api/settings/provider-applications'
    await page.route(endpoint, async route => {
        if (route.request().method() === 'POST')
            await route.fulfill({ status: 503, json: { error: 'internal_error' } })
        else await route.continue()
    })
    await dialog.getByRole('button', { name: en.provider_apps_create, exact: true }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    // The failed attempt keeps the review in front of the operator, and the
    // credentials survive a walk back to their step.
    await expect(dialog).toContainText(applicationName)
    await dialog.getByRole('button', { name: en.common_back, exact: true }).click()
    await expect(dialog.getByLabel(en.provider_apps_name, { exact: true })).toHaveValue(
        applicationName
    )
    await expect(dialog.getByLabel(en.provider_apps_client_secret, { exact: true })).toHaveValue(
        'synthetic-secret'
    )
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.unroute(endpoint)
    await dialog.getByRole('button', { name: en.common_continue, exact: true }).click()
    await dialog.getByRole('button', { name: en.provider_apps_create, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const row = page
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: applicationName, exact: true }) })
    await expect(row).toBeVisible()
    await row.getByRole('button', { name: en.provider_apps_edit_action, exact: true }).click()
    await expect(dialog.getByLabel(en.provider_apps_client_secret, { exact: true })).toHaveValue('')
    // Editing keeps one direct form: the platform is named, never re-chosen.
    await expect(dialog).toContainText(en.provider_apps_provider_linkedin)
    await expect(dialog.getByRole('radiogroup')).toHaveCount(0)
    await expect(
        dialog.getByRole('button', { name: en.provider_apps_change_platform, exact: true })
    ).toHaveCount(0)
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
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            await captureEvidenceScreenshot(page, testInfo, `oauth-platforms-${theme}-${width}.png`)
            await choosePlatform(dialog, en.provider_apps_provider_linkedin)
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
    await dialog
        .getByRole('radio', { name: fr.provider_apps_provider_linkedin, exact: true })
        .click()
    await dialog.getByRole('button', { name: fr.common_continue, exact: true }).click()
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
        renderCatalogMessage(fr.provider_apps_disable_impact_other_named, 'fr', {
            count: 2,
            projects: new Intl.ListFormat('fr', { style: 'long', type: 'conjunction' }).format([
                'Launch',
                'Docs',
            ]),
        })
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

// Folded from provider-depth.spec.ts.
async function setup(page: Page, profile: string) {
    await page.addInitScript(() => {
        localStorage.setItem('PARAGLIDE_LOCALE', 'en')
        localStorage.setItem('postdot-theme', 'dark')
    })
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Provider editor',
            email: `depth-${randomUUID()}@example.test`,
            password: 'provider-depth-password',
        },
    })
    expect(signup.status()).toBe(200)
    const made = await page.request.post('/api/projects', {
        data: { name: 'Provider depth', timeZone: 'UTC' },
    })
    expect(made.status()).toBe(201)
    const { project } = await made.json()
    const connected = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: `${profile} destination`, profile },
    })
    expect(connected.status()).toBe(201)
    const { channel } = await connected.json()
    return { projectId: project.id as string, channelId: channel.id as string }
}

async function image(page: Page, projectId: string, filename: string) {
    const bytes = await readFile(
        new URL('../apps/web/src/assets/sample-social-portrait.jpg', import.meta.url)
    )
    const response = await page.request.post(`/api/projects/${projectId}/media/uploads`, {
        data: {
            originalFilename: filename,
            contentType: 'image/jpeg',
            expectedSize: bytes.length,
            defaultAccessibilityText: filename,
        },
    })
    expect(response.status()).toBe(201)
    const { upload } = await response.json()
    expect(
        (
            await page.request.put(`/api/projects/${projectId}/media/uploads/${upload.intentId}`, {
                data: bytes,
            })
        ).status()
    ).toBe(200)
    const finalized = await page.request.post(
        `/api/projects/${projectId}/media/uploads/${upload.intentId}/finalize`
    )
    expect(finalized.status()).toBe(200)
    const result = await finalized.json()
    expect(result.status).toBe('ready')
    return result.media.asset.id as string
}

for (const profile of ['instagram', 'facebook'])
    test(`authors ordered ${profile} images with the new native profile`, async ({
        page,
    }, info) => {
        const { projectId, channelId } = await setup(page, profile)
        const ids = [
            await image(page, projectId, 'first-photo.jpg'),
            await image(page, projectId, 'second-photo.jpg'),
        ]
        const media = ids.map((assetId, index) => ({
            assetId,
            accessibilityText: `Image ${index + 1}`,
        }))
        const response = await page.request.post(`/api/projects/${projectId}/posts`, {
            data: {
                title: 'Two images in order',
                sourceContent: {
                    body: { format: 'plain_text', text: 'One caption for both images' },
                    media,
                },
                publications: [{ channelId, deliveryMode: 'manual' }],
            },
        })
        expect(response.status(), await response.text()).toBe(201)
        const { publications } = await response.json()
        const path = `/dashboard/projects/${projectId}/publications/${publications[0].id}`
        const state = await (
            await page.request.get(
                `/api/projects/${projectId}/publications/${publications[0].id}/editor`
            )
        ).json()
        expect(state.editor.profile.profile.version).toBe(2)
        expect(
            state.editor.draft.content.media.map((item: { assetId: string }) => item.assetId)
        ).toEqual(ids)
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(path)
        const preview = page.locator('[data-publication-draft-preview]')
        await expect(preview).toContainText('One caption for both images')
        if (profile === 'instagram') {
            await expect(preview).toContainText('1 of 2')
            await expect(preview.getByRole('img', { name: 'Image 1', exact: true })).toBeVisible()
            await preview.getByRole('button', { name: 'Next media', exact: true }).click()
            await expect(preview).toContainText('2 of 2')
            await expect(preview.getByRole('img', { name: 'Image 2', exact: true })).toBeVisible()
            await preview.getByRole('button', { name: 'Previous media', exact: true }).focus()
            await page.keyboard.press('Enter')
            await expect(preview).toContainText('1 of 2')
        } else await expect(preview.getByRole('img')).toHaveCount(2)
        await captureEvidenceScreenshot(page, info, `${profile}-desktop.png`, { fullPage: true })
        await page.setViewportSize({ width: 390, height: 844 })
        await preview.scrollIntoViewIfNeeded()
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        )
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        await captureEvidenceScreenshot(page, info, `${profile}-mobile.png`, { fullPage: true })
    })

test('edits and retains a Bluesky link card with a thumbnail and blocks credentialed URLs from selection', async ({
    page,
}, info) => {
    const { projectId, channelId } = await setup(page, 'bluesky')
    const assetId = await image(page, projectId, 'link-thumbnail.jpg')
    const media = [{ assetId, accessibilityText: 'Article cover' }]
    const data = {
        title: 'Bluesky article',
        sourceContent: {
            body: { format: 'plain_text', text: 'Read https://example.com/article' },
            media,
        },
        publications: [
            {
                channelId,
                deliveryMode: 'manual',
                targetContent: {
                    text: 'Read https://example.com/article',
                    media,
                    external: {
                        uri: 'https://example.com/article',
                        title: 'Article title',
                        description: 'Stored article description',
                    },
                },
            },
        ],
    }
    const rejected = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            ...data,
            publications: [
                {
                    ...data.publications[0],
                    targetContent: {
                        ...data.publications[0]!.targetContent,
                        external: {
                            ...data.publications[0]!.targetContent.external,
                            uri: 'https://user:secret@example.com',
                        },
                    },
                },
            ],
        },
    })
    // Invalid working drafts remain saveable; selecting a publishable version must refuse them.
    expect(rejected.status()).toBe(201)
    const invalid = await rejected.json()
    const invalidBase = `/api/projects/${projectId}/publications/${invalid.publications[0].id}`
    const invalidEditor = (await (await page.request.get(`${invalidBase}/editor`)).json()).editor
    expect(invalidEditor.draft.validationIssues).toContainEqual(
        expect.objectContaining({ path: '/external', code: 'bluesky.external_invalid' })
    )
    const selection = await page.request.post(`${invalidBase}/draft/promote`, {
        data: { expectedRevision: invalidEditor.draft.revision },
    })
    expect(selection.status()).toBe(400)
    expect((await selection.json()).error.code).toBe('invalid_content')
    const created = await page.request.post(`/api/projects/${projectId}/posts`, { data })
    expect(created.status(), await created.text()).toBe(201)
    const { publications } = await created.json()
    const base = `/api/projects/${projectId}/publications/${publications[0].id}`
    await page.goto(`/dashboard/projects/${projectId}/publications/${publications[0].id}`)
    const card = page.locator('[data-bluesky-link-card]')
    await expect(card).toContainText('Article title')
    await expect(card.getByRole('img', { name: 'Article cover' })).toBeVisible()
    const field = (await openChannelOption(page, '/external')).getByRole('group', {
        name: 'Link card',
        exact: true,
    })
    await expect(field.getByRole('checkbox', { name: 'Link card', exact: true })).toBeChecked()
    await field.getByLabel('Title', { exact: true }).fill('Edited article title')
    await expect(card).toContainText('Edited article title')
    await expect
        .poll(
            async () =>
                (await (await page.request.get(`${base}/editor`)).json()).editor.draft.content
                    .external.title
        )
        .toBe('Edited article title')
    await expect(page.getByText(/^(Saved|Changes pending)$/)).toBeVisible()
    await page.reload()
    await expect(card).toContainText('Edited article title')
    await captureEvidenceScreenshot(page, info, 'bluesky-card-desktop.png', { fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await card.scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, info, 'bluesky-card-mobile.png', { fullPage: true })
})

test('authors DEV.to article metadata without defaulting AI disclosure and rejects invalid canonical URLs or tags', async ({
    page,
}, info) => {
    const { projectId, channelId } = await setup(page, 'devto')
    const invalid = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            title: 'Invalid DEV.to draft',
            sourceContent: {
                body: { format: 'markdown', text: '# Draft body' },
                media: [],
            },
            publications: [
                {
                    channelId,
                    deliveryMode: 'manual',
                    targetContent: {
                        title: 'Invalid DEV.to draft',
                        body_markdown: '# Draft body',
                        media: [],
                        tags: ['bad-tag'],
                        canonical_url: 'https://user:secret@example.com/post',
                    },
                },
            ],
        },
    })
    expect(invalid.status()).toBe(201)
    const invalidPayload = await invalid.json()
    const invalidBase = `/api/projects/${projectId}/publications/${invalidPayload.publications[0].id}`
    const invalidEditor = (await (await page.request.get(`${invalidBase}/editor`)).json()).editor
    expect(invalidEditor.draft.validationIssues).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ path: '/tags/0', code: 'devto.tag_invalid' }),
            expect.objectContaining({
                path: '/canonical_url',
                code: 'devto.canonical_url_invalid',
            }),
        ])
    )
    const promotion = await page.request.post(`${invalidBase}/draft/promote`, {
        data: { expectedRevision: invalidEditor.draft.revision },
    })
    expect(promotion.status()).toBe(400)
    expect((await promotion.json()).error.code).toBe('invalid_content')

    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            title: 'Postdot DEV.to v2 article',
            sourceContent: {
                body: { format: 'markdown', text: '# Hello Forem API v1' },
                media: [],
            },
            publications: [{ channelId, deliveryMode: 'manual' }],
        },
    })
    expect(created.status(), await created.text()).toBe(201)
    const { publications } = await created.json()
    const base = `/api/projects/${projectId}/publications/${publications[0].id}`
    const initialEditor = (await (await page.request.get(`${base}/editor`)).json()).editor
    expect(initialEditor.profile.profile.version).toBe(2)
    expect(initialEditor.draft.content.ai_disclosure_level).toBeUndefined()
    expect(initialEditor.draft.content.published).toBeUndefined()

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`/dashboard/projects/${projectId}/publications/${publications[0].id}`)
    const tagsField = (await openChannelOption(page, '/tags')).locator('[data-target-field="tags"]')
    await tagsField.getByRole('button', { name: 'Add value', exact: true }).click()
    await tagsField.getByLabel('Tags item 1', { exact: true }).fill('typescript')
    await tagsField.getByRole('button', { name: 'Add value', exact: true }).click()
    await tagsField.getByLabel('Tags item 2', { exact: true }).fill('postdot')

    // Each DEV option is a chip under the text; its control opens in place.
    await page.keyboard.press('Escape')
    for (const [path, label, value] of [
        ['/description', 'Summary', 'Article SEO summary'],
        ['/series', 'Series', 'Release Notes'],
        ['/canonical_url', 'Canonical URL', 'https://example.com/original-article'],
        ['/organization_id', 'Organization ID', '42'],
    ] as const) {
        await (await openChannelOption(page, path)).getByLabel(label, { exact: true }).fill(value)
        await page.keyboard.press('Escape')
    }
    await (
        await openChannelOption(page, '/ai_disclosure_level')
    )
        .getByLabel('AI disclosure', { exact: true })
        .click()
    await page.getByRole('option', { name: 'Some AI help', exact: true }).click()
    await page.keyboard.press('Escape')
    await (await openChannelOption(page, '/published')).getByRole('combobox').click()
    await page.getByRole('option', { name: 'No', exact: true }).click()
    await page.keyboard.press('Escape')

    await expect
        .poll(
            async () =>
                (await (await page.request.get(`${base}/editor`)).json()).editor.draft.content
        )
        .toMatchObject({
            tags: ['typescript', 'postdot'],
            description: 'Article SEO summary',
            series: 'Release Notes',
            canonical_url: 'https://example.com/original-article',
            organization_id: 42,
            ai_disclosure_level: 'some_ai',
            published: false,
        })
    await expect(page.getByText(/^(Saved|Changes pending)$/)).toBeVisible()

    const preview = page.locator('[data-preview-platform="devto"]')
    await expect(preview).toContainText('DEV.to draft')
    await expect(preview).toContainText('Series: Release Notes')
    await expect(preview).toContainText('#typescript')
    await expect(preview).toContainText('#postdot')

    await page.reload()
    await expect(preview).toContainText('Series: Release Notes')
    await expect(preview).toContainText('#typescript')
    await captureEvidenceScreenshot(page, info, 'devto-v2-desktop.png', { fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await preview.scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, info, 'devto-v2-mobile.png', { fullPage: true })
})
