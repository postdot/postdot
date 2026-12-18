import { describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import { createUserAvatarStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import { createApp } from '../../app'
import {
    animatedPngWithText,
    jpegHasExifSegment,
    jpegWithGps,
    pngWithoutEndChunk,
} from '../../image-metadata-fixture'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const image = Uint8Array.from(
    Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=',
        'base64'
    )
)

describe('personal account HTTP boundary', () => {
    it('updates identity, isolates avatar ownership and revokes other password sessions', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-account-'))
        const database = (await openTestDatabase()).database
        const storage = createLocalMediaStore({
            storeId: 'account-test',
            rootDirectory: directory,
            maxObjectBytes: 6 * 1024 * 1024,
        })
        const app = createApp({
            database,
            auth: createAuth(database, {
                baseURL,
                secret: 'account-test-secret-with-at-least-32-characters',
            }),
            publisher: createPublisherRuntime(database, {
                apiOrigin: baseURL,
                webOrigin: baseURL,
                publisherEncryptionKey: new Uint8Array(32).fill(5),
                publisherEncryptionKeyId: 'test',
            }),
            avatars: createUserAvatarStore(database, storage),
        })
        const request = (path: string, cookie = '', body?: unknown, method = 'POST') =>
            app.handle(
                new Request(`${baseURL}${path}`, {
                    method: body === undefined && method === 'POST' ? 'GET' : method,
                    headers: { cookie, origin: baseURL, 'content-type': 'application/json' },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
            )
        const cookieFrom = (response: Response) =>
            response.headers.get('set-cookie')!.split(';')[0]!
        const upload = (cookie: string, bytes = image, origin = baseURL) =>
            app.handle(
                new Request(`${baseURL}/api/account/avatar`, {
                    method: 'POST',
                    headers: { cookie, origin, 'content-type': 'image/png' },
                    body: new Uint8Array(bytes),
                })
            )
        try {
            const signUp = await request('/api/auth/sign-up/email', '', {
                name: 'Account Operator',
                email: 'account@postdot.local',
                password: 'original-account-password',
            })
            expect(signUp.status).toBe(200)
            let cookie = cookieFrom(signUp)
            const second = await request('/api/auth/sign-in/email', '', {
                email: 'account@postdot.local',
                password: 'original-account-password',
            })
            const otherCookie = cookieFrom(second)
            expect((await upload('')).status).toBe(401)
            expect((await upload(cookie, image, 'https://other.example')).status).toBe(403)
            expect((await upload(cookie, new TextEncoder().encode('<svg></svg>'))).status).toBe(400)
            expect((await upload(cookie, new Uint8Array(5 * 1024 * 1024 + 1))).status).toBe(413)
            expect((await request('/api/auth/update-user', cookie, { name: ' ' })).status).toBe(400)
            expect(
                (await request('/api/auth/update-user', cookie, { name: 'Changed Operator' }))
                    .status
            ).toBe(200)
            const firstAvatar = await upload(cookie)
            expect(firstAvatar.status).toBe(200)
            const firstUrl = ((await firstAvatar.json()) as { image: string }).image
            expect((await request(firstUrl, '')).status).toBe(401)
            const opened = await request(firstUrl, cookie)
            expect(opened.headers.get('content-type')).toBe('image/png')
            expect(new Uint8Array(await opened.arrayBuffer())).toEqual(image)
            const replacement = await upload(cookie)
            expect(replacement.status).toBe(200)
            expect((await request(firstUrl, cookie)).status).toBe(404)
            const session = (await (await request('/api/auth/get-session', cookie)).json()) as {
                user: { name: string; image: string | null }
            }
            expect(session.user.name).toBe('Changed Operator')
            expect(session.user.image).toBe(((await replacement.json()) as { image: string }).image)
            expect(
                (
                    await request('/api/auth/update-user', cookie, {
                        image: 'https://other.example/image.png',
                    })
                ).status
            ).toBe(400)
            const wrongPassword = await request('/api/auth/change-password', cookie, {
                currentPassword: 'wrong-password',
                newPassword: 'replacement-password',
                revokeOtherSessions: true,
            })
            expect(wrongPassword.status).toBe(400)
            const changed = await request('/api/auth/change-password', cookie, {
                currentPassword: 'original-account-password',
                newPassword: 'replacement-password',
                revokeOtherSessions: true,
            })
            expect(changed.status).toBe(200)
            cookie = cookieFrom(changed)
            expect(await (await request('/api/auth/get-session', otherCookie)).json()).toBeNull()
            expect(
                (
                    (await (await request('/api/auth/get-session', cookie)).json()) as {
                        user: { name: string }
                    }
                ).user.name
            ).toBe('Changed Operator')
            expect((await request('/api/account/avatar', cookie, undefined, 'DELETE')).status).toBe(
                200
            )
            expect(
                (
                    (await (await request('/api/auth/get-session', cookie)).json()) as {
                        user: { image: string | null }
                    }
                ).user.image
            ).toBeNull()
        } finally {
            await closeTestDatabase(database)
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('removes location metadata before an avatar is persisted', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-account-avatar-'))
        const database = (await openTestDatabase()).database
        const storage = createLocalMediaStore({
            storeId: 'account-metadata-test',
            rootDirectory: directory,
            maxObjectBytes: 6 * 1024 * 1024,
        })
        const app = createApp({
            database,
            auth: createAuth(database, {
                baseURL,
                secret: 'account-test-secret-with-at-least-32-characters',
            }),
            publisher: createPublisherRuntime(database, {
                apiOrigin: baseURL,
                webOrigin: baseURL,
                publisherEncryptionKey: new Uint8Array(32).fill(5),
                publisherEncryptionKeyId: 'test',
            }),
            avatars: createUserAvatarStore(database, storage),
        })
        const upload = (cookie: string, bytes: Uint8Array) =>
            app.handle(
                new Request(`${baseURL}/api/account/avatar`, {
                    method: 'POST',
                    headers: {
                        cookie,
                        origin: baseURL,
                        'content-type': 'application/octet-stream',
                    },
                    body: new Uint8Array(bytes),
                })
            )
        const read = (cookie: string, path: string) =>
            app.handle(new Request(`${baseURL}${path}`, { headers: { cookie } }))
        try {
            const signUp = await app.handle(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', origin: baseURL },
                    body: JSON.stringify({
                        name: 'Avatar Operator',
                        email: 'avatar@postdot.local',
                        password: 'avatar-owner-password',
                    }),
                })
            )
            expect(signUp.status).toBe(200)
            const cookie = signUp.headers.get('set-cookie')!.split(';')[0]!

            const photo = await jpegWithGps(1)
            const uploaded = await upload(cookie, photo)
            expect(uploaded.status).toBe(200)
            const { image: photoUrl } = (await uploaded.json()) as { image: string }
            const delivered = await read(cookie, photoUrl)
            expect(delivered.headers.get('content-type')).toBe('image/jpeg')
            const stored = new Uint8Array(await delivered.arrayBuffer())
            expect(jpegHasExifSegment(stored)).toBe(false)
            expect(stored.byteLength).toBeLessThan(photo.byteLength)

            // Truncated bytes carry no metadata signature, so the stripper
            // passes them through and the upload still succeeds.
            const truncated = pngWithoutEndChunk(4, 2)
            const bailed = await upload(cookie, truncated)
            expect(bailed.status).toBe(200)
            const { image: bailedUrl } = (await bailed.json()) as { image: string }
            expect(new Uint8Array(await (await read(cookie, bailedUrl)).arrayBuffer())).toEqual(
                truncated
            )

            // Animated avatars are refused before stripping: the avatar store
            // rejects them outright, so no strip work happens first.
            expect((await upload(cookie, animatedPngWithText(4, 2))).status).toBe(400)

            // Metadata that survives a failed strip is refused, never stored.
            const corrupt = photo.subarray(0, Math.floor(photo.byteLength * 0.6))
            const refused = await upload(cookie, corrupt)
            expect(refused.status).toBe(400)
            expect(await refused.json()).toMatchObject({ error: { code: 'avatar_metadata' } })
        } finally {
            await closeTestDatabase(database)
            await rm(directory, { recursive: true, force: true })
        }
    })
})
