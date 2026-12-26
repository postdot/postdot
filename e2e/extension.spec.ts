// cspell:ignore keyout
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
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

/**
 * `networkPort` is the local server that stands in for the networks. Every other host is cut off:
 * the first request of a tab opened by the extension escapes the interception of Playwright.
 */
async function launch(
    networkPort?: number
): Promise<{ context: BrowserContext; extensionId: string }> {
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
            '--ignore-certificate-errors',
            `--host-resolver-rules=${[
                ...(networkPort === undefined
                    ? []
                    : ['x.com', 'app.daily.dev'].map(
                          host => `MAP ${host} 127.0.0.1:${networkPort}`
                      )),
                'MAP * ~NOTFOUND',
                'EXCLUDE 127.0.0.1',
                'EXCLUDE localhost',
            ].join(', ')}`,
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

/** Pairs the panel with the server: the address, then one approval in Studio. */
async function pair(panel: Page, projectName: string) {
    await panel.getByLabel(en.pair_address).fill(server)
    const approvalOpens = panel.context().waitForEvent('page')
    await panel.getByRole('button', { name: en.pair_button }).click()
    const approval = await approvalOpens
    await approval.getByRole('checkbox', { name: projectName }).click()
    return approval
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
        const approval = await pair(panel, projectName)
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
            'publication:record',
        ])
        await panel.getByRole('button', { name: en.menu }).click()
        await panel.getByRole('menuitem', { name: en.disconnect }).click()
        await expect(panel.getByLabel(en.pair_address)).toHaveValue(server)
        expect(await grants()).toEqual([])
    } finally {
        await context.close()
    }
})

/**
 * Stands in for the two networks: nothing is ever sent to the real ones. Like them, each fills its
 * composer from the address, takes a pasted picture and gives the post an address of its own.
 */
async function serveNetworks() {
    const composer = (fields: string, published: string) => `<!doctype html><title>Composer</title>
        <form>${fields}<output></output><button>Post</button></form>
        <script>
            const given = new URLSearchParams(location.search)
            for (const field of document.querySelectorAll('textarea'))
                field.value = given.get(field.name) ?? ''
            document.addEventListener('paste', event => {
                document.querySelector('output').textContent =
                    [...event.clipboardData.files].map(file => file.type).join()
            })
            document.querySelector('form').onsubmit = event => {
                event.preventDefault()
                history.pushState(null, '', '${published}')
                document.title = 'Published'
            }
        </script>`
    const x = composer(
        '<textarea name="text" aria-label="Post text"></textarea>',
        '/ada/status/1234567890'
    )
    const daily = composer(
        `<textarea name="title" aria-label="Title"></textarea>
         <textarea name="body" aria-label="Body"></textarea>`,
        '/posts/bread-at-home-a1b2'
    )
    const directory = mkdtempSync(join(tmpdir(), 'postdot-networks-'))
    const [key, cert] = [join(directory, 'key.pem'), join(directory, 'cert.pem')]
    execFileSync(
        'openssl',
        [
            'req',
            '-x509',
            '-newkey',
            'rsa:2048',
            '-nodes',
            '-days',
            '1',
            '-subj',
            '/CN=networks',
        ].concat('-keyout', key, '-out', cert),
        { stdio: 'ignore' }
    )
    const networks = createServer(
        { key: readFileSync(key), cert: readFileSync(cert) },
        (request, response) => {
            response.setHeader('content-type', 'text/html')
            response.end(request.headers.host === 'x.com' ? x : daily)
        }
    )
    await new Promise<void>(ready => networks.listen(0, '127.0.0.1', ready))
    return networks
}

