import { describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createMediaAssetStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import { createApp } from '../../app'
import { createPostdotConfig } from '../../config'
import { createMediaPublicDelivery } from '../media/public-delivery'
import { createPublicationFirstCommentService } from '../projects/publication-first-comment-service'
import { createPublicationRepliesService } from '../projects/publication-replies-service'
import { createPublisherRuntime } from '../publishers/runtime'
import { createPublicationWorker } from '../workflow/worker'
import { createDemoService } from './demo-service'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const mediaPublicUrlSecret = 'postdot-media-public-url-secret-with-at-least-32-characters'
const publisherEncryptionKey = '0123456789abcdef'.repeat(4)
const hour = 3_600_000

const configEnv = {
    NODE_ENV: 'test',
    BETTER_AUTH_SECRET: secret,
    POSTDOT_MEDIA_PUBLIC_URL_SECRET: mediaPublicUrlSecret,
    POSTDOT_PUBLISHER_ENCRYPTION_KEY: publisherEncryptionKey,
}

interface DemoSessionBody {
    readonly demoMode: boolean
    readonly workspace: { readonly id: string; readonly name: string; readonly slug: string }
    readonly projectId: string
    readonly expiresAt: number
}

async function setup(options: {
    readonly demo?: boolean
    readonly ttlMs?: number
    readonly maxWorkspaceMediaBytes?: number
    readonly now?: () => number
    /** When set, installs a fake URL importer that imports this many bytes. */
    readonly importBytes?: number
}) {
    const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-demo-'))
    const database = (await openTestDatabase()).database
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'test-v1',
    })
    const auth = createAuth(database, { baseURL, secret })
    const mediaStore = createLocalMediaStore({
        storeId: 'local-test',
        rootDirectory,
        maxObjectBytes: 100_000_000,
    })
    const media = createMediaAssetStore(database, mediaStore)
    const appHolder: { current?: ReturnType<typeof createApp> } = {}
    const service = createDemoService({
        database,
        access: createAccessStore(database),
        auth,
        handle: request => {
            if (appHolder.current === undefined) throw new Error('Demo app is not ready')
            return appHolder.current.handle(request)
        },
        ttlMs: options.ttlMs ?? 4 * hour,
        maxWorkspaceMediaBytes: options.maxWorkspaceMediaBytes ?? 26_214_400,
        publisherEncryption: { keyId: 'test-v1', key: new Uint8Array(32).fill(9) },
        ...(options.now === undefined ? {} : { now: options.now }),
    })
    const fakeImporter =
        options.importBytes === undefined
            ? undefined
            : {
                  async importUrl(input: { projectId: string; subjectId: string }) {
                      // A real 1x1 PNG (67 bytes) so finalize processing succeeds;
                      // the byte count only needs to exceed the tiny test quota.
                      void options.importBytes
                      const bytes = Uint8Array.from(
                          atob(
                              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII='
                          ),
                          character => character.charCodeAt(0)
                      )
                      const reservation = await media.reserveUpload({
                          projectId: input.projectId,
                          subjectId: input.subjectId,
                          originalFilename: 'imported.png',
                          expectedSize: bytes.byteLength,
                          contentType: 'image/png',
                      })
                      if (reservation === null) throw new Error('fake import reserve failed')
                      const source = new ReadableStream<Uint8Array>({
                          start(controller) {
                              controller.enqueue(bytes)
                              controller.close()
                          },
                      })
                      await media.upload({
                          projectId: input.projectId,
                          subjectId: input.subjectId,
                          intentId: reservation.intent.id,
                          source,
                      })
                      const finalized = await media.finalizeUpload({
                          projectId: input.projectId,
                          subjectId: input.subjectId,
                          intentId: reservation.intent.id,
                      })
                      if (finalized.kind === 'not_found') {
                          throw new Error('fake import finalize failed')
                      }
                      return {
                          kind:
                              finalized.kind === 'pending'
                                  ? ('pending' as const)
                                  : ('ready' as const),
                          reservation: finalized.reservation,
                      }
                  },
              }
    const app = createApp({
        auth,
        database,
        publisher,
        media,
        mediaPublicDelivery: createMediaPublicDelivery({
            baseURL,
            signingSecret: mediaPublicUrlSecret,
        }),
        ...(fakeImporter === undefined ? {} : { mediaUrlImporter: fakeImporter }),
        ...(options.demo === false ? {} : { demo: { service } }),
    })
    appHolder.current = app

    const signUp = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email: 'instance-admin@postdot.local',
                name: 'Instance Admin',
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    expect(signUp.status).toBe(200)

    const request = async (
        path: string,
        init: {
            readonly cookie?: string
            readonly method?: string
            readonly body?: unknown
            readonly rawBody?: Uint8Array
        } = {}
    ): Promise<Response> =>
        app.handle(
            new Request(`${baseURL}${path}`, {
                method: init.method ?? 'GET',
                headers: {
                    ...(init.cookie === undefined ? {} : { cookie: init.cookie }),
                    ...(init.rawBody !== undefined
                        ? { 'content-type': 'image/png' }
                        : init.body === undefined
                          ? {}
                          : { 'content-type': 'application/json' }),
                    origin: baseURL,
                },
                ...(init.rawBody !== undefined
                    ? { body: init.rawBody }
                    : init.body === undefined
                      ? {}
                      : { body: JSON.stringify(init.body) }),
            })
        )

    const createDemoSession = async (): Promise<{ cookie: string; body: DemoSessionBody }> => {
        const response = await request('/api/demo/session', { method: 'POST' })
        expect(response.status).toBe(201)
        const setCookies = response.headers.getSetCookie()
        expect(setCookies.length).toBeGreaterThan(0)
        const cookie = setCookies.map(value => value.split(';')[0]).join('; ')
        return { cookie, body: (await response.json()) as DemoSessionBody }
    }

    return {
        app,
        database,
        publisher,
        service,
        request,
        createDemoSession,
        cleanup: async () => {
            await service.stopReaper().catch(() => undefined)
            await closeTestDatabase(database).catch(() => undefined)
            await rm(rootDirectory, { recursive: true, force: true })
        },
    }
}

