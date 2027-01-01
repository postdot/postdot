import { expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

// Approval requests form one project-wide pool, but nobody decides their own and
// a member without approval rights decides nothing. The project owner says who
// may approve and whose publications need approval.

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000

interface ApprovalRequestRow {
    readonly id: string
    readonly publicationId: string
    readonly state: string
    readonly requestedByCaller: boolean
    readonly canDecide: boolean
}

interface ApprovalListBody {
    readonly requests: ApprovalRequestRow[]
    readonly otherApproverCount: number
}

async function fixture() {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'approval-policy-test-secret-over-thirty-two',
        access,
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'approval-policy',
    })
    const app = createApp({ database, access, auth, publisher, manualStore: { now: () => now } })

    const signUp = async (email: string) => {
        const response = await app.handle(
            new Request(`${origin}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin },
                body: JSON.stringify({
                    name: email.split('@', 1)[0],
                    email,
                    password: 'approval-policy-password-123',
                }),
            })
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as { user: { id: string } }
        return {
            cookie: response.headers.get('set-cookie')!.split(';', 1)[0]!,
            userId: body.user.id,
        }
    }
    const call = (cookie: string, path: string, method = 'GET', body?: unknown) =>
        app.handle(
            new Request(origin + path, {
                method,
                headers: {
                    origin,
                    'content-type': 'application/json',
                    cookie,
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
    const owner = await signUp('approval-owner@postdot.local')
    const reviewer = await signUp('approval-reviewer@postdot.local')
    const projectId = (
        (await (
            await call(owner.cookie, '/api/projects', 'POST', { name: 'Approval policy' })
        ).json()) as { project: { id: string } }
    ).project.id
    const channelId = (
        (await (
            await call(owner.cookie, `/api/projects/${projectId}/channels`, 'POST', {
                name: 'Approval channel',
            })
        ).json()) as { channel: { id: string } }
    ).channel.id
    const addReviewer = async () => {
        const response = await call(
            owner.cookie,
            `/api/projects/${projectId}/user-grants`,
            'POST',
            { userId: reviewer.userId, role: 'editor' }
        )
        expect(response.status).toBe(201)
        return ((await response.json()) as { grant: { id: string } }).grant.id
    }
    const draft = async (cookie: string, title: string, scheduledAt?: number) => {
        const response = await call(cookie, `/api/projects/${projectId}/posts`, 'POST', {
            title,
            sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
            publications: [
                {
                    channelId,
                    deliveryMode: 'manual',
                    ...(scheduledAt === undefined ? {} : { scheduledAt }),
                },
            ],
        })
        return response
    }
    const submit = (cookie: string, publicationId: string, expectedDraftRevision = 1) =>
        call(
            cookie,
            `/api/projects/${projectId}/publications/${publicationId}/approval-request`,
            'POST',
            { expectedDraftRevision, proposedScheduledAt: now + 60 * 60 * 1_000 }
        )
    const list = async (cookie: string) =>
        (await (
            await call(cookie, `/api/projects/${projectId}/publications/approval-requests`)
        ).json()) as ApprovalListBody
    return {
        database,
        call,
        owner,
        reviewer,
        projectId,
        channelId,
        addReviewer,
        draft,
        submit,
        list,
    }
}

const selfApprovalRefusal = {
    error: expect.objectContaining({ code: 'self_approval_forbidden' }),
}
const approvalRightsRefusal = {
    error: expect.objectContaining({ code: 'approval_not_allowed' }),
}

it('refuses to let the author decide their own approval request', async () => {
    const f = await fixture()
    try {
        await f.addReviewer()
        const created = await f.draft(f.owner.cookie, 'Own request')
        expect(created.status).toBe(201)
        const publicationId = ((await created.json()) as { publications: { id: string }[] })
            .publications[0]!.id
        expect((await f.submit(f.owner.cookie, publicationId)).status).toBe(201)

        const mine = await f.list(f.owner.cookie)
        expect(mine.requests).toEqual([
            expect.objectContaining({
                publicationId,
                requestedByCaller: true,
                canDecide: false,
                state: 'pending',
            }),
        ])
        expect(mine.otherApproverCount).toBe(1)

        const approve = await f.call(
            f.owner.cookie,
            `/api/projects/${f.projectId}/publications/${publicationId}/approval-request/approve`,
            'POST',
            {}
        )
        expect(approve.status).toBe(403)
        expect(await approve.json()).toMatchObject(selfApprovalRefusal)
        const reject = await f.call(
            f.owner.cookie,
            `/api/projects/${f.projectId}/publications/${publicationId}/approval-request/reject`,
            'POST',
            {}
        )
        expect(reject.status).toBe(403)
        expect(await reject.json()).toMatchObject(selfApprovalRefusal)

        // The request keeps waiting, and the publication keeps its draft.
        expect((await f.list(f.owner.cookie)).requests).toHaveLength(1)
        expect(
            await f.database.sql
                .statement(
                    'select state, scheduled_at as scheduledAt from publications where id = ?1'
                )
                .get(publicationId)
        ).toEqual({ state: 'draft', scheduledAt: null })

        expect(await f.list(f.reviewer.cookie)).toMatchObject({
            requests: [expect.objectContaining({ canDecide: true, requestedByCaller: false })],
        })
        const approved = await f.call(
            f.reviewer.cookie,
            `/api/projects/${f.projectId}/publications/${publicationId}/approval-request/approve`,
            'POST',
            {}
        )
        expect(approved.status).toBe(200)
        expect((await approved.json()) as unknown).toMatchObject({
            publication: { state: 'scheduled', scheduledAt: now + 60 * 60 * 1_000 },
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('keeps a sole approver’s request pending instead of approving it', async () => {
    const f = await fixture()
    try {
        const created = await f.draft(f.owner.cookie, 'Only approver')
        const publicationId = ((await created.json()) as { publications: { id: string }[] })
            .publications[0]!.id
        expect((await f.submit(f.owner.cookie, publicationId)).status).toBe(201)

        expect(await f.list(f.owner.cookie)).toMatchObject({
            requests: [expect.objectContaining({ requestedByCaller: true, canDecide: false })],
            otherApproverCount: 0,
        })
        const approve = await f.call(
            f.owner.cookie,
            `/api/projects/${f.projectId}/publications/${publicationId}/approval-request/approve`,
            'POST',
            {}
        )
        expect(approve.status).toBe(403)
        expect(await approve.json()).toMatchObject(selfApprovalRefusal)
        expect((await f.list(f.owner.cookie)).requests).toHaveLength(1)
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('edits a member’s approval switches and applies them to decisions and scheduling', async () => {
    const f = await fixture()
    try {
        await f.addReviewer()
        const members = (
            (await (
                await f.call(f.owner.cookie, `/api/projects/${f.projectId}/members`)
            ).json()) as {
                members: Array<{
                    id: string
                    userId: string
                    canApprove: boolean
                    requiresApproval: boolean
                }>
            }
        ).members
        const reviewerMember = members.find(member => member.userId === f.reviewer.userId)
        expect(reviewerMember).toMatchObject({ canApprove: true, requiresApproval: false })

        const updated = await f.call(
            f.owner.cookie,
            `/api/projects/${f.projectId}/members/${reviewerMember!.id}`,
            'PATCH',
            { canApprove: false, requiresApproval: true }
        )
        expect(updated.status).toBe(200)
        expect((await updated.json()) as unknown).toMatchObject({
            membership: { canApprove: false, requiresApproval: true },
        })
        // A body that names no switch is not a change.
        expect(
            (
                await f.call(
                    f.owner.cookie,
                    `/api/projects/${f.projectId}/members/${reviewerMember!.id}`,
                    'PATCH',
                    {}
                )
            ).status
        ).toBe(422)

        // A member whose publications need approval cannot schedule on their own…
        const scheduled = await f.draft(f.reviewer.cookie, 'Needs approval', now + 120_000)
        expect(scheduled.status).toBe(403)
        expect(await scheduled.json()).toMatchObject({
            error: expect.objectContaining({ code: 'approval_required' }),
        })

        // …but writes a draft and asks somebody else for the decision.
        const draft = await f.draft(f.reviewer.cookie, 'Waiting for approval')
        expect(draft.status).toBe(201)
        const publicationId = ((await draft.json()) as { publications: { id: string }[] })
            .publications[0]!.id
        expect((await f.submit(f.reviewer.cookie, publicationId)).status).toBe(201)

        // The owner keeps their own powers and approves the waiting request.
        const approved = await f.call(
            f.owner.cookie,
            `/api/projects/${f.projectId}/publications/${publicationId}/approval-request/approve`,
            'POST',
            {}
        )
        expect(approved.status).toBe(200)
        expect((await approved.json()) as unknown).toMatchObject({
            publication: { state: 'scheduled' },
        })

        // The withdrawn approval rights keep the reviewer out of somebody
        // else's decision.
        const ownDraft = await f.draft(f.owner.cookie, 'Owner request')
        const ownPublicationId = ((await ownDraft.json()) as { publications: { id: string }[] })
            .publications[0]!.id
        expect((await f.submit(f.owner.cookie, ownPublicationId)).status).toBe(201)
        const refused = await f.call(
            f.reviewer.cookie,
            `/api/projects/${f.projectId}/publications/${ownPublicationId}/approval-request/approve`,
            'POST',
            {}
        )
        expect(refused.status).toBe(403)
        expect(await refused.json()).toMatchObject(approvalRightsRefusal)
    } finally {
        await closeTestDatabase(f.database)
    }
})
