import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu } from './locale'
import AxeBuilder from './support/accessibility'
import { renderCatalogMessage } from './support/catalog'
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'

// The platform setup checklist: the exact callback this installation must
// register, the scopes its provider package requests, the review boundary, and
// one state word per platform. A wrong public address has to say so plainly.

const CHECKLIST = '/api/settings/provider-setup'

async function signUp(page: Page) {
    const suffix = randomUUID().slice(0, 8)
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Platform setup operator',
            email: `platform-setup-${suffix}@postdot.local`,
            password: 'platform-setup-password',
        },
    })
    expect(response.status()).toBe(200)
    return suffix
}

function row(page: Page, name: string) {
    return page
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name, exact: true }) })
}

function escaped(label: string) {
    return label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const credentialsButton = new RegExp(
    `^(?:${[en.provider_setup_credentials_add, en.provider_setup_credentials_edit]
        .map(escaped)
        .join('|')})$`
)

const oneStateWord = new RegExp(
    `^(?:${[
        en.provider_setup_state_not_set_up_label,
        en.provider_setup_state_callback_needed_label,
        en.provider_setup_state_ready_label,
        en.provider_setup_state_needs_review_label,
    ]
        .map(escaped)
        .join('|')})$`
)

async function openSetupChecklist(page: Page) {
    const summary = page.locator('#platform-setup > summary')
    await expect(summary).toBeVisible()
    await summary.click()
}

test('shows one state word per platform and opens the X checklist with its callback and scopes', async ({
    page,
}, info) => {
    await signUp(page)
    await page.goto('/dashboard/settings/provider-applications?projectId=none')
    await expect(
        page.getByRole('heading', { name: en.provider_setup_title, exact: true })
    ).toBeVisible()
    await openSetupChecklist(page)

    // Every platform says where it stands in exactly one of the four words. A
    // deployment may supply an application from its environment, so the word
    // is asserted as a set rather than a fixed answer.
    const x = row(page, 'X')
    await expect(x.getByText(oneStateWord)).toHaveCount(1)
    const linkedin = row(page, 'LinkedIn')
    await expect(linkedin.getByText(oneStateWord)).toHaveCount(1)

    // The public address of this test deployment is loopback, and the checklist
    // says what that costs before anything is configured.
    // This test deployment serves loopback, so the checklist says the callback
    // cannot be registered yet and links to where the address is set.
    await expect(page.getByRole('link', { name: en.provider_setup_public_url_link })).toBeVisible()

    await x.getByRole('button', { name: en.provider_setup_open, exact: true }).click()
    const region = page.getByRole('region', {
        name: renderCatalogMessage(en.provider_setup_region, 'en', { platform: 'X' }),
    })
    await expect(region).toBeVisible()
    await expect(region).toContainText('/api/oauth/x/callback')
    await expect(region).toContainText('tweet.write')
    await expect(region).toContainText('offline.access')
    await expect(region).toContainText(en.provider_setup_review_none_note)
    // A deployment may already supply the application, so the button offers to
    // edit what exists or to set it up for the first time.
    await expect(region.getByRole('button', { name: credentialsButton })).toBeVisible()

    // One action copies every scope, and each chip stays selectable text.
    await expect(
        region.getByRole('button', { name: en.provider_setup_copy_all_scopes_button })
    ).toBeVisible()
    await expect(region.locator('code', { hasText: 'tweet.read' })).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, info, 'platform-setup-x-en.png', { fullPage: true })

    // A platform the platform flow owns has no callback of its own.
    await page.getByRole('button', { name: en.provider_setup_close, exact: true }).click()
    const threads = row(page, 'Threads')
    await threads.getByRole('button', { name: en.provider_setup_open, exact: true }).click()
    const threadsRegion = page.getByRole('region', {
        name: renderCatalogMessage(en.provider_setup_region, 'en', { platform: 'Threads' }),
    })
    await expect(threadsRegion).toContainText(en.provider_setup_callback_none_note)
    await expect(threadsRegion).toContainText('threads_content_publish')
})

test('reports a saved application as needing the callback on a loopback address, and French says the same', async ({
    page,
}, info) => {
    const suffix = await signUp(page)
    const created = await page.request.post('/api/settings/provider-applications', {
        data: {
            providerId: 'x',
            name: `X staging ${suffix}`,
            clientId: 'x-client-id',
            clientSecret: 'x-client-secret',
        },
    })
    expect(created.status()).toBe(201)
    await page.goto('/dashboard/settings/provider-applications?projectId=none')
    await openSetupChecklist(page)
    const x = row(page, 'X')
    await expect(x).toContainText(en.provider_setup_state_callback_needed_label)
    await expect(page.getByRole('link', { name: en.provider_setup_public_url_link })).toBeVisible()

    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(
        page.getByRole('heading', { name: fr.provider_setup_title, exact: true })
    ).toBeVisible()
    const xFrench = row(page, 'X')
    await expect(xFrench).toContainText(fr.provider_setup_state_callback_needed_label)
    await xFrench.getByRole('button', { name: fr.provider_setup_open, exact: true }).click()
    const region = page.getByRole('region', {
        name: renderCatalogMessage(fr.provider_setup_region, 'fr', { platform: 'X' }),
    })
    await expect(region).toContainText('/api/oauth/x/callback')
    await expect(region).toContainText(fr.provider_setup_callback_note)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, info, 'platform-setup-x-fr.png', { fullPage: true })
})

