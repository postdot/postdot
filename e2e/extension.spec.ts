import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test'

import en from '../apps/extension/messages/en.json' with { type: 'json' }
import { AxeBuilder } from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { createAuthenticatedProject } from './support/session'

/**
 * The built extension in a real Chromium, against the real server. Only two things stand in for
 * the browser's own windows, which no test can press: the permission for the server is already in
 * the manifest, and the panel is opened in a tab.
 *
 * `bun run --cwd apps/extension build && POSTDOT_E2E_EXTENSION=true bunx playwright test e2e/extension.spec.ts`
 */

/** The two calls this test makes inside the extension, whose types the tests do not load. */
declare const chrome: {
    readonly tabs: { query(filter: { title: string }): Promise<object[]> }
    readonly contextMenus: { readonly onClicked: { dispatch(info: object, tab?: object): void } }
}

const server = `http://127.0.0.1:${process.env.POSTDOT_E2E_API_PORT}`
const article = 'https://blog.example/bread'
const picture = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
)

async function launch(): Promise<{ context: BrowserContext; extensionId: string }> {
    const extension = mkdtempSync(join(tmpdir(), 'postdot-extension-'))
    cpSync(resolve('apps/extension/dist'), extension, { recursive: true })
    const manifestPath = join(extension, 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
    writeFileSync(
        manifestPath,
        JSON.stringify({ ...manifest, host_permissions: ['http://127.0.0.1/*'] })
    )
    const executablePath = process.env.POSTDOT_E2E_CHROMIUM
    const context = await chromium.launchPersistentContext('', {
        ...(executablePath === undefined ? { channel: 'chromium' } : { executablePath }),
        baseURL: process.env.POSTDOT_E2E_ORIGIN,
        locale: 'en-US',
        args: [
            `--disable-extensions-except=${extension}`,
            `--load-extension=${extension}`,
            '--enable-unsafe-extension-debugging',
        ],
    })
    context.setDefaultTimeout(10_000)
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
    await context.route('https://blog.example/**', route =>
        route.request().url().endsWith('.png')
            ? route.fulfill({ contentType: 'image/png', body: picture })
            : route.fulfill({
                  contentType: 'text/html',
                  body: `<!doctype html><title>Bread at home - Blog</title>
                      <meta property="og:title" content="Bread at home">
                      <meta property="og:image" content="/cover.png">
                      <link rel="canonical" href="/bread">
                      <p>Flour, water, salt.</p><p>And time.</p><img src="/loaf.png">`,
              })
    )
    return { context, extensionId: new URL(worker.url()).host }
}

/** The person presses the icon of the extension: the browser itself, not a call to our code. */
async function pressIcon(page: Page, extensionId: string) {
    await page.bringToFront()
    const browser = await page.context().browser()!.newBrowserCDPSession()
    const { targetInfos } = await browser.send('Target.getTargets', { filter: [{ type: 'tab' }] })
    const { targetId } = targetInfos.find(({ url }) => url === page.url())!
    await browser.send(
        // Newer than the types of Playwright.
        'Extensions.triggerAction' as never,
        { id: extensionId, targetId } as never
    )
}

test('keeps a page, a selection and a picture as a draft, then an idea', async ({
    browserName: _browserName,
}, testInfo) => {
    test.setTimeout(60_000)
    const { context, extensionId } = await launch()
    try {
        const studio = await context.newPage()
        const { projectId, projectName } = await createAuthenticatedProject(studio, {
            freshAccount: true,
        })
        const channelResponse = await studio.request.post(`/api/projects/${projectId}/channels`, {
            data: { name: 'Bakery notes' },
        })
        expect(channelResponse.status()).toBe(201)

        const panel = await context.newPage()
        await panel.setViewportSize({ width: 380, height: 760 })
        await panel.goto(`chrome-extension://${extensionId}/panel.html`)

        // Pairing: the address, then one approval in Studio, where no password is typed.
        await expect(panel.getByRole('heading', { name: en.pair_title })).toBeVisible()
        await panel.getByLabel(en.pair_address).fill('http://postdot.example.com')
        await panel.getByRole('button', { name: en.pair_button }).click()
        await expect(panel.getByRole('alert')).toHaveText(en.pair_https)
        await captureEvidenceScreenshot(panel, testInfo, 'extension-connect.png')
        await panel.getByLabel(en.pair_address).fill(server)
        const approvalOpens = context.waitForEvent('page')
        await panel.getByRole('button', { name: en.pair_button }).click()
        const approval = await approvalOpens
        await approval.getByRole('checkbox', { name: projectName }).click()
        await captureEvidenceScreenshot(approval, testInfo, 'extension-approval.png')
        await approval.getByRole('button', { name: 'Allow connection' }).click()
        await expect(panel.getByText(projectName)).toBeVisible()

        // A page.
        const reading = await context.newPage()
        await reading.goto(`${article}?utm_source=letter`)
        await pressIcon(reading, extensionId)
        const text = panel.getByRole('textbox', { name: en.post_text })
        await expect(text).toHaveValue(`Bread at home\n\n${article}`)

        // What was written stays when a selection of the same page comes.
        await text.fill('To read tonight.')
        await reading.locator('p').first().selectText()
        await pressIcon(reading, extensionId)
        await expect(text).toHaveValue(`To read tonight.\n\nFlour, water, salt.\n\n${article}`)

        // Its picture, described, then the panel is closed and opened again.
        await panel.getByRole('button', { name: en.page_picture }).click()
        await panel.getByRole('textbox', { name: en.picture_description }).fill('A loaf')
        await panel.getByRole('checkbox', { name: 'Bakery notes' }).click()
        await panel.reload()
        await expect(text).toHaveValue(/^To read tonight\./)
        await expect(panel.getByRole('textbox', { name: en.picture_description })).toHaveValue(
            'A loaf'
        )
        await captureEvidenceScreenshot(panel, testInfo, 'extension-draft.png')
        expect((await new AxeBuilder({ page: panel }).analyze()).violations).toEqual([])

        // A picture chosen in the page's own menu. No test can press that menu: the event is sent
        // as the browser sends it, under the access the press on the icon gave.
        await context.serviceWorkers()[0]!.evaluate(async () => {
            const [tab] = await chrome.tabs.query({ title: 'Bread at home - Blog' })
            chrome.contextMenus.onClicked.dispatch(
                { menuItemId: 'picture', srcUrl: 'https://blog.example/loaf.png', frameId: 0 },
                tab
            )
        })
        await expect(panel.getByRole('textbox', { name: en.picture_description })).toHaveCount(2)
        await expect(text).toHaveValue(/^To read tonight\./)

        await panel.getByRole('button', { name: en.save_draft }).click()
        await expect(panel.getByText(en.saved_draft)).toBeVisible()
        await captureEvidenceScreenshot(panel, testInfo, 'extension-saved.png')
        const listed = await studio.request.get(`/api/projects/${projectId}/publications`)
        const { publications } = (await listed.json()) as {
            publications: { state: string; mediaCount: number }[]
        }
        expect(publications).toHaveLength(1)
        expect(publications[0]).toMatchObject({ state: 'draft', mediaCount: 2 })

        const opens = context.waitForEvent('page')
        await panel.getByRole('button', { name: en.open_in_postdot }).click()
        const opened = await opens
        await expect(opened.getByText('To read tonight.').first()).toBeVisible()

        // Without a channel, an idea.
        await panel.getByRole('button', { name: en.new_post }).click()
        await text.fill('Try rye flour')
        await panel.getByRole('checkbox', { name: 'Bakery notes' }).click()
        await panel.getByRole('button', { name: en.save_idea }).click()
        await expect(panel.getByText(en.saved_idea)).toBeVisible()
        const ideas = await studio.request.get(`/api/projects/${projectId}/ideas`)
        expect(JSON.stringify(await ideas.json())).toContain('Try rye flour')

        // Disconnecting ends it on the server too.
        const grants = async () => {
            const response = await studio.request.get('/api/oauth/grants')
            return ((await response.json()) as { grants: { capabilities: string[] }[] }).grants
        }
        expect((await grants())[0]?.capabilities.toSorted()).toEqual([
            'media:manage',
            'project:read',
            'publication:manage',
        ])
        await panel.getByRole('button', { name: en.menu }).click()
        await panel.getByRole('menuitem', { name: en.disconnect }).click()
        await expect(panel.getByLabel(en.pair_address)).toHaveValue(server)
        expect(await grants()).toEqual([])
    } finally {
        await context.close()
    }
})
