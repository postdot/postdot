import { expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

// A client without an account reviews one post through a link, decides once, and
// the decision lands where a member's would. The link is the only capability: it
// stops working when it expires, is turned off, or the post it shows changes.

const origin = 'http://localhost:3000'
const start = 1_800_000_000_000

interface CreatedLink {
    readonly link: { readonly id: string; readonly requestId: string }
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
        allowAdditionalSignups: true,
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

    const editor = await signUp('review-editor@postdot.local')
    const project = (
        (await (
            await call(editor.cookie, '/api/projects', 'POST', { name: 'Field notes' })
        ).json()) as { project: { id: string } }
    ).project
    const channel = (
        (await (
            await call(editor.cookie, `/api/projects/${project.id}/channels`, 'POST', {
                name: 'Field notes on Mastodon',
            })
        ).json()) as { channel: { id: string } }
    ).channel

    const publication = async (title: string) => {
        const response = await call(editor.cookie, `/api/projects/${project.id}/posts`, 'POST', {
            title,
            sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        })
        expect(response.status).toBe(201)
        return ((await response.json()) as { publications: { id: string }[] }).publications[0]!.id
    }
    const requestDecision = async (publicationId: string) => {
        const submitted = await call(
            editor.cookie,
            `/api/projects/${project.id}/publications/${publicationId}/approval-request`,
            'POST',
            { expectedDraftRevision: 1, proposedScheduledAt: now + 60 * 60 * 1_000 }
        )
        expect(submitted.status).toBe(201)
        return ((await submitted.json()) as { request: { id: string } }).request.id
    }
    const share = async (
        publicationId: string,
        requestId: string,
        reviewerName: string,
        expiresInDays: 1 | 7 | 30 = 7
    ) => {
        const response = await call(
            editor.cookie,
            `/api/projects/${project.id}/publications/${publicationId}/review-links`,
            'POST',
            { requestId, reviewerName, expiresInDays }
        )
        return response
    }
    const approvedRequestState = async (publicationId: string) => {
        const list = (await (
            await call(editor.cookie, `/api/projects/${project.id}/publications/approval-requests`)
        ).json()) as { requests: { publicationId: string; state: string }[] }
        return list.requests.find(request => request.publicationId === publicationId)?.state ?? null
    }
    const publicationRow = async (publicationId: string) =>
        (await database.sql
            .statement<{ state: string; scheduledAt: number | null }>(
                'select state, scheduled_at as scheduledAt from publications where id = ?1'
            )
            .get(publicationId)) as { state: string; scheduledAt: number | null }

    return {
        database,
        app,
        editor,
        project,
        publication,
        requestDecision,
        share,
        anonymous,
        call,
        approvedRequestState,
        publicationRow,
        advance: (milliseconds: number) => {
            now += milliseconds
        },
    }
}

it('records one decision from an outside reviewer and schedules the post', async () => {
    const f = await fixture()
    try {
        const publicationId = await f.publication('The estuary at dawn')
        const requestId = await f.requestDecision(publicationId)
        const created = await f.share(publicationId, requestId, 'Camille Roux')
        expect(created.status).toBe(201)
        const link = (await created.json()) as CreatedLink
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

        expect(await f.publicationRow(publicationId)).toEqual({
            state: 'scheduled',
            scheduledAt: start + 60 * 60 * 1_000,
        })
        const after = await f.anonymous(link.path)
        expect(await after.text()).toContain('Approved')

        // One decision per link: a replayed request changes nothing.
        const replay = await f.anonymous(link.path, 'POST', { decision: 'approved' })
        expect(replay.status).not.toBe(303)
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('returns the post to its author with the comment when the reviewer asks for changes', async () => {
    const f = await fixture()
    try {
        const publicationId = await f.publication('A new bridge')
        const requestId = await f.requestDecision(publicationId)
        const created = (await (
            await f.share(publicationId, requestId, 'Sam Okafor')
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

        expect(await f.approvedRequestState(publicationId)).toBeNull()
        const row = await f.database.sql
            .statement<{ state: string; rejectionReason: string | null }>(
                'select state, rejection_reason as rejectionReason from publication_approval_requests where id = ?1'
            )
            .get(created.link.requestId)
        expect(row).toEqual({ state: 'rejected', rejectionReason: 'Please name the contractor.' })
        expect(await f.publicationRow(publicationId)).toEqual({
            state: 'draft',
            scheduledAt: null,
        })

        const decided = await f.anonymous(created.path)
        expect(await decided.text()).toContain('Please name the contractor.')
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('stops opening the post once the link expires, is turned off or the post changes', async () => {
    const f = await fixture()
    try {
        const publicationId = await f.publication('Tide tables')
        const requestId = await f.requestDecision(publicationId)

        // Expiry: one day, then the clock moves past it.
        const expiring = (await (
            await f.share(publicationId, requestId, 'Expiring reviewer', 1)
        ).json()) as CreatedLink
        f.advance(2 * 24 * 60 * 60 * 1_000)
        const expired = await f.anonymous(expiring.path)
        expect(await expired.text()).not.toContain('Tide tables')

        // A link that is turned off stops opening the post at once.
        const f2 = await fixture()
        try {
            const publicationId2 = await f2.publication('Harbour lights')
            const requestId2 = await f2.requestDecision(publicationId2)
            const created = (await (
                await f2.share(publicationId2, requestId2, 'Revoked reviewer')
            ).json()) as CreatedLink
            const listed = (await (
                await f2.call(
                    f2.editor.cookie,
                    `/api/projects/${f2.project.id}/publications/${publicationId2}/review-links`
                )
            ).json()) as { links: { id: string; reviewerName: string; state: string }[] }
            expect(listed.links).toEqual([
                expect.objectContaining({ reviewerName: 'Revoked reviewer', state: 'active' }),
            ])
            const revoked = await f2.call(
                f2.editor.cookie,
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
            const requestId3 = await f3.requestDecision(publicationId3)
            const created = (await (
                await f3.share(publicationId3, requestId3, 'Late reviewer')
            ).json()) as CreatedLink
            const edited = await f3.call(
                f3.editor.cookie,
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
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('refuses a decision from another origin', async () => {
    const f = await fixture()
    try {
        const publicationId = await f.publication('Crossing the ford')
        const requestId = await f.requestDecision(publicationId)
        const created = (await (
            await f.share(publicationId, requestId, 'Careful reviewer')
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
    } finally {
        await closeTestDatabase(f.database)
    }
})
