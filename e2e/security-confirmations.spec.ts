import { createHmac, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type Locator, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { startFakeOidcProvider } from '../packages/auth/src/testing'
import { renderCatalogMessage } from './support/catalog'

const DIALOG_SELECTOR = '[role="alertdialog"], [role="dialog"]:not([data-slot="toast"])'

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

function totp(secret: string, at = Date.now()): string {
    const counter = Buffer.alloc(8)
    counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
    const digest = createHmac('sha1', decodeBase32(secret)).update(counter).digest()
    const offset = digest[digest.length - 1]! & 0x0f
    const binary = digest.readUInt32BE(offset) & 0x7fffffff
    return String(binary % 1_000_000).padStart(6, '0')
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

async function completeTwoFactorSetup(
    dialog: Locator,
    password: string,
    copy: typeof en,
    doneLabel: string
) {
    await dialog.getByLabel(copy.account_current_password, { exact: true }).fill(password)
    await dialog.getByRole('button', { name: copy.common_continue, exact: true }).click()
    await expect(dialog.getByRole('img', { name: copy.two_factor_qr_alt })).toBeVisible()
    const secret = (await dialog.getByTestId('two-factor-setup-key').textContent())!.replace(
        /\s+/gu,
        ''
    )
    expect(secret).toMatch(/^[A-Z2-7]+=*$/u)
    await dialog.getByLabel(copy.two_factor_code_label, { exact: true }).fill(totp(secret))
    await dialog.getByRole('button', { name: copy.two_factor_confirm_enable, exact: true }).click()
    const codes = dialog.getByRole('list', { name: copy.two_factor_backup_codes_title })
    await expect(codes.getByRole('listitem')).toHaveCount(10)
    await dialog.getByRole('button', { name: doneLabel, exact: true }).click()
}

async function signUpAdmin(page: Page, prefix: string) {
    const email = `${prefix}-${randomUUID()}@example.test`
    const password = `${prefix}-password-123`
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: { name: 'Security admin', email, password },
            })
        ).status()
    ).toBe(200)
    const keyResponse = await page.request.post('/api/api-keys', {
        data: { name: `Reset key ${randomUUID().slice(0, 6)}`, actionAccess: null },
    })
    expect(keyResponse.status()).toBe(201)
    const { token: adminApiKey } = (await keyResponse.json()) as { token: string }
    return { email, password, adminApiKey }
}

