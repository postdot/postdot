import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { signUpFreshAccount } from './support/session'

async function capture(page: Page, state: string) {
    const directory = process.env.POSTDOT_TELEMETRY_SCREENSHOT_DIR
    if (directory === undefined) return
    mkdirSync(directory, { recursive: true })
    await page.screenshot({ path: join(directory, `notice-${state}.png`), animations: 'disabled' })
}

async function telemetrySettings(page: Page) {
    const response = await page.request.get('/api/settings/usage-telemetry')
    expect(response.status()).toBe(200)
    return (await response.json()) as {
        noticeDismissedAt: number | null
        noticeShownAt: number | null
    }
}

test('an administrator sees the one-time usage notice once and a dismissal holds for the installation', async ({
    page,
}) => {
    test.setTimeout(150_000)

    const account = await signUpFreshAccount(page, { name: 'Telemetry notice admin' })
    expect(account.email).toContain('@')

    await page.setViewportSize({ width: 1440, height: 960 })
    await page.goto('/dashboard')
    const pill = page.getByRole('button', { name: en.usage_telemetry_title, exact: true })
    await expect(pill).toBeVisible()
    await capture(page, 'pill')

    // The first showing is recorded before anything can send (SPEC-024).
    await expect.poll(async () => (await telemetrySettings(page)).noticeShownAt).not.toBeNull()
    expect((await telemetrySettings(page)).noticeDismissedAt).toBeNull()

    await pill.hover()
    await expect(page.getByText(en.usage_telemetry_notice_body, { exact: true })).toBeVisible()
    await capture(page, 'popover')
    await page.getByRole('button', { name: en.usage_telemetry_notice_dismiss, exact: true }).click()
    await expect(pill).toHaveCount(0)
    await expect.poll(async () => (await telemetrySettings(page)).noticeDismissedAt).not.toBeNull()

    // The dismissal is stored once for the whole installation: this admin
    // reloading, and the same admin in a fresh browser context, never see it again.
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(pill).toHaveCount(0)

    const browser = page.context().browser()
    const freshContext = await browser!.newContext({ baseURL: new URL(page.url()).origin })
    try {
        const freshPage = await freshContext.newPage()
        await freshContext.addCookies(await page.context().cookies())
        await freshPage.goto('/dashboard')
        await expect(freshPage.getByRole('heading', { level: 1 })).toBeVisible()
        await expect(
            freshPage.getByRole('button', { name: en.usage_telemetry_title, exact: true })
        ).toHaveCount(0)
    } finally {
        await freshContext.close()
    }
})
