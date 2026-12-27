import { describe, expect, it } from 'bun:test'

import { createTestHarness, baseURL, now } from '../assistant/real-app-fixture'

// How far an agent goes is chosen when its key is made, and what it may not do is said by name.

type Harness = Awaited<ReturnType<typeof createTestHarness>>

async function setup() {
    const h: Harness = await createTestHarness()
    const owner = await h.signUp('Hakim', 'hakim@postdot.local')
    const project = await h.createProject(owner.cookie, 'Levels')
    const base = `/api/projects/${project.id}`
    const send = async (
        who: { readonly cookie: string } | { readonly token: string },
        method: string,
        path: string,
        body?: unknown
    ) => {
        const response = await h.app.handle(
            new Request(baseURL + path, {
                method,
                headers: {
                    'content-type': 'application/json',
                    ...('cookie' in who
                        ? { cookie: who.cookie, origin: baseURL }
                        : { authorization: `Bearer ${who.token}` }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
        return { status: response.status, body: (await response.json()) as any }
    }
    const { channel } = (await send(owner, 'POST', `${base}/channels`, { name: 'Newsletter' })).body
    const key = async (choice: object) => {
        const made = await send(owner, 'POST', '/api/api-keys', choice)
        expect(made.status).toBe(201)
        return { id: made.body.key.id as string, token: made.body.token as string, ...made.body }
    }
    const draft = async (who: { readonly token: string }) =>
        (
            await send(who, 'POST', `${base}/posts`, {
                sourceContent: { body: { format: 'plain_text', text: 'Hello' }, media: [] },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            })
        ).body.publications[0].id as string
    const ask = (who: { readonly token: string }, publicationId: string) =>
        send(who, 'POST', `${base}/publications/${publicationId}/approval-request`, {
            expectedDraftRevision: 1,
            proposedScheduledAt: now + 3_600_000,
        })
    const schedule = (who: { readonly token: string }, publicationId: string) =>
        send(who, 'POST', `${base}/publications/${publicationId}/draft/promote`, {
            expectedRevision: 1,
            scheduledAt: now + 3_600_000,
        })
    return { h, owner, base, send, key, draft, ask, schedule }
}

const missing = (right: string) => ({
    status: 403,
    body: {
        error: {
            code: 'insufficient_api_key_permissions',
            message: expect.stringContaining(right),
        },
    },
})

describe('levels of autonomy', () => {
    it('drafts writes, and neither asks nor plans', async () => {
        const s = await setup()
        const agent = await s.key({ autonomy: 'drafts' })
        expect(agent.key).toMatchObject({ autonomy: 'drafts', administration: false })
        const id = await s.draft(agent)
        expect(await s.ask(agent, id)).toMatchObject(missing('publication:manage'))
        expect(await s.schedule(agent, id)).toMatchObject(missing('publication:dispatch'))
    })

    it('asks is what a key gets when nobody chose: it asks, and the person decides', async () => {
        const s = await setup()
        const agent = await s.key({ name: 'No choice made' })
        expect(agent.key).toMatchObject({ autonomy: 'asks', administration: false })
        const id = await s.draft(agent)
        expect(await s.schedule(agent, id)).toMatchObject(missing('publication:dispatch'))
        expect((await s.ask(agent, id)).status).toBe(201)
        expect(
            await s.send(
                s.owner,
                'POST',
                `${s.base}/publications/${id}/approval-request/approve`,
                {}
            )
        ).toMatchObject({ status: 200, body: { publication: { state: 'scheduled' } } })
    })

    it('full plans by itself, and administers only when that was chosen too', async () => {
        const s = await setup()
        const full = await s.key({ autonomy: 'full' })
        expect((await s.schedule(full, await s.draft(full))).status).toBe(200)
        expect(await s.send(full, 'GET', '/api/access/members')).toMatchObject(
            missing('instance:admin')
        )
        expect(await s.send(full, 'POST', '/api/api-keys', {})).toMatchObject(
            missing('api_key:manage')
        )
        // The owner administers the installation; this key does not, and must not say so.
        expect((await s.send(full, 'GET', '/api/access/key')).body).toMatchObject({
            autonomy: 'full',
            administration: false,
            isInstanceAdmin: false,
        })

        const everything = await s.key({ autonomy: 'full', administration: true })
        expect(everything.key).toMatchObject({ actionAccess: 'all', administration: true })
        expect((await s.send(everything, 'GET', '/api/access/members')).status).toBe(200)
        expect((await s.send(everything, 'GET', '/api/access/key')).body).toMatchObject({
            isInstanceAdmin: true,
        })
    })

    it('never gives an agent more than its own level when it makes a key', async () => {
        const s = await setup()
        const maker = await s.key({
            actionAccess: ['project:read', 'publication:manage', 'api_key:manage'],
        })
        expect(await s.send(maker, 'POST', '/api/api-keys', { autonomy: 'full' })).toMatchObject({
            status: 403,
            body: { error: { code: 'api_key_escalation_denied' } },
        })
        expect(
            (await s.send(maker, 'PATCH', `/api/api-keys/${maker.id}`, { autonomy: 'full' })).status
        ).toBe(403)
    })

    it('changes the level of a key, and refuses a level mixed with a list', async () => {
        const s = await setup()
        const agent = await s.key({ autonomy: 'drafts' })
        const change = (body: object) => s.send(s.owner, 'PATCH', `/api/api-keys/${agent.id}`, body)
        expect((await change({ autonomy: 'full' })).body.key).toMatchObject({ autonomy: 'full' })
        expect((await change({ name: 'Renamed' })).body.key).toMatchObject({ autonomy: 'full' })
        expect((await change({ administration: true })).status).toBe(400)
        expect((await change({ autonomy: 'asks', actionAccess: ['project:read'] })).status).toBe(
            400
        )
        expect(
            (
                await s.send(s.owner, 'POST', '/api/api-keys', {
                    autonomy: 'asks',
                    actionAccess: null,
                })
            ).status
        ).toBe(400)
    })
})
