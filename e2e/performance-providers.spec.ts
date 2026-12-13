import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

// What each platform lets Postdot read, and what it says when metrics are gated behind an
// application setting or a missing permission.
import en from '../apps/web/messages/en.json' with { type: 'json' }

test('shows Mastodon account overview and calm reconnect guidance for Meta channels without insights permission', async ({
    page,
}) => {
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Wave 1 operator',
            email: `wave1-perf-${randomUUID()}@postdot.local`,
            password: 'wave1-fixture-password',
        },
    })
    expect(signup.status()).toBe(200)
    const createdProject = await page.request.post('/api/projects', {
        data: { name: 'Wave 1 analytics', timeZone: 'UTC' },
    })
    expect(createdProject.status()).toBe(201)
    const { project } = await createdProject.json()

    const mastodonChannelRes = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Mastodon Main', profile: 'mastodon' },
    })
    expect(mastodonChannelRes.status()).toBe(201)
    const mastodonChannel = (await mastodonChannelRes.json()).channel

    const facebookChannelRes = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Facebook Page', profile: 'facebook' },
    })
    expect(facebookChannelRes.status()).toBe(201)
    const facebookChannel = (await facebookChannelRes.json()).channel

    const instagramChannelRes = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Instagram Brand', profile: 'instagram' },
    })
    expect(instagramChannelRes.status()).toBe(201)
    const instagramChannel = (await instagramChannelRes.json()).channel

    // Stub publisher connections: Facebook lacks read_insights, Instagram has instagram_manage_insights.
    await page.route(`**/api/projects/${project.id}/publishers`, async route => {
        await route.fulfill({
            json: {
                connections: [
                    {
                        id: 'conn-mastodon',
                        projectId: project.id,
                        channelId: mastodonChannel.id,
                        kind: 'mastodon',
                        providerId: 'mastodon',
                        credentialId: 'cred-mastodon',
                        state: 'active',
                        scopes: ['read:accounts', 'write:statuses'],
                        externalAccountId: '42',
                        externalAccountName: 'postdot',
                        endpointUrl: 'https://social.example',
                        destination: null,
                        createdAt: 1_800_000_000_000,
                        updatedAt: 1_800_000_000_000,
                    },
                    {
                        id: 'conn-fb',
                        projectId: project.id,
                        channelId: facebookChannel.id,
                        kind: 'facebook',
                        providerId: 'facebook',
                        credentialId: 'cred-fb',
                        state: 'active',
                        scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
                        externalAccountId: '123456',
                        externalAccountName: 'Facebook Page',
                        endpointUrl: null,
                        destination: { type: 'channel', id: '123456', name: 'Facebook Page' },
                        createdAt: 1_800_000_000_000,
                        updatedAt: 1_800_000_000_000,
                    },
                    {
                        id: 'conn-ig',
                        projectId: project.id,
                        channelId: instagramChannel.id,
                        kind: 'instagram',
                        providerId: 'instagram',
                        credentialId: 'cred-ig',
                        state: 'active',
                        scopes: [
                            'instagram_basic',
                            'instagram_content_publish',
                            'instagram_manage_insights',
                        ],
                        externalAccountId: '17841400001',
                        externalAccountName: 'instagram_brand',
                        endpointUrl: null,
                        destination: {
                            type: 'account',
                            id: '17841400001',
                            name: 'instagram_brand',
                        },
                        createdAt: 1_800_000_000_000,
                        updatedAt: 1_800_000_000_000,
                    },
                ],
            },
        })
    })

    await page.route(`**/api/projects/${project.id}/analytics/provider/mastodon?*`, async route => {
        await route.fulfill({
            json: {
                contractVersion: 1,
                projectId: project.id,
                provider: 'mastodon',
                limit: 30,
                hasMore: false,
                observations: [
                    {
                        id: 'obs-mastodon-followers',
                        projectId: project.id,
                        provider: 'mastodon',
                        subjectType: 'account',
                        providerSubjectId: '42',
                        providerSubjectLabel: 'postdot',
                        providerContentRevisionId: null,
                        postdotEntityType: 'channel',
                        postdotEntityId: mastodonChannel.id,
                        metricName: 'followers_count',
                        value: 312,
                        unit: 'count',
                        aggregation: 'cumulative_snapshot',
                        reportingPeriodStart: null,
                        reportingPeriodEnd: null,
                        observedAt: null,
                        fetchedAt: 1_800_000_000_000,
                        availability: 'measured',
                        freshness: 'unknown',
                        provenance: 'mastodon.api.account.counts',
                    },
                ],
            },
        })
    })

    await page.route(`**/api/projects/${project.id}/analytics/provider/facebook?*`, async route => {
        await route.fulfill({
            json: {
                contractVersion: 1,
                projectId: project.id,
                provider: 'facebook',
                limit: 30,
                hasMore: false,
                observations: [],
            },
        })
    })

    await page.route(
        `**/api/projects/${project.id}/analytics/provider/instagram?*`,
        async route => {
            await route.fulfill({
                json: {
                    contractVersion: 1,
                    projectId: project.id,
                    provider: 'instagram',
                    limit: 30,
                    hasMore: false,
                    observations: [
                        {
                            id: 'obs-ig-views',
                            projectId: project.id,
                            provider: 'instagram',
                            subjectType: 'account',
                            providerSubjectId: '17841400001',
                            providerSubjectLabel: 'instagram_brand',
                            providerContentRevisionId: null,
                            postdotEntityType: 'channel',
                            postdotEntityId: instagramChannel.id,
                            metricName: 'views',
                            value: 1950,
                            unit: 'count',
                            aggregation: 'daily_snapshot',
                            reportingPeriodStart: null,
                            reportingPeriodEnd: null,
                            observedAt: null,
                            fetchedAt: 1_800_000_000_000,
                            availability: 'measured',
                            freshness: 'unknown',
                            provenance: 'instagram.graph.v26.0.account.insights',
                        },
                    ],
                },
            })
        }
    )

    await page.goto(`/dashboard/projects/${project.id}/performance`)

    await expect(page.getByRole('heading', { name: 'Account overview' })).toBeVisible()

    const mastodonRow = page.locator(`[data-performance-account="${mastodonChannel.id}"]`)
    await expect(mastodonRow).toContainText('Mastodon Main')
    await expect(mastodonRow).toContainText('312')

    const facebookRow = page.locator(`[data-performance-account="${facebookChannel.id}"]`)
    await expect(facebookRow).toContainText('Facebook Page')
    await expect(facebookRow).toContainText('Reconnect this channel to see insights.')
    await expect(facebookRow.getByRole('link', { name: 'Reconnect' })).toBeVisible()
    await expect(facebookRow.getByRole('alert')).toHaveCount(0)

    const instagramRow = page.locator(`[data-performance-account="${instagramChannel.id}"]`)
    await expect(instagramRow).toContainText('Instagram Brand')
    await expect(instagramRow).toContainText('1,950')
})