test('requiring two-factor confirms first, lets the admin enrol first, and never traps on cancel', async ({
    page,
}) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    const { password, adminApiKey } = await signUpAdmin(page, 'require-2fa')
    const authHeaders = { authorization: `Bearer ${adminApiKey}` }

    try {
        await page.goto('/dashboard/settings/security')
        const section = page.locator('section[aria-labelledby="instance-security"]')
        const toggle = section.getByRole('switch', {
            name: en.security_policy_require_two_factor,
            exact: true,
        })
        await expect(toggle).not.toBeChecked()

        // Clicking the switch opens a confirmation dialog and saves nothing until confirmed.
        await toggle.click()
        const dialog = page.locator(DIALOG_SELECTOR)
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText(en.security_policy_require_confirm_admin_not_enrolled)
        await expect(dialog).toContainText(en.security_policy_require_confirm_undo)
        await expect(page.locator('#security-require-two-factor')).not.toBeChecked()
        await maybeScreenshot(page, 'require-2fa-unenrolled-en.png')

        const beforeConfirm = await page.request.get('/api/settings/security', {
            headers: authHeaders,
        })
        expect(beforeConfirm.status()).toBe(200)
        expect(await beforeConfirm.json()).toEqual({ requireTwoFactor: false })

        // Cancelling keeps the policy off.
        await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
        await expect(dialog).toHaveCount(0)
        await expect(toggle).not.toBeChecked()
        const afterCancel = await page.request.get('/api/settings/security', {
            headers: authHeaders,
        })
        expect(await afterCancel.json()).toEqual({ requireTwoFactor: false })

        // Starting "Set up yours first" and cancelling mid-flow still leaves the policy off.
        await toggle.click()
        await expect(dialog).toBeVisible()
        await dialog
            .getByRole('button', { name: en.security_policy_setup_first, exact: true })
            .click()
        await expect(dialog).toContainText(en.security_policy_setup_first_title)
        await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
        await expect(dialog).toContainText(en.security_policy_require_confirm_title)
        await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
        await expect(dialog).toHaveCount(0)
        const afterMidFlowCancel = await page.request.get('/api/settings/security', {
            headers: authHeaders,
        })
        expect(await afterMidFlowCancel.json()).toEqual({ requireTwoFactor: false })

        // Completing setup first enrols the admin and enables the policy cleanly.
        await toggle.click()
        await expect(dialog).toBeVisible()
        await dialog
            .getByRole('button', { name: en.security_policy_setup_first, exact: true })
            .click()
        await completeTwoFactorSetup(dialog, password, en, en.security_policy_setup_done_require)

        await expect(dialog).toHaveCount(0)
        await expect(toggle).toBeChecked()
        await expect(page).toHaveURL(/\/dashboard\/settings/u)
        const afterConfirm = await page.request.get('/api/settings/security', {
            headers: authHeaders,
        })
        expect(await afterConfirm.json()).toEqual({ requireTwoFactor: true })

        // Turning off is the way back, and re-enabling as an enrolled admin skips the warning.
        await toggle.click()
        await expect(toggle).not.toBeChecked()
        await toggle.click()
        await expect(dialog).toBeVisible()
        await expect(dialog).not.toContainText(
            en.security_policy_require_confirm_admin_not_enrolled
        )
        await expect(
            dialog.getByRole('button', {
                name: en.security_policy_require_confirm_submit,
                exact: true,
            })
        ).toBeVisible()
        await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
        await expect(dialog).toHaveCount(0)
    } finally {
        await page.request.put('/api/settings/security', {
            headers: authHeaders,
            data: { requireTwoFactor: false },
        })
    }
})

test('requiring two-factor immediately without enrolment leads to enforced setup with sign out', async ({
    page,
}) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    const { adminApiKey } = await signUpAdmin(page, 'require-now-2fa')
    const authHeaders = { authorization: `Bearer ${adminApiKey}` }

    try {
        await page.goto('/dashboard/settings/security')
        const section = page.locator('section[aria-labelledby="instance-security"]')
        await section
            .getByRole('switch', { name: en.security_policy_require_two_factor, exact: true })
            .click()
        const dialog = page.locator(DIALOG_SELECTOR)
        await expect(dialog).toBeVisible()
        await dialog
            .getByRole('button', { name: en.security_policy_require_now, exact: true })
            .click()
        await expect(page).toHaveURL(/\/two-factor-setup$/u)
        await expect(
            page.getByRole('button', { name: en.two_factor_required_sign_out, exact: true })
        ).toBeVisible()
    } finally {
        await page.request.put('/api/settings/security', {
            headers: authHeaders,
            data: { requireTwoFactor: false },
        })
    }
})

