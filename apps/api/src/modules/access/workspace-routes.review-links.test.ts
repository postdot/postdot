import { expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

// Removing a member from a workspace or a group removes the decision right
// their review links depend on, so the outstanding links are revoked in the
// same request, with an audit event that carries the reason. These paths run
// through Better Auth removals, which own their own transaction; the
// revocation follows immediately in its own transaction.

const origin = 'http://localhost:3000'
const start = 1_800_000_000_000

async function fixture() {
    const now = start
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'review-revocation-test-secret-over-32-chars',
        access,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(11),
        publisherEncryptionKeyId: 'review-revocation',
    })
    const app = createApp({ database, access, auth, publisher, manualStore: { now: () => now } })

    const call = (cookie: string, path: string, method = 'GET', body?: unknown) =>
        app.handle(
            new Request(origin + path, {
                method,
                headers: { origin, 'content-type': 'application/json', cookie },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
    const signUp = async (email: string) => {
        const response = await app.handle(
            new Request(`${origin}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin },
                body: JSON.stringify({
                    name: email.split('@', 1)[0],
                    email,
                    password: 'review-revocation-password-123',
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
    /** Invites a new instance member, who joins the default workspace. */
    const inviteMember = async (adminCookie: string, email: string) => {
        // The invitation comes first: with open signup closed, the pending
        // invitation is what allows the invitee's sign-up.
        const invited = await call(adminCookie, '/api/access/invitations', 'POST', {
            targetEmail: email,
        })
        expect(invited.status).toBe(201)
        const { token } = (await invited.json()) as { token: string }
        const member = await signUp(email)
        const accepted = await call(member.cookie, '/api/access/invitations/accept', 'POST', {
            token,
        })
        expect(accepted.status).toBe(200)
        return member
    }
    const anonymous = (path: string) =>
        app.handle(
            new Request(origin + path, {
                headers: { accept: 'text/html', 'accept-language': 'en' },
            })
        )

    const admin = await signUp('revocation-admin@postdot.local')
    const workspaceId = await (async () => {
        const response = await call(admin.cookie, '/api/workspaces')
        expect(response.status).toBe(200)
        const body = (await response.json()) as { workspaces: { id: string }[] }
        const workspace = body.workspaces[0]
        if (workspace === undefined) throw new Error('No workspace was listed')
        return workspace.id
    })()

    /** A post by the admin, waiting for a decision. */
    const setupRequest = async (title: string) => {
        const project = await call(admin.cookie, '/api/projects', 'POST', {
            name: 'Harbor studies',
        })
        expect(project.status).toBe(201)
        const projectId = ((await project.json()) as { project: { id: string } }).project.id
        const channel = await call(admin.cookie, `/api/projects/${projectId}/channels`, 'POST', {
            name: `${title} channel`,
        })
        expect(channel.status).toBe(201)
        const channelId = ((await channel.json()) as { channel: { id: string } }).channel.id
        const post = await call(admin.cookie, `/api/projects/${projectId}/posts`, 'POST', {
            title,
            sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
            publications: [{ channelId, deliveryMode: 'manual' }],
        })
        expect(post.status).toBe(201)
        const publicationId = ((await post.json()) as { publications: { id: string }[] })
            .publications[0]!.id
        const submitted = await call(
            admin.cookie,
            `/api/projects/${projectId}/publications/${publicationId}/approval-request`,
            'POST',
            { expectedDraftRevision: 1, proposedScheduledAt: now + 60 * 60 * 1_000 }
        )
        expect(submitted.status).toBe(201)
        const requestId = ((await submitted.json()) as { request: { id: string } }).request.id
        return { projectId, publicationId, requestId }
    }

    const shareLink = async (
        cookie: string,
        input: { projectId: string; publicationId: string; requestId: string }
    ) => {
        const response = await call(
            cookie,
            `/api/projects/${input.projectId}/publications/${input.publicationId}/review-links`,
            'POST',
            { requestId: input.requestId, reviewerName: 'Camille Roux', expiresInDays: 7 }
        )
        expect(response.status).toBe(201)
        return (await response.json()) as {
            link: { id: string }
            token: string
            path: string
        }
    }

    const linkRow = async (linkId: string) =>
        await database.sql
            .statement<{
                readonly revokedAt: number | null
                readonly revokedByActorId: string | null
            }>(
                `select revoked_at as revokedAt, revoked_by_actor_id as revokedByActorId
                 from publication_approval_review_links where id = ?1`
            )
            .get(linkId)

    const revocationEvents = async (projectId: string, publicationId: string) =>
        await database.sql
            .statement<{ readonly metadataJson: string }>(
                `select metadata_json as metadataJson from audit_events
                 where project_id = ?1 and entity_id = ?2
                   and action = 'publication.review_link_revoked'`
            )
            .all(projectId, publicationId)

    const memberRowId = async (userId: string) =>
        (
            await database.sql
                .statement<{ readonly id: string }, [string]>(
                    'select id from member where user_id = ?1'
                )
                .get(userId)
        )?.id

    return {
        database,
        app,
        admin,
        workspaceId,
        call,
        signUp,
        inviteMember,
        anonymous,
        setupRequest,
        shareLink,
        linkRow,
        revocationEvents,
        memberRowId,
    }
}

it('revokes the member’s links when they are removed from the workspace', async () => {
    const f = await fixture()
    try {
        const member = await f.inviteMember(f.admin.cookie, 'workspace-member@postdot.local')
        const request = await f.setupRequest('Workspace removal post')
        const granted = await f.call(
            f.admin.cookie,
            `/api/projects/${request.projectId}/user-grants`,
            'POST',
            { userId: member.userId, role: 'editor' }
        )
        expect(granted.status).toBe(201)
        const shared = await f.shareLink(member.cookie, request)

        const opened = await f.anonymous(shared.path)
        expect(opened.status).toBe(200)
        expect(await opened.text()).toContain('Workspace removal post')

        const memberId = await f.memberRowId(member.userId)
        expect(memberId).toBeDefined()
        const removed = await f.call(
            f.admin.cookie,
            `/api/workspaces/${f.workspaceId}/members/${memberId}`,
            'DELETE'
        )
        expect(removed.status).toBe(200)

        const row = await f.linkRow(shared.link.id)
        expect(row?.revokedAt).not.toBeNull()
        const closed = await f.anonymous(shared.path)
        expect(await closed.text()).not.toContain('Workspace removal post')
        const events = await f.revocationEvents(request.projectId, request.publicationId)
        expect(events).toHaveLength(1)
        expect(JSON.parse(events[0]!.metadataJson)).toMatchObject({
            reviewLinkId: shared.link.id,
            reason: 'removed_from_workspace',
            accessChangedByUserId: f.admin.userId,
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('revokes the member’s links when they are removed from a workspace group', async () => {
    const f = await fixture()
    try {
        const member = await f.inviteMember(f.admin.cookie, 'group-member@postdot.local')
        const request = await f.setupRequest('Group removal post')
        const team = await f.call(
            f.admin.cookie,
            `/api/workspaces/${f.workspaceId}/teams`,
            'POST',
            {
                name: 'Reviewers',
            }
        )
        expect(team.status).toBe(201)
        const teamId = ((await team.json()) as { team: { id: string } }).team.id
        const added = await f.call(
            f.admin.cookie,
            `/api/workspaces/${f.workspaceId}/teams/${teamId}/members`,
            'POST',
            { userId: member.userId }
        )
        expect(added.status).toBe(200)
        const granted = await f.call(
            f.admin.cookie,
            `/api/projects/${request.projectId}/team-grants`,
            'POST',
            { teamId, role: 'editor' }
        )
        expect(granted.status).toBe(201)
        const shared = await f.shareLink(member.cookie, request)
        expect((await f.anonymous(shared.path)).status).toBe(200)

        const removed = await f.call(
            f.admin.cookie,
            `/api/workspaces/${f.workspaceId}/teams/${teamId}/members/${member.userId}`,
            'DELETE'
        )
        expect(removed.status).toBe(200)

        expect((await f.linkRow(shared.link.id))?.revokedAt).not.toBeNull()
        const closed = await f.anonymous(shared.path)
        expect(await closed.text()).not.toContain('Group removal post')
        const events = await f.revocationEvents(request.projectId, request.publicationId)
        expect(JSON.parse(events[0]!.metadataJson)).toMatchObject({
            reason: 'team_membership_removed',
            accessChangedByUserId: f.admin.userId,
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('revokes the group’s links when the group loses project access', async () => {
    const f = await fixture()
    try {
        const member = await f.inviteMember(f.admin.cookie, 'grant-member@postdot.local')
        const request = await f.setupRequest('Grant removal post')
        const team = await f.call(
            f.admin.cookie,
            `/api/workspaces/${f.workspaceId}/teams`,
            'POST',
            {
                name: 'Reviewers',
            }
        )
        expect(team.status).toBe(201)
        const teamId = ((await team.json()) as { team: { id: string } }).team.id
        await f.call(
            f.admin.cookie,
            `/api/workspaces/${f.workspaceId}/teams/${teamId}/members`,
            'POST',
            {
                userId: member.userId,
            }
        )
        const granted = await f.call(
            f.admin.cookie,
            `/api/projects/${request.projectId}/team-grants`,
            'POST',
            { teamId, role: 'editor' }
        )
        expect(granted.status).toBe(201)
        const shared = await f.shareLink(member.cookie, request)
        expect((await f.anonymous(shared.path)).status).toBe(200)

        const removed = await f.call(
            f.admin.cookie,
            `/api/projects/${request.projectId}/team-grants/${teamId}`,
            'DELETE'
        )
        expect(removed.status).toBe(200)

        expect((await f.linkRow(shared.link.id))?.revokedAt).not.toBeNull()
        const closed = await f.anonymous(shared.path)
        expect(await closed.text()).not.toContain('Grant removal post')
        const events = await f.revocationEvents(request.projectId, request.publicationId)
        expect(JSON.parse(events[0]!.metadataJson)).toMatchObject({
            reason: 'team_grant_removed',
            accessChangedByUserId: f.admin.userId,
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('revokes the group’s links when the workspace group is deleted', async () => {
    const f = await fixture()
    try {
        const member = await f.inviteMember(f.admin.cookie, 'deleted-group-member@postdot.local')
        const request = await f.setupRequest('Deleted group post')
        const team = await f.call(
            f.admin.cookie,
            `/api/workspaces/${f.workspaceId}/teams`,
            'POST',
            {
                name: 'External reviewers',
            }
        )
        expect(team.status).toBe(201)
        const teamId = ((await team.json()) as { team: { id: string } }).team.id
        const added = await f.call(
            f.admin.cookie,
            `/api/workspaces/${f.workspaceId}/teams/${teamId}/members`,
            'POST',
            { userId: member.userId }
        )
        expect(added.status).toBe(200)
        const granted = await f.call(
            f.admin.cookie,
            `/api/projects/${request.projectId}/team-grants`,
            'POST',
            { teamId, role: 'editor' }
        )
        expect(granted.status).toBe(201)
        const shared = await f.shareLink(member.cookie, request)
        expect((await f.anonymous(shared.path)).status).toBe(200)

        const deleted = await f.call(
            f.admin.cookie,
            `/api/workspaces/${f.workspaceId}/teams/${teamId}`,
            'DELETE'
        )
        expect(deleted.status).toBe(200)

        expect((await f.linkRow(shared.link.id))?.revokedAt).not.toBeNull()
        const closed = await f.anonymous(shared.path)
        expect(await closed.text()).not.toContain('Deleted group post')
        const events = await f.revocationEvents(request.projectId, request.publicationId)
        expect(JSON.parse(events[0]!.metadataJson)).toMatchObject({
            reason: 'team_grant_removed',
            accessChangedByUserId: f.admin.userId,
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})
