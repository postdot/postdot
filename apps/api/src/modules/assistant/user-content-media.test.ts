import { expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createMediaAssetStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import { previewFixturePng } from '../../../../../packages/db/src/image-preview-fixture'
import { createApp } from '../../app'
import { createMediaPublicDelivery } from '../media/public-delivery'
import { createPublisherRuntime } from '../publishers/runtime'
import { loadAssistantMediaImage } from './user-content'

const baseURL = 'http://localhost:3000'
const now = 1_800_000_000_000

it('reads only previews the person can access through the real media route', async () => {
    const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-assistant-media-'))
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL,
        secret: 'postdot-test-secret-with-at-least-32-characters',
        access,
        allowAdditionalSignups: true,
    })
    let nextId = 0
    const app = createApp({
        auth,
        access,
        database,
        publisher: createPublisherRuntime(database, {
            apiOrigin: baseURL,
            webOrigin: 'http://localhost:5173',
            publisherEncryptionKey: new Uint8Array(32).fill(9),
            publisherEncryptionKeyId: 'test-v1',
        }),
        media: createMediaAssetStore(
            database,
            createLocalMediaStore({
                storeId: 'local-test',
                rootDirectory,
                maxObjectBytes: 10 * 1024 * 1024,
            }),
            { now: () => now, createId: () => `media-id-${++nextId}`, deletionGracePeriodMs: 1 }
        ),
        mediaPublicDelivery: createMediaPublicDelivery({
            baseURL,
            signingSecret: 'postdot-media-public-url-secret-with-at-least-32-characters',
            now: () => now,
        }),
        manualStore: { now: () => now },
    })
    const request = (path: string, cookie: string, init: RequestInit = {}) => {
        const headers = new Headers(init.headers)
        headers.set('cookie', cookie)
        if (typeof init.body === 'string') headers.set('content-type', 'application/json')
        return app.handle(new Request(`${baseURL}${path}`, { ...init, headers }))
    }
    async function signUp(email: string) {
        const response = await app.handle(
            new Request(`${baseURL}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: baseURL },
                body: JSON.stringify({ email, name: email, password: 'correct-horse-battery' }),
            })
        )
        expect(response.status).toBe(200)
        const cookie = response.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
        const project = await request('/api/projects', cookie, {
            method: 'POST',
            body: JSON.stringify({ name: `${email} project` }),
        })
        expect(project.status).toBe(201)
        await database.sql
            .statement(
                "update member set role = 'member' where user_id <> (select id from \"user\" where email = 'owner@postdot.local')"
            )
            .run()
        return {
            cookie,
            projectId: ((await project.json()) as { project: { id: string } }).project.id,
        }
    }

    try {
        const owner = await signUp('owner@postdot.local')
        const stranger = await signUp('stranger@postdot.local')
        const bytes = previewFixturePng(40, 30)
        const reserved = await request(
            `/api/projects/${owner.projectId}/media/uploads`,
            owner.cookie,
            {
                method: 'POST',
                body: JSON.stringify({
                    originalFilename: 'cover.png',
                    defaultAccessibilityText: 'Cover',
                    expectedSize: bytes.byteLength,
                    contentType: 'image/png',
                }),
            }
        )
        expect(reserved.status).toBe(201)
        const reservation = (await reserved.json()) as {
            asset: { id: string }
            intent: { id: string }
        }
        const uploads = `/api/projects/${owner.projectId}/media/uploads/${reservation.intent.id}`
        expect(
            (
                await request(uploads, owner.cookie, {
                    method: 'PUT',
                    headers: { 'content-type': 'image/png' },
                    body: new Blob([bytes], { type: 'image/png' }),
                })
            ).status
        ).toBe(200)
        expect(
            (await request(`${uploads}/finalize`, owner.cookie, { method: 'POST' })).status
        ).toBe(200)

        const reference = {
            kind: 'media',
            projectId: owner.projectId,
            id: reservation.asset.id,
            title: 'cover.png',
        } as const
        const statuses: number[] = []
        // The person's token is swapped for their session: the route and its access checks are real.
        const as = (cookie: string) => async (outgoing: Request) => {
            const headers = new Headers(outgoing.headers)
            headers.delete('authorization')
            headers.set('cookie', cookie)
            const response = await app.handle(new Request(outgoing.url, { headers }))
            statuses.push(response.status)
            return response
        }

        const own = await loadAssistantMediaImage(reference, baseURL, 'token', as(owner.cookie))
        expect('image' in own && own.image.mimeType).toBe('image/webp')

        statuses.length = 0
        const foreign = await loadAssistantMediaImage(
            reference,
            baseURL,
            'token',
            as(stranger.cookie)
        )
        expect(foreign).toEqual({ skipped: 'unavailable' })
        expect(statuses).toHaveLength(1)
        expect([403, 404]).toContain(statuses[0]!)
    } finally {
        await closeTestDatabase(database)
        await rm(rootDirectory, { recursive: true, force: true })
    }
}, 20_000)
