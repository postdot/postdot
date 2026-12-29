import { describe, expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createManualStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createDevtoCommentsReader, devtoChannelProfile, type DevtoFetcher } from '@postdot/devto'
import {
    createFacebookCommentsReader,
    FACEBOOK_COMMENT_WRITE_PERMISSION,
    FACEBOOK_PUBLISH_PERMISSIONS,
    facebookChannelProfile,
    type FacebookFetcher,
} from '@postdot/facebook'
import {
    createInstagramCommentsReader,
    INSTAGRAM_COMMENTS_PERMISSION,
    INSTAGRAM_GRAPH_ORIGIN,
    INSTAGRAM_PUBLISH_PERMISSIONS,
    INSTAGRAM_UNIFIED_COMMENTS_PERMISSION,
    instagramChannelProfile,
    instagramFacebookGraphOrigin,
    type InstagramFetcher,
} from '@postdot/instagram'
import { linkedinChannelProfile } from '@postdot/linkedin'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { createPublicationFirstCommentService } from './publication-first-comment-service'
import { createPublicationRepliesService } from './publication-replies-service'

const baseURL = 'http://localhost:3000'

async function createBaseFixture(
    options: {
        readonly facebookFetcher?: FacebookFetcher
        readonly instagramFetcher?: InstagramFetcher
        readonly devtoFetcher?: DevtoFetcher
    } = {}
) {
    const database = (await openTestDatabase()).database
    let clock = 1_800_000_000_000
    const auth = createAuth(database, {
        baseURL,
        secret: 'wave1-comments-test-secret-long-enough',
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'test',
        facebook: {
            clientId: '123456',
            clientSecret: 'fb-secret',
            fetcher: options.facebookFetcher,
        },
        instagram: {
            fetcher: options.instagramFetcher,
        },
    })
    const publicationReplies = createPublicationRepliesService({
        database,
        publisher,
        now: () => ++clock,
    })
    const publicationFirstComments = createPublicationFirstCommentService({
        database,
        publisher,
        now: () => ++clock,
    })
    const app = createApp({
        auth,
        database,
        publisher,
        publicationReplies,
        publicationFirstComments,
        allowAdditionalSignups: true,
        manualStore: { now: () => ++clock },
        facebookCommentsReader: options.facebookFetcher
            ? createFacebookCommentsReader({ fetcher: options.facebookFetcher })
            : undefined,
        instagramCommentsReader: options.instagramFetcher
            ? createInstagramCommentsReader({ fetcher: options.instagramFetcher })
            : undefined,
        devtoCommentsReader: options.devtoFetcher
            ? createDevtoCommentsReader({ fetcher: options.devtoFetcher })
            : undefined,
    })

    async function request(path: string, cookie: string, method = 'GET', data?: unknown) {
        return app.handle(
            new Request(baseURL + path, {
                method,
                headers: {
                    cookie,
                    origin: baseURL,
                    ...(data === undefined ? {} : { 'content-type': 'application/json' }),
                },
                ...(data === undefined ? {} : { body: JSON.stringify(data) }),
            })
        )
    }

    const signedUp = await request('/api/auth/sign-up/email', '', 'POST', {
        email: 'wave1-comments@postdot.local',
        name: 'Comments Owner',
        password: 'wave1-comments-fixture-password',
    })
    expect(signedUp.status).toBe(200)
    const cookie = signedUp.headers.get('set-cookie')?.split(';')[0] ?? ''
    const { user } = (await signedUp.json()) as { user: { id: string } }
    const madeProject = await request('/api/projects', cookie, 'POST', {
        name: 'Wave 1 Comments',
        timeZone: 'UTC',
    })
    expect(madeProject.status).toBe(201)
    const { project } = (await madeProject.json()) as { project: { id: string } }
    const actor = (await database.sql
        .statement<{ id: string }, [string, string]>(
            'select id from actors where project_id = ?1 and subject_id = ?2'
        )
        .get(project.id, user.id))!

    return {
        database,
        publisher,
        publicationReplies,
        publicationFirstComments,
        manual: createManualStore(database),
        request,
        cookie,
        userId: user.id,
        actorId: actor.id,
        projectId: project.id,
        now: () => ++clock,
    }
}

