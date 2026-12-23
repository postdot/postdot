import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { switchTheme } from './locale'
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'
import { createAuthenticatedProject } from './support/session'

// Connecting a provider account to a new channel from the web workflow, for each provider
// whose connection Postdot brokers itself, and what a lost or revoked connection offers: the
// recovery path from the channel, from an automatic publication detail and from a custom
// channel readiness check, without changing what will be published.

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

// Folded from publisher-connection-recovery.spec.ts.
test('makes a revoked publisher connection actionable', async ({ page }) => {
    test.setTimeout(45_000)

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createPublisherAccountAndProject(page, suffix)
    const channelName = `E2E recovery channel ${suffix}`

    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    const addChannelButton = page.getByRole('button', { name: 'Add channel', exact: true })
    await expect(addChannelButton).toBeEnabled()
    await addChannelButton.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByLabel('Channel name').fill(channelName)
    await page.getByRole('radio', { name: 'DEV.to', exact: true }).click()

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
    await expect(page.getByRole('paragraph').filter({ hasText: channelName }).first()).toBeVisible()

    const now = Date.now()
    const revokedConnection = {
        authentication: null,
        channelId,
        connectedByActorId: 'e2e-recovery-actor',
        createdAt: now - 60_000,
        credentialId: `e2e-recovery-credential-${suffix}`,
        destination: {
            id: 'e2e-devto-account',
            name: 'E2E DEV.to account',
            type: 'account',
        },
        endpointUrl: null,
        externalAccountId: 'e2e-devto-account',
        externalAccountName: 'E2E DEV.to account',
        id: `e2e-recovery-connection-${suffix}`,
        kind: 'devto',
        projectId,
        providerId: 'devto',
        publisherId: `e2e-recovery-publisher-${suffix}`,
        scopes: [],
        state: 'revoked',
        updatedAt: now,
    }

    await page.route(
        url => url.pathname === `/api/projects/${projectId}/publishers`,
        async route => {
            if (route.request().method() !== 'GET') {
                await route.continue()
                return
            }

            await fulfillEditedJson(route, data => ({
                ...data,
                connections: [revokedConnection],
            }))
        }
    )

    try {
        await page.reload()
        const connection = page.locator(`#publisher-connection-${channelId}`)
        await expect(page.locator('#channels').getByText(channelName, { exact: true })).toHaveCount(
            1
        )
        await expect(connection).toContainText('Access revoked')
        await expect(connection).toContainText('Reconnect to resume automatic publishing.')
        const accessibility = await new AxeBuilder({ page }).analyze()
        expect(accessibility.violations).toEqual([])
        await connection.getByRole('button', { name: `Manage ${channelName}` }).click()
        await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
        await page.keyboard.press('Escape')

        await connection.getByRole('button', { name: 'Reconnect DEV.to', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        await expect(
            dialog.getByRole('heading', { name: `Reconnect ${channelName}`, exact: true })
        ).toBeVisible()
        await expect(dialog.getByLabel('DEV.to API key', { exact: true })).toBeVisible()
        await expect(
            dialog.getByRole('button', { name: 'Reconnect DEV.to', exact: true })
        ).toBeVisible()
    } finally {
        await page.unrouteAll({ behavior: 'wait' })
    }
})

test('targets connection repair from automatic publication detail without changing content or execution', async ({
    page,
}, info) => {
    test.setTimeout(90_000)
    const suffix = randomUUID().slice(0, 8)
    const projectId = await createPublisherAccountAndProject(page, suffix)
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Article destination', profile: 'devto' },
    })
    expect(channelResponse.ok()).toBe(true)
    const { channel } = await channelResponse.json()
    const postResponse = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: {
                headline: 'Connection readiness article',
                body: { format: 'plain_text', text: 'A saved article to review.' },
                media: [],
            },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        },
    })
    expect(postResponse.ok()).toBe(true)
    const { publications } = await postResponse.json()
    const publicationId = publications[0].id
    const detailUrl = `/dashboard/projects/${projectId}/publications/${publicationId}`
    const editorUrl = `/api/projects/${projectId}/publications/${publicationId}/editor`
    const before = await (await page.request.get(editorUrl)).json()
    // Persisted manual data provides real content; browser-only fixtures model readiness.
    // No automatic job or external provider call is created by this review.
    let state: 'missing' | 'revoked' | 'reconnect_required' | 'active' = 'missing'
    let deliveryMode = 'automatic'
    let publicationState = 'draft'
    let viewer = false
    const mutations: string[] = []
    page.on('request', request => {
        if (request.url().includes(`/api/projects/${projectId}/`) && request.method() !== 'GET')
            mutations.push(request.url())
    })
    await page.route(
        url => url.pathname === editorUrl,
        async route => {
            await fulfillEditedJson(route, data => {
                data.editor.publication.deliveryMode = deliveryMode
                data.editor.publication.state = publicationState
                data.editor.publication.errorMessage =
                    publicationState === 'failed'
                        ? 'The destination rejected the previous attempt.'
                        : null
            })
        }
    )
    await page.route(
        url => url.pathname === `/api/projects/${projectId}/membership`,
        async route => {
            await fulfillEditedJson(route, data => {
                if (viewer) data.membership.role = 'viewer'
            })
        }
    )
    await page.route(
        url => url.pathname === `/api/projects/${projectId}/publishers`,
        async route => {
            if (route.request().method() !== 'GET') {
                await route.continue()
                return
            }

            const now = Date.now()
            const connection = {
                authentication: null,
                channelId: channel.id,
                connectedByActorId: 'readiness-fixture',
                createdAt: now,
                credentialId: 'readiness-credential',
                destination: { id: 'sample-account', name: 'Sample account', type: 'account' },
                endpointUrl: null,
                externalAccountId: 'sample-account',
                externalAccountName: 'Sample account',
                id: 'readiness-connection',
                kind: 'devto',
                projectId,
                providerId: 'devto',
                publisherId: 'readiness-publisher',
                scopes: [],
                state,
                updatedAt: now,
            }
            await fulfillEditedJson(route, data => ({
                ...data,
                connections: state === 'missing' ? [] : [connection],
            }))
        }
    )
    try {
        const lifecycle = page.locator('[data-publication-lifecycle]')
        const repair = page.locator('[data-publication-connection-repair]')
        for (const connectionState of ['missing', 'revoked', 'reconnect_required'] as const) {
            state = connectionState
            publicationState = connectionState === 'missing' ? 'draft' : 'failed'
            await page.goto(detailUrl)
            await expect(lifecycle.locator('[data-publication-connection-issue]')).toContainText(
                connectionState === 'missing'
                    ? 'requires a connection'
                    : connectionState === 'revoked'
                      ? 'Access revoked'
                      : 'requires reconnection'
            )
            await expect(repair).toHaveText(
                connectionState === 'missing' ? 'Connect channel' : 'Reconnect channel'
            )
            await expect(repair).toHaveAttribute(
                'href',
                `/dashboard/projects/${projectId}/channels#publisher-connection-${channel.id}`
            )
            for (const theme of ['dark', 'light'] as const) {
                if (
                    !(await page.locator('html').getAttribute('class'))?.split(' ').includes(theme)
                ) {
                    await switchTheme(page, theme)
                }
                for (const width of [1280, 820, 390]) {
                    await page.setViewportSize({ width, height: 900 })
                    await lifecycle.scrollIntoViewIfNeeded()
                    expect(
                        await page.evaluate(
                            () => document.documentElement.scrollWidth <= window.innerWidth + 1
                        )
                    ).toBe(true)
                    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
                    await captureEvidenceScreenshot(
                        page,
                        info,
                        `connection-${connectionState}-${theme}-${width}.png`,
                        { fullPage: true }
                    )
                }
            }
            await repair.click()
            await expect(page).toHaveURL(new RegExp(`channels#publisher-connection-${channel.id}$`))
            const row = page.locator(`#publisher-connection-${channel.id}`)
            await expect(row).toBeInViewport()
            await row
                .getByRole('button', {
                    name: connectionState === 'missing' ? 'Connect DEV.to' : 'Reconnect DEV.to',
                    exact: true,
                })
                .click()
            await expect(
                page.getByRole('dialog').getByLabel('DEV.to API key', { exact: true })
            ).toBeVisible()
            await page.keyboard.press('Escape')
        }
        state = 'active'
        await page.goto(detailUrl)
        await expect(repair).toHaveCount(0)
        state = 'revoked'
        deliveryMode = 'manual'
        await page.reload()
        await expect(repair).toHaveCount(0)
        deliveryMode = 'automatic'
        publicationState = 'published'
        await page.reload()
        await expect(repair).toHaveCount(0)
        publicationState = 'failed'
        viewer = true
        await page.reload()
        await expect(repair).toHaveText('Channels')
        await repair.click()
        await expect(page.locator(`#publisher-connection-${channel.id}`)).toBeInViewport()
        await expect(
            page.getByRole('button', { name: 'Reconnect DEV.to', exact: true })
        ).toHaveCount(0)
        expect(mutations).toEqual([])
        const after = await (await page.request.get(editorUrl)).json()
        expect(after.editor.post.sourceContent).toEqual(before.editor.post.sourceContent)
        expect(after.editor.draft).toEqual(before.editor.draft)
        expect(after.editor.publication).toEqual(before.editor.publication)
        expect(after.editor.selectedTarget).toEqual(before.editor.selectedTarget)
    } finally {
        await page.unrouteAll({ behavior: 'wait' })
    }
})

