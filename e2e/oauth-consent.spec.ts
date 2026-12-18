// cspell:ignore Autoriser
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'

import { expect, test, type Page } from '@playwright/test'

import AxeBuilder from './support/accessibility'
import { captureEvidencePath } from './support/evidence'
import { createAuthenticatedProject } from './support/session'

const verifier = `verifier-${'a'.repeat(50)}`
const clientName = 'E2E OAuth client'

function challengeFor(value: string): string {
    return createHash('sha256').update(value, 'ascii').digest('base64url')
}

/** Registers a client and starts an authorization request, returning the consent URL path. */
async function startConsent(page: Page, scope?: string): Promise<string> {
    const registered = await page.request.post('/oauth/register', {
        data: {
            client_name: clientName,
            redirect_uris: ['http://localhost:9999/callback'],
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            token_endpoint_auth_method: 'none',
        },
    })
    expect(registered.status()).toBe(201)
    const { client_id: clientId } = (await registered.json()) as { client_id: string }
    const query = new URLSearchParams({
        client_id: clientId,
        redirect_uri: 'http://localhost:9999/callback',
        response_type: 'code',
        state: 'e2e-state',
        code_challenge: challengeFor(verifier),
        code_challenge_method: 'S256',
        scope: scope ?? 'project:read publication:manage offline_access',
    })
    const authorize = await page.request.get(`/oauth/authorize?${query}`, { maxRedirects: 0 })
    expect(authorize.status()).toBe(302)
    const location = authorize.headers()['location'] ?? ''
    const requestId = new URL(location).searchParams.get('request_id')
    if (requestId === null) throw new Error(`Authorize did not return a request id: ${location}`)
    return `/oauth/consent?request_id=${requestId}`
}

test('approves a consent request and returns a code to the client', async ({ page }) => {
    test.setTimeout(120_000)
    const project = await createAuthenticatedProject(page, {
        freshAccount: true,
        name: `E2E oauth ${randomUUID().slice(0, 8)}`,
    })

    await page.route('http://localhost:9999/**', route =>
        route.fulfill({ status: 200, body: 'client callback' })
    )
    await page.goto(await startConsent(page))
    await expect(page.getByRole('heading', { name: new RegExp(clientName) })).toBeVisible()

    const approve = page.getByRole('button', { name: 'Allow connection' })
    await expect(approve).toBeDisabled()
    await page.getByRole('checkbox', { name: project.projectName }).check()
    await expect(approve).toBeEnabled()

    await approve.click()
    await page
        .waitForURL(url => url.href.includes('code=') && url.href.includes('state=e2e-state'), {
            timeout: 15_000,
        })
        .catch(() => undefined)
    expect(page.url()).toContain('localhost:9999/callback')
    expect(page.url()).toContain('code=')
    expect(page.url()).toContain('state=e2e-state')
})

test('publishing starts off even when the client requests it, and the redirect host is shown', async ({
    page,
}) => {
    test.setTimeout(120_000)
    await createAuthenticatedProject(page, {
        freshAccount: true,
        name: `E2E oauth publish default ${randomUUID().slice(0, 8)}`,
    })

    await page.goto(
        await startConsent(
            page,
            'project:read publication:manage publication:dispatch offline_access'
        )
    )
    await expect(page.getByRole('heading', { name: new RegExp(clientName) })).toBeVisible()
    // The name a client declares never stands alone: the screen says where it comes from.
    await expect(page.getByTestId('oauth-consent-name-source')).toBeVisible()
    await expect(page.getByText(/localhost:9999/)).toBeVisible()
    const publishSwitch = page.getByRole('switch', { name: /publish/iu })
    await expect(publishSwitch).toHaveAttribute('aria-checked', 'false')
})

test('approves a device code on the device page', async ({ page }) => {
    test.setTimeout(120_000)
    const project = await createAuthenticatedProject(page, {
        freshAccount: true,
        name: `E2E oauth device ${randomUUID().slice(0, 8)}`,
    })
    const started = await page.request.post('/oauth/device/code', {
        form: { client_id: 'postdot-cli', scope: 'project:read publication:manage offline_access' },
    })
    expect(started.status()).toBe(200)
    const { user_code: userCode } = (await started.json()) as { user_code: string }

    await page.goto(`/oauth/device?user_code=${encodeURIComponent(userCode)}`)
    await expect(page.getByRole('heading', { name: /Postdot CLI/ })).toBeVisible()
    await page.getByRole('checkbox', { name: project.projectName }).check()
    await page.getByRole('button', { name: 'Allow connection' }).click()
    await expect(page.getByText('Device connected')).toBeVisible()
})

test('captures the consent screen at desktop and mobile widths in both themes and French', async ({
    page,
}) => {
    test.setTimeout(240_000)
    const project = await createAuthenticatedProject(page, {
        freshAccount: true,
        name: `E2E oauth shots ${randomUUID().slice(0, 8)}`,
    })
    const directory = process.env.POSTDOT_E2E_SCREENSHOT_DIR ?? '/tmp/postdot-oauth-screenshots'
    mkdirSync(directory, { recursive: true })
    await page.goto('/')

    const shots = [
        { name: '1440-light-en', width: 1440, height: 900, theme: 'light', locale: 'en' },
        { name: '390-light-en', width: 390, height: 844, theme: 'light', locale: 'en' },
        { name: '1440-dark-en', width: 1440, height: 900, theme: 'dark', locale: 'en' },
        { name: '390-dark-en', width: 390, height: 844, theme: 'dark', locale: 'en' },
        { name: '1440-light-fr', width: 1440, height: 900, theme: 'light', locale: 'fr' },
        { name: '390-light-fr', width: 390, height: 844, theme: 'light', locale: 'fr' },
    ] as const

    let first = true
    for (const shot of shots) {
        await page.setViewportSize({ width: shot.width, height: shot.height })
        await page.emulateMedia({ colorScheme: shot.theme })
        await page.evaluate(
            ({ theme, locale }) => {
                localStorage.setItem('postdot-theme', theme)
                localStorage.setItem('PARAGLIDE_LOCALE', locale)
            },
            { theme: shot.theme, locale: shot.locale }
        )
        await page.goto(await startConsent(page))
        await expect(page.getByRole('heading', { name: new RegExp(clientName) })).toBeVisible()
        await page.getByRole('checkbox', { name: project.projectName }).check()
        await expect(page.getByRole('button', { name: /Allow connection|Autoriser/ })).toBeEnabled()
        if (first) {
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            first = false
        }
        await captureEvidencePath(page, {
            path: `${directory}/oauth-consent-${shot.name}.png`,
            fullPage: true,
        })
    }
})
