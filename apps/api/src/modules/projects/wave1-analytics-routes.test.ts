import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createManualStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import {
    createFacebookAnalyticsReader,
    FACEBOOK_GRAPH_VERSION,
    FACEBOOK_OAUTH_PERMISSIONS,
    FACEBOOK_PUBLISH_PERMISSIONS,
    facebookChannelProfile,
} from '@postdot/facebook'
import {
    createInstagramAnalyticsReader,
    INSTAGRAM_GRAPH_ORIGIN,
    INSTAGRAM_GRAPH_VERSION,
    INSTAGRAM_OAUTH_PERMISSIONS,
    INSTAGRAM_PUBLISH_PERMISSIONS,
    INSTAGRAM_UNIFIED_INSIGHTS_PERMISSION,
    instagramChannelProfile,
    instagramFacebookGraphOrigin,
} from '@postdot/instagram'
import { createMastodonAnalyticsReader, mastodonChannelProfile } from '@postdot/mastodon'
import { xChannelProfile } from '@postdot/x'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

async function createAnalyticsFixture() {
    const database = (await openTestDatabase()).database
    const origin = 'http://localhost:3000'
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'wave1-analytics-secret-with-at-least-32-chars',
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'test',
    })
    const access = createAccessStore(database)
    const manual = createManualStore(database)
    let clock = 1_800_000_000_000

    const mastodonRequests: string[] = []
    const facebookRequests: string[] = []
    const instagramRequests: string[] = []

    const app = createApp({
        database,
        auth,
        publisher,
        access,
        manualStore: { now: () => ++clock },
        mastodonAnalyticsReader: createMastodonAnalyticsReader({
            fetcher: async input => {
                mastodonRequests.push(String(input))
                return Response.json({
                    id: '42',
                    acct: 'postdot',
                    url: 'https://social.example/@postdot',
                    followers_count: 150,
                    following_count: 25,
                    statuses_count: 60,
                })
            },
        }),
        facebookAnalyticsReader: createFacebookAnalyticsReader({
            fetcher: async input => {
                const url = new URL(String(input))
                facebookRequests.push(url.toString())
                if (url.pathname.includes('123456_789012/insights')) {
                    return Response.json({
                        data: [
                            {
                                name: 'post_media_view',
                                period: 'lifetime',
                                values: [{ value: 500 }],
                            },
                            {
                                name: 'post_total_media_view_unique',
                                period: 'lifetime',
                                values: [{ value: 320 }],
                            },
                            {
                                name: 'post_reactions_by_type_total',
                                period: 'lifetime',
                                values: [{ value: { like: 18, love: 4 } }],
                            },
                            { name: 'post_clicks', period: 'lifetime', values: [{ value: 14 }] },
                        ],
                    })
                }
                return Response.json({
                    data: [
                        { name: 'page_follows', period: 'day', values: [{ value: 1024 }] },
                        { name: 'page_media_view', period: 'day', values: [{ value: 4100 }] },
                        { name: 'page_views_total', period: 'day', values: [{ value: 89 }] },
                        { name: 'page_post_engagements', period: 'day', values: [{ value: 210 }] },
                    ],
                })
            },
        }),
        instagramAnalyticsReader: createInstagramAnalyticsReader({
            fetcher: async input => {
                const url = new URL(String(input))
                instagramRequests.push(url.toString())
                if (url.pathname === `/${INSTAGRAM_GRAPH_VERSION}/1789001`) {
                    return Response.json({
                        id: '1789001',
                        media_type: 'IMAGE',
                        media_product_type: 'FEED',
                    })
                }
                if (url.pathname === `/${INSTAGRAM_GRAPH_VERSION}/1789001/insights`) {
                    return Response.json({
                        data: [
                            { name: 'views', period: 'lifetime', values: [{ value: 810 }] },
                            { name: 'reach', period: 'lifetime', values: [{ value: 640 }] },
                            { name: 'likes', period: 'lifetime', values: [{ value: 75 }] },
                            { name: 'comments', period: 'lifetime', values: [{ value: 8 }] },
                            { name: 'shares', period: 'lifetime', values: [{ value: 4 }] },
                            { name: 'saved', period: 'lifetime', values: [{ value: 12 }] },
                            {
                                name: 'total_interactions',
                                period: 'lifetime',
                                values: [{ value: 99 }],
                            },
                        ],
                    })
                }
                return Response.json({
                    data: [
                        { name: 'views', period: 'day', total_value: { value: 2400 } },
                        { name: 'reach', period: 'day', total_value: { value: 1650 } },
                        { name: 'accounts_engaged', period: 'day', total_value: { value: 180 } },
                        { name: 'total_interactions', period: 'day', total_value: { value: 230 } },
                    ],
                })
            },
        }),
    })

    async function request(path: string, cookie: string, method = 'GET', data?: unknown) {
        return app.handle(
            new Request(origin + path, {
                method,
                headers: {
                    origin,
                    cookie,
                    ...(data === undefined ? {} : { 'content-type': 'application/json' }),
                },
                ...(data === undefined ? {} : { body: JSON.stringify(data) }),
            })
        )
    }

    const signupRes = await request('/api/auth/sign-up/email', '', 'POST', {
        name: 'Owner',
        email: 'wave1-owner@postdot.local',
        password: 'wave1-analytics-password',
    })
    expect(signupRes.status).toBe(200)
    const cookie = signupRes.headers.get('set-cookie')!.split(';')[0]!
    const ownerId = ((await signupRes.json()) as { user: { id: string } }).user.id

    const projectRes = await request('/api/projects', cookie, 'POST', { name: 'Wave 1' })
    expect(projectRes.status).toBe(201)
    const projectId = ((await projectRes.json()) as { project: { id: string } }).project.id
    const actorId = (await publisher.publisherStore.getProjectActorId(projectId, ownerId))!

    return {
        database,
        manual,
        publisher,
        cookie,
        ownerId,
        actorId,
        projectId,
        request,
        mastodonRequests,
        facebookRequests,
        instagramRequests,
        nextClock: () => ++clock,
    }
}

