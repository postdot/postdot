import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { accounts } from './composer-account-fixture'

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
        await enabled.click()
        const section = page.getByRole('region', { name: en.error_reporting_title })
        const save = section.getByRole('button', { name: en.common_save, exact: true })
        const saved = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === settingsPath &&
                response.request().method() === 'PUT'
        )
        await save.click()
        expect((await saved).ok()).toBe(true)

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