test('names every state and shows the LinkedIn review boundary on a public address', async ({
    page,
}, info) => {
    const suffix = await signUp(page)
    await page.request.post('/api/settings/provider-applications', {
        data: {
            providerId: 'x',
            name: `X production ${suffix}`,
            clientId: 'x-client-id',
            clientSecret: 'x-client-secret',
        },
    })
    await page.request.post('/api/settings/provider-applications', {
        data: {
            providerId: 'linkedin',
            name: `LinkedIn production ${suffix}`,
            clientId: 'linkedin-client-id',
            clientSecret: 'linkedin-client-secret',
        },
    })
    // A public deployment is what the states are written for; this test server
    // answers loopback. The address and the states the server derives from it
    // are rewritten together, so each word is rendered where it belongs.
    const publicOrigin = 'https://postdot.example'
    await page.route(`**${CHECKLIST}`, route =>
        fulfillEditedJson(route, body => {
            body.publicUrl = { value: publicOrigin, problem: null }
            for (const provider of body.providers as {
                providerId: string
                state: string
                callbackUrl: string | null
            }[]) {
                if (provider.callbackUrl !== null)
                    provider.callbackUrl = new URL(
                        new URL(provider.callbackUrl).pathname,
                        publicOrigin
                    ).toString()
                if (provider.providerId === 'x') provider.state = 'ready'
                if (provider.providerId === 'linkedin') provider.state = 'needs_review'
            }
            return body
        })
    )
    await page.goto('/dashboard/settings/provider-applications?projectId=none')
    await openSetupChecklist(page)
    await expect(
        page.getByText(
            renderCatalogMessage(en.provider_setup_public_url_ok, 'en', {
                origin: 'https://postdot.example',
            })
        )
    ).toBeVisible()

    const x = row(page, 'X')
    await expect(x).toContainText(en.provider_setup_state_ready_label)
    // LinkedIn records the platform's approval, so it asks for it until it is on.
    const linkedin = row(page, 'LinkedIn')
    await expect(linkedin).toContainText(en.provider_setup_state_needs_review_label)
    await expect(row(page, 'YouTube')).toContainText(en.provider_setup_state_not_set_up_label)

    await linkedin.getByRole('button', { name: en.provider_setup_open, exact: true }).click()
    const region = page.getByRole('region', {
        name: renderCatalogMessage(en.provider_setup_region, 'en', { platform: 'LinkedIn' }),
    })
    await expect(region).toContainText('w_organization_social')
    await expect(region).toContainText(en.provider_setup_review_required_note)
    await expect(region).toContainText('https://postdot.example/api/oauth/linkedin/callback')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, info, 'platform-setup-linkedin-en.png', {
        fullPage: true,
    })

    // The credentials step hands over to the one application form, with the
    // platform already chosen.
    await region.getByRole('button', { name: en.provider_setup_credentials_edit }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(en.provider_apps_provider_linkedin)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
})

test('runs the connection test and names the step that failed', async ({ page }, info) => {
    const suffix = await signUp(page)
    await page.request.post('/api/settings/provider-applications', {
        data: {
            providerId: 'x',
            name: `X production ${suffix}`,
            clientId: 'x-client-id',
            clientSecret: 'x-client-secret',
        },
    })
    // The test asks the platform from the server, so the answer is stubbed
    // rather than reached for: what matters here is what Studio does with it.
    const publicOrigin = 'https://postdot.example'
    await page.route(`**${CHECKLIST}`, route =>
        fulfillEditedJson(route, body => {
            body.publicUrl = { value: publicOrigin, problem: null }
            for (const provider of body.providers as {
                providerId: string
                state: string
                callbackUrl: string | null
            }[]) {
                if (provider.callbackUrl !== null)
                    provider.callbackUrl = new URL(
                        new URL(provider.callbackUrl).pathname,
                        publicOrigin
                    ).toString()
                if (provider.providerId === 'x') provider.state = 'ready'
            }
            return body
        })
    )
    const asked: string[] = []
    await page.route('**/api/settings/provider-setup/*/test', async route => {
        asked.push(new URL(route.request().url()).pathname)
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                providerId: 'x',
                step: 'wrong_secret',
                checked: 'credentials',
                detail: 'Error validating client secret.',
            }),
        })
    })
    await page.goto('/dashboard/settings/provider-applications?projectId=none')
    await openSetupChecklist(page)

    const x = row(page, 'X')
    await x.getByRole('button', { name: en.provider_setup_open, exact: true }).click()
    const region = page.getByRole('region', {
        name: renderCatalogMessage(en.provider_setup_region, 'en', { platform: 'X' }),
    })
    await region.getByRole('button', { name: en.provider_setup_test_button }).click()

    await expect(region).toContainText(en.provider_setup_test_wrong_secret_note)
    await expect(region).toContainText(en.provider_setup_test_checked_credentials_note)
    // The platform's own words travel with the step, labelled so a bare line
    // cannot read as part of the message.
    await expect(region).toContainText(
        renderCatalogMessage(en.provider_setup_test_detail_platform_label, 'en', {
            detail: 'Error validating client secret.',
        })
    )
    expect(asked).toEqual(['/api/settings/provider-setup/x/test'])
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, info, 'platform-setup-test-failed-en.png', {
        fullPage: true,
    })
})
