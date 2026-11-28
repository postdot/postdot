import { createHmac, randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }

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