// Two visitors are two full demo workspaces, seeded through the public API: about a
// second here, several on a loaded runner.
const twoVisitorsTimeoutMs = 20_000

describe('demo configuration', () => {
    it('is inert by default and bounds the TTL', () => {
        expect(createPostdotConfig({ ...configEnv }).demo).toEqual({
            enabled: false,
            ttlHours: 4,
            maxWorkspaceMediaBytes: 26_214_400,
        })
        expect(() => createPostdotConfig({ ...configEnv, POSTDOT_DEMO_TTL_HOURS: '73' })).toThrow()
    })

    it('drops outbound mail and private egress destinations when enabled', () => {
        const config = createPostdotConfig({
            ...configEnv,
            POSTDOT_DEMO_MODE: 'true',
            POSTDOT_EMAIL_SMTP_HOST: 'smtp.example.test',
            POSTDOT_EMAIL_FROM: 'Postdot <no-reply@example.test>',
            POSTDOT_OUTBOUND_PRIVATE_DESTINATIONS: 'db.internal:5432',
        })
        expect(config.demo.enabled).toBe(true)
        expect(config.email).toBeUndefined()
        expect(config.network.privateDestinations).toEqual([])
    })
})

describe('demo HTTP routes', () => {
    it('answers 404 when demo mode is off', async () => {
        const fixture = await setup({ demo: false })
        try {
            const response = await fixture.request('/api/demo/session', { method: 'POST' })
            expect(response.status).toBe(404)
            const status = await fixture.request('/api/instance/status')
            expect(((await status.json()) as { demoMode: boolean }).demoMode).toBe(false)
        } finally {
            await fixture.cleanup()
        }
    })

    it('provisions an isolated seeded workspace for a visitor', async () => {
        const fixture = await setup({})
        try {
            const { cookie, body } = await fixture.createDemoSession()
            expect(body.demoMode).toBe(true)
            expect(body.workspace.slug.startsWith('demo-')).toBe(true)

            const workspacesResponse = await fixture.request('/api/workspaces', { cookie })
            expect(workspacesResponse.status).toBe(200)
            const workspacesBody = (await workspacesResponse.json()) as {
                canCreateWorkspace: boolean
                workspaces: readonly { id: string }[]
            }
            expect(workspacesBody.canCreateWorkspace).toBe(false)
            expect(workspacesBody.workspaces.map(workspace => workspace.id)).toEqual([
                body.workspace.id,
            ])

            const projectsResponse = await fixture.request('/api/projects', { cookie })
            expect(projectsResponse.status).toBe(200)
            const projectsBody = (await projectsResponse.json()) as {
                projects: readonly { id: string }[]
            }
            expect(projectsBody.projects.map(project => project.id)).toContain(body.projectId)

            const accessResponse = await fixture.request('/api/access', { cookie })
            expect(accessResponse.status).toBe(200)
            const accessBody = (await accessResponse.json()) as {
                membership: { role: string } | null
            }
            expect(accessBody.membership?.role).toBe('member')

            const createWorkspace = await fixture.request('/api/workspaces', {
                cookie,
                method: 'POST',
                body: { name: 'Escape attempt' },
            })
            expect(createWorkspace.status).toBe(403)

            const status = await fixture.request('/api/instance/status')
            expect(((await status.json()) as { demoMode: boolean }).demoMode).toBe(true)
        } finally {
            await fixture.cleanup()
        }
    })

    it(
        'keeps visitor workspaces isolated from each other',
        async () => {
            const fixture = await setup({})
            try {
                const visitorA = await fixture.createDemoSession()
                const visitorB = await fixture.createDemoSession()
                expect(visitorA.body.workspace.id).not.toBe(visitorB.body.workspace.id)

                const projectsResponse = await fixture.request('/api/projects', {
                    cookie: visitorA.cookie,
                })
                const projectsBody = (await projectsResponse.json()) as {
                    projects: readonly { id: string }[]
                }
                expect(projectsBody.projects.map(project => project.id)).not.toContain(
                    visitorB.body.projectId
                )

                const foreignUpload = await fixture.request(
                    `/api/projects/${visitorB.body.projectId}/media/uploads`,
                    {
                        cookie: visitorA.cookie,
                        method: 'POST',
                        body: {
                            originalFilename: 'foreign.png',
                            contentType: 'image/png',
                            expectedSize: 4,
                        },
                    }
                )
                // Another visitor's project is invisible, not merely forbidden.
                expect(foreignUpload.status).toBe(404)
            } finally {
                await fixture.cleanup()
            }
        },
        twoVisitorsTimeoutMs
    )

    it(
        'reset wipes and re-seeds only the caller workspace',
        async () => {
            const fixture = await setup({})
            try {
                const visitorA = await fixture.createDemoSession()
                const visitorB = await fixture.createDemoSession()

                const reset = await fixture.request('/api/demo/reset', {
                    cookie: visitorA.cookie,
                    method: 'POST',
                })
                expect(reset.status).toBe(200)
                const resetBody = (await reset.json()) as { projectId: string }
                expect(resetBody.projectId).not.toBe(visitorA.body.projectId)

                const projectsResponse = await fixture.request('/api/projects', {
                    cookie: visitorA.cookie,
                })
                const projectsBody = (await projectsResponse.json()) as {
                    projects: readonly { id: string }[]
                }
                expect(projectsBody.projects.map(project => project.id)).toEqual([
                    resetBody.projectId,
                ])

                const stale = await fixture.database.sql
                    .statement<{ id: string }, [string]>('select id from projects where id = ?1')
                    .get(visitorA.body.projectId)
                expect(stale).toBeNull()

                const visitorBProjects = await fixture.request('/api/projects', {
                    cookie: visitorB.cookie,
                })
                const visitorBBody = (await visitorBProjects.json()) as {
                    projects: readonly { id: string }[]
                }
                expect(visitorBBody.projects.map(project => project.id)).toContain(
                    visitorB.body.projectId
                )

                const anonymousReset = await fixture.request('/api/demo/reset', { method: 'POST' })
                expect(anonymousReset.status).toBe(401)
            } finally {
                await fixture.cleanup()
            }
        },
        twoVisitorsTimeoutMs
    )

    it('enforces the per-workspace media quota', async () => {
        const fixture = await setup({ maxWorkspaceMediaBytes: 10 })
        try {
            const { cookie, body } = await fixture.createDemoSession()
            const reserve = (expectedSize: number, filename: string) =>
                fixture.request(`/api/projects/${body.projectId}/media/uploads`, {
                    cookie,
                    method: 'POST',
                    body: {
                        originalFilename: filename,
                        contentType: 'image/png',
                        expectedSize,
                    },
                })

            const tooLarge = await reserve(11, 'too-large.png')
            expect(tooLarge.status).toBe(413)
            expect(((await tooLarge.json()) as { error: { code: string } }).error.code).toBe(
                'demo_media_quota_exceeded'
            )

            expect((await reserve(5, 'fits.png')).status).toBe(201)
            expect((await reserve(6, 'overflow.png')).status).toBe(413)
        } finally {
            await fixture.cleanup()
        }
    })

    it('purges expired demo workspaces and leaves fresh ones alone', async () => {
        const ttlMs = 4 * hour
        const fixture = await setup({ ttlMs, now: () => Date.now() })
        try {
            const expired = await fixture.createDemoSession()
            const fresh = await fixture.createDemoSession()

            await fixture.database.sql
                .statement('update workspaces set created_at = ?1 where id = ?2')
                .run(Date.now() - ttlMs - 1, expired.body.workspace.id)

            expect(await fixture.service.purgeExpired()).toBe(1)

            const expiredWorkspace = await fixture.database.sql
                .statement<{ id: string }, [string]>('select id from workspaces where id = ?1')
                .get(expired.body.workspace.id)
            expect(expiredWorkspace).toBeNull()

            const freshWorkspace = await fixture.database.sql
                .statement<{ id: string }, [string]>('select id from workspaces where id = ?1')
                .get(fresh.body.workspace.id)
            expect(freshWorkspace).not.toBeNull()

            const freshProjects = await fixture.request('/api/projects', {
                cookie: fresh.cookie,
            })
            expect(freshProjects.status).toBe(200)
        } finally {
            await fixture.cleanup()
        }
    })

    it('settles automatic demo publications locally with a simulated receipt', async () => {
        const fixture = await setup({})
        let worker: ReturnType<typeof createPublicationWorker> | undefined
        try {
            const { cookie, body } = await fixture.createDemoSession()

            const channelsResponse = await fixture.request(
                `/api/projects/${body.projectId}/channels`,
                { cookie }
            )
            expect(channelsResponse.status).toBe(200)
            const channelsBody = (await channelsResponse.json()) as {
                channels: readonly { id: string }[]
            }
            const channelId = channelsBody.channels[0]?.id
            expect(channelId).toBeDefined()

            const created = await fixture.request(`/api/projects/${body.projectId}/posts`, {
                cookie,
                method: 'POST',
                body: {
                    title: 'Due now',
                    sourceContent: {
                        body: { format: 'plain_text', text: 'A due automatic demo post.' },
                        media: [],
                    },
                    publications: [
                        {
                            channelId,
                            deliveryMode: 'automatic',
                            scheduledAt: Date.now() + 1_000,
                        },
                    ],
                },
            })
            expect(created.status).toBe(201)
            const createdBody = (await created.json()) as {
                publications: readonly { id: string }[]
            }
            const publicationId = createdBody.publications[0]?.id
            expect(publicationId).toBeDefined()

            worker = createPublicationWorker({
                database: fixture.database,
                publisherStore: fixture.publisher.publisherStore,
                publisherCredentialStore: fixture.publisher.credentialStore,
                builtInProviderRegistry: { resolve: () => null },
                simulatePublication: async ({ projectId, publicationId: id }) =>
                    (await fixture.service.isDemoProject(projectId))
                        ? {
                              externalId: `demo-${id}`,
                              externalUrl: `demo://postdot.demo/publications/${id}`,
                          }
                        : null,
            })
            await worker.processDueEvents(Date.now() + 5_000)

            const row = await fixture.database.sql
                .statement<
                    { state: string; externalId: string | null; externalUrl: string | null },
                    [string]
                >(
                    'select state as state, external_id as externalId, external_url as externalUrl from publications where id = ?1'
                )
                .get(publicationId ?? '')
            expect(row?.state).toBe('published')
            expect(row?.externalUrl).toBe(`demo://postdot.demo/publications/${publicationId}`)
        } finally {
            await worker?.stop().catch(() => undefined)
            await fixture.cleanup()
        }
    })

    it('rejects streamed bytes beyond the declared size and the quota', async () => {
        const fixture = await setup({ maxWorkspaceMediaBytes: 10 })
        try {
            const { cookie, body } = await fixture.createDemoSession()
            const reserve = async (expectedSize: number, filename: string) => {
                const response = await fixture.request(
                    `/api/projects/${body.projectId}/media/uploads`,
                    {
                        cookie,
                        method: 'POST',
                        body: {
                            originalFilename: filename,
                            contentType: 'image/png',
                            expectedSize,
                        },
                    }
                )
                expect(response.status).toBe(201)
                return ((await response.json()) as { upload: { intentId: string } }).upload.intentId
            }

            const oversizedIntent = await reserve(1, 'declared-small.png')
            const oversized = await fixture.request(
                `/api/projects/${body.projectId}/media/uploads/${oversizedIntent}`,
                { cookie, method: 'PUT', rawBody: new Uint8Array(11).fill(3) }
            )
            expect(oversized.status).toBe(413)
            expect(((await oversized.json()) as { error: { code: string } }).error.code).toBe(
                'demo_media_quota_exceeded'
            )
            expect(
                await fixture.service.countWorkspaceMediaBytes(body.workspace.id)
            ).toBeLessThanOrEqual(10)

            const honestIntent = await reserve(5, 'honest.png')
            const honest = await fixture.request(
                `/api/projects/${body.projectId}/media/uploads/${honestIntent}`,
                { cookie, method: 'PUT', rawBody: new Uint8Array(5).fill(4) }
            )
            expect(honest.status).toBe(200)
        } finally {
            await fixture.cleanup()
        }
    })

    it('serializes concurrent reservations so they cannot race past the quota', async () => {
        const fixture = await setup({ maxWorkspaceMediaBytes: 10 })
        try {
            const { cookie, body } = await fixture.createDemoSession()
            const attempts = await Promise.all(
                Array.from({ length: 5 }, (_, index) =>
                    fixture.request(`/api/projects/${body.projectId}/media/uploads`, {
                        cookie,
                        method: 'POST',
                        body: {
                            originalFilename: `race-${index}.png`,
                            contentType: 'image/png',
                            expectedSize: 6,
                        },
                    })
                )
            )
            const statuses = attempts.map(response => response.status).sort()
            expect(statuses).toEqual([201, 413, 413, 413, 413])
        } finally {
            await fixture.cleanup()
        }
    })

    it('deletes URL imports that land over the remaining quota', async () => {
        const fixture = await setup({ maxWorkspaceMediaBytes: 10, importBytes: 11 })
        try {
            const { cookie, body } = await fixture.createDemoSession()
            const response = await fixture.request(
                `/api/projects/${body.projectId}/media/imports/url`,
                {
                    cookie,
                    method: 'POST',
                    body: { url: 'https://example.test/image.png' },
                }
            )
            expect(response.status).toBe(413)
            expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
                'demo_media_quota_exceeded'
            )
            expect(await fixture.service.countWorkspaceMediaBytes(body.workspace.id)).toBe(0)
        } finally {
            await fixture.cleanup()
        }
    })

    it('refuses webhook and feed creation in demo mode', async () => {
        const fixture = await setup({})
        try {
            const { cookie, body } = await fixture.createDemoSession()

            const webhook = await fixture.request(`/api/projects/${body.projectId}/webhooks`, {
                cookie,
                method: 'POST',
                body: { url: 'https://example.test/hook', events: ['post.created'] },
            })
            expect(webhook.status).toBe(403)
            expect(((await webhook.json()) as { error: { code: string } }).error.code).toBe(
                'demo_mode_disabled'
            )

            const feed = await fixture.request(`/api/projects/${body.projectId}/feeds`, {
                cookie,
                method: 'POST',
                body: { url: 'https://example.test/feed.xml' },
            })
            expect(feed.status).toBe(403)
            expect(((await feed.json()) as { error: { code: string } }).error.code).toBe(
                'demo_mode_disabled'
            )
        } finally {
            await fixture.cleanup()
        }
    })

    it('settles demo replies and first comments locally with zero outbound calls', async () => {
        const fixture = await setup({})
        try {
            const { body } = await fixture.createDemoSession()
            const member = await fixture.database.sql
                .statement<{ userId: string }, [string]>(
                    `select member.user_id as userId
                     from workspaces
                     inner join member on member.organization_id = workspaces.organization_id
                     where workspaces.id = ?1
                     limit 1`
                )
                .get(body.workspace.id)
            const subjectId = member?.userId
            expect(subjectId).toBeDefined()
            const published = await fixture.database.sql
                .statement<{ id: string }, [string]>(
                    `select id from publications
                     where project_id = ?1 and state = 'published'
                     order by created_at, id
                     limit 1`
                )
                .get(body.projectId)
            const scheduled = await fixture.database.sql
                .statement<{ id: string }, [string]>(
                    `select id from publications
                     where project_id = ?1 and state = 'scheduled' and delivery_mode = 'automatic'
                     order by created_at, id
                     limit 1`
                )
                .get(body.projectId)
            expect(published?.id).toBeDefined()
            expect(scheduled?.id).toBeDefined()

            let providerCalls = 0
            const replies = createPublicationRepliesService({
                database: fixture.database,
                publisher: fixture.publisher,
                performReply: async () => {
                    providerCalls += 1
                    return { type: 'published' }
                },
                isDemoProject: projectId => fixture.service.isDemoProject(projectId),
            })
            // Make the seeded Bluesky publication look like a simulated
            // automatic publication attached to the seeded demo connection,
            // so the reply is fully eligible apart from the sandbox check.
            const blueskyPublication = await fixture.database.sql
                .statement<{ id: string; channelId: string }, [string, string]>(
                    `select p.id as id, p.channel_id as channelId
                     from publications as p
                     inner join publishers as b
                         on b.channel_id = p.channel_id and b.workspace_id = ?2 and b.kind = 'bluesky'
                     where p.project_id = ?1 and p.state = 'published'
                     order by p.created_at, p.id
                     limit 1`
                )
                .get(body.projectId, body.workspace.id)
            expect(blueskyPublication?.id).toBeDefined()
            await fixture.database.sql
                .statement(
                    `update publications
                     set delivery_mode = 'automatic', external_id = 'root'
                     where id = ?1`
                )
                .run(blueskyPublication!.id)
            const connection = await fixture.database.sql
                .statement<
                    { connectionId: string; credentialId: string; accountId: string },
                    [string]
                >(
                    `select c.id as connectionId, c.credential_id as credentialId,
                            k.external_account_id as accountId
                     from publisher_connections as c
                     inner join publisher_credentials as k on k.id = c.credential_id
                     inner join publishers as b on b.id = c.publisher_id
                     where b.channel_id = ?1
                     limit 1`
                )
                .get(blueskyPublication!.channelId)
            expect(connection?.connectionId).toBeDefined()
            const actor = await fixture.database.sql
                .statement<{ id: string }, [string, string]>(
                    'select id from actors where project_id = ?1 and subject_id = ?2 limit 1'
                )
                .get(body.projectId, subjectId!)
            expect(actor?.id).toBeDefined()
            const replyId = crypto.randomUUID()
            const replyNow = Date.now()
            await fixture.database.sql
                .statement(
                    `insert into publication_comment_replies
                         (id, project_id, publication_id, actor_id, root_uri, parent_uri, text,
                          connection_id, credential_id, provider_id, account_id, instance_origin,
                          record_key, state, attempts, created_at, updated_at)
                     values (?1, ?2, ?3, ?4, ?5, ?6, 'A demo reply', ?7, ?8, 'bluesky', ?9, null,
                             'demo-reply-1', 'pending', 0, ?10, ?10)`
                )
                .run(
                    replyId,
                    body.projectId,
                    blueskyPublication!.id,
                    actor!.id,
                    'at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/app.bsky.feed.post/root',
                    'at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/app.bsky.feed.post/root',
                    connection!.connectionId,
                    connection!.credentialId,
                    connection!.accountId,
                    replyNow
                )
            await replies.processDueEvent(body.projectId)
            // Zero outbound calls is the security property: the reply refuses
            // safely because a demo receipt cannot be addressed by a real
            // provider, and the service-level sandbox short-circuits dispatch
            // before any provider engagement if eligibility ever passes.
            expect(providerCalls).toBe(0)
            const settledReply = await replies.store.get(replyId)
            expect(settledReply?.state).toBe('failed')

            const firstComments = createPublicationFirstCommentService({
                database: fixture.database,
                publisher: fixture.publisher,
                performComment: async () => {
                    providerCalls += 1
                    return { type: 'published' }
                },
                isDemoProject: projectId => fixture.service.isDemoProject(projectId),
            })
            const saved = await firstComments.store.save({
                projectId: body.projectId,
                publicationId: scheduled!.id,
                subjectId: subjectId!,
                text: 'A demo first comment',
                delaySeconds: 0,
                expectedRevision: 0,
                recordKey: 'demo-first-comment-1',
                now: Date.now(),
            })
            expect(saved.kind).toBe('saved')
            if (saved.kind !== 'saved') throw new Error('first comment was not saved')
            // Force the saved work due: normally the parent publication's
            // settlement promotes it, which the sandbox test does not need.
            const revisionId = crypto.randomUUID()
            const scheduledChannel = await fixture.database.sql
                .statement<{ channelId: string }, [string]>(
                    'select channel_id as channelId from publications where id = ?1'
                )
                .get(scheduled!.id)
            const scheduledConnection = await fixture.database.sql
                .statement<{ connectionId: string; credentialId: string }, [string]>(
                    `select c.id as connectionId, c.credential_id as credentialId
                     from publisher_connections as c
                     inner join publishers as b on b.id = c.publisher_id
                     where b.channel_id = ?1
                     limit 1`
                )
                .get(scheduledChannel!.channelId)

            expect(scheduledConnection?.connectionId).toBeDefined()
            await fixture.database.sql
                .statement(
                    `update publication_first_comments
                     set state = 'pending', due_at = ?1, root_uri = ?2,
                         account_id = ?3, credential_id = ?4,
                         execution_revision_id = ?5, connection_id = ?6
                     where id = ?7`
                )
                .run(
                    Date.now() - 1_000,
                    'at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/app.bsky.feed.post/root',
                    'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
                    scheduledConnection!.credentialId,
                    revisionId,
                    scheduledConnection!.connectionId,
                    saved.firstComment.id
                )
            await firstComments.processDueEvent(body.projectId)
            // Same safe refusal as replies: zero outbound calls, and the
            // service sandbox would short-circuit dispatch if the work ever
            // became eligible with a provider-shaped root.
            expect(providerCalls).toBe(0)
            const settledComment = await firstComments.store.get(
                body.projectId,
                scheduled!.id,
                subjectId!
            )
            expect(settledComment?.state).toBe('failed')
        } finally {
            await fixture.cleanup()
        }
    })

    it('never reaps a real workspace that merely has a demo-like slug', async () => {
        const fixture = await setup({ ttlMs: 4 * hour })
        try {
            const demo = await fixture.createDemoSession()
            // A look-alike workspace: demo- slug, but no demo marker.
            const lookAlikeOrg = crypto.randomUUID()
            const lookAlikeWorkspace = crypto.randomUUID()
            const past = Date.now() - 5 * hour
            await fixture.database.sql
                .statement(
                    `insert into organization (id, name, slug, metadata, created_at)
                     values (?1, ?2, ?3, ?4, ?5)`
                )
                .run(
                    lookAlikeOrg,
                    'Demo look-alike',
                    'demo-look-alike',
                    JSON.stringify({ postdotResource: 'workspace' }),
                    past
                )
            await fixture.database.sql
                .statement(
                    `insert into workspaces (id, organization_id, name, slug, created_at, updated_at)
                     values (?1, ?2, ?3, ?4, ?5, ?5)`
                )
                .run(lookAlikeWorkspace, lookAlikeOrg, 'Demo look-alike', 'demo-look-alike', past)
            await fixture.database.sql
                .statement('update workspaces set created_at = ?1 where id = ?2')
                .run(past, demo.body.workspace.id)

            expect(await fixture.service.purgeExpired()).toBe(1)

            const survivor = await fixture.database.sql
                .statement<{ id: string }, [string]>('select id from workspaces where id = ?1')
                .get(lookAlikeWorkspace)
            expect(survivor).not.toBeNull()
        } finally {
            await fixture.cleanup()
        }
    })
})