test('opens the composer of a network filled, and records what the person published', async ({
    browserName: _browserName,
}, testInfo) => {
    test.setTimeout(60_000)
    const networks = await serveNetworks()
    const { context, extensionId } = await launch((networks.address() as AddressInfo).port)
    try {
        const studio = await context.newPage()
        const { projectId, projectName } = await createAuthenticatedProject(studio, {
            freshAccount: true,
        })
        const project = `/api/projects/${projectId}`
        const create = async (path: string, data: object) => {
            const response = await studio.request.post(`${project}/${path}`, { data })
            expect(response.ok(), await response.text()).toBe(true)
            return response.json()
        }
        const { asset, upload } = await create('media/uploads', {
            originalFilename: 'loaf.png',
            expectedSize: picture.length,
            contentType: 'image/png',
        })
        const stored = `${project}/media/uploads/${upload.intentId}`
        await studio.request.put(stored, {
            headers: { 'content-type': 'image/png' },
            data: picture,
        })
        await studio.request.post(`${stored}/finalize`)
        const x = await create('channels', { name: 'Bakery on X', profile: 'x' })
        const daily = await create('channels', { name: 'daily.dev' })
        const text = 'Bread & salt, 100% flour #baking'
        for (const [channelId, media] of [
            [x.channel.id, [{ assetId: asset.id, accessibilityText: 'A loaf' }]],
            [daily.channel.id, []],
        ])
            await create('posts', {
                title: 'Bread at home',
                sourceContent: { body: { text, format: 'plain_text' }, media },
                publications: [{ channelId, deliveryMode: 'manual', publishNow: true }],
            })

        const panel = await context.newPage()
        await panel.setViewportSize({ width: 380, height: 760 })
        await panel.goto(`chrome-extension://${extensionId}/panel.html`)
        const approval = await pair(panel, projectName)
        await approval.getByRole('button', { name: 'Allow connection' }).click()

        await panel.getByRole('button', { name: en.due_count.replace('$1', '2') }).click()
        await expect(panel.getByRole('button', { name: 'Bakery on X' })).toBeVisible()
        await expect(panel.locator('li svg').first()).toBeVisible()
        await captureEvidenceScreenshot(panel, testInfo, 'extension-due.png')
        await panel.getByRole('button', { name: 'Bakery on X' }).click()
        await expect(panel.getByText(text)).toBeVisible()
        // X has no title: the name of the post in Postdot stays out.
        await expect(panel.getByText('Bread at home')).toBeHidden()

        const opens = context.waitForEvent('page')
        await panel.getByRole('button', { name: en.handoff_open.replace('$1', 'X') }).click()
        const xTab = await opens
        await expect(xTab.getByLabel('Post text')).toHaveValue(text)
        await xTab.getByLabel('Post text').focus()
        await xTab.keyboard.press('ControlOrMeta+V')
        await expect(xTab.locator('output')).toHaveText('image/png')
        await captureEvidenceScreenshot(panel, testInfo, 'extension-handoff.png')
        expect((await new AxeBuilder({ page: panel }).analyze()).violations).toEqual([])

        // The composer is not the post, and the icon says so.
        await pressIcon(xTab, extensionId)
        await expect(panel.getByRole('alert')).toHaveText(en.handoff_elsewhere)
        await xTab.getByRole('button', { name: 'Post' }).click()
        // The panel was closed meanwhile: it comes back to the same post.
        await panel.reload()
        await pressIcon(xTab, extensionId)
        const address = panel.getByLabel(en.handoff_address)
        await expect(address).toHaveValue('https://x.com/ada/status/1234567890')
        await panel.getByRole('button', { name: en.handoff_done }).click()
        await expect(panel.getByText(en.handoff_recorded)).toBeVisible()

        await panel.getByRole('button', { name: en.new_post }).click()
        await panel.getByRole('button', { name: en.due_count.replace('$1', '1') }).click()
        await panel.getByRole('button', { name: 'daily.dev' }).click()
        const dailyOpens = context.waitForEvent('page')
        await panel
            .getByRole('button', { name: en.handoff_open.replace('$1', 'daily.dev') })
            .click()
        const dailyTab = await dailyOpens
        await expect(dailyTab.getByLabel('Title')).toHaveValue('Bread at home')
        await expect(dailyTab.getByLabel('Body')).toHaveValue(text)
        // Without an address, it is still recorded.
        await panel.getByRole('button', { name: en.handoff_done }).click()
        await expect(panel.getByText(en.handoff_recorded)).toBeVisible()

        const listed = await studio.request.get(`${project}/publications`)
        const { publications } = (await listed.json()) as {
            publications: { channelName: string; state: string; externalUrl: string | null }[]
        }
        const results = publications.map(({ channelName, state, externalUrl }) => ({
            channelName,
            state,
            externalUrl,
        }))
        expect(results).toHaveLength(2)
        expect(results).toContainEqual({
            channelName: 'Bakery on X',
            state: 'published',
            externalUrl: 'https://x.com/ada/status/1234567890',
        })
        expect(results).toContainEqual({
            channelName: 'daily.dev',
            state: 'published',
            externalUrl: null,
        })

        // Nothing waits any more: the icon brings pages in again.
        const reading = await context.newPage()
        await reading.goto(article)
        await pressIcon(reading, extensionId)
        await expect(panel.getByRole('textbox', { name: en.post_text })).toHaveValue(
            `Bread at home\n\n${article}`
        )
    } finally {
        await context.close()
        networks.close()
    }
})
