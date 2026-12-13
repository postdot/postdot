import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'
import { createAuthenticatedProject } from './support/session'

// Connecting a provider account to a new channel from the web workflow, for each provider whose
// connection Postdot brokers itself, including the recovery path when a connection is lost.

test('connects and recovers an X channel from the web workflow', async ({ page }) => {
    test.setTimeout(90_000)

    const suffix = randomUUID().slice(0, 8)
    const apiPort = process.env.POSTDOT_E2E_API_PORT
    if (apiPort === undefined) throw new Error('The isolated E2E API port is not configured')
    const apiOrigin = `http://127.0.0.1:${apiPort}`
    const callbackUri = `${apiOrigin}/api/oauth/x/callback`
    const xApplication = {
        id: `e2e-x-application-${suffix}`,
        providerId: 'x',
        name: `E2E X application ${suffix}`,
        clientId: 'e2e-x-client',
        clientMetadataUrl: null,
        handleResolver: null,
        oauthMode: null,
        state: 'active',
        isDefault: true,
        createdByUserId: `e2e-admin-${suffix}`,
        hasClientSecret: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
    }

    await page.route('**/api/access', async route => {
        if (route.request().method() !== 'GET') {
            await route.continue()
            return
        }

        const now = Date.now()
        await fulfillEditedJson(route, body => ({
            ...(body as object),
            instance: {
                id: 'default',
                state: 'claimed',
                bootstrapBlocked: false,
                claimedByUserId: `e2e-admin-${suffix}`,
                claimedAt: now,
                createdAt: now,
                updatedAt: now,
            },
            membership: {
                id: `e2e-membership-${suffix}`,
                userId: `e2e-admin-${suffix}`,
                email: `e2e-x-${suffix}@postdot.local`,
                name: `E2E X ${suffix}`,
                role: 'admin',
                state: 'enabled',
                createdAt: now,
                updatedAt: now,
            },
            isAdmin: true,
        }))
    })

    await page.route('**/api/settings/provider-applications', async route => {
        if (route.request().method() !== 'GET') {
            await route.continue()
            return
        }

        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ applications: [xApplication], xCallbackUri: callbackUri }),
        })
    })

    const projectId = await createAccountAndProject(page, suffix)
    await page.goto('/dashboard/settings/provider-applications')
    await expect(page.getByRole('heading', { name: 'Platforms', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(page.getByLabel('OAuth 2.0 redirect URI', { exact: true })).toHaveValue(
        callbackUri
    )
    await expect(page.getByText(/Authorization Code with PKCE/)).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()

    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: 'Add channel', exact: true }).click()
    await page.getByLabel('Channel name', { exact: true }).fill(`E2E X channel ${suffix}`)
    await page.getByRole('radio', { name: 'X', exact: true }).click()

    const channelResponse = page.waitForResponse(
        response =>
            response.url().endsWith(`/api/projects/${projectId}/channels`) &&
            response.request().method() === 'POST'
    )
    await page.getByRole('button', { name: 'Create channel', exact: true }).click()
    const channelResult = (await (await channelResponse).json()) as {
        channel: { id: string }
    }
    const channelId = channelResult.channel.id
    const channelsUrl = `${page.url().split('?')[0]}`

    let connectionState: 'active' | 'revoked' | null = null
    await page.route(`**/api/projects/${projectId}/publishers`, async route => {
        if (route.request().method() !== 'GET') {
            await route.continue()
            return
        }

        const now = Date.now()
        const connection = {
            id: `e2e-x-connection-${suffix}`,
            projectId,
            publisherId: `e2e-x-publisher-${suffix}`,
            channelId,
            kind: 'x',
            credentialId: `e2e-x-credential-${suffix}`,
            endpointUrl: null,
            authentication: null,
            destination: { type: 'account', id: 'e2e-x-user', name: 'E2E X user' },
            providerId: 'x',
            externalAccountId: 'e2e-x-user',
            externalAccountName: 'E2E X user',
            scopes: ['tweet.read', 'users.read', 'tweet.write', 'offline.access'],
            state: connectionState,
            connectedByActorId: `e2e-actor-${suffix}`,
            createdAt: now,
            updatedAt: now,
        }

        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                connections: connectionState === null ? [] : [connection],
                oauthReadiness: {
                    linkedin: 'not_configured',
                    bluesky: 'not_configured',
                    x: 'ready',
                },
            }),
        })
    })

    await page.route(`${apiOrigin}/api/oauth/x/callback**`, async route => {
        const callback = new URL(route.request().url())
        const result = callback.searchParams.has('error') ? 'authorization_denied' : 'connected'
        if (result === 'connected') connectionState = 'active'
        const destination = new URL(channelsUrl)
        destination.searchParams.set('publisher', result)
        destination.searchParams.set('publisher_channel', channelId)
        await route.fulfill({ status: 302, headers: { location: destination.toString() } })
    })

    await page.route('https://x.com/i/oauth2/authorize**', async route => {
        const state = new URL(route.request().url()).searchParams.get('state')
        if (state === null) throw new Error('The mocked X authorization request has no state')
        const callback = (parameters: string) => {
            const destination = new URL(callbackUri)
            for (const [key, value] of new URLSearchParams(parameters)) {
                destination.searchParams.set(key, value)
            }
            destination.searchParams.set('state', state)
            return destination.toString()
        }
        const destinations = {
            approve: callback('code=e2e-authorization-code'),
            deny: callback('error=access_denied'),
            cancel: channelsUrl,
        }
        await route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: `<!doctype html><html><body>
                <button id="approve">Approve</button>
                <button id="deny">Deny</button>
                <button id="cancel">Cancel</button>
                <script>
                    const destinations = ${JSON.stringify(destinations)};
                    for (const action of Object.keys(destinations)) {
                        document.getElementById(action).addEventListener('click', () => {
                            window.location.href = destinations[action];
                        });
                    }
                </script>
            </body></html>`,
        })
    })

    const connection = page.locator(`#publisher-connection-${channelId}`)
    const connectButton = () => connection.getByRole('button', { name: 'Connect X', exact: true })
    await expect(connectButton()).toBeVisible()

    await connectButton().click()
    await expect(connection.getByRole('alert')).toContainText(
        'The provider is temporarily unavailable.'
    )

    let connectAttempt = 0
    await page.route(
        `**/api/projects/${projectId}/channels/${channelId}/publisher/x/connect`,
        async route => {
            if (route.request().method() !== 'POST') {
                await route.continue()
                return
            }

            const state = `e2e-x-state-${connectAttempt}`
            connectAttempt += 1
            const authorizationUrl = new URL('https://x.com/i/oauth2/authorize')
            authorizationUrl.searchParams.set('state', state)
            authorizationUrl.searchParams.set('client_id', 'e2e-x-client')
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    provider: 'x',
                    scopes: ['tweet.read', 'users.read', 'tweet.write', 'offline.access'],
                    authorizationUrl: authorizationUrl.toString(),
                }),
            })
        }
    )

    await connectButton().click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/channels$`))

    await connectButton().click()
    await page.waitForURL('https://x.com/i/oauth2/authorize**', { waitUntil: 'load' })
    await Promise.all([
        page.waitForURL(url => url.searchParams.get('publisher') === 'authorization_denied', {
            waitUntil: 'load',
        }),
        page.getByRole('button', { name: 'Deny', exact: true }).click(),
    ])
    await expect(page.getByRole('alert')).toContainText('Authorization declined')

    await connectButton().click()
    await page.waitForURL('https://x.com/i/oauth2/authorize**', { waitUntil: 'load' })
    await Promise.all([
        page.waitForURL(url => url.searchParams.get('publisher') === 'connected', {
            waitUntil: 'load',
        }),
        page.getByRole('button', { name: 'Approve', exact: true }).click(),
    ])
    await expect(page.getByRole('alert')).toContainText('Publisher connected')
    await expect(connection).toContainText('Connected')

    connectionState = 'revoked'
    await page.reload()
    await expect(connection).toContainText('Access revoked')
    const reconnectButton = connection.getByRole('button', { name: 'Reconnect X', exact: true })
    await expect(reconnectButton).toBeVisible()
    await reconnectButton.click()
    await page.waitForURL('https://x.com/i/oauth2/authorize**', { waitUntil: 'load' })
    await Promise.all([
        page.waitForURL(url => url.searchParams.get('publisher') === 'connected', {
            waitUntil: 'load',
        }),
        page.getByRole('button', { name: 'Approve', exact: true }).click(),
    ])
    await expect(page.getByRole('alert')).toContainText('Publisher connected')
    await expect(connection).toContainText('Connected')
})

async function createAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E X project ${suffix}`,
    })
    return projectId
}

