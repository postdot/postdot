import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'

import { expect, type Page, request, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { startFakeOidcProvider } from '../packages/auth/src/testing'
import { renderCatalogMessage } from './support/catalog'

// What a person can add to their own sign-in beyond a password, and what the sign-in page says
// when one method is missing (SPEC-015, AUTH-702): a passkey, an authenticator app with backup
// codes, email recovery that the installation has not configured yet, and single sign-on an
// administrator turns on in Studio while people are already signed in.

/** A device of its own that confirms every passkey at once. */
async function addVirtualAuthenticator(page: Page) {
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
}

/** What the phone app does around the browser: it keeps a secret, and trades a code for a session. */
function phoneApp(origin: string) {
    const secret = randomBytes(32).toString('base64url')
    return {
        challenge: createHash('sha256').update(secret).digest('base64url'),
        finish: async (code: string) => {
            const phone = await request.newContext({
                baseURL: origin,
                extraHTTPHeaders: { origin },
                ignoreHTTPSErrors: true,
            })
            const answer = await phone.post('/api/auth/app-sign-in/finish', {
                data: { code, codeVerifier: secret },
            })
            const session = await phone.get('/api/auth/get-session')
            const user = ((await session.json()) as { user?: { email: string } } | null)?.user
            await phone.dispose()
            return { status: answer.status(), email: user?.email }
        },
    }
}

/** Presses the button that lets the app in, and gives the code the browser hands to the app. */
async function letAppIn(page: Page): Promise<string> {
    const approved = page.waitForResponse('**/api/auth/app-sign-in/approve')
    await page.getByRole('button', { name: en.app_sign_in_approve_button, exact: true }).click()
    const { code } = (await (await approved).json()) as { code: string }
    await expect(
        page.getByRole('button', { name: en.app_hand_off_open_button, exact: true })
    ).toBeVisible()
    return code
}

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

    await addVirtualAuthenticator(page)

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
            name: renderCatalogMessage(en.passkeys_actions, 'en', { name: 'Test laptop' }),
            exact: true,
        })
        .click()
    await page.getByRole('menuitem', { name: en.passkeys_remove, exact: true }).click()
    await dialog.getByRole('button', { name: en.passkeys_remove, exact: true }).click()
    await expect(security.locator('[data-passkey-row]')).toHaveCount(0)
})

test('gives the phone app a passkey, then signs the app in with it', async ({
    page,
    browserName,
    baseURL,
}) => {
    test.skip(browserName !== 'chromium', 'The virtual authenticator is a Chromium feature.')
    test.setTimeout(90_000)
    const origin = new URL(baseURL!)
    test.skip(origin.protocol !== 'http:', 'The TLS proxy run keeps its own certificate host.')
    origin.hostname = 'localhost'
    const at = (path: string) => new URL(path, origin).href
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await addVirtualAuthenticator(page)

    const email = `phone-passkey-${randomUUID()}@example.test`
    const password = 'phone-passkey-password'
    expect(
        (
            await page.request.post(at('/api/auth/sign-up/email'), {
                data: { name: 'Phone person', email, password },
            })
        ).status()
    ).toBe(200)
    await page.context().clearCookies()

    // The app opens this page. The browser knows nobody yet, so signing in comes first.
    await page.goto(at('/app-passkey?name=Pixel%209'))
    await page.getByLabel(en.auth_email, { exact: true }).fill(email)
    await page.getByLabel(en.auth_password, { exact: true }).fill(password)
    await page.getByRole('button', { name: en.auth_sign_in_button, exact: true }).click()
    await expect(page.getByLabel(en.passkeys_name_label, { exact: true })).toHaveValue('Pixel 9')
    await expect(page.getByText(email)).toBeVisible()
    await page.getByRole('button', { name: en.common_continue, exact: true }).click()
    await expect(page.getByRole('heading', { name: en.passkeys_added })).toBeVisible()

    // From a browser without a session, the way chosen in the app starts by itself.
    await page.context().clearCookies()
    const app = phoneApp(origin.origin)
    await page.goto(at(`/app-sign-in?challenge=${app.challenge}&with=passkey`))
    await expect(page.getByText(email)).toBeVisible()
    const code = await letAppIn(page)
    expect(await app.finish(code)).toEqual({ status: 200, email })
    expect((await app.finish(code)).status).toBe(400)
})

