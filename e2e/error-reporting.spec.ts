import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { accounts } from './composer-account-fixture'
import { signUpFreshAccount } from './support/session'

test('reports only to the configured tracker and keeps an unsaved draft on a chunk failure', async ({
    page,
}) => {
    const data = await accounts(page, 'default')
    const settingsPath = '/api/settings/error-reporting'
    const tracker = new URL('/42', 'https://tracker.example.invalid')
    tracker.username = 'public-test-key'
    const received = Promise.withResolvers<string>()
    const autosave = Promise.withResolvers<void>()

    await page.route(
        url => url.origin === tracker.origin,
        async route => {
            received.resolve(route.request().postData() ?? '')
            await route.fulfill({
                status: 200,
                headers: { 'Access-Control-Allow-Origin': '*' },
            })
        }
    )
    try {
        const path = '/dashboard/settings/general?projectId=none'
        await page.goto(path)
        const enabled = page.getByRole('switch', { name: en.error_reporting_enable })
        await expect(enabled).not.toBeChecked()
        await page.getByLabel(en.error_reporting_dsn).fill(tracker.href)
        // The DSN text saves through the bar first; only then does the
        // switch enable, and toggling it applies at once.
        const isSettingsPut = (response: { url(): string; request(): { method(): string } }) =>
            new URL(response.url()).pathname === settingsPath &&
            response.request().method() === 'PUT'
        const savedDsn = page.waitForResponse(isSettingsPut)
        await page
            .locator('[data-unsaved-changes-bar]')
            .getByRole('button', { name: en.common_save, exact: true })
            .click()
        expect((await savedDsn).ok()).toBe(true)
        await expect(enabled).toBeEnabled()
        const savedOn = page.waitForResponse(isSettingsPut)
        await enabled.click()
        expect((await savedOn).ok()).toBe(true)
        await expect(enabled).toBeChecked()

        await page.goto(data.url)
        const editor = page.getByRole('textbox', { name: en.publication_new_source_content })
        await expect(editor).toHaveAttribute('contenteditable', 'true')
        await page.route(
            url => url.pathname === data.endpoint,
            async route => {
                if (route.request().method() === 'PUT') {
                    await autosave.promise
                    await route.abort()
                } else {
                    await route.continue()
                }
            }
        )
        await editor.fill('Private draft text')
        const dialog = page.waitForEvent('dialog')
        const dispatch = page.evaluate(() => {
            const error = new Error('Private draft text')
            const event = new Event('vite:preloadError', { cancelable: true })
            Object.assign(event, { payload: error })
            window.dispatchEvent(event)
        })
        const confirmation = await dialog
        expect(confirmation.type()).toBe('confirm')
        await confirmation.dismiss()
        await dispatch
        await expect(editor).toHaveText('Private draft text')
        await expect(page).toHaveURL(data.url)

        // Use the real runtime listener once it has loaded, with an application bundle frame.
        let reported = false
        void received.promise.then(() => {
            reported = true
        })
        await expect
            .poll(async () => {
                await page.evaluate(() => {
                    const script = Array.from(document.scripts).find(
                        item => item.type === 'module'
                    )!
                    const error = new Error('Private draft text')
                    error.stack = `Error: Private draft text\n    at draft (${script.src}:1:2)`
                    window.dispatchEvent(new ErrorEvent('error', { error }))
                })
                return reported
            })
            .toBe(true)
        const envelope = await received.promise
        expect(envelope).toContain('"type":"event"')
        expect(envelope).not.toContain('Private draft text')
        expect(envelope).not.toContain(page.url())
    } finally {
        autosave.resolve()
        await page.request.put(settingsPath, { data: { enabled: false, dsn: null } })
        await data.close()
    }
})

// From a clean state (no saved DSN), the switch stays disabled with its
// reason shown, instead of saving an enabled state the API rejects.
test('switch stays disabled until a DSN is saved, from a clean state', async ({ page }) => {
    test.setTimeout(120_000)
    const settingsPath = '/api/settings/error-reporting'
    const tracker = new URL('/99', 'https://tracker.example.invalid')
    tracker.username = 'public-clean-key'

    await signUpFreshAccount(page, { name: 'Error reporting clean admin' })
    try {
        const reset = await page.request.put(settingsPath, {
            data: { enabled: false, dsn: null },
        })
        expect(reset.ok()).toBe(true)
        await page.goto('/dashboard/settings/general?projectId=none')
        const enabled = page.getByRole('switch', { name: en.error_reporting_enable })
        await expect(enabled).toBeVisible()
        await expect(enabled).toBeDisabled()
        await expect(page.getByText(en.error_reporting_invalid, { exact: true })).toBeVisible()

        await page.getByLabel(en.error_reporting_dsn).fill(tracker.href)
        const savedDsn = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === settingsPath &&
                response.request().method() === 'PUT'
        )
        await page
            .locator('[data-unsaved-changes-bar]')
            .getByRole('button', { name: en.common_save, exact: true })
            .click()
        expect((await savedDsn).ok()).toBe(true)
        await expect(enabled).toBeEnabled()
        const savedOn = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === settingsPath &&
                response.request().method() === 'PUT'
        )
        await enabled.click()
        expect((await savedOn).ok()).toBe(true)
        await expect(enabled).toBeChecked()
    } finally {
        await page.request.put(settingsPath, { data: { enabled: false, dsn: null } })
    }
})