async function connectChannel(input: {
    readonly fixture: Awaited<ReturnType<typeof createBaseFixture>>
    readonly channelId: string
    readonly providerId: 'facebook' | 'instagram'
    readonly accountId: string
    readonly accountName: string
    readonly destinationType: 'channel' | 'account'
    readonly scopes: readonly string[]
    readonly accessToken: string
    readonly providerSession?: string
}) {
    const { fixture } = input
    const existing = await fixture.publisher.publisherStore.getPublisherConnection(
        fixture.projectId,
        input.channelId,
        fixture.userId
    )
    if (existing && existing.state === 'active') {
        await fixture.publisher.publisherStore.disconnectPublisherConnection({
            projectId: fixture.projectId,
            channelId: input.channelId,
            subjectId: fixture.userId,
        })
    }
    const createdCred = await fixture.publisher.credentialStore.createPublisherCredential({
        projectId: fixture.projectId,
        connectedByActorId: fixture.actorId,
        providerId: input.providerId,
        externalAccountId: input.accountId,
        externalAccountName: input.accountName,
        scopes: input.scopes,
        accessToken: input.accessToken,
        providerSession: input.providerSession,
        expiresAt: null,
    })
    if (createdCred.kind !== 'created' && createdCred.kind !== 'already_exists') {
        throw new Error(`Unexpected credential result: ${createdCred.kind}`)
    }
    if (createdCred.kind === 'already_exists') {
        await fixture.publisher.credentialStore.replacePublisherCredentialTokens({
            projectId: fixture.projectId,
            credentialId: createdCred.credential.id,
            scopes: input.scopes,
            accessToken: input.accessToken,
            providerSession: input.providerSession,
            expiresAt: null,
        })
    }
    const replacement =
        existing && existing.state !== 'active'
            ? { id: existing.id, state: existing.state }
            : existing
              ? { id: existing.id, state: 'revoked' as const }
              : undefined
    const connected = await fixture.publisher.publisherStore.createPublisherConnection({
        projectId: fixture.projectId,
        channelId: input.channelId,
        subjectId: fixture.userId,
        kind: input.providerId,
        credentialId: createdCred.credential.id,
        replaceNonActiveConnection: replacement,
        destination: {
            type: input.destinationType,
            id: input.accountId,
            name: input.accountName,
        },
    })
    if (connected.kind !== 'created') {
        throw new Error(`Unexpected connect result: ${connected.kind}`)
    }
}

async function markPublished(input: {
    readonly fixture: Awaited<ReturnType<typeof createBaseFixture>>
    readonly channelId: string
    readonly publicationId: string
    readonly externalId: string
    readonly externalUrl?: string | null
}) {
    const { fixture } = input
    const publishedAt = fixture.now()
    await fixture.database.sql
        .statement(
            "update publications set state = 'published', external_id = ?1, published_at = ?2, published_by_actor_id = created_by_actor_id, external_url = ?4 where id = ?3"
        )
        .run(input.externalId, publishedAt, input.publicationId, input.externalUrl ?? null)
    return publishedAt
}