// Folded from two-factor.spec.ts.

// AUTH-700 (SPEC-015): a person turns on two-factor with an authenticator app, then signs in
// with a code and, on another device, with a backup code.

function decodeBase32(value: string): Buffer {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    let bits = 0
    let buffer = 0
    const bytes: number[] = []
    for (const char of value.replace(/=+$/u, '').toUpperCase()) {
        buffer = (buffer << 5) | alphabet.indexOf(char)
        bits += 5
        if (bits >= 8) {
            bytes.push((buffer >>> (bits - 8)) & 0xff)
            bits -= 8
        }
    }
    return Buffer.from(bytes)
}

// RFC 6238: SHA-1, 30 second steps, 6 digits.
function totp(secret: string, at = Date.now()): string {
    const counter = Buffer.alloc(8)
    counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
    const digest = createHmac('sha1', decodeBase32(secret)).update(counter).digest()
    const offset = digest[digest.length - 1]! & 0x0f
    const binary = digest.readUInt32BE(offset) & 0x7fffffff
    return String(binary % 1_000_000).padStart(6, '0')
}

async function signIn(page: Page, email: string, password: string) {
    await page.goto('/login')
    await page.getByLabel(en.auth_email, { exact: true }).fill(email)
    await page.getByLabel(en.auth_password, { exact: true }).fill(password)
    await page.getByRole('button', { name: en.auth_sign_in_button, exact: true }).click()
    await expect(
        page.getByRole('heading', { name: en.two_factor_challenge_title, exact: true })
    ).toBeVisible()
}

test('turns on two-factor, then signs in with a code and with a backup code', async ({
    page,
    browser,
}) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    const email = `two-factor-${randomUUID()}@example.test`
    const password = 'two-factor-password'
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: { name: 'Two factor', email, password },
            })
        ).status()
    ).toBe(200)

    await page.goto('/dashboard/preferences/account')
    const section = page.locator('section[aria-labelledby="account-security"]')
    await section.getByRole('button', { name: en.two_factor_turn_on, exact: true }).click()
    const dialog = page.locator('[role="dialog"]:not([data-slot="toast"])')
    await dialog.getByLabel(en.account_current_password, { exact: true }).fill(password)
    await dialog.getByRole('button', { name: en.common_continue, exact: true }).click()

    await expect(dialog.getByRole('img', { name: en.two_factor_qr_alt })).toBeVisible()
    const secret = (await dialog.getByTestId('two-factor-setup-key').textContent())!.replace(
        /\s+/gu,
        ''
    )
    expect(secret).toMatch(/^[A-Z2-7]+=*$/u)
    await dialog.getByLabel(en.two_factor_code_label, { exact: true }).fill(totp(secret))
    await dialog.getByRole('button', { name: en.two_factor_confirm_enable, exact: true }).click()

    const codes = dialog.getByRole('list', { name: en.two_factor_backup_codes_title })
    await expect(codes.getByRole('listitem')).toHaveCount(10)
    const backupCode = (await codes.getByRole('listitem').first().textContent())!.trim()
    await dialog.getByRole('button', { name: en.common_done, exact: true }).click()
    await expect(
        section.getByRole('button', { name: en.two_factor_turn_off, exact: true })
    ).toBeVisible()

    // A wrong code is refused, the right one opens Studio.
    const appContext = await browser.newContext()
    const appPage = await appContext.newPage()
    await appPage.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await signIn(appPage, email, password)
    const code = appPage.getByLabel(en.two_factor_code_label, { exact: true })
    await code.fill(totp(secret) === '000000' ? '111111' : '000000')
    await appPage.getByRole('button', { name: en.two_factor_challenge_submit, exact: true }).click()
    await expect(appPage.getByRole('alert')).toContainText(en.two_factor_error_code)
    await code.fill(totp(secret))
    await appPage.getByRole('button', { name: en.two_factor_challenge_submit, exact: true }).click()
    await expect(appPage).toHaveURL(/\/dashboard/u)
    await appContext.close()

    // A backup code works once.
    const backupContext = await browser.newContext()
    const backupPage = await backupContext.newPage()
    await backupPage.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await signIn(backupPage, email, password)
    await backupPage
        .getByRole('button', { name: en.two_factor_use_backup_code, exact: true })
        .click()
    await backupPage.getByLabel(en.two_factor_backup_code_label, { exact: true }).fill(backupCode)
    await backupPage
        .getByRole('button', { name: en.two_factor_challenge_submit, exact: true })
        .click()
    await expect(backupPage).toHaveURL(/\/dashboard/u)
    await backupContext.close()

    const reuseContext = await browser.newContext()
    const reusePage = await reuseContext.newPage()
    await reusePage.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await signIn(reusePage, email, password)
    await reusePage
        .getByRole('button', { name: en.two_factor_use_backup_code, exact: true })
        .click()
    await reusePage.getByLabel(en.two_factor_backup_code_label, { exact: true }).fill(backupCode)
    await reusePage
        .getByRole('button', { name: en.two_factor_challenge_submit, exact: true })
        .click()
    await expect(reusePage.getByRole('alert')).toContainText(en.two_factor_error_backup_code)
    await reuseContext.close()
})

