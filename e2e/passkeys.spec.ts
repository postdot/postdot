import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }

// AUTH-701 (SPEC-015): a person adds a passkey, signs in with it on the sign-in page without a
// password, then removes it. Chromium's virtual authenticator stands in for a phone or a key.
test('adds a passkey, signs in with it, then removes it', async ({
    page,
    browserName,
    baseURL,
}) => {
    test.skip(browserName !== 'chromium', 'The virtual authenticator is a Chromium feature.')
    test.setTimeout(90_000)
    // Browsers refuse an IP address as passkey domain; localhost reaches the same server.
    const origin = new URL(baseURL!)
    test.skip(origin.protocol !== 'http:', 'The TLS proxy run keeps its own certificate host.')
    origin.hostname = 'localhost'
    const at = (path: string) => new URL(path, origin).href
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))

    const cdp = await page.context().newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
            protocol: 'ctap2',
            transport: 'internal',
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
        },
    })

    const email = `passkey-${randomUUID()}@example.test`
    expect(
        (
            await page.request.post(at('/api/auth/sign-up/email'), {
                data: { name: 'Passkey person', email, password: 'passkey-password' },
            })
        ).status()
    ).toBe(200)

    await page.goto(at('/dashboard/preferences/account'))
    const security = page.locator('section[aria-labelledby="account-security"]')
    await security.getByRole('button', { name: en.passkeys_add, exact: true }).click()
    const dialog = page.locator('[role="dialog"]:not([data-slot="toast"])')
    await dialog.getByLabel(en.passkeys_name_label, { exact: true }).fill('Test laptop')
    await dialog.getByRole('button', { name: en.common_continue, exact: true }).click()
    await expect(page.getByText(en.passkeys_added)).toBeVisible()
    await expect(security.locator('[data-passkey-row]')).toContainText('Test laptop')

    // Sign out, then sign in with the passkey only.
    await page.context().clearCookies()
    await page.goto(at('/login'))
    await page.getByRole('button', { name: en.passkeys_sign_in, exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard/u)

    await page.goto(at('/dashboard/preferences/account'))
    await security
        .getByRole('button', {
            name: en.passkeys_actions.replace('{name}', 'Test laptop'),
            exact: true,
        })
        .click()
    await page.getByRole('menuitem', { name: en.passkeys_remove, exact: true }).click()
    await dialog.getByRole('button', { name: en.passkeys_remove, exact: true }).click()
    await expect(security.locator('[data-passkey-row]')).toHaveCount(0)
})
