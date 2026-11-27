import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { startFakeOidcProvider } from '../packages/auth/src/testing'

// AUTH-702 (SPEC-015): an administrator configures the identity provider in Studio, and a person
// with an account signs in through it at once, without restarting Postdot.
test('configures single sign-on in Studio and signs in through the provider', async ({
    page,
    browser,
}) => {
    test.setTimeout(90_000)
    const provider = await startFakeOidcProvider()
    try {
        await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
        const email = `sso-${randomUUID()}@example.test`
        expect(
            (
                await page.request.post('/api/auth/sign-up/email', {
                    data: { name: 'SSO admin', email, password: 'sso-admin-password' },
                })
            ).status()
        ).toBe(200)
        provider.setUser({ sub: `sub-${email}`, email, name: 'SSO admin' })

        await page.goto('/dashboard/settings')
        const section = page.locator('section[aria-labelledby="sso-title"]')
        await section.getByRole('switch', { name: en.sso_enabled }).click()
        await expect(section.getByLabel(en.sso_callback_url, { exact: true })).toHaveValue(
            /\/api\/auth\/callback\/postdot-oidc$/u
        )
        await section.getByLabel(en.sso_issuer, { exact: true }).fill(provider.issuer)
        await section.getByLabel(en.sso_client_id, { exact: true }).fill(provider.clientId)
        await section.getByLabel(en.sso_client_secret, { exact: true }).fill(provider.clientSecret)
        await section.getByLabel(en.sso_label, { exact: true }).fill('Test provider')
        await page.getByRole('switch', { name: en.smtp_enabled, exact: true }).click()
        const actions = page.locator('[data-unsaved-changes-bar]')
        await expect(actions).toHaveCount(1)
        await expect(
            actions.getByRole('button', { name: en.smtp_save_settings, exact: true })
        ).toBeInViewport()
        await actions.getByRole('button', { name: en.sso_save_settings, exact: true }).click()
        await expect(
            actions.getByRole('button', { name: en.smtp_save_settings, exact: true })
        ).toBeVisible()
        await expect(section.getByRole('status')).toHaveText(en.sso_saved_enabled)

        const visitor = await browser.newContext()
        try {
            const signIn = await visitor.newPage()
            await signIn.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
            await signIn.goto('/login')
            await signIn
                .getByRole('button', {
                    name: en.sso_sign_in_with.replace('{provider}', 'Test provider'),
                    exact: true,
                })
                .click()
            await expect(signIn).toHaveURL(/\/dashboard/u)
        } finally {
            await visitor.close()
        }
    } finally {
        // Other browser tests share the installation: stop offering the provider.
        await page.request.put('/api/settings/single-sign-on', {
            data: {
                enabled: false,
                issuerUrl: '',
                clientId: '',
                buttonLabel: '',
                allowAutoCreate: false,
            },
        })
        await provider.close()
    }
})
