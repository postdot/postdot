import { expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

// A client without an account reviews one post through a link and decides once.
// The link is the only capability: it stops working when it expires, is turned
// off, or the post it shows changes or goes out.
//
// A client review is separate from team approval. Any member who may edit the
// post shares the link, author included, on any unpublished post, with or
// without a pending approval request. The reviewer's decision only records
// feedback on the post: it never schedules the post, never decides a request,
// and never satisfies a policy that requires a member approval.

const origin = 'http://localhost:3000'
const start = 1_800_000_000_000

interface CreatedLink {
    readonly link: { readonly id: string; readonly requestId: string | null }
    readonly token: string
    readonly path: string
    readonly url: string
}

async function fixture() {
    let now = start
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'review-link-test-secret-over-thirty-two-characters',
        access,
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'review-link',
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
                    password: 'review-link-password-123',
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
                headers: { origin, 'content-type': 'application/json', cookie },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
    /** The reviewer's own request: no cookie, no account, just the link. */
    const anonymous = (path: string, method = 'GET', body?: Record<string, string>) =>
        app.handle(
            new Request(origin + path, {
                method,
                headers: {
                    origin,
                    accept: 'text/html',
                    'accept-language': 'en',
                    ...(body === undefined
                        ? {}
                        : { 'content-type': 'application/x-www-form-urlencoded' }),
                },
                ...(body === undefined ? {} : { body: new URLSearchParams(body).toString() }),
            })
        )

    // The author owns the project and writes the posts. The sharer is a second
    // editor; the viewer may read but not edit.
    const author = await signUp('review-author@postdot.local')
    const sharer = await signUp('review-sharer@postdot.local')
    const viewer = await signUp('review-viewer@postdot.local')
    const project = (
        (await (
            await call(author.cookie, '/api/projects', 'POST', { name: 'Field notes' })
        ).json()) as { project: { id: string } }
    ).project
    for (const [userId, role] of [
        [sharer.userId, 'editor'],
        [viewer.userId, 'viewer'],
    ] as const) {
        const granted = await call(
            author.cookie,
            `/api/projects/${project.id}/user-grants`,
            'POST',
            {
                userId,
                role,
            }
        )
        expect(granted.status).toBe(201)
    }
    const channel = (
        (await (
            await call(author.cookie, `/api/projects/${project.id}/channels`, 'POST', {
                name: 'Field notes on Mastodon',
            })
        ).json()) as { channel: { id: string } }
    ).channel

    const publication = async (title: string) => {
        const response = await call(author.cookie, `/api/projects/${project.id}/posts`, 'POST', {
            title,
            sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        })
        expect(response.status).toBe(201)
        return ((await response.json()) as { publications: { id: string }[] }).publications[0]!.id
    }
    const requestDecision = async (publicationId: string) => {
        const submitted = await call(
            author.cookie,
            `/api/projects/${project.id}/publications/${publicationId}/approval-request`,
            'POST',
            { expectedDraftRevision: 1, proposedScheduledAt: now + 60 * 60 * 1_000 }
        )
        expect(submitted.status).toBe(201)
        return ((await submitted.json()) as { request: { id: string } }).request.id
    }
    /** Shares a link; requestId null stands on the post alone. */
    const share = async (
        cookie: string,
        publicationId: string,
        requestId: string | null,
        reviewerName: string,
        expiresInDays: 1 | 7 | 30 = 7
    ) =>
        await call(
            cookie,
            `/api/projects/${project.id}/publications/${publicationId}/review-links`,
            'POST',
            {
                ...(requestId === null ? {} : { requestId }),
                reviewerName,
                expiresInDays,
            }
        )
    const listLinks = async (cookie: string, publicationId: string) =>
        (await (
            await call(
                cookie,
                `/api/projects/${project.id}/publications/${publicationId}/review-links`
            )
        ).json()) as {
            links: {
                id: string
                reviewerName: string
                state: string
                decision: string | null
                requestId: string | null
            }[]
        }
    const approvedRequestState = async (publicationId: string) => {
        const list = (await (
            await call(author.cookie, `/api/projects/${project.id}/publications/approval-requests`)
        ).json()) as { requests: { publicationId: string; state: string }[] }
        return list.requests.find(request => request.publicationId === publicationId)?.state ?? null
    }
    const publicationRow = async (publicationId: string) =>
        (await database.sql
            .statement<{ state: string; scheduledAt: number | null }>(
                'select state, scheduled_at as scheduledAt from publications where id = ?1'
            )
            .get(publicationId)) as { state: string; scheduledAt: number | null }
    /** What the Studio reads for the post page: each publication with its client review. */
    const clientReviews = async (publicationId: string) => {
        const row = (await database.sql
            .statement<{ postId: string }>(
                'select post_id as postId from publications where id = ?1'
            )
            .get(publicationId)) as { postId: string }
        const listed = (await (
            await call(
                author.cookie,
                `/api/projects/${project.id}/publications?postId=${row.postId}`
            )
        ).json()) as {
            publications: {
                id: string
                clientReview: {
                    decision: string
                    reviewerName: string
                    comment: string | null
                    decidedAt: number
                } | null
            }[]
        }
        return listed.publications.find(publication => publication.id === publicationId)!
            .clientReview
    }
    const requestRow = async (requestId: string) =>
        (await database.sql
            .statement<{ state: string; rejectionReason: string | null }>(
                'select state, rejection_reason as rejectionReason from publication_approval_requests where id = ?1'
            )
            .get(requestId)) as { state: string; rejectionReason: string | null }
    /** The owner turns one member's approval right off, as People does. */
    const setCanApprove = async (userId: string, canApprove: boolean) => {
        const members = (
            (await (await call(author.cookie, `/api/projects/${project.id}/members`)).json()) as {
                members: { id: string; userId: string }[]
            }
        ).members
        const member = members.find(candidate => candidate.userId === userId)
        expect(member).toBeDefined()
        const updated = await call(
            author.cookie,
            `/api/projects/${project.id}/members/${member!.id}`,
            'PATCH',
            { canApprove }
        )
        expect(updated.status).toBe(200)
    }

    return {
        database,
        app,
        author,
        sharer,
        viewer,
        project,
        publication,
        requestDecision,
        share,
        listLinks,
        anonymous,
        call,
        approvedRequestState,
        publicationRow,
        requestRow,
        clientReviews,
        setCanApprove,
        advance: (milliseconds: number) => {
            now += milliseconds
        },
    }
}

it('a solo owner shares their own draft and the client approves; the post itself is unchanged', async () => {
    const f = await fixture()
    try {
        const publicationId = await f.publication('The estuary at dawn')
        // No approval request: the link stands on the post alone, and the author
        // shares their own draft.
        const created = await f.share(f.author.cookie, publicationId, null, 'Camille Roux')
        expect(created.status).toBe(201)
        const link = (await created.json()) as CreatedLink
        expect(link.link.requestId).toBeNull()
        expect(link.path).toBe(`/review/${link.token}`)
        // This harness configures no public address, so the path stands alone
        // rather than turning the caller's request host into an address.
        expect(link.url).toBe(link.path)

        // The reviewer sees the post without an account.
        const page = await f.anonymous(link.path)
        expect(page.status).toBe(200)
        const html = await page.text()
        expect(html).toContain('The estuary at dawn')
        expect(html).toContain('Camille Roux')
        expect(page.headers.get('x-robots-tag')).toContain('noindex')
        expect(page.headers.get('referrer-policy')).toBe('no-referrer')
        // Nothing else about the project travels with the page.
        expect(html).not.toContain(f.project.id)

        const approved = await f.anonymous(link.path, 'POST', { decision: 'approved' })
        expect(approved.status).toBe(303)

        // The decision is feedback only: the post is not scheduled and no
        // approval request exists or is satisfied.
        expect(await f.publicationRow(publicationId)).toEqual({
            state: 'draft',
            scheduledAt: null,
        })
        expect(await f.approvedRequestState(publicationId)).toBeNull()

        const listed = await f.listLinks(f.author.cookie, publicationId)
        expect(listed.links).toEqual([
            expect.objectContaining({
                reviewerName: 'Camille Roux',
                state: 'decided',
                decision: 'approved',
                requestId: null,
            }),
        ])

        const after = await f.anonymous(link.path)
        expect(await after.text()).toContain('Approved')

        // One decision per link: a replayed request changes nothing.
        const replay = await f.anonymous(link.path, 'POST', { decision: 'approved' })
        expect(replay.status).not.toBe(303)

        // The Studio reads the decision off the publication, so the post page and
        // the queue rows can show it without reading the links.
        expect(await f.clientReviews(publicationId)).toEqual({
            decision: 'approved',
            reviewerName: 'Camille Roux',
            comment: null,
            decidedAt: expect.any(Number),
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('a client approval never satisfies a pending team approval request', async () => {
    const f = await fixture()
    try {
        const publicationId = await f.publication('A new bridge')
        const requestId = await f.requestDecision(publicationId)
        const created = (await (
            await f.share(f.sharer.cookie, publicationId, requestId, 'Sam Okafor')
        ).json()) as CreatedLink
        expect(created.link.requestId).toBe(requestId)

        const approved = await f.anonymous(created.path, 'POST', { decision: 'approved' })
        expect(approved.status).toBe(303)

        // The request still waits for a member and the post is still a draft:
        // the client decision did not decide anything for the team.
        expect(await f.approvedRequestState(publicationId)).toBe('pending')
        expect(await f.requestRow(requestId)).toEqual({ state: 'pending', rejectionReason: null })
        expect(await f.publicationRow(publicationId)).toEqual({
            state: 'draft',
            scheduledAt: null,
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('changes requested records the comment and leaves the request and post untouched', async () => {
    const f = await fixture()
    try {
        const publicationId = await f.publication('A new bridge, revisited')
        const requestId = await f.requestDecision(publicationId)
        const created = (await (
            await f.share(f.sharer.cookie, publicationId, requestId, 'Sam Okafor')
        ).json()) as CreatedLink

        // A comment is the whole point of asking for changes.
        const withoutComment = await f.anonymous(created.path, 'POST', {
            decision: 'changes_requested',
        })
        expect(withoutComment.status).toBe(200)
        expect(await withoutComment.text()).toContain('so the author knows what to change')

        const requested = await f.anonymous(created.path, 'POST', {
            decision: 'changes_requested',
            comment: 'Please name the contractor.',
        })
        expect(requested.status).toBe(303)

        // Nothing is returned to the author automatically and the request is not
        // rejected: the comment only informs.
        expect(await f.requestRow(requestId)).toEqual({ state: 'pending', rejectionReason: null })
        expect(await f.publicationRow(publicationId)).toEqual({
            state: 'draft',
            scheduledAt: null,
        })

        const decided = await f.anonymous(created.path)
        expect(await decided.text()).toContain('Please name the contractor.')

        // The comment travels with the publication the Studio shows, so an editor
        // reads what to change without opening the link list.
        expect(await f.clientReviews(publicationId)).toEqual({
            decision: 'changes_requested',
            reviewerName: 'Sam Okafor',
            comment: 'Please name the contractor.',
            decidedAt: expect.any(Number),
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('stops opening the post once the link expires, is turned off or the post changes', async () => {
    const f = await fixture()
    try {
        const publicationId = await f.publication('Tide tables')

        // Expiry: one day, then the clock moves past it.
        const expiring = (await (
            await f.share(f.author.cookie, publicationId, null, 'Expiring reviewer', 1)
        ).json()) as CreatedLink
        f.advance(2 * 24 * 60 * 60 * 1_000)
        const expired = await f.anonymous(expiring.path)
        expect(await expired.text()).not.toContain('Tide tables')
    } finally {
        await closeTestDatabase(f.database)
    }

    // A link that is turned off stops opening the post at once.
    const f2 = await fixture()
    try {
        const publicationId2 = await f2.publication('Harbour lights')
        const created = (await (
            await f2.share(f2.author.cookie, publicationId2, null, 'Revoked reviewer')
        ).json()) as CreatedLink
        const listed = await f2.listLinks(f2.author.cookie, publicationId2)
        expect(listed.links).toEqual([
            expect.objectContaining({ reviewerName: 'Revoked reviewer', state: 'active' }),
        ])
        const revoked = await f2.call(
            f2.author.cookie,
            `/api/projects/${f2.project.id}/publications/${publicationId2}/review-links/${created.link.id}`,
            'DELETE'
        )
        expect(revoked.status).toBe(200)
        expect(await (await f2.anonymous(created.path)).text()).not.toContain('Harbour lights')
    } finally {
        await closeTestDatabase(f2.database)
    }

    // An edited post is not the post the reviewer was shown.
    const f3 = await fixture()
    try {
        const publicationId3 = await f3.publication('Salt marsh survey')
        const created = (await (
            await f3.share(f3.author.cookie, publicationId3, null, 'Late reviewer')
        ).json()) as CreatedLink
        const edited = await f3.call(
            f3.author.cookie,
            `/api/projects/${f3.project.id}/publications/${publicationId3}/draft`,
            'PATCH',
            {
                expectedRevision: 1,
                sourceContent: {
                    body: { format: 'plain_text', text: 'Salt marsh survey, revised' },
                    media: [],
                },
            }
        )
        expect(edited.status).toBe(200)
        const changed = await f3.anonymous(created.path)
        const changedHtml = await changed.text()
        expect(changedHtml).toContain('changed since the link was sent')
        expect(changedHtml).not.toContain('Salt marsh survey, revised')
    } finally {
        await closeTestDatabase(f3.database)
    }
})

it('refuses a decision from another origin', async () => {
    const f = await fixture()
    try {
        const publicationId = await f.publication('Crossing the ford')
        const created = (await (
            await f.share(f.author.cookie, publicationId, null, 'Careful reviewer')
        ).json()) as CreatedLink
        const response = await f.app.handle(
            new Request(`${origin}${created.path}`, {
                method: 'POST',
                headers: {
                    origin: 'https://elsewhere.example',
                    'content-type': 'application/x-www-form-urlencoded',
                },
                body: 'decision=approved',
            })
        )
        expect(response.status).toBe(403)
        expect(await f.publicationRow(publicationId)).toEqual({
            state: 'draft',
            scheduledAt: null,
        })
        expect((await f.listLinks(f.author.cookie, publicationId)).links[0]?.state).toBe('active')
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('lets a member without approval rights share, but not a viewer', async () => {
    const f = await fixture()
    try {
        // Approval rights are irrelevant now that a client decision never
        // decides a request: an editor shares on edit rights alone.
        await f.setCanApprove(f.sharer.userId, false)
        const publicationId = await f.publication('The estuary at dusk')
        const byEditor = await f.share(f.sharer.cookie, publicationId, null, 'Sam Okafor')
        expect(byEditor.status).toBe(201)

        // A viewer may read the project but may not edit, so may not share.
        const byViewer = await f.share(f.viewer.cookie, publicationId, null, 'Val Reader')
        expect(byViewer.status).toBe(403)

        const listed = await f.listLinks(f.author.cookie, publicationId)
        expect(listed.links.map(link => link.reviewerName)).toEqual(['Sam Okafor'])
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('refuses to share a post that is no longer unpublished', async () => {
    const f = await fixture()
    try {
        const publicationId = await f.publication('Already out')
        // Move the post out of the reviewable states directly, as a publish or a
        // cancellation would.
        await f.database.sql
            .statement<{ changes: number }, [string, string]>(
                'update publications set state = ?1 where id = ?2'
            )
            .run('cancelled', publicationId)
        const created = await f.share(f.author.cookie, publicationId, null, 'Late reviewer')
        expect(created.status).toBe(409)
        expect(await created.json()).toMatchObject({
            error: expect.objectContaining({ code: 'publication_not_reviewable' }),
        })
        expect((await f.listLinks(f.author.cookie, publicationId)).links).toEqual([])
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('keeps one application instance’s exhausted rate limit from silencing another', async () => {
    const f = await fixture()
    const other = await fixture()
    try {
        // The page limit is 120 requests a minute per client. One instance that
        // has spent its window must not spend a second instance's window too:
        // the counters belong to the application that created them.
        const token = 'A'.repeat(43)
        let lastStatus = 0
        for (let index = 0; index < 125; index += 1) {
            lastStatus = (await f.anonymous(`/review/${token}`)).status
        }
        expect(lastStatus).toBe(429)

        const firstElsewhere = await other.anonymous(`/review/${token}`)
        expect(firstElsewhere.status).toBe(404)
    } finally {
        await closeTestDatabase(f.database)
        await closeTestDatabase(other.database)
    }
})
