import { afterEach, describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

// An agent acts for a person: history says so, and the person decides what their agent asks
// without the agent ever being able to decide for them.

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000
const inAnHour = now + 60 * 60 * 1_000

type Database = Awaited<ReturnType<typeof openTestDatabase>>['database']
const open: Database[] = []
afterEach(async () => {
    while (open.length > 0) await closeTestDatabase(open.pop()!)
})

type Credential = { readonly cookie: string } | { readonly token: string }
interface Answer<T = Record<string, unknown>> {
    readonly status: number
    readonly body: T
}

async function fixture() {
    const { database } = await openTestDatabase()
    open.push(database)
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'acted-through-test-secret-over-thirty-two',
        access,
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'acted-through',
    })
    const app = createApp({ database, access, auth, publisher, manualStore: { now: () => now } })

    async function call<T = Record<string, unknown>>(
        who: Credential,
        path: string,
        method = 'GET',
        body?: unknown
    ): Promise<Answer<T>> {
        const response = await app.handle(
            new Request(origin + path, {
                method,
                headers: {
                    'content-type': 'application/json',
                    ...('cookie' in who
                        ? { origin, cookie: who.cookie }
                        : { authorization: `Bearer ${who.token}` }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
        const text = await response.text()
        return {
            status: response.status,
            body: (text.startsWith('{') ? JSON.parse(text) : { text }) as T,
        }
    }
    async function tool(who: { readonly token: string }, name: string, input: object) {
        const { body } = await call<{
            result: { isError: boolean; content: { text: string }[] }
        }>(who, '/mcp', 'POST', {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: input },
        })
        return { isError: body.result.isError, text: body.result.content[0]!.text }
    }
    async function signUp(name: string) {
        const response = await app.handle(
            new Request(`${origin}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin },
                body: JSON.stringify({
                    name,
                    email: `${name.toLowerCase()}@postdot.local`,
                    password: 'acted-through-password-123',
                }),
            })
        )
        const { user } = (await response.json()) as { user: { id: string } }
        return { cookie: response.headers.get('set-cookie')!.split(';', 1)[0]!, userId: user.id }
    }
    const owner = await signUp('Hakim')
    const member = await signUp('Camille')
    const { project } = (
        await call<{ project: { id: string } }>(owner, '/api/projects', 'POST', { name: 'Labels' })
    ).body
    const base = `/api/projects/${project.id}`
    const { channel } = (
        await call<{ channel: { id: string } }>(owner, `${base}/channels`, 'POST', {
            name: 'Newsletter',
        })
    ).body
    expect(
        (
            await call(owner, `${base}/user-grants`, 'POST', {
                userId: member.userId,
                role: 'editor',
            })
        ).status
    ).toBe(201)

    return {
        app,
        database,
        call,
        tool,
        owner,
        member,
        project,
        base,
        async key(who: Credential, name: string) {
            const created = await call<{ token: string }>(who, '/api/api-keys', 'POST', {
                name,
                autonomy: 'full',
            })
            expect(created.status).toBe(201)
            return { token: created.body.token }
        },
        async setMember(policy: { canApprove: boolean; requiresApproval: boolean }) {
            const { members } = (
                await call<{ members: { id: string; userId: string }[] }>(owner, `${base}/members`)
            ).body
            const id = members.find(({ userId }) => userId === member.userId)!.id
            expect((await call(owner, `${base}/members/${id}`, 'PATCH', policy)).status).toBe(200)
        },
        async draft(who: Credential, title: string) {
            const created = await call<{
                post: { id: string }
                publications: { id: string }[]
            }>(who, `${base}/posts`, 'POST', {
                title,
                sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            })
            expect(created.status).toBe(201)
            return { postId: created.body.post.id, publicationId: created.body.publications[0]!.id }
        },
        async request(who: Credential, title: string) {
            const { publicationId } = await this.draft(who, title)
            const submitted = await call(
                who,
                `${base}/publications/${publicationId}/approval-request`,
                'POST',
                { expectedDraftRevision: 1, proposedScheduledAt: inAnHour }
            )
            expect(submitted.status).toBe(201)
            return publicationId
        },
        decide: (who: Credential, publicationId: string, decision: 'approve' | 'reject') =>
            call<{ error?: { code: string }; publication?: { state: string } }>(
                who,
                `${base}/publications/${publicationId}/approval-request/${decision}`,
                'POST',
                {}
            ),
        async pending(who: Credential) {
            return (
                await call<{
                    requests: {
                        requestedByCaller: boolean
                        canDecide: boolean
                        requestedVia: { kind: string; name: string } | null
                    }[]
                }>(who, `${base}/publications/approval-requests`)
            ).body.requests
        },
        async activity(who: Credential) {
            return (
                await call<{
                    entries: {
                        action: string
                        actorName: string
                        via: { kind: string; name: string } | null
                    }[]
                }>(who, `${base}/activity`)
            ).body.entries
        },
    }
}

describe('who did what', () => {
    it('names the key beside the person, over the API and over MCP, and nothing for their own hand', async () => {
        const f = await fixture()
        const key = await f.key(f.owner, 'Claude')
        await f.draft(f.owner, 'By hand')
        await f.draft(key, 'By key')
        const made = await f.tool(key, 'create_idea', {
            projectId: f.project.id,
            sourceContent: { body: { format: 'plain_text', text: 'By tool' }, media: [] },
        })
        expect(made).toMatchObject({ isError: false })

        const created = (await f.activity(f.owner)).filter(({ action }) =>
            /^(post\.created|post\.idea_created|idea\.created)$/u.test(action)
        )
        expect(created.map(({ actorName, via }) => ({ actorName, via }))).toEqual([
            { actorName: 'Hakim', via: { kind: 'api_token', name: 'Claude' } },
            { actorName: 'Hakim', via: { kind: 'api_token', name: 'Claude' } },
            { actorName: 'Hakim', via: null },
        ])
        const { events } = (
            await f.call<{ events: { via: { name: string } | null }[] }>(
                key,
                `${f.base}/audit-events`
            )
        ).body
        expect(events[0]!.via?.name).toBe('Claude')
        expect(events.at(-1)!.via).toBeNull()
    })

    it('names a connected client as an agent', async () => {
        const f = await fixture()
        const form = async (path: string, fields: Record<string, string>) =>
            (await (
                await f.app.handle(
                    new Request(origin + path, {
                        method: 'POST',
                        headers: { 'content-type': 'application/x-www-form-urlencoded' },
                        body: new URLSearchParams(fields).toString(),
                    })
                )
            ).json()) as Record<string, string>
        const deviceGrant = 'urn:ietf:params:oauth:grant-type:device_code'
        const { client_id: clientId } = (
            await f.call<{ client_id: string }>({ cookie: '' }, '/oauth/register', 'POST', {
                client_name: 'Claude\u202e  Code',
                redirect_uris: ['http://127.0.0.1:9/callback'],
                grant_types: ['authorization_code', deviceGrant],
                token_endpoint_auth_method: 'none',
            })
        ).body
        const started = await form('/oauth/device/code', {
            client_id: clientId,
            scope: 'project:read publication:manage',
            resource: origin,
        })
        const approved = await f.call(
            f.owner,
            `/api/oauth/device/${started.user_code}/approve`,
            'POST',
            {
                projectIds: [f.project.id],
                capabilities: ['project:read', 'publication:manage'],
            }
        )
        expect(approved.status).toBe(200)
        const { access_token: token } = await form('/oauth/token', {
            grant_type: deviceGrant,
            device_code: started.device_code!,
            client_id: clientId,
        })

        await f.draft({ token: token! }, 'By connected client')
        // The client chose its own name: nothing in it may break or reverse a line.
        expect((await f.activity(f.owner))[0]).toMatchObject({
            actorName: 'Hakim',
            via: { kind: 'agent', name: 'Claude Code' },
        })
    })

    it('keeps requests that run at the same time apart', async () => {
        const f = await fixture()
        const key = await f.key(f.owner, 'Claude')
        await Promise.all(
            Array.from({ length: 6 }, (_, index) =>
                index % 2 === 0 ? f.draft(key, 'agent') : f.draft(f.owner, 'person')
            )
        )
        const entries = await f.call<{
            entries: { postTitle: string | null; via: unknown }[]
        }>(f.owner, `${f.base}/activity?kind=post`)
        const posts = entries.body.entries.filter(({ postTitle }) => postTitle !== null)
        expect(posts.length).toBeGreaterThanOrEqual(6)
        for (const { postTitle, via } of posts) expect(via === null).toBe(postTitle === 'person')
    })

    it('shows who wrote a comment to the team, and never to an outside reviewer', async () => {
        const f = await fixture()
        const key = await f.key(f.owner, 'Zebra agent')
        const { postId, publicationId } = await f.draft(key, 'For the client')
        const comments = `${f.base}/posts/${postId}/comments`
        expect((await f.call(key, comments, 'POST', { body: 'Ready to read' })).status).toBe(201)
        expect((await f.call(f.owner, comments)).body).toMatchObject({
            comments: [
                { authorName: 'Hakim', authorVia: { kind: 'api_token', name: 'Zebra agent' } },
            ],
        })

        const shared = await f.call<{ token: string }>(
            f.owner,
            `${f.base}/publications/${publicationId}/review-links`,
            'POST',
            { reviewerName: 'Client', expiresInDays: 7 }
        )
        expect(shared.status).toBe(201)
        const page = await f.app.handle(new Request(`${origin}/review/${shared.body.token}`))
        const html = await page.text()
        expect(page.status).toBe(200)
        expect(html).toContain('For the client')
        expect(html).not.toContain('Zebra')
    })
})

describe('who may decide', () => {
    it('lets a person decide what their own agent asked, and refuses every one of their agents', async () => {
        const f = await fixture()
        const writer = await f.key(f.owner, 'Writer')
        const other = await f.key(f.owner, 'Other agent')
        const publicationId = await f.request(writer, 'Asked by an agent')

        for (const agent of [writer, other]) {
            expect(await f.pending(agent)).toMatchObject([
                { requestedByCaller: true, canDecide: false, requestedVia: { name: 'Writer' } },
            ])
            for (const decision of ['approve', 'reject'] as const)
                expect(await f.decide(agent, publicationId, decision)).toMatchObject({
                    status: 403,
                    body: { error: { code: 'self_approval_forbidden' } },
                })
            const overMcp = await f.tool(agent, 'approve_publication_request', {
                projectId: f.project.id,
                publicationId,
                confirm: true,
            })
            expect(overMcp.isError).toBe(true)
            expect(overMcp.text).toContain('self_approval_forbidden')
        }

        expect(await f.pending(f.owner)).toMatchObject([
            { requestedByCaller: true, canDecide: true },
        ])
        expect(await f.decide(f.owner, publicationId, 'approve')).toMatchObject({
            status: 200,
            body: { publication: { state: 'scheduled' } },
        })
        const entries = await f.activity(f.owner)
        const find = (action: string) => entries.find(entry => entry.action === action)
        expect(find('publication.approval_requested')).toMatchObject({ via: { name: 'Writer' } })
        expect(find('publication.approval_approved')).toMatchObject({ via: null })

        const second = await f.request(writer, 'Refused')
        expect((await f.decide(f.owner, second, 'reject')).status).toBe(200)
    })

    it('refuses an agent the request its person made, and the person too', async () => {
        const f = await fixture()
        const agent = await f.key(f.owner, 'Agent')
        const publicationId = await f.request(f.owner, 'Asked by hand')
        for (const who of [agent, f.owner])
            expect(await f.decide(who, publicationId, 'approve')).toMatchObject({
                status: 403,
                body: { error: { code: 'self_approval_forbidden' } },
            })
        // Somebody else, or an agent of somebody else, still decides.
        const theirs = await f.key(f.member, 'Agent of Camille')
        expect((await f.decide(theirs, publicationId, 'approve')).status).toBe(200)
    })

    it('gives no way round the approval a member needs', async () => {
        const f = await fixture()
        await f.setMember({ canApprove: true, requiresApproval: true })
        const agent = await f.key(f.member, 'Agent')
        const publicationId = await f.request(agent, 'Needs somebody else')

        expect(await f.pending(f.member)).toMatchObject([
            { requestedByCaller: true, canDecide: false },
        ])
        for (const who of [f.member, agent])
            expect(await f.decide(who, publicationId, 'approve')).toMatchObject({
                status: 403,
                body: { error: { code: 'self_approval_forbidden' } },
            })
        const draft = await f.draft(agent, 'Straight to the calendar')
        expect(
            await f.call(
                agent,
                `${f.base}/publications/${draft.publicationId}/draft/promote`,
                'POST',
                {
                    expectedRevision: 1,
                    scheduledAt: inAnHour,
                }
            )
        ).toMatchObject({ status: 403, body: { error: { code: 'approval_required' } } })
        expect((await f.decide(f.owner, publicationId, 'approve')).status).toBe(200)
    })

    it('keeps approval rights with those who have them', async () => {
        const f = await fixture()
        await f.setMember({ canApprove: false, requiresApproval: false })
        const agent = await f.key(f.member, 'Agent')
        const publicationId = await f.request(agent, 'No approval rights')
        expect(await f.decide(f.member, publicationId, 'approve')).toMatchObject({
            status: 403,
            body: { error: { code: 'approval_not_allowed' } },
        })
    })
})
