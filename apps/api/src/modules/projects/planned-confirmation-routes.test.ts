import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000
const source = (text: string) => ({ body: { text, format: 'plain_text' }, media: [] })

interface EditorState {
    publication: { id: string; state: string; updatedAt: number }
    draft: { revision: number }
}

async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
    const f = await setup()
    try {
        await run(f)
    } finally {
        await closeTestDatabase(f.database)
    }
}

async function setup() {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'planned-confirmation-secret-over-thirty-two-characters',
        access,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'planned-confirmation',
    })
    const app = createApp({
        database,
        access,
        auth,
        publisher,
        manualStore: { now: () => now },
    })
    let cookie = ''
    const call = (path: string, method = 'GET', body?: unknown) =>
        app.handle(
            new Request(origin + path, {
                method,
                headers: { origin, 'content-type': 'application/json', cookie },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )

    const signup = await call('/api/auth/sign-up/email', 'POST', {
        name: 'Confirmation operator',
        email: 'planned-confirmation@postdot.local',
        password: 'planned-confirmation-password-123',
    })
    expect(signup.status).toBe(200)
    cookie = signup.headers.get('set-cookie')!.split(';', 1)[0]!

    const created = await call('/api/projects', 'POST', { name: 'Confirmation' })
    expect(created.status).toBe(201)
    const projectId = ((await created.json()) as { project: { id: string } }).project.id
    const root = `/api/projects/${projectId}`

    const channelIds: string[] = []
    for (const name of ['First', 'Second', 'Third']) {
        const response = await call(`${root}/channels`, 'POST', { name })
        expect(response.status).toBe(201)
        channelIds.push(((await response.json()) as { channel: { id: string } }).channel.id)
    }

    // The composer's own shape: every channel dated, every channel still Planned.
    const posted = await call(`${root}/posts`, 'POST', {
        sourceContent: source('The week in field notes'),
        publications: channelIds.map(channelId => ({
            channelId,
            deliveryMode: 'manual',
            scheduledAt: now + 60_000,
            planned: true,
        })),
    })
    expect(posted.status).toBe(201)
    const { post, publications } = (await posted.json()) as {
        post: { id: string }
        publications: { id: string; state: string }[]
    }

    const editor = async (publicationId: string): Promise<EditorState> => {
        const response = await call(`${root}/publications/${publicationId}/editor`)
        expect(response.status).toBe(200)
        return ((await response.json()) as { editor: EditorState }).editor
    }
    const promote = (publicationId: string, body: Record<string, unknown>) =>
        call(`${root}/publications/${publicationId}/draft/promote`, 'POST', body)

    return { database, call, projectId, root, post, publications, editor, promote }
}

/**
 * QA N3: a post is Planned while any of its channels is. Confirming one channel is a choice
 * about that channel, so the route schedules that publication alone and the siblings stay
 * Planned, which is what the queue and the confirm progress count read.
 */
test('confirming one planned channel schedules it alone and leaves its siblings planned', async () => {
    await fixture(async f => {
        for (const publication of f.publications) {
            expect(await f.editor(publication.id).then(editor => editor.publication.state)).toBe(
                'planned'
            )
        }
        const confirming = f.publications[0]!
        const before = await f.editor(confirming.id)

        const response = await f.promote(confirming.id, {
            expectedRevision: before.draft.revision,
            expectedPublicationUpdatedAt: before.publication.updatedAt,
        })
        expect(response.status).toBe(200)
        const confirmed = (await response.json()) as { editor: EditorState }
        expect(confirmed.editor.publication.state).toBe('scheduled')

        const states = await Promise.all(
            f.publications.map(publication =>
                f.editor(publication.id).then(editor => editor.publication.state)
            )
        )
        expect(states).toEqual(['scheduled', 'planned', 'planned'])
    })
})

/**
 * QA N4: a confirm sent with a stale view of the publication is refused rather than applied, so
 * the composer reloads and confirms again instead of showing a state the server never took.
 */
test('a confirm carrying a stale publication refuses with a write conflict', async () => {
    await fixture(async f => {
        const publication = f.publications[1]!
        const editor = await f.editor(publication.id)

        const response = await f.promote(publication.id, {
            expectedRevision: editor.draft.revision,
            expectedPublicationUpdatedAt: editor.publication.updatedAt + 1,
        })
        expect(response.status).toBe(409)
        expect(await response.json()).toMatchObject({ error: { code: 'write_conflict' } })
        expect((await f.editor(publication.id)).publication.state).toBe('planned')
    })
})