test('uses active execution for custom channel readiness and connection actions', async ({
    page,
}, info) => {
    const projectId = await createPublisherAccountAndProject(page, randomUUID().slice(0, 8))
    const path = `/api/projects/${projectId}/channels`
    const ids: Record<string, string> = {}
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: 'Add channel', exact: true }).click()
    const creation = page.getByRole('dialog')
    await creation.getByRole('radio', { name: 'Custom', exact: true }).click()
    await creation.getByLabel('Channel name').fill('custom-manual')
    await creation.getByRole('button', { name: 'Content rules', exact: true }).click()
    const created = page.waitForResponse(
        response => response.url().endsWith(path) && response.request().method() === 'POST'
    )
    await creation.getByRole('button', { name: 'Create channel', exact: true }).click()
    const manualResponse = await created
    expect(manualResponse.status()).toBe(201)
    ids['custom-manual'] = (await manualResponse.json()).channel.id
    await expect(creation).toHaveCount(0)
    await expect(
        page
            .locator(`#publisher-connection-${ids['custom-manual']}`)
            .getByText('Published by hand', { exact: true })
    ).toBeVisible()
    const manualDefinition = await page.request.get(`${path}/${ids['custom-manual']}/profile`)
    expect(manualDefinition.status()).toBe(200)
    const manualProfile = (await manualDefinition.json()).active.profile
    expect(manualProfile.execution).toEqual({ kind: 'manual' })
    const webhookProfile = {
        ...manualProfile,
        id: 'custom-webhook',
        execution: {
            kind: 'declarative_http',
            contractId: 'custom-webhook',
            revision: 'v1',
            mode: 'postdot_webhook',
        },
    }
    const webhookResponse = await page.request.post(path, {
        data: { name: 'custom-webhook', profile: webhookProfile },
    })
    expect(webhookResponse.status()).toBe(201)
    ids['custom-webhook'] = (await webhookResponse.json()).channel.id
    // The identity is deliberately unrelated to the provider contract.
    for (const [name, contractId] of [
        ['custom-native', 'devto'],
        ['custom-future', 'future-provider'],
    ]) {
        const result = await page.request.post(path, {
            data: {
                name,
                profile: {
                    ...manualProfile,
                    id: name,
                    execution: { kind: 'built_in', contractId, revision: 'v1' },
                },
            },
        })
        expect(result.status()).toBe(201)
        ids[name!] = (await result.json()).channel.id
    }
    const listed = await page.request.get(path)
    expect(listed.status()).toBe(200)
    const channels = (await listed.json()).channels
    expect(
        channels.find((channel: { id: string }) => channel.id === ids['custom-manual']).execution
    ).toEqual({ kind: 'manual' })
    expect(
        channels.find((channel: { id: string }) => channel.id === ids['custom-webhook']).execution
    ).toEqual({ kind: 'declarative_http' })
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    const manual = page.locator(`#publisher-connection-${ids['custom-manual']}`)
    const webhook = page.locator(`#publisher-connection-${ids['custom-webhook']}`)
    const native = page.locator(`#publisher-connection-${ids['custom-native']}`)
    const future = page.locator(`#publisher-connection-${ids['custom-future']}`)
    await expect(manual.getByText('Published by hand', { exact: true })).toBeVisible()
    await expect(manual.getByRole('button', { name: /Connect|Reconnect/ })).toHaveCount(0)
    await expect(manual).not.toContainText('Not connected')
    await expect(manual).not.toContainText('declarative HTTP')
    await expect(webhook.getByRole('button', { name: 'Connect HTTP', exact: true })).toBeVisible()
    await expect(native.getByRole('button', { name: 'Connect DEV.to', exact: true })).toBeVisible()
    await expect(native.getByRole('button', { name: 'Connect HTTP', exact: true })).toHaveCount(0)
    await expect(future).toContainText(en.publisher_unsupported_contract)
    await expect(future.getByRole('button', { name: /Connect|Reconnect/ })).toHaveCount(0)
    for (const width of [1280, 820, 390]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        )
        await captureEvidenceScreenshot(manual, info, `custom-manual-${width}.png`)
    }
    await webhook.getByRole('button', { name: 'Connect HTTP', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await native.getByRole('button', { name: 'Connect DEV.to', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    // Rename and archive mutation responses do not contain execution metadata.
    // Their local cache updates must retain the list's active-version summary.
    await manual.getByRole('button', { name: 'Manage custom-manual', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
    const rename = page.getByRole('dialog', { name: 'Rename channel', exact: true })
    await rename.getByRole('textbox', { name: en.channel_name, exact: true }).fill('Renamed manual')
    await rename.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(manual).toContainText('Renamed manual')
    await expect(manual.getByText('Published by hand', { exact: true })).toBeVisible()
    await manual.getByRole('button', { name: 'Manage Renamed manual', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Archive', exact: true }).click()
    await page
        .getByRole('dialog', { name: 'Archive channel', exact: true })
        .getByRole('button', { name: 'Archive channel', exact: true })
        .click()
    await expect(manual.getByText('Archived', { exact: true })).toBeVisible()
    await expect(manual.getByRole('button', { name: /Connect|Reconnect/ })).toHaveCount(0)
    await manual.getByRole('button', { name: 'Manage Renamed manual', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Restore', exact: true }).click()
    await page
        .getByRole('dialog', { name: 'Restore channel', exact: true })
        .getByRole('button', { name: 'Restore channel', exact: true })
        .click()
    await expect(manual.getByText('Published by hand', { exact: true })).toBeVisible()

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    const content = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    await content.fill('Preserve this composition while checking delivery choices.')
    await page
        .locator(`[data-channel-selected-button][data-channel-id="${ids['custom-manual']}"]`)
        .click()
    const settings = page.locator('[data-composer-settings] details').first()
    if (!(await settings.evaluate(element => (element as HTMLDetailsElement).open))) {
        await settings.locator('summary').first().click()
    }
    await expect(
        settings.getByText(en.publication_new_automatic_connection_required, { exact: true })
    ).toHaveCount(0)
    const defaults = page.locator('#publication-default-delivery')
    // P7: nothing here can be delivered automatically, so the composer states "Publish by hand"
    // instead of offering a menu whose only choice is the same word.
    await expect(defaults).toHaveText(new RegExp(en.publication_new_manual_publication, 'i'))
    await defaults.click()
    await expect(page.getByRole('listbox')).toHaveCount(0)
    const destinationSettings = page.locator('[data-publication-active-channel-settings]')
    // One channel has nothing to override; a second one makes each channel's settings its own.
    await expect(destinationSettings).toHaveCount(0)
    await page
        .locator(`[data-channel-available][data-channel-id="${ids['custom-webhook']}"]`)
        .click()
    await page
        .locator(`[data-channel-selected-button][data-channel-id="${ids['custom-manual']}"]`)
        .click()
    if (!(await destinationSettings.evaluate(element => (element as HTMLDetailsElement).open))) {
        await destinationSettings.locator('summary').click()
    }
    await expect(destinationSettings.getByText(en.channel_manual, { exact: true })).toBeVisible()
    await destinationSettings
        .getByRole('button', { name: en.publication_new_customize_delivery, exact: true })
        .click()
    const delivery = destinationSettings.locator('[id^="publication-target-"][id$="-delivery"]')
    await expect(delivery).toHaveText(new RegExp(en.publication_new_manual_publication, 'i'))
    await delivery.click()
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await page
        .locator(`[data-channel-selected-button][data-channel-id="${ids['custom-webhook']}"]`)
        .click()
    await expect(
        settings.getByText(en.publication_new_automatic_connection_required, { exact: true })
    ).toBeVisible()
    await destinationSettings
        .getByRole('button', { name: en.publication_new_customize_delivery, exact: true })
        .click()
    await delivery.click()
    await expect(
        page.getByRole('option', { name: en.publication_new_automatic_publication, exact: true })
    ).toBeVisible()
    await page
        .getByRole('option', { name: en.publication_new_automatic_publication, exact: true })
        .click()
    // Mixed defaults cannot make the manual destination automatic: the shared mode stays a
    // stated value while one selected destination can only be published by hand.
    await expect(defaults).toHaveText(new RegExp(en.publication_new_manual_publication, 'i'))
    await defaults.click()
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await page.getByRole('button', { name: 'All channels', exact: true }).click()
    await expect(content).toHaveText('Preserve this composition while checking delivery choices.')
})

async function createPublisherAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E recovery project ${suffix}`,
        navigateToOverview: true,
    })
    return projectId
}