test('explains the X and LinkedIn application settings that gate account metrics', async ({
    page,
}) => {
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Wave 2 operator',
            email: `wave2-perf-${randomUUID()}@postdot.local`,
            password: 'wave2-fixture-password',
        },
    })
    expect(signup.status()).toBe(200)
    const createdProject = await page.request.post('/api/projects', {
        data: { name: 'Wave 2 analytics', timeZone: 'UTC' },
    })
    expect(createdProject.status()).toBe(201)
    const { project } = await createdProject.json()
    const channels: Record<'x' | 'linkedin', { id: string }> = {
        x: (
            await (
                await page.request.post(`/api/projects/${project.id}/channels`, {
                    data: { name: 'X Main', profile: 'x' },
                })
            ).json()
        ).channel,
        linkedin: (
            await (
                await page.request.post(`/api/projects/${project.id}/channels`, {
                    data: { name: 'LinkedIn Page', profile: 'linkedin' },
                })
            ).json()
        ).channel,
    }

    await page.route(`**/api/projects/${project.id}/publishers`, route =>
        route.fulfill({
            json: {
                connections: (['x', 'linkedin'] as const).map(provider => ({
                    id: `conn-${provider}`,
                    projectId: project.id,
                    channelId: channels[provider].id,
                    kind: provider,
                    providerId: provider,
                    credentialId: `cred-${provider}`,
                    state: 'active',
                    scopes: provider === 'x' ? ['tweet.read', 'users.read'] : ['openid'],
                    externalAccountId: '42',
                    externalAccountName: `${provider} account`,
                    endpointUrl: null,
                    destination:
                        provider === 'linkedin'
                            ? { type: 'organization', id: '17', name: 'LinkedIn Page' }
                            : null,
                    createdAt: 1_800_000_000_000,
                    updatedAt: 1_800_000_000_000,
                })),
            },
        })
    )
    for (const provider of ['x', 'linkedin'] as const) {
        await page.route(`**/api/projects/${project.id}/analytics/provider/${provider}?*`, route =>
            route.fulfill({
                json: {
                    contractVersion: 1,
                    projectId: project.id,
                    provider,
                    limit: 30,
                    hasMore: false,
                    observations: [
                        {
                            id: `obs-${provider}`,
                            projectId: project.id,
                            provider,
                            subjectType: 'account',
                            providerSubjectId: '42',
                            providerSubjectLabel: null,
                            providerContentRevisionId: null,
                            postdotEntityType: 'channel',
                            postdotEntityId: channels[provider].id,
                            metricName: provider === 'x' ? 'followers_count' : 'followersCount',
                            value: null,
                            unit: 'count',
                            aggregation: 'daily_snapshot',
                            reportingPeriodStart: null,
                            reportingPeriodEnd: null,
                            observedAt: null,
                            fetchedAt: 1_800_000_000_000,
                            availability: 'disabled',
                            freshness: 'unknown',
                            provenance: `${provider}_api`,
                        },
                    ],
                },
            })
        )
    }

    await page.goto(`/dashboard/projects/${project.id}/performance`)
    await expect(page.getByRole('heading', { name: en.performance_accounts_title })).toBeVisible()
    await expect(page.locator(`[data-performance-account="${channels.x.id}"]`)).toContainText(
        en.performance_x_metered_reads_required
    )
    await expect(
        page.locator(`[data-performance-account="${channels.linkedin.id}"]`)
    ).toContainText(en.performance_linkedin_approval_required)
})