// Folded from access-219-password-reset-offline.spec.ts.

test('explains when email password recovery is not configured', async ({ page }) => {
    await page.goto('/forgot-password')
    await page.getByLabel('Email', { exact: true }).fill('operator@postdot.local')
    await page.getByRole('button', { name: 'Send reset link', exact: true }).click()

    await expect(page.getByRole('alert')).toHaveText(
        'Password recovery is unavailable because email delivery is not configured.'
    )
})

// Folded from single-sign-on.spec.ts.
// AUTH-702 (SPEC-015): an administrator configures the identity provider in Studio, and a person
// with an account signs in through it at once, without restarting Postdot.
test('configures single sign-on in Studio and signs in through the provider', async ({
    page,
    browser,
    baseURL,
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

        await page.goto('/dashboard/settings/security')
        const section = page.locator('section[aria-labelledby="sso-title"]')
        await section.getByRole('switch', { name: en.sso_enabled }).click()
        await expect(section.getByLabel(en.sso_callback_url, { exact: true })).toContainText(
            /\/api\/auth\/callback\/postdot-oidc$/u
        )
        await section.getByLabel(en.sso_issuer, { exact: true }).fill(provider.issuer)
        await section.getByLabel(en.sso_client_id, { exact: true }).fill(provider.clientId)
        await section.getByLabel(en.sso_client_secret, { exact: true }).fill(provider.clientSecret)
        await section.getByLabel(en.sso_label, { exact: true }).fill('Test provider')
        const actions = page.locator('[data-unsaved-changes-bar]')
        await expect(actions).toHaveCount(1)
        await expect(
            actions.getByRole('button', { name: en.common_save, exact: true })
        ).toBeInViewport()
        await actions.getByRole('button', { name: en.common_save, exact: true }).click()
        await expect(actions).toHaveCount(0)
        await expect(section.getByRole('status')).toHaveText(en.sso_saved_enabled)

        const visitor = await browser.newContext()
        try {
            const signIn = await visitor.newPage()
            await signIn.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
            await signIn.goto('/login')
            await signIn
                .getByRole('button', {
                    name: renderCatalogMessage(en.sso_sign_in_with, 'en', {
                        provider: 'Test provider',
                    }),
                    exact: true,
                })
                .click()
            await expect(signIn).toHaveURL(url => url.pathname.startsWith('/dashboard'))
            expect(new URL(signIn.url()).origin).toBe(new URL(baseURL!).origin)

            // The phone app asks for the same provider: its browser goes there and back alone.
            await visitor.clearCookies()
            const app = phoneApp(new URL(baseURL!).origin)
            await signIn.goto(`/app-sign-in?challenge=${app.challenge}&with=sso`)
            await expect(signIn.getByText(email)).toBeVisible()
            expect(await app.finish(await letAppIn(signIn))).toEqual({ status: 200, email })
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