// Folded from channel-instagram-connection.spec.ts.

test('creates a native Instagram channel and connects a professional account directly', async ({
    page,
}, testInfo) => {
    const suffix = randomUUID().slice(0, 8)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Instagram operator',
                    email: `instagram-connect-${suffix}@postdot.local`,
                    password: 'instagram-fixture-password',
                },
            })
        ).ok()
    ).toBe(true)
    const projectResponse = await page.request.post('/api/projects', {
        data: { name: `Instagram ${suffix}` },
    })
    expect(projectResponse.status()).toBe(201)
    const { project } = await projectResponse.json()
    const configured = await page.request.post('/api/settings/provider-applications', {
        data: {
            providerId: 'instagram',
            name: 'Instagram test application',
            clientId: '123456',
            clientSecret: 'synthetic-instagram-secret',
        },
    })
    expect(configured.status()).toBe(201)
    const { application } = await configured.json()
    let channelId = ''
    let connected = false
    let failStart = true
    await page.route(`**/api/projects/${project.id}/publishers`, async route => {
        await fulfillEditedJson(route, body => ({
            ...body,
            oauthReadiness: { ...body.oauthReadiness, instagram: 'ready' },
            connections: connected
                ? [
                      {
                          id: 'instagram-synthetic-connection',
                          projectId: project.id,
                          channelId,
                          providerId: 'instagram',
                          kind: 'instagram',
                          credentialId: 'instagram-synthetic-credential',
                          connectedByActorId: 'operator',
                          externalAccountId: '5678',
                          externalAccountName: 'studio_test',
                          destination: { type: 'account', id: '5678', name: 'studio_test' },
                          state: 'active',
                          createdAt: Date.now(),
                          updatedAt: Date.now(),
                      },
                  ]
                : [],
        }))
    })
    await page.goto(`/dashboard/projects/${project.id}/channels`)
    await page.getByRole('button', { name: en.channel_add, exact: true }).click()
    await page.getByLabel('Channel name', { exact: true }).fill('Instagram images')
    await page.getByRole('radio', { name: /Instagram/ }).click()
    const saved = page.waitForResponse(
        response =>
            response.url().endsWith(`/api/projects/${project.id}/channels`) &&
            response.request().method() === 'POST'
    )
    await page.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    const created = await saved
    expect(created.status()).toBe(201)
    channelId = (await created.json()).channel.id
    const channelUrl = new URL(`/dashboard/projects/${project.id}/channels`, page.url()).toString()
    await page.route(
        `**/api/projects/${project.id}/channels/${channelId}/publisher/instagram/connect`,
        async route => {
            expect(route.request().postDataJSON()).toEqual({
                providerApplicationId: application.id,
            })
            if (failStart) {
                failStart = false
                await route.fulfill({
                    status: 503,
                    json: {
                        error: { code: 'provider_unavailable', message: 'Provider unavailable' },
                    },
                })
                return
            }
            await route.fulfill({
                json: { url: 'https://www.instagram.com/oauth/authorize?state=synthetic-ui-state' },
            })
        }
    )
    await page.route('https://www.instagram.com/oauth/authorize**', async route => {
        const callback = new URL(
            '/api/oauth/instagram/callback?state=synthetic-ui-state&code=synthetic-ui-code',
            channelUrl
        )
        await route.fulfill({
            contentType: 'text/html',
            body: `<!doctype html><html><body><a href="${callback}">Approve professional account</a></body></html>`,
        })
    })
    await page.route('**/api/oauth/instagram/callback**', async route => {
        connected = true
        const destination = new URL(channelUrl)
        destination.searchParams.set('publisher', 'connected')
        destination.searchParams.set('publisher_channel', channelId)
        await route.fulfill({ status: 303, headers: { location: destination.toString() } })
    })
    const row = page.locator(`#publisher-connection-${channelId}`)
    const connect = row.getByRole('button', { name: 'Connect Instagram', exact: true })
    await expect(connect).toBeVisible()
    await connect.click()
    await expect(row.getByRole('alert')).toContainText(/unavailable/)
    await connect.click()
    await page.getByRole('link', { name: 'Approve professional account', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Publisher connected')
    await expect(row).toContainText('studio_test')
    await expect(row).toContainText('Connected')
    await expect(row.getByRole('button', { name: 'Connect Instagram', exact: true })).toHaveCount(0)
    await captureEvidenceScreenshot(page, testInfo, 'instagram-channel-desktop.png', {
        fullPage: true,
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(row).toContainText('studio_test')
    expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
    await captureEvidenceScreenshot(page, testInfo, 'instagram-channel-mobile.png', {
        fullPage: true,
    })
})
