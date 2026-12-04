import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import {
    structureAcknowledgementHeader,
    structureRefusal,
    structuredTextHeader,
    type StructureWarning,
} from './structure-warnings'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000

const markedText = `[Post 1/3 - attach cover.png]
Most schedulers glue a rewrite button onto a text box.

[Post 2/3]
The hard part is keeping a live queue safe.

[Post 3/3]
Still alpha. Links in reply.

[Reply]
Docs: https://postdot.app/docs/

---

[Quote-tweet from the founder's account]
Big milestone on Postdot.`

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

const postBody = (text: string, channelIds: readonly string[]) =>
    JSON.stringify({
        sourceContent: { body: { text, format: 'plain_text' }, media: [] },
        publications: channelIds.map(channelId => ({ channelId, deliveryMode: 'manual' })),
    })

describe('structure warnings (GH #147)', () => {
    it('warns with a proposed split on a channel with threads, and only there', async () => {
        const fixture = await createFixture()
        try {
            const x = await fixture.channel({
                name: 'X by hand',
                profile: 'x',
                executionMode: 'manual',
            })
            const generic = await fixture.channel({ name: 'Newsletter' })
            const created = await fixture.call(`/api/projects/${fixture.projectId}/posts`, {
                method: 'POST',
                body: postBody(markedText, [x, generic]),
            })
            expect(created.status).toBe(201)
            expect(created.body.structureWarnings).toHaveLength(1)
            const [warning] = created.body.structureWarnings
            expect(warning).toMatchObject({
                code: 'structure_in_text',
                channelId: x,
                field: 'source',
            })
            // Published by hand: no first comment, so the reply closes the thread.
            expect(warning.proposal.messages.map((item: { text: string }) => item.text)).toEqual([
                'Most schedulers glue a rewrite button onto a text box.',
                'The hard part is keeping a live queue safe.',
                'Still alpha. Links in reply.',
                'Docs: https://postdot.app/docs/',
            ])
            expect(warning.proposal.messages[0].note).toBe('attach cover.png')
            expect(warning.proposal.firstComment).toBeNull()
            expect(warning.proposal.separatePosts).toEqual([
                {
                    label: "Quote-tweet from the founder's account",
                    text: 'Big milestone on Postdot.',
                },
            ])

            const ordinary = await fixture.call(`/api/projects/${fixture.projectId}/posts`, {
                method: 'POST',
                body: postBody('Mix 1/2 cup flour.\n\n---\n\nThen 2/3 cup sugar.', [x]),
            })
            expect(ordinary.status).toBe(201)
            expect(ordinary.body.structureWarnings).toBeUndefined()

            const publicationId = created.body.publications.find(
                (item: { channelId: string }) => item.channelId === x
            ).id
            const editor = await fixture.call(
                `/api/projects/${fixture.projectId}/publications/${publicationId}/editor`
            )
            const saved = await fixture.call(
                `/api/projects/${fixture.projectId}/publications/${publicationId}/draft`,
                {
                    method: 'PATCH',
                    body: JSON.stringify({
                        expectedRevision: editor.body.editor.draft.revision,
                        targetContent: {
                            ...editor.body.editor.draft.content,
                            text: 'Most schedulers glue a rewrite button onto a text box.',
                            thread: [{ text: 'The hard part is keeping a live queue safe.' }],
                        },
                    }),
                }
            )
            expect(saved.status).toBe(200)
            expect(saved.body.structureWarnings).toBeUndefined()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('refuses a strict caller and writes nothing', async () => {
        const fixture = await createFixture()
        try {
            const x = await fixture.channel({
                name: 'X by hand',
                profile: 'x',
                executionMode: 'manual',
            })
            const refused = await fixture.call(`/api/projects/${fixture.projectId}/posts`, {
                method: 'POST',
                headers: { 'postdot-structured-text': 'require' },
                body: postBody(markedText, [x]),
            })
            expect(refused.status).toBe(422)
            expect(refused.body.error.code).toBe('structured_text_required')
            expect(refused.body.error.message).toContain('separate post')
            expect(refused.body.error.structureWarnings).toHaveLength(1)
            const listed = await fixture.call(`/api/projects/${fixture.projectId}/publications`)
            expect(listed.body.publications).toHaveLength(0)

            const structured = await fixture.call(`/api/projects/${fixture.projectId}/posts`, {
                method: 'POST',
                headers: { 'postdot-structured-text': 'require' },
                body: postBody('Most schedulers glue a rewrite button onto a text box.', [x]),
            })
            expect(structured.status).toBe(201)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it.each([
        ['slash-numbered list', '1/ Five apples\n\n2/ Four pears\n\n3/ Three peaches'],
        ['scores separated by a blank line', 'The scores\n\n1/2 at home\n\n2/2 away'],
        ['part labels', '(Part 1) Preparation\n(Part 2) Cleanup'],
        ['quote label', 'A line from the book\n[Quote] An early start.'],
        ['short quote label', 'A note on the result\n[QT] An early start.'],
    ])(
        'keeps intentional single-post text after acknowledging the warning for %s',
        async (_label, text) => {
            const fixture = await createFixture()
            try {
                const channel = await fixture.channel({
                    name: 'X by hand',
                    profile: 'x',
                    executionMode: 'manual',
                })
                const path = `/api/projects/${fixture.projectId}/posts`
                const headers = { 'postdot-structured-text': 'require' }
                const create = (copy: string, acknowledgement?: string) =>
                    fixture.call(path, {
                        method: 'POST',
                        headers: {
                            ...headers,
                            ...(acknowledgement === undefined
                                ? {}
                                : { 'postdot-structured-text-acknowledgement': acknowledgement }),
                        },
                        body: postBody(copy, [channel]),
                    })
                const refusal = await create(text)
                expect(refusal.status).toBe(422)
                const { structureAcknowledgement, structureWarnings } = refusal.body.error
                expect(structureAcknowledgement).toMatch(/^[a-f0-9]{64}$/)
                const modified = await create(text + '\n', structureAcknowledgement)
                expect(modified.status).toBe(422)
                expect(modified.body.error.structureWarnings).toEqual(structureWarnings)
                expect(modified.body.error.structureAcknowledgement).not.toBe(
                    structureAcknowledgement
                )
                expect((await create(text, '0'.repeat(64))).status).toBe(422)
                const created = await create(text, structureAcknowledgement)
                expect(created.status).toBe(201)
                expect(created.body.structureWarnings).toEqual(structureWarnings)
                expect(created.body.post.sourceContent.body.text).toBe(text)
                const listed = await fixture.call(`/api/projects/${fixture.projectId}/publications`)
                expect(listed.body.publications).toHaveLength(1)
            } finally {
                await closeTestDatabase(fixture.database)
            }
        }
    )
})

describe('structure acknowledgement binding (GH #154)', () => {
    const warning = (channelId: string): StructureWarning => ({
        code: 'structure_in_text',
        message: 'This text may contain thread, reply or quote markers.',
        channelId,
        field: 'source',
        proposal: {
            messages: [
                { text: '1/ First', note: null },
                { text: '2/ Second', note: null },
            ],
            firstComment: null,
            separatePosts: [],
        },
    })
    const body = { sourceContent: { body: { text: '1/ First\n2/ Second' } } }
    const request = (path: string, acknowledgement?: string, method = 'POST') =>
        new Request(`${baseURL}${path}`, {
            method,
            headers: {
                [structuredTextHeader]: 'require',
                ...(acknowledgement === undefined
                    ? {}
                    : { [structureAcknowledgementHeader]: acknowledgement }),
            },
        })
    const path = '/api/projects/p1/posts'
    const acknowledgement = structureRefusal(request(path), 'u1', body, [warning('c1')])!.error
        .structureAcknowledgement

    it('accepts only the same method, path, caller, body and warnings', () => {
        expect(
            structureRefusal(request(path, acknowledgement), 'u1', body, [warning('c1')])
        ).toBeNull()
        expect(
            structureRefusal(request('/api/projects/p2/posts', acknowledgement), 'u1', body, [
                warning('c1'),
            ])
        ).not.toBeNull()
        expect(
            structureRefusal(request(path, acknowledgement, 'PUT'), 'u1', body, [warning('c1')])
        ).not.toBeNull()
        expect(
            structureRefusal(request(path, acknowledgement), 'u2', body, [warning('c1')])
        ).not.toBeNull()
        expect(
            structureRefusal(request(path, acknowledgement), 'u1', body, [warning('c2')])
        ).not.toBeNull()
        expect(
            structureRefusal(request(path, acknowledgement), 'u1', body, [
                warning('c1'),
                warning('c2'),
            ])
        ).not.toBeNull()
    })

    it('never refuses a caller that is not strict or text without warnings', () => {
        const relaxed = new Request(`${baseURL}${path}`, { method: 'POST' })
        expect(structureRefusal(relaxed, 'u1', body, [warning('c1')])).toBeNull()
        expect(structureRefusal(request(path), 'u1', body, [])).toBeNull()
    })
})