test('collects Mastodon account analytics via verify_credentials using existing read:accounts scope', async () => {
    const f = await createAnalyticsFixture()
    try {
        const channel = (await f.manual.createChannel({
            projectId: f.projectId,
            subjectId: f.ownerId,
            name: 'Mastodon',
            profile: mastodonChannelProfile,
        }))!
        const cred = await f.publisher.credentialStore.createPublisherCredential({
            projectId: f.projectId,
            connectedByActorId: f.actorId,
            providerId: 'mastodon',
            externalAccountId: '42',
            externalAccountName: 'postdot',
            scopes: ['read:accounts', 'write:statuses'],
            accessToken: 'mastodon-token',
            expiresAt: null,
        })
        if (cred.kind !== 'created') throw new Error('Expected credential')
        const connected = await f.publisher.publisherStore.createPublisherConnection({
            projectId: f.projectId,
            channelId: channel.id,
            subjectId: f.ownerId,
            kind: 'mastodon',
            credentialId: cred.credential.id,
            endpointUrl: 'https://social.example',
        })
        expect(connected.kind).toBe('created')

        const res = await f.request(
            `/api/projects/${f.projectId}/analytics/provider/mastodon/collect`,
            f.cookie,
            'POST',
            { channelId: channel.id }
        )
        expect(res.status).toBe(200)
        const body = (await res.json()) as {
            observations: {
                subjectType: string
                postdotEntityType: string
                metricName: string
                value: number | null
                availability: string
            }[]
        }
        expect(body.observations).toHaveLength(3)
        expect(body.observations.every(o => o.subjectType === 'account')).toBe(true)
        expect(body.observations.find(o => o.metricName === 'followers_count')?.value).toBe(150)
        expect(body.observations.find(o => o.metricName === 'following_count')?.value).toBe(25)
        expect(body.observations.find(o => o.metricName === 'statuses_count')?.value).toBe(60)
        expect(f.mastodonRequests).toEqual([
            'https://social.example/api/v1/accounts/verify_credentials',
        ])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('collects Facebook Page post and account insights and degrades cleanly without read_insights', async () => {
    const f = await createAnalyticsFixture()
    try {
        const channel = (await f.manual.createChannel({
            projectId: f.projectId,
            subjectId: f.ownerId,
            name: 'Facebook Page',
            profile: facebookChannelProfile,
        }))!
        const credWithoutInsights = await f.publisher.credentialStore.createPublisherCredential({
            projectId: f.projectId,
            connectedByActorId: f.actorId,
            providerId: 'facebook',
            externalAccountId: '123456',
            externalAccountName: 'Postdot Page',
            scopes: FACEBOOK_PUBLISH_PERMISSIONS,
            accessToken: 'fb-page-token',
            expiresAt: null,
        })
        if (credWithoutInsights.kind !== 'created') throw new Error('Expected credential')
        await f.publisher.publisherStore.createPublisherConnection({
            projectId: f.projectId,
            channelId: channel.id,
            subjectId: f.ownerId,
            kind: 'facebook',
            credentialId: credWithoutInsights.credential.id,
            destination: { type: 'channel', id: '123456', name: 'Postdot Page' },
        })

        // Without read_insights: graceful not_authorized with zero outbound calls.
        const degraded = await f.request(
            `/api/projects/${f.projectId}/analytics/provider/facebook/collect`,
            f.cookie,
            'POST',
            { channelId: channel.id }
        )
        expect(degraded.status).toBe(200)
        const degradedBody = (await degraded.json()) as {
            observations: { availability: string; value: number | null }[]
        }
        expect(degradedBody.observations).toHaveLength(4)
        expect(
            degradedBody.observations.every(
                o => o.availability === 'not_authorized' && o.value === null
            )
        ).toBe(true)
        expect(f.facebookRequests).toHaveLength(0)

        // Reconnect with read_insights granted.
        await f.publisher.credentialStore.replacePublisherCredentialTokens({
            projectId: f.projectId,
            credentialId: credWithoutInsights.credential.id,
            scopes: FACEBOOK_OAUTH_PERMISSIONS,
            accessToken: 'fb-page-token-v2',
            refreshToken: null,
            expiresAt: null,
        })

        // Seed a published Facebook post.
        const post = (await f.manual.createPost({
            projectId: f.projectId,
            subjectId: f.ownerId,
            sourceContent: { body: { format: 'plain_text', text: 'Hello Page' }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        }))!
        const publicationId = post.publications[0]!.id
        await f.database.sql
            .statement(
                "update publications set state = 'published', external_id = '123456_789012', published_at = ?1, published_by_actor_id = created_by_actor_id where id = ?2"
            )
            .run(f.nextClock(), publicationId)

        const postRes = await f.request(
            `/api/projects/${f.projectId}/analytics/provider/facebook/collect`,
            f.cookie,
            'POST',
            { channelId: channel.id, publicationId }
        )
        expect(postRes.status).toBe(200)
        const postBody = (await postRes.json()) as {
            observations: { metricName: string; value: number | null; availability: string }[]
        }
        expect(postBody.observations.find(o => o.metricName === 'post_media_view')?.value).toBe(500)
        expect(
            postBody.observations.find(o => o.metricName === 'post_reactions_by_type_total')?.value
        ).toBe(22)

        const pageRes = await f.request(
            `/api/projects/${f.projectId}/analytics/provider/facebook/collect`,
            f.cookie,
            'POST',
            { channelId: channel.id }
        )
        expect(pageRes.status).toBe(200)
        const pageBody = (await pageRes.json()) as {
            observations: { metricName: string; value: number | null }[]
        }
        expect(pageBody.observations.find(o => o.metricName === 'page_follows')?.value).toBe(1024)
        expect(f.facebookRequests[0]).toContain(`/${FACEBOOK_GRAPH_VERSION}/123456_789012/insights`)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('collects Instagram media and account insights across Direct and Unified Login with clean degradation', async () => {
    const f = await createAnalyticsFixture()
    try {
        const channel = (await f.manual.createChannel({
            projectId: f.projectId,
            subjectId: f.ownerId,
            name: 'Instagram',
            profile: instagramChannelProfile,
        }))!
        const cred = await f.publisher.credentialStore.createPublisherCredential({
            projectId: f.projectId,
            connectedByActorId: f.actorId,
            providerId: 'instagram',
            externalAccountId: '17841400001',
            externalAccountName: 'postdot_ig',
            scopes: INSTAGRAM_PUBLISH_PERMISSIONS,
            accessToken: 'ig-token',
            providerSession: JSON.stringify({ version: 1 }),
            expiresAt: null,
        })
        if (cred.kind !== 'created') throw new Error('Expected credential')
        await f.publisher.publisherStore.createPublisherConnection({
            projectId: f.projectId,
            channelId: channel.id,
            subjectId: f.ownerId,
            kind: 'instagram',
            credentialId: cred.credential.id,
            destination: { type: 'account', id: '17841400001', name: 'postdot_ig' },
        })

        // Without insights scope: clean not_authorized, zero outbound calls.
        const degraded = await f.request(
            `/api/projects/${f.projectId}/analytics/provider/instagram/collect`,
            f.cookie,
            'POST',
            { channelId: channel.id }
        )
        expect(degraded.status).toBe(200)
        const degradedBody = (await degraded.json()) as {
            observations: { availability: string }[]
        }
        expect(degradedBody.observations.every(o => o.availability === 'not_authorized')).toBe(true)
        expect(f.instagramRequests).toHaveLength(0)

        // Upgrade Direct Login scopes to include instagram_business_manage_insights.
        await f.publisher.credentialStore.replacePublisherCredentialTokens({
            projectId: f.projectId,
            credentialId: cred.credential.id,
            scopes: INSTAGRAM_OAUTH_PERMISSIONS,
            accessToken: 'ig-token-direct',
            refreshToken: null,
            providerSession: JSON.stringify({ version: 1 }),
            expiresAt: null,
        })

        const post = (await f.manual.createPost({
            projectId: f.projectId,
            subjectId: f.ownerId,
            sourceContent: { body: { format: 'plain_text', text: 'Hello IG' }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        }))!
        const publicationId = post.publications[0]!.id
        await f.database.sql
            .statement(
                "update publications set state = 'published', external_id = '1789001', published_at = ?1, published_by_actor_id = created_by_actor_id where id = ?2"
            )
            .run(f.nextClock(), publicationId)

        const mediaRes = await f.request(
            `/api/projects/${f.projectId}/analytics/provider/instagram/collect`,
            f.cookie,
            'POST',
            { channelId: channel.id, publicationId }
        )
        expect(mediaRes.status).toBe(200)
        const mediaBody = (await mediaRes.json()) as {
            observations: { metricName: string; value: number | null }[]
        }
        expect(mediaBody.observations.find(o => o.metricName === 'views')?.value).toBe(810)
        expect(f.instagramRequests[0]).toStartWith(INSTAGRAM_GRAPH_ORIGIN)

        // Switch to Unified Login with instagram_manage_insights.
        await f.publisher.credentialStore.replacePublisherCredentialTokens({
            projectId: f.projectId,
            credentialId: cred.credential.id,
            scopes: [
                'instagram_basic',
                'instagram_content_publish',
                INSTAGRAM_UNIFIED_INSIGHTS_PERMISSION,
            ],
            accessToken: 'ig-token-unified',
            refreshToken: null,
            providerSession: JSON.stringify({
                version: 1,
                graphOrigin: instagramFacebookGraphOrigin,
            }),
            expiresAt: null,
        })

        const accountRes = await f.request(
            `/api/projects/${f.projectId}/analytics/provider/instagram/collect`,
            f.cookie,
            'POST',
            { channelId: channel.id }
        )
        expect(accountRes.status).toBe(200)
        const accountBody = (await accountRes.json()) as {
            observations: { metricName: string; value: number | null }[]
        }
        expect(accountBody.observations.find(o => o.metricName === 'accounts_engaged')?.value).toBe(
            180
        )
        expect(f.instagramRequests.at(-1)).toStartWith(instagramFacebookGraphOrigin)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('X account collection is manual and gated by the application that issued the credential', async () => {
    const f = await createAnalyticsFixture()
    const originalFetch = globalThis.fetch
    let requests = 0
    globalThis.fetch = Object.assign(
        async (input: string | URL | Request) => {
            expect(String(input)).toBe('https://api.x.com/2/users/42?user.fields=public_metrics')
            requests++
            return Response.json({ data: { id: '42', public_metrics: { followers_count: 17 } } })
        },
        { preconnect: originalFetch.preconnect }
    )
    try {
        const application = await f.publisher.providerApplicationStore.createProviderApplication({
            providerId: 'x',
            name: 'X test app',
            clientId: 'test-client',
            clientSecret: 'fixture',
            createdByUserId: f.ownerId,
        })
        if (application.kind !== 'created') throw new Error('Expected application')
        const channel = (await f.manual.createChannel({
            projectId: f.projectId,
            subjectId: f.ownerId,
            name: 'X',
            profile: xChannelProfile,
        }))!
        const credential = await f.publisher.credentialStore.createPublisherCredential({
            projectId: f.projectId,
            connectedByActorId: f.actorId,
            providerId: 'x',
            providerApplicationId: application.configuration.id,
            externalAccountId: '42',
            externalAccountName: 'Test account',
            scopes: ['users.read', 'tweet.read', 'tweet.write'],
            accessToken: 'fixture',
            expiresAt: null,
        })
        if (credential.kind !== 'created') throw new Error('Expected credential')
        expect(
            (
                await f.publisher.publisherStore.createPublisherConnection({
                    projectId: f.projectId,
                    channelId: channel.id,
                    subjectId: f.ownerId,
                    kind: 'x',
                    credentialId: credential.credential.id,
                })
            ).kind
        ).toBe('created')
        const route = `/api/projects/${f.projectId}/analytics/provider/x`
        const collect = () =>
            f.request(`${route}/collect`, f.cookie, 'POST', { channelId: channel.id })
        const off = await collect()
        expect(off.status).toBe(200)
        expect(((await off.json()) as { observations: unknown[] }).observations).toContainEqual(
            expect.objectContaining({
                metricName: 'followers_count',
                availability: 'disabled',
                value: null,
            })
        )
        expect(requests).toBe(0)
        await f.publisher.providerApplicationStore.updateProviderApplication({
            id: application.configuration.id,
            meteredReadsEnabled: true,
        })
        expect((await f.request(route, f.cookie)).status).toBe(200)
        expect(requests).toBe(0)
        const on = await collect()
        expect(on.status).toBe(200)
        expect(((await on.json()) as { observations: unknown[] }).observations).toContainEqual(
            expect.objectContaining({
                metricName: 'followers_count',
                availability: 'measured',
                value: 17,
            })
        )
        expect(requests).toBe(1)

        // A channel published by hand has no account to read with (ADR-109).
        const byHand = (await f.manual.createChannel({
            projectId: f.projectId,
            subjectId: f.ownerId,
            name: 'X by hand',
            profile: xChannelProfile,
            executionMode: 'manual',
        }))!
        expect(
            (await f.request(`${route}/collect`, f.cookie, 'POST', { channelId: byHand.id })).status
        ).toBe(404)
        expect(requests).toBe(1)
    } finally {
        globalThis.fetch = originalFetch
        await closeTestDatabase(f.database)
    }
})

test('delivery and provider analytics admit a live grant without an actor and refuse a revoked grant', async () => {
    const f = await createAnalyticsFixture()
    try {
        const now = Date.now()
        const signup = await f.request('/api/auth/sign-up/email', '', 'POST', {
            name: 'Second member',
            email: 'wave1-second@postdot.local',
            password: 'wave1-analytics-password',
        })
        expect(signup.status).toBe(200)
        const memberCookie = signup.headers.get('set-cookie')!.split(';')[0]!
        const memberId = ((await signup.json()) as { user: { id: string } }).user.id
        const workspace = (await f.database.sql
            .statement<{ workspaceId: string | null }, [string]>(
                'select workspace_id as workspaceId from projects where id = ?1'
            )
            .get(f.projectId))!
        await f.database.sql
            .statement(
                `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
                 values (?1, ?2, 'member', 'enabled', ?3, ?3)
                 on conflict (user_id) do update set state = 'enabled', updated_at = excluded.updated_at`
            )
            .run(`membership-${memberId}`, memberId, now)
        await f.database.sql
            .statement(
                `insert into member (id, organization_id, user_id, role, created_at)
                 select ?1, organization_id, ?2, 'member', ?3 from workspaces where id = ?4
                 on conflict do nothing`
            )
            .run(`member-${memberId}`, memberId, now, workspace.workspaceId)
        await f.database.sql
            .statement(
                `insert into project_user_grants (id, project_id, user_id, role, created_at, updated_at)
                 values (?1, ?2, ?3, 'viewer', ?4, ?4)`
            )
            .run(`grant-${memberId}`, f.projectId, memberId, now)

        const delivery = `/api/projects/${f.projectId}/analytics?days=7`
        const latest = `/api/projects/${f.projectId}/analytics/provider/mastodon/latest?publicationIds=publication-1`

        // The grant alone admits both reads; no actor row exists for this member yet.
        expect((await f.request(delivery, memberCookie)).status).toBe(200)
        expect((await f.request(latest, memberCookie)).status).toBe(200)

        // Once the actor exists, revoking the grant refuses both reads again.
        await f.database.sql
            .statement(
                `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
                 values (?1, ?2, 'human', ?3, 'Second member', ?4, ?4)`
            )
            .run(`actor-${memberId}`, f.projectId, memberId, now)
        await f.database.sql
            .statement('delete from project_user_grants where project_id = ?1 and user_id = ?2')
            .run(f.projectId, memberId)
        expect((await f.request(delivery, memberCookie)).status).toBe(404)
        expect((await f.request(latest, memberCookie)).status).toBe(404)
    } finally {
        await closeTestDatabase(f.database)
    }
})