describe('Wave 1 comments, replies, and first comments', () => {
    test('Facebook Page degrades calmly without comment scopes, reads and replies with scopes, and refuses destination_changed', async () => {
        const calls: string[] = []
        const fixture = await createBaseFixture({
            facebookFetcher: async (input, init) => {
                const url = new URL(String(input))
                calls.push(`${init?.method ?? 'GET'} ${url.pathname}`)
                if ((init?.method ?? 'GET') === 'GET') {
                    return Response.json({
                        data: [
                            {
                                id: '999_1001',
                                message: 'Hello Page!',
                                created_time: '2026-12-01T10:00:00+0000',
                                from: { id: '55', name: 'Reader One' },
                            },
                        ],
                    })
                }
                return Response.json({ id: '999_2002' })
            },
        })
        try {
            const channel = (await fixture.manual.createChannel({
                projectId: fixture.projectId,
                subjectId: fixture.userId,
                name: 'FB Page',
                profile: facebookChannelProfile,
            }))!

            // 1. Connect WITHOUT comment permissions
            await connectChannel({
                fixture,
                channelId: channel.id,
                providerId: 'facebook',
                accountId: '111',
                accountName: 'Page One',
                destinationType: 'channel',
                scopes: FACEBOOK_PUBLISH_PERMISSIONS,
                accessToken: 'fb-page-token-1',
            })
            const created = (await fixture.manual.createPost({
                projectId: fixture.projectId,
                subjectId: fixture.userId,
                sourceContent: { body: { format: 'plain_text', text: 'Launch post' }, media: [] },
                publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
            }))!
            const publicationId = created.publications[0]!.id
            await markPublished({
                fixture,
                channelId: channel.id,
                publicationId,
                externalId: '111_999',
            })

            const commentsPath = `/api/projects/${fixture.projectId}/publications/${publicationId}/comments`
            const initialGet = await fixture.request(commentsPath, fixture.cookie)
            expect(initialGet.status).toBe(200)
            expect(await initialGet.json()).toMatchObject({
                provider: 'facebook',
                reconnectRequired: true,
                snapshot: null,
            })

            const blockedRefresh = await fixture.request(
                `${commentsPath}/refresh`,
                fixture.cookie,
                'POST',
                {}
            )
            expect(blockedRefresh.status).toBe(200)
            expect(await blockedRefresh.json()).toMatchObject({
                reconnectRequired: true,
            })
            expect(calls).toHaveLength(0)

            const repliesBefore = await fixture.request(`${commentsPath}/replies`, fixture.cookie)
            expect(repliesBefore.status).toBe(200)
            expect(await repliesBefore.json()).toMatchObject({ canReply: false })

            // 2. Reconnect WITH comment permissions
            await connectChannel({
                fixture,
                channelId: channel.id,
                providerId: 'facebook',
                accountId: '111',
                accountName: 'Page One',
                destinationType: 'channel',
                scopes: [
                    ...FACEBOOK_PUBLISH_PERMISSIONS,
                    'pages_read_user_content',
                    FACEBOOK_COMMENT_WRITE_PERMISSION,
                ],
                accessToken: 'fb-page-token-2',
            })

            const refreshed = await fixture.request(
                `${commentsPath}/refresh`,
                fixture.cookie,
                'POST',
                {}
            )
            expect(refreshed.status).toBe(200)
            expect(await refreshed.json()).toMatchObject({
                provider: 'facebook',
                snapshot: {
                    availability: 'available',
                    comments: [{ id: '999_1001', text: 'Hello Page!' }],
                },
            })
            expect(calls).toEqual(['GET /v26.0/111_999/comments'])

            const inbox = async () =>
                (
                    await fixture.request(
                        `/api/projects/${fixture.projectId}/inbox`,
                        fixture.cookie
                    )
                ).json()
            expect(await inbox()).toMatchObject({ comments: [{ id: '999_1001', canReply: true }] })

            // Queue & execute a reply
            const queued = await fixture.request(
                `${commentsPath}/replies`,
                fixture.cookie,
                'POST',
                {
                    requestId: crypto.randomUUID(),
                    parentUri: '999_1001',
                    text: 'Thanks for stopping by!',
                }
            )
            expect(queued.status).toBe(200)
            await fixture.publicationReplies.processDueEvents()
            expect(calls).toEqual(['GET /v26.0/111_999/comments', 'POST /v26.0/999_1001/comments'])

            const repliesAfter = await fixture.request(`${commentsPath}/replies`, fixture.cookie)
            expect(await repliesAfter.json()).toMatchObject({
                replies: [{ state: 'sent', text: 'Thanks for stopping by!' }],
            })

            await fixture.publisher.publisherStore.disconnectPublisherConnection({
                projectId: fixture.projectId,
                channelId: channel.id,
                subjectId: fixture.userId,
            })
            expect(await inbox()).toMatchObject({ comments: [{ id: '999_1001', canReply: false }] })

            // 3. Switch channel to a different Facebook Page -> destination_changed
            await connectChannel({
                fixture,
                channelId: channel.id,
                providerId: 'facebook',
                accountId: '222',
                accountName: 'Other Page',
                destinationType: 'channel',
                scopes: [
                    ...FACEBOOK_PUBLISH_PERMISSIONS,
                    'pages_read_user_content',
                    FACEBOOK_COMMENT_WRITE_PERMISSION,
                ],
                accessToken: 'fb-page-token-other',
            })

            const changedGet = await fixture.request(commentsPath, fixture.cookie)
            expect(await changedGet.json()).toMatchObject({ destinationChanged: true })
            expect(await inbox()).toMatchObject({ comments: [{ id: '999_1001', canReply: false }] })
            const callsBefore = calls.length
            await fixture.request(`${commentsPath}/refresh`, fixture.cookie, 'POST', {})
            expect(calls.length).toBe(callsBefore)

            const refusedReply = await fixture.request(
                `${commentsPath}/replies`,
                fixture.cookie,
                'POST',
                {
                    requestId: crypto.randomUUID(),
                    parentUri: '999_1001',
                    text: 'Should be refused',
                }
            )
            expect(refusedReply.status).toBe(409)
            expect(await refusedReply.json()).toMatchObject({
                error: { code: 'destination_changed' },
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    test('Instagram Unified Login degrades calmly without scope, reads/replies on graph.facebook.com with scope, and Direct Login checks instagram_business_manage_comments', async () => {
        const calls: string[] = []
        const fixture = await createBaseFixture({
            instagramFetcher: async (input, init) => {
                const url = new URL(String(input))
                calls.push(`${init?.method ?? 'GET'} ${url.origin}${url.pathname}`)
                if ((init?.method ?? 'GET') === 'GET') {
                    if (url.pathname.endsWith('/comments')) {
                        return Response.json({
                            data: [
                                {
                                    id: '17890001',
                                    text: 'Nice shot',
                                    timestamp: '2026-12-01T11:00:00+0000',
                                    username: 'ig_reader',
                                    replies: { data: [] },
                                },
                            ],
                        })
                    }
                    return Response.json({ data: [] })
                }
                return Response.json({ id: '17890099' })
            },
        })
        try {
            const channel = (await fixture.manual.createChannel({
                projectId: fixture.projectId,
                subjectId: fixture.userId,
                name: 'IG Business',
                profile: instagramChannelProfile,
            }))!

            // Unified Login WITHOUT instagram_manage_comments
            await connectChannel({
                fixture,
                channelId: channel.id,
                providerId: 'instagram',
                accountId: '17841400001',
                accountName: 'brand_ig',
                destinationType: 'account',
                scopes: ['instagram_basic', 'instagram_content_publish'],
                accessToken: 'ig-unified-token-1',
                providerSession: JSON.stringify({ graphOrigin: instagramFacebookGraphOrigin }),
            })

            const created = (await fixture.manual.createPost({
                projectId: fixture.projectId,
                subjectId: fixture.userId,
                sourceContent: { body: { format: 'plain_text', text: 'IG caption' }, media: [] },
                publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
            }))!
            const publicationId = created.publications[0]!.id
            await markPublished({
                fixture,
                channelId: channel.id,
                publicationId,
                externalId: '17895695668004550',
            })

            const commentsPath = `/api/projects/${fixture.projectId}/publications/${publicationId}/comments`
            const blocked = await fixture.request(
                `${commentsPath}/refresh`,
                fixture.cookie,
                'POST',
                {}
            )
            expect(blocked.status).toBe(200)
            expect(await blocked.json()).toMatchObject({ reconnectRequired: true })
            expect(calls).toHaveLength(0)

            // Reconnect Unified Login WITH instagram_manage_comments
            await connectChannel({
                fixture,
                channelId: channel.id,
                providerId: 'instagram',
                accountId: '17841400001',
                accountName: 'brand_ig',
                destinationType: 'account',
                scopes: [
                    'instagram_basic',
                    'instagram_content_publish',
                    INSTAGRAM_UNIFIED_COMMENTS_PERMISSION,
                ],
                accessToken: 'ig-unified-token-2',
                providerSession: JSON.stringify({ graphOrigin: instagramFacebookGraphOrigin }),
            })

            const refreshed = await fixture.request(
                `${commentsPath}/refresh`,
                fixture.cookie,
                'POST',
                {}
            )
            expect(refreshed.status).toBe(200)
            expect(await refreshed.json()).toMatchObject({
                provider: 'instagram',
                snapshot: {
                    availability: 'available',
                    comments: [{ id: '17890001', text: 'Nice shot' }],
                },
            })
            expect(calls).toEqual([
                `GET ${instagramFacebookGraphOrigin}/v26.0/17895695668004550/comments`,
            ])

            const queued = await fixture.request(
                `${commentsPath}/replies`,
                fixture.cookie,
                'POST',
                {
                    requestId: crypto.randomUUID(),
                    parentUri: '17890001',
                    text: 'Appreciate it!',
                }
            )
            expect(queued.status).toBe(200)
            await fixture.publicationReplies.processDueEvents()
            expect(calls).toEqual([
                `GET ${instagramFacebookGraphOrigin}/v26.0/17895695668004550/comments`,
                `POST ${instagramFacebookGraphOrigin}/v26.0/17890001/replies`,
            ])

            // Direct Login WITH instagram_business_manage_comments uses graph.instagram.com
            await connectChannel({
                fixture,
                channelId: channel.id,
                providerId: 'instagram',
                accountId: '17841400001',
                accountName: 'brand_ig',
                destinationType: 'account',
                scopes: [...INSTAGRAM_PUBLISH_PERMISSIONS, INSTAGRAM_COMMENTS_PERMISSION],
                accessToken: 'ig-direct-token',
            })
            await fixture.request(`${commentsPath}/refresh`, fixture.cookie, 'POST', {})
            expect(calls.at(-1)).toBe(
                `GET ${INSTAGRAM_GRAPH_ORIGIN}/v26.0/17895695668004550/comments`
            )
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    test('DEV Community reads nested comments read-only and returns 404 for replies and first comments', async () => {
        const fixture = await createBaseFixture({
            devtoFetcher: async () =>
                Response.json([
                    {
                        type_of: 'comment',
                        id_code: 'c1',
                        created_at: '2026-12-01T12:00:00Z',
                        body_html: '<p>Helpful write-up!</p><script>alert(1)</script>',
                        user: { name: 'Dev Reader', username: 'dev_reader', user_id: 10 },
                        children: [
                            {
                                type_of: 'comment',
                                id_code: 'c2',
                                created_at: '2026-12-01T12:05:00Z',
                                body_html: '<p>Glad it helped.</p>',
                                user: { name: 'Author', username: 'author', user_id: 11 },
                                children: [],
                            },
                        ],
                    },
                ]),
        })
        try {
            const channel = (await fixture.manual.createChannel({
                projectId: fixture.projectId,
                subjectId: fixture.userId,
                name: 'DEV',
                profile: devtoChannelProfile,
            }))!
            const created = (await fixture.manual.createPost({
                projectId: fixture.projectId,
                subjectId: fixture.userId,
                sourceContent: {
                    headline: 'DEV Article',
                    body: { format: 'markdown', text: 'Body text' },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            }))!
            const publicationId = created.publications[0]!.id
            await markPublished({
                fixture,
                channelId: channel.id,
                publicationId,
                externalId: '54321',
                externalUrl: 'https://dev.to/author/dev-article-54321',
            })

            const commentsPath = `/api/projects/${fixture.projectId}/publications/${publicationId}/comments`
            const refreshed = await fixture.request(
                `${commentsPath}/refresh`,
                fixture.cookie,
                'POST',
                {}
            )
            expect(refreshed.status).toBe(200)
            expect(await refreshed.json()).toMatchObject({
                provider: 'devto',
                snapshot: {
                    availability: 'available',
                    comments: [
                        {
                            id: 'c1',
                            depth: 0,
                            text: 'Helpful write-up!',
                            authorHandle: 'dev_reader',
                        },
                        { id: 'c2', depth: 1, parentUri: 'c1', text: 'Glad it helped.' },
                    ],
                },
            })

            const repliesRes = await fixture.request(`${commentsPath}/replies`, fixture.cookie)
            expect(repliesRes.status).toBe(404)

            const firstCommentRes = await fixture.request(
                `/api/projects/${fixture.projectId}/publications/${publicationId}/first-comment`,
                fixture.cookie
            )
            expect(firstCommentRes.status).toBe(404)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})

test('LinkedIn organization replies use the pinned page and a lost acknowledgement is never resent', async () => {
    const fixture = await createBaseFixture()
    const originalFetch = globalThis.fetch
    const parent = 'urn:li:comment:(urn:li:activity:123,456)'
    const requests: string[] = []
    globalThis.fetch = Object.assign(
        async (input: string | URL | Request, init?: RequestInit) => {
            requests.push(
                `${init?.method ?? 'GET'} ${decodeURIComponent(new URL(String(input)).pathname)}`
            )
            if (init?.method === 'POST') {
                expect(JSON.parse(String(init.body))).toMatchObject({
                    actor: 'urn:li:organization:17',
                    object: 'urn:li:share:123',
                    parentComment: parent,
                })
                throw new Error('Lost acknowledgement')
            }
            return Response.json({
                elements: [
                    {
                        commentUrn: parent,
                        actor: 'urn:li:person:visitor',
                        message: { text: 'Hello page' },
                    },
                ],
            })
        },
        { preconnect: originalFetch.preconnect }
    )
    try {
        const channel = (await fixture.manual.createChannel({
            projectId: fixture.projectId,
            subjectId: fixture.userId,
            name: 'LinkedIn page',
            profile: linkedinChannelProfile,
        }))!
        const application =
            await fixture.publisher.providerApplicationStore.createProviderApplication({
                providerId: 'linkedin',
                name: 'Approved app',
                clientId: 'fixture-client',
                clientSecret: 'fixture-secret',
                createdByUserId: fixture.userId,
            })
        if (application.kind !== 'created') throw new Error('Expected application')
        const credential = await fixture.publisher.credentialStore.createPublisherCredential({
            projectId: fixture.projectId,
            connectedByActorId: fixture.actorId,
            providerId: 'linkedin',
            providerApplicationId: application.configuration.id,
            externalAccountId: 'admin',
            externalAccountName: 'Operator',
            scopes: ['r_organization_social_feed', 'w_organization_social_feed'],
            accessToken: 'fixture',
            expiresAt: null,
        })
        if (credential.kind !== 'created') throw new Error('Expected credential')
        expect(
            (
                await fixture.publisher.publisherStore.createPublisherConnection({
                    projectId: fixture.projectId,
                    channelId: channel.id,
                    subjectId: fixture.userId,
                    kind: 'linkedin',
                    credentialId: credential.credential.id,
                    destination: { type: 'organization', id: '17', name: 'Page' },
                })
            ).kind
        ).toBe('created')
        const post = (await fixture.manual.createPost({
            projectId: fixture.projectId,
            subjectId: fixture.userId,
            sourceContent: { body: { format: 'plain_text', text: 'Page post' }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
        }))!
        const publicationId = post.publications[0]!.id
        await markPublished({
            fixture,
            channelId: channel.id,
            publicationId,
            externalId: 'urn:li:share:123',
        })
        const path = `/api/projects/${fixture.projectId}/publications/${publicationId}/comments`
        const refresh = () => fixture.request(`${path}/refresh`, fixture.cookie, 'POST', {})
        expect(await (await refresh()).json()).toMatchObject({
            applicationDisabled: true,
            snapshot: null,
        })
        expect(requests).toEqual([])
        await fixture.publisher.providerApplicationStore.updateProviderApplication({
            id: application.configuration.id,
            communityManagementEnabled: true,
        })
        expect(await (await refresh()).json()).toMatchObject({
            snapshot: { comments: [{ id: parent, text: 'Hello page', canReply: true }] },
        })
        const reply = { requestId: crypto.randomUUID(), parentUri: parent, text: 'Thanks' }
        const submit = () => fixture.request(`${path}/replies`, fixture.cookie, 'POST', reply)
        expect((await submit()).status).toBe(200)
        await fixture.publicationReplies.processDueEvents()
        expect((await submit()).status).toBe(200)
        await fixture.publicationReplies.processDueEvents()
        expect(
            await (await fixture.request(`${path}/replies`, fixture.cookie)).json()
        ).toMatchObject({
            provider: 'linkedin',
            replies: [{ state: 'ambiguous' }],
        })
        expect(requests).toEqual([
            'GET /rest/socialActions/urn:li:share:123/comments',
            `POST /rest/socialActions/${parent}/comments`,
        ])

        // The owner checks LinkedIn and records the reply; nothing is sent again (#148).
        const review = `/api/projects/${fixture.projectId}/publications/${publicationId}/platform-review`
        const listed = (await (await fixture.request(review, fixture.cookie)).json()) as {
            actions: { action: string; id: string; text: string | null }[]
        }
        expect(listed.actions).toEqual([
            expect.objectContaining({ action: 'reply', text: 'Thanks' }),
        ])
        const resolved = await fixture.request(review, fixture.cookie, 'POST', {
            action: 'reply',
            attemptId: listed.actions[0]!.id,
            observed: 'done',
            externalId: 'urn:li:comment:(urn:li:activity:123,789)',
        })
        expect(resolved.status).toBe(200)
        await fixture.publicationReplies.processDueEvents()
        expect(
            await (await fixture.request(`${path}/replies`, fixture.cookie)).json()
        ).toMatchObject({ replies: [{ state: 'sent' }] })
        expect(requests).toHaveLength(2)

        // A channel published by hand has no account to read or reply with (ADR-109).
        const byHand = (await fixture.manual.createChannel({
            projectId: fixture.projectId,
            subjectId: fixture.userId,
            name: 'LinkedIn by hand',
            profile: linkedinChannelProfile,
            executionMode: 'manual',
        }))!
        const manualPost = (await fixture.manual.createPost({
            projectId: fixture.projectId,
            subjectId: fixture.userId,
            sourceContent: { body: { format: 'plain_text', text: 'By hand' }, media: [] },
            publications: [{ channelId: byHand.id, deliveryMode: 'manual' }],
        }))!
        const manualId = manualPost.publications[0]!.id
        await markPublished({
            fixture,
            channelId: byHand.id,
            publicationId: manualId,
            externalId: 'urn:li:share:124',
        })
        const manualPath = `/api/projects/${fixture.projectId}/publications/${manualId}/comments`
        expect(
            (await fixture.request(`${manualPath}/refresh`, fixture.cookie, 'POST', {})).status
        ).toBe(404)
        expect(
            (
                await fixture.request(`${manualPath}/replies`, fixture.cookie, 'POST', {
                    requestId: crypto.randomUUID(),
                    parentUri: parent,
                    text: 'Not sent',
                })
            ).status
        ).toBe(409)
        expect(requests).toHaveLength(2)
    } finally {
        globalThis.fetch = originalFetch
        await closeTestDatabase(fixture.database)
    }
})
