import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000

async function createFixture() {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, { baseURL, secret, access, allowAdditionalSignups: true })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(5),
        publisherEncryptionKeyId: 'test-v1',
    })
    const app = createApp({ auth, access, database, publisher, manualStore: { now: () => now } })
    const signUp = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email: 'threads@postdot.local',
                name: 'Thread Writer',
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    expect(signUp.status).toBe(200)
    const cookie = signUp.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
    async function call(path: string, init: RequestInit = {}) {
        const headers = new Headers(init.headers)
        headers.set('cookie', cookie)
        if (init.body !== undefined) headers.set('content-type', 'application/json')
        const response = await app.handle(new Request(`${baseURL}${path}`, { ...init, headers }))
        return { status: response.status, body: (await response.json()) as any }
    }
    const project = await call('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'Threads' }),
    })
    const projectId = project.body.project.id as string
    const channel = async (body: Record<string, unknown>) =>
        (
            await call(`/api/projects/${projectId}/channels`, {
                method: 'POST',
                body: JSON.stringify(body),
            })
        ).body.channel.id as string
    return { database, call, projectId, channel }
}

describe('post pending quotes', () => {
    it('keeps a quote on the post once, lists it and removes it', async () => {
        const { database, call, projectId, channel } = await createFixture()
        try {
            const channelId = await channel({ name: 'X', profile: 'x', executionMode: 'manual' })
            const created = await call(`/api/projects/${projectId}/posts`, {
                method: 'POST',
                body: JSON.stringify({
                    sourceContent: { body: { text: 'Hello', format: 'plain_text' }, media: [] },
                    publications: [{ channelId, deliveryMode: 'manual' }],
                }),
            })
            expect(created.status).toBe(201)
            const path = `/api/projects/${projectId}/posts/${created.body.post.id}/pending-quotes`
            expect(await call(path)).toEqual({ status: 200, body: { pendingQuotes: [] } })

            const quote = { label: "Quote from the founder's account", text: ' Big milestone. ' }
            const added = await call(path, { method: 'POST', body: JSON.stringify(quote) })
            expect(added.status).toBe(200)
            expect(added.body.pendingQuotes).toEqual([
                {
                    id: expect.any(String),
                    label: "Quote from the founder's account",
                    text: 'Big milestone.',
                    createdAt: now,
                },
            ])
            const again = await call(path, { method: 'POST', body: JSON.stringify(quote) })
            expect(again.body.pendingQuotes).toHaveLength(1)
            expect(
                (
                    await call(path, {
                        method: 'POST',
                        body: JSON.stringify({ label: '', text: '  ' }),
                    })
                ).status
            ).toBe(422)

            const id = added.body.pendingQuotes[0].id as string
            const removed = await call(`${path}/${id}`, { method: 'DELETE' })
            expect(removed).toEqual({ status: 200, body: { pendingQuotes: [] } })
            expect(
                (await call(`/api/projects/${projectId}/posts/missing/pending-quotes`)).status
            ).toBe(404)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
