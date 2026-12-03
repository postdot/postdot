import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const now = 1_800_000_000_000

async function createFixture() {
    const database = (await openTestDatabase()).database
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'test-v1',
    })
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL,
        secret: 'postdot-test-secret-with-at-least-32-characters',
        access,
        allowAdditionalSignups: true,
    })
    const app = createApp({ auth, access, database, publisher, manualStore: { now: () => now } })
    const signUp = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email: 'quotes@postdot.local',
                name: 'Quote Author',
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    const cookie = signUp.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
    async function request(path: string, init: { method?: string; body?: unknown } = {}) {
        const response = await app.handle(
            new Request(`${baseURL}${path}`, {
                method: init.method ?? 'GET',
                headers: { cookie, 'content-type': 'application/json' },
                ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
            })
        )
        return { status: response.status, body: (await response.json()) as any }
    }
    return { database, request }
}

describe('quote targets on channel versions', () => {
    it('stores a quote link, reports invalid links and refuses to schedule without a connection', async () => {
        const fixture = await createFixture()
        try {
            const project = await fixture.request('/api/projects', {
                method: 'POST',
                body: { name: 'Quotes' },
            })
            const projectId = project.body.project.id as string
            const channel = await fixture.request(`/api/projects/${projectId}/channels`, {
                method: 'POST',
                body: { name: 'X', profile: 'x' },
            })
            expect(channel.status).toBe(201)
            const channelId = channel.body.channel.id as string
            const profile = await fixture.request(
                `/api/projects/${projectId}/channels/${channelId}/profile`
            )
            expect(profile.body.active.profile.contentSchema.properties).toHaveProperty('quoteUrl')

            const post = await fixture.request(`/api/projects/${projectId}/posts`, {
                method: 'POST',
                body: {
                    sourceContent: {
                        body: { text: 'Quoting a friend', format: 'plain_text' },
                        media: [],
                    },
                    publications: [
                        {
                            channelId,
                            deliveryMode: 'automatic',
                            targetContent: { text: 'Quoting a friend', media: [] },
                        },
                    ],
                },
            })
            expect(post.status).toBe(201)
            const publicationId = post.body.publications[0].id as string
            const draftPath = `/api/projects/${projectId}/publications/${publicationId}/draft`

            const invalid = await fixture.request(draftPath, {
                method: 'PATCH',
                body: {
                    expectedRevision: 1,
                    targetContent: {
                        text: 'Quoting a friend',
                        media: [],
                        quoteUrl: 'https://example.com/not-a-post',
                    },
                },
            })
            expect(invalid.status).toBe(200)
            expect(invalid.body.editor.draft.validationIssues).toContainEqual(
                expect.objectContaining({ path: '/quoteUrl', code: 'quote.url_invalid' })
            )

            const saved = await fixture.request(draftPath, {
                method: 'PATCH',
                body: {
                    expectedRevision: 2,
                    targetContent: {
                        text: 'Quoting a friend',
                        media: [],
                        quoteUrl: 'https://x.com/postdot/status/1790000000000000001',
                    },
                },
            })
            expect(saved.status).toBe(200)
            expect(saved.body.editor.draft.content.quoteUrl).toBe(
                'https://x.com/postdot/status/1790000000000000001'
            )
            expect(saved.body.editor.draft.validationIssues).toEqual([])

            const promoted = await fixture.request(`${draftPath}/promote`, {
                method: 'POST',
                body: { expectedRevision: 3, scheduledAt: now + 3_600_000 },
            })
            expect(promoted.status).toBeGreaterThanOrEqual(400)
            expect(JSON.stringify(promoted.body)).toContain('Connect the channel account')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})