test('disabling own two-factor explains what is removed and how to turn it on again', async ({
    page,
}) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    const { password } = await signUpAdmin(page, 'disable-2fa')

    await page.goto('/dashboard/preferences/account')
    const section = page.locator('section[aria-labelledby="account-security"]')
    await section.getByRole('button', { name: en.two_factor_turn_on, exact: true }).click()
    const dialog = page.locator(DIALOG_SELECTOR)
    await expect(dialog).toBeVisible()
    await completeTwoFactorSetup(dialog, password, en, en.common_done)
    await expect(dialog).toHaveCount(0)

    // Regenerate backup codes warns that previous codes stop working right away.
    await section.getByRole('button', { name: en.two_factor_new_backup_codes, exact: true }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(en.two_factor_new_codes_description)
    await maybeScreenshot(page, 'regenerate-backup-codes-en.png')
    await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
    await expect(dialog).toHaveCount(0)

    const turnOffButton = section.getByRole('button', {
        name: en.two_factor_turn_off,
        exact: true,
    })
    await expect(turnOffButton).toBeVisible()

    // Opening Turn off explains what is removed and that turning it on again needs a new code.
    await turnOffButton.click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(en.two_factor_disable_description)
    await maybeScreenshot(page, 'disable-2fa-en.png')

    // Cancelling leaves two-factor authentication enabled.
    await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(turnOffButton).toBeVisible()

    // Confirming with the current password turns two-factor authentication off.
    await turnOffButton.click()
    await expect(dialog).toBeVisible()
    await dialog.getByLabel(en.account_current_password, { exact: true }).fill(password)
    await dialog.getByRole('button', { name: en.two_factor_turn_off, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(
        section.getByRole('button', { name: en.two_factor_turn_on, exact: true })
    ).toBeVisible()
})

test('turning off single sign-on and disabling a member confirm before saving', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const provider = await startFakeOidcProvider()
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    await signUpAdmin(page, 'sso-and-member')

    try {
        // Enable SSO via API, then try turning it off in Studio.
        const enableSso = await page.request.put('/api/settings/single-sign-on', {
            data: {
                enabled: true,
                issuerUrl: provider.issuer,
                clientId: provider.clientId,
                clientSecret: provider.clientSecret,
                buttonLabel: 'Test provider',
                allowAutoCreate: false,
            },
        })
        expect(enableSso.status()).toBe(200)

        await page.goto('/dashboard/settings/security')
        const ssoSection = page.locator('section[aria-labelledby="sso-title"]')
        await ssoSection.getByRole('switch', { name: en.sso_enabled, exact: true }).click()
        const bar = page.locator('[data-unsaved-changes-bar]')
        await bar.getByRole('button', { name: en.common_save, exact: true }).click()

        const dialog = page.locator(DIALOG_SELECTOR)
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText(en.sso_disable_confirm_description)
        await maybeScreenshot(page, 'disable-sso-en.png')

        // Still enabled on the server until confirmed.
        const beforeConfirm = await page.request.get('/api/settings/single-sign-on')
        expect(((await beforeConfirm.json()) as { enabled: boolean }).enabled).toBe(true)

        await dialog
            .getByRole('button', { name: en.sso_disable_confirm_submit, exact: true })
            .click()
        await expect(dialog).toHaveCount(0)
        await expect(ssoSection.getByRole('status')).toHaveText(en.sso_saved_disabled)

        // Create a second member and verify disabling them opens a confirmation dialog.
        const memberEmail = `member-${randomUUID().slice(0, 8)}@example.test`
        const createMember = await page.request.post('/api/access/members', {
            data: {
                email: memberEmail,
                name: 'Camille Member',
                password: 'member-password-123',
                role: 'member',
            },
        })
        expect(createMember.status()).toBe(201)

        await page.goto('/dashboard/settings/access')
        await page
            .getByRole('button', {
                name: renderCatalogMessage(en.access_member_role_label, 'en', {
                    email: memberEmail,
                }),
                exact: true,
            })
            .click()
        await page.getByRole('menuitem', { name: en.access_state_disabled, exact: true }).click()
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText(memberEmail)
        await maybeScreenshot(page, 'disable-member-en.png')

        await dialog
            .getByRole('button', { name: en.access_member_disable_confirm, exact: true })
            .click()
        await expect(dialog).toHaveCount(0)
        await expect(page.getByText(en.access_member_updated, { exact: true })).toBeVisible()
    } finally {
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

test('renders confirmation dialogs in French', async ({ page }) => {
    test.setTimeout(90_000)
    const provider = await startFakeOidcProvider()
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'fr'))
    const { password } = await signUpAdmin(page, 'fr-dialogs')
    const dialog = page.locator(DIALOG_SELECTOR)

    try {
        // 1. Require 2FA dialog (fr)
        await page.goto('/dashboard/settings/security')
        await page
            .locator('section[aria-labelledby="instance-security"]')
            .getByRole('switch', { name: fr.security_policy_require_two_factor, exact: true })
            .click()
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText(fr.security_policy_require_confirm_admin_not_enrolled)
        await maybeScreenshot(page, 'require-2fa-unenrolled-fr.png')
        await dialog.getByRole('button', { name: fr.common_cancel, exact: true }).click()
        await expect(dialog).toHaveCount(0)

        // 2. Disable SSO dialog (fr)
        expect(
            (
                await page.request.put('/api/settings/single-sign-on', {
                    data: {
                        enabled: true,
                        issuerUrl: provider.issuer,
                        clientId: provider.clientId,
                        clientSecret: provider.clientSecret,
                        buttonLabel: 'Authentik',
                        allowAutoCreate: false,
                    },
                })
            ).status()
        ).toBe(200)
        await page.reload()
        await page
            .locator('section[aria-labelledby="sso-title"]')
            .getByRole('switch', { name: fr.sso_enabled, exact: true })
            .click()
        await page
            .locator('[data-unsaved-changes-bar]')
            .getByRole('button', { name: fr.common_save, exact: true })
            .click()
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText(fr.sso_disable_confirm_description)
        await maybeScreenshot(page, 'disable-sso-fr.png')
        await dialog.getByRole('button', { name: fr.common_cancel, exact: true }).click()
        await expect(dialog).toHaveCount(0)

        // 3. Disable member dialog (fr)
        const memberEmail = `fr-member-${randomUUID().slice(0, 8)}@example.test`
        expect(
            (
                await page.request.post('/api/access/members', {
                    data: {
                        email: memberEmail,
                        name: 'Camille Member',
                        password: 'member-password-123',
                        role: 'member',
                    },
                })
            ).status()
        ).toBe(201)
        await page.goto('/dashboard/settings/access')
        await page
            .getByRole('button', {
                name: renderCatalogMessage(fr.access_member_role_label, 'fr', {
                    email: memberEmail,
                }),
                exact: true,
            })
            .click()
        await page.getByRole('menuitem', { name: fr.access_state_disabled, exact: true }).click()
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText(memberEmail)
        await maybeScreenshot(page, 'disable-member-fr.png')
        await dialog.getByRole('button', { name: fr.common_cancel, exact: true }).click()
        await expect(dialog).toHaveCount(0)

        // 4. Disable 2FA & regenerate backup codes dialogs (fr)
        await page.goto('/dashboard/preferences/account')
        const accountSecurity = page.locator('section[aria-labelledby="account-security"]')
        await accountSecurity
            .getByRole('button', { name: fr.two_factor_turn_on, exact: true })
            .click()
        await expect(dialog).toBeVisible()
        await completeTwoFactorSetup(dialog, password, fr, fr.common_done)
        await expect(dialog).toHaveCount(0)

        await accountSecurity
            .getByRole('button', { name: fr.two_factor_new_backup_codes, exact: true })
            .click()
        await expect(dialog).toBeVisible()
        await maybeScreenshot(page, 'regenerate-backup-codes-fr.png')
        await dialog.getByRole('button', { name: fr.common_cancel, exact: true }).click()
        await expect(dialog).toHaveCount(0)

        await accountSecurity
            .getByRole('button', { name: fr.two_factor_turn_off, exact: true })
            .click()
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText(fr.two_factor_disable_description)
        await maybeScreenshot(page, 'disable-2fa-fr.png')
        await dialog.getByRole('button', { name: fr.common_cancel, exact: true }).click()
        await expect(dialog).toHaveCount(0)
    } finally {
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
