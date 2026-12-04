import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }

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
