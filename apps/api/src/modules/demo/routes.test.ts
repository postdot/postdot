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
    const app = createApp({
        auth,
        database,
        publisher,
        media,
        mediaPublicDelivery: createMediaPublicDelivery({
            baseURL,
            signingSecret: mediaPublicUrlSecret,
        }),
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
        init: { readonly cookie?: string; readonly method?: string; readonly body?: unknown } = {}
    ): Promise<Response> =>
        app.handle(
            new Request(`${baseURL}${path}`, {
                method: init.method ?? 'GET',
                headers: {
                    ...(init.cookie === undefined ? {} : { cookie: init.cookie }),
                    ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
                    origin: baseURL,
                },
                ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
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

    it('keeps visitor workspaces isolated from each other', async () => {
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
    })

    it('reset wipes and re-seeds only the caller workspace', async () => {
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
            expect(projectsBody.projects.map(project => project.id)).toEqual([resetBody.projectId])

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
    })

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
})
