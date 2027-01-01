import { expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createClientGroupsStore, createManualStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

// A recipient without an account opens a read-only page through a link: a
// project planning calendar, or a client group calendar or report. The link is
// the only capability: it stops working when it expires, is turned off, or its
// creator no longer holds the right that created it, and it never shows
// another project's content.
//
// The public page rechecks the creator's right on every open, so demoting the
// member who shared the link turns the page off at once instead of leaving it
// alive until its expiry date.

const origin = 'http://localhost:3000'
const start = 1_800_000_000_000

interface CreatedShareLink {
    readonly link: { readonly id: string; readonly state: string; readonly kind: string }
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
        secret: 'share-link-test-secret-over-thirty-two-characters',
        access,
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'share-link',
    })
    const app = createApp({
        database,
        access,
        auth,
        publisher,
        manualStore: { now: () => now },
        clientGroups: createClientGroupsStore(database, { now: () => now }),
    })

    const signUp = async (email: string) => {
        const response = await app.handle(
            new Request(`${origin}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin },
                body: JSON.stringify({
                    name: email.split('@', 1)[0],
                    email,
                    password: 'share-link-password-123',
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
    /** The recipient's own request: no cookie, no account, just the link. */
    const anonymous = (path: string, acceptLanguage = 'en') =>
        app.handle(
            new Request(origin + path, {
                headers: { origin, accept: 'text/html', 'accept-language': acceptLanguage },
            })
        )

    const owner = await signUp('share-owner@postdot.local')
    const editor = await signUp('share-editor@postdot.local')
    const viewer = await signUp('share-viewer@postdot.local')
    const outsider = await signUp('share-outsider@postdot.local')

    const createProject = async (cookie: string, name: string) => {
        const created = await call(cookie, '/api/projects', 'POST', { name })
        expect(created.status).toBe(201)
        return ((await created.json()) as { project: { id: string; workspaceId: string } }).project
    }
    const project = await createProject(owner.cookie, 'Field notes')
    for (const [userId, role] of [
        [editor.userId, 'editor'],
        [viewer.userId, 'viewer'],
    ] as const) {
        const granted = await call(
            owner.cookie,
            `/api/projects/${project.id}/user-grants`,
            'POST',
            { userId, role }
        )
        expect(granted.status).toBe(201)
    }
    const channel = async (cookie: string, projectId: string, name: string) => {
        const created = await call(cookie, `/api/projects/${projectId}/channels`, 'POST', { name })
        expect(created.status).toBe(201)
        return ((await created.json()) as { channel: { id: string } }).channel.id
    }
    const channelId = await channel(owner.cookie, project.id, 'Field notes on Mastodon')

    /** A post with one publication, dated and planned or scheduled. */
    const post = async (
        cookie: string,
        projectId: string,
        title: string,
        options: { scheduledAt?: number; planned?: boolean; channelId?: string } = {}
    ) => {
        const response = await call(cookie, `/api/projects/${projectId}/posts`, 'POST', {
            title,
            sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
            publications: [
                {
                    channelId: options.channelId ?? channelId,
                    deliveryMode: 'manual',
                    ...(options.scheduledAt === undefined
                        ? {}
                        : {
                              scheduledAt: options.scheduledAt,
                              ...(options.planned === true ? { planned: true } : {}),
                          }),
                },
            ],
        })
        expect(response.status).toBe(201)
        const body = (await response.json()) as {
            publications: { id: string; state: string }[]
        }
        return body.publications[0]!
    }

    const shareProject = async (
        cookie: string,
        projectId: string,
        label: string,
        options: { days?: number | null; includeDrafts?: boolean } = {}
    ) =>
        (await call(cookie, `/api/projects/${projectId}/share-links`, 'POST', {
            label,
            expiresInDays: options.days === undefined ? 7 : options.days,
            ...(options.includeDrafts === true ? { includeDrafts: true } : {}),
        })) as Response

    const defaultWorkspaceId = async (cookie: string) => {
        const listed = await call(cookie, '/api/workspaces')
        const body = (await listed.json()) as { workspaces: { id: string }[] }
        const workspace = body.workspaces[0]
        if (workspace === undefined) throw new Error('No workspace was listed for the owner')
        return workspace.id
    }
    const workspaceId = await defaultWorkspaceId(owner.cookie)
    const createClient = async (name: string) => {
        const created = await call(owner.cookie, `/api/workspaces/${workspaceId}/clients`, 'POST', {
            name,
        })
        expect(created.status).toBe(201)
        return ((await created.json()) as { client: { id: string } }).client
    }
    const assignClient = async (projectId: string, clientId: string | null) => {
        const updated = await call(owner.cookie, `/api/projects/${projectId}/client`, 'PATCH', {
            clientId,
        })
        expect(updated.status).toBe(200)
    }
    const shareClient = async (cookie: string, clientId: string, body: Record<string, unknown>) =>
        (await call(
            cookie,
            `/api/workspaces/${workspaceId}/clients/${clientId}/share-links`,
            'POST',
            body
        )) as Response

    /** The owner demotes one member, as People does. */
    const setRole = async (projectId: string, userId: string, role: 'editor' | 'viewer') => {
        const members = (
            (await (await call(owner.cookie, `/api/projects/${projectId}/members`)).json()) as {
                members: { id: string; userId: string }[]
            }
        ).members
        const member = members.find(candidate => candidate.userId === userId)
        expect(member).toBeDefined()
        const updated = await call(
            owner.cookie,
            `/api/projects/${projectId}/members/${member!.id}`,
            'PATCH',
            { role }
        )
        expect(updated.status).toBe(200)
    }

    return {
        database,
        app,
        owner,
        editor,
        viewer,
        outsider,
        project,
        workspaceId,
        channelId,
        post,
        channel,
        createProject,
        shareProject,
        createClient,
        assignClient,
        shareClient,
        setRole,
        anonymous,
        call,
        advance: (milliseconds: number) => {
            now += milliseconds
        },
        now: () => now,
    }
}

it('an editor shares the planning calendar and a recipient opens it without an account', async () => {
    const f = await fixture()
    try {
        const scheduled = await f.post(f.owner.cookie, f.project.id, 'Tide tables', {
            scheduledAt: f.now() + 60 * 60 * 1_000,
        })
        expect(scheduled.state).toBe('scheduled')
        const planned = await f.post(f.owner.cookie, f.project.id, 'Harbour lights', {
            scheduledAt: f.now() + 2 * 60 * 60 * 1_000,
            planned: true,
        })
        expect(planned.state).toBe('planned')
        await f.post(f.owner.cookie, f.project.id, 'Salt marsh draft')

        const created = await f.shareProject(f.editor.cookie, f.project.id, 'North Pier client')
        expect(created.status).toBe(201)
        const link = (await created.json()) as CreatedShareLink
        expect(link.link.kind).toBe('calendar')
        expect(link.link.state).toBe('active')
        expect(link.token).toHaveLength(43)

        const page = await f.anonymous(link.path)
        expect(page.status).toBe(200)
        expect(page.headers.get('x-robots-tag')).toContain('noindex')
        expect(page.headers.get('referrer-policy')).toBe('no-referrer')
        const html = await page.text()
        expect(html).toContain('Tide tables')
        expect(html).toContain('Harbour lights')
        // Drafts stay hidden unless the sharer opted in.
        expect(html).not.toContain('Salt marsh draft')

        // The platform-true preview behind an entry opens through the same token.
        const preview = await f.anonymous(`${link.path}/p/${scheduled.id}`)
        expect(preview.status).toBe(200)
        expect(await preview.text()).toContain('Tide tables')
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('shows drafts only when the sharer opted in', async () => {
    const f = await fixture()
    try {
        await f.post(f.owner.cookie, f.project.id, 'Salt marsh draft')
        const created = await f.shareProject(f.owner.cookie, f.project.id, 'Client', {
            includeDrafts: true,
        })
        const link = (await created.json()) as CreatedShareLink
        const html = await (await f.anonymous(link.path)).text()
        expect(html).toContain('Salt marsh draft')
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('a viewer cannot create a project share link, and a non-member cannot list them', async () => {
    const f = await fixture()
    try {
        const asViewer = await f.shareProject(f.viewer.cookie, f.project.id, 'Nope')
        expect(asViewer.status).toBe(403)

        // A project in a second workspace this owner manages: the outsider is
        // not a member of that workspace at all.
        const second = await f.call(f.owner.cookie, '/api/workspaces', 'POST', {
            name: 'Second Studio',
        })
        expect(second.status).toBe(201)
        const secondWorkspaceId = ((await second.json()) as { workspace: { id: string } }).workspace
            .id
        const foreign = await f.call(f.owner.cookie, '/api/projects', 'POST', {
            name: 'Foreign project',
            workspaceId: secondWorkspaceId,
        })
        expect(foreign.status).toBe(201)
        const foreignProject = ((await foreign.json()) as { project: { id: string } }).project

        // The auth guard answers a non-member with not found before any route
        // runs, so the project's existence is never leaked; a member without
        // the editor role is refused by the route itself.
        const asOutsider = await f.shareProject(f.outsider.cookie, foreignProject.id, 'Nope')
        expect(asOutsider.status).toBe(404)
        const listed = await f.call(
            f.outsider.cookie,
            `/api/projects/${foreignProject.id}/share-links`
        )
        expect(listed.status).toBe(404)
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('stops opening the page once the link expires, is turned off, or its creator is demoted', async () => {
    // Expiry: seven days, then the clock moves past it.
    const f = await fixture()
    try {
        await f.post(f.owner.cookie, f.project.id, 'Tide tables', {
            scheduledAt: f.now() + 60 * 60 * 1_000,
        })
        const created = await f.shareProject(f.owner.cookie, f.project.id, 'Expiring', { days: 7 })
        const link = (await created.json()) as CreatedShareLink
        f.advance(8 * 24 * 60 * 60 * 1_000)
        const expired = await f.anonymous(link.path)
        expect(await expired.text()).not.toContain('Tide tables')
        const listed = (await (
            await f.call(f.owner.cookie, `/api/projects/${f.project.id}/share-links`)
        ).json()) as { links: { state: string }[] }
        expect(listed.links[0]!.state).toBe('expired')
    } finally {
        await closeTestDatabase(f.database)
    }

    // Revocation stops the page at once.
    const f2 = await fixture()
    try {
        await f2.post(f2.owner.cookie, f2.project.id, 'Harbour lights', {
            scheduledAt: f2.now() + 60 * 60 * 1_000,
        })
        const created = await f2.shareProject(f2.owner.cookie, f2.project.id, 'Revoked')
        const link = (await created.json()) as CreatedShareLink
        const revoked = await f2.call(
            f2.owner.cookie,
            `/api/projects/${f2.project.id}/share-links/${link.link.id}`,
            'DELETE'
        )
        expect(revoked.status).toBe(200)
        expect(await (await f2.anonymous(link.path)).text()).not.toContain('Harbour lights')
        // A viewer cannot revoke either.
        const created2 = await f2.shareProject(f2.owner.cookie, f2.project.id, 'Again')
        const link2 = (await created2.json()) as CreatedShareLink
        const asViewer = await f2.call(
            f2.viewer.cookie,
            `/api/projects/${f2.project.id}/share-links/${link2.link.id}`,
            'DELETE'
        )
        expect(asViewer.status).toBe(403)
    } finally {
        await closeTestDatabase(f2.database)
    }

    // The creator's right is rechecked on every open: demoting the editor who
    // shared the link turns the page off instead of leaving it until expiry.
    const f3 = await fixture()
    try {
        await f3.post(f3.owner.cookie, f3.project.id, 'Salt marsh survey', {
            scheduledAt: f3.now() + 60 * 60 * 1_000,
        })
        const created = await f3.shareProject(f3.editor.cookie, f3.project.id, 'Demoted')
        const link = (await created.json()) as CreatedShareLink
        expect(await (await f3.anonymous(link.path)).text()).toContain('Salt marsh survey')
        await f3.setRole(f3.project.id, f3.editor.userId, 'viewer')
        const demoted = await f3.anonymous(link.path)
        expect(await demoted.text()).not.toContain('Salt marsh survey')
    } finally {
        await closeTestDatabase(f3.database)
    }
}, 30_000)

it("never shows another project's posts, and a preview outside the scope answers not found", async () => {
    const f = await fixture()
    try {
        const other = await f.createProject(f.owner.cookie, 'Other project')
        const otherChannel = await f.channel(f.owner.cookie, other.id, 'Other channel')
        await f.post(f.owner.cookie, f.project.id, 'Field notes post', {
            scheduledAt: f.now() + 60 * 60 * 1_000,
        })
        const secret = await f.post(f.owner.cookie, other.id, 'Other project secret', {
            scheduledAt: f.now() + 60 * 60 * 1_000,
            channelId: otherChannel,
        })

        const created = await f.shareProject(f.owner.cookie, f.project.id, 'Client')
        const link = (await created.json()) as CreatedShareLink
        const html = await (await f.anonymous(link.path)).text()
        expect(html).toContain('Field notes post')
        expect(html).not.toContain('Other project secret')

        // The other project's publication is not reachable through this token.
        const preview = await f.anonymous(`${link.path}/p/${secret.id}`)
        expect(preview.status).toBe(404)
        expect(await preview.text()).not.toContain('Other project secret')
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('drops a trashed publication from the client report and its daily counts', async () => {
    const f = await fixture()
    try {
        const client = await f.createClient('North Pier')
        await f.assignClient(f.project.id, client.id)
        const publication = await f.post(f.owner.cookie, f.project.id, 'Client post', {
            scheduledAt: f.now() + 3600000,
        })
        await f.database.sql
            .statement(
                "update publications set state = 'published', published_at = ?1, published_by_actor_id = created_by_actor_id where id = ?2"
            )
            .run(f.now() - 1000, publication.id)
        const report = await f.shareClient(f.owner.cookie, client.id, {
            kind: 'report',
            label: 'Weekly report',
            expiresInDays: 7,
            periodDays: 7,
        })
        const { token } = (await report.json()) as CreatedShareLink
        const store = createManualStore(f.database, { now: f.now })
        const read = () => store.loadProjectShareLinkView({ token, from: 0, to: f.now() })
        expect(await read()).toMatchObject({ state: 'report', published: { total: 1 } })
        await f.database.sql
            .statement(
                'update posts set deleted_at = ?1 where id = (select post_id from publications where id = ?2)'
            )
            .run(f.now(), publication.id)
        expect(await read()).toMatchObject({ state: 'report', published: { total: 0 }, perDay: [] })
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('a workspace manager shares a client calendar and report; a non-manager cannot', async () => {
    const f = await fixture()
    try {
        const client = await f.createClient('North Pier')
        await f.assignClient(f.project.id, client.id)
        await f.post(f.owner.cookie, f.project.id, 'Client post', {
            scheduledAt: f.now() + 60 * 60 * 1_000,
        })

        // A client in a second workspace this owner manages: the editor is a
        // project editor but not a member of that workspace, so the client
        // group's links are not theirs to create.
        const second = await f.call(f.owner.cookie, '/api/workspaces', 'POST', {
            name: 'Second Studio',
        })
        expect(second.status).toBe(201)
        const secondWorkspaceId = ((await second.json()) as { workspace: { id: string } }).workspace
            .id
        const elsewhere = await f.call(
            f.owner.cookie,
            `/api/workspaces/${secondWorkspaceId}/clients`,
            'POST',
            { name: 'Elsewhere' }
        )
        expect(elsewhere.status).toBe(201)
        const elsewhereClient = ((await elsewhere.json()) as { client: { id: string } }).client
        const asEditor = await f.call(
            f.editor.cookie,
            `/api/workspaces/${secondWorkspaceId}/clients/${elsewhereClient.id}/share-links`,
            'POST',
            { kind: 'calendar', label: 'Nope', expiresInDays: 7 }
        )
        expect(asEditor.status).toBe(403)

        const calendar = await f.shareClient(f.owner.cookie, client.id, {
            kind: 'calendar',
            label: 'North Pier client',
            expiresInDays: 30,
        })
        expect(calendar.status).toBe(201)
        const calendarLink = (await calendar.json()) as CreatedShareLink
        const html = await (await f.anonymous(calendarLink.path)).text()
        expect(html).toContain('Client post')
        expect(html).toContain('North Pier')

        const report = await f.shareClient(f.owner.cookie, client.id, {
            kind: 'report',
            label: 'North Pier report',
            expiresInDays: null,
            periodDays: 30,
        })
        expect(report.status).toBe(201)
        const reportLink = (await report.json()) as CreatedShareLink
        expect(reportLink.link.kind).toBe('report')
        const reportPage = await f.anonymous(reportLink.path)
        expect(reportPage.status).toBe(200)
        expect(reportPage.headers.get('x-robots-tag')).toContain('noindex')

        // A report without a period is refused by domain validation.
        const noPeriod = await f.shareClient(f.owner.cookie, client.id, {
            kind: 'report',
            label: 'No period',
            expiresInDays: 7,
        })
        expect(noPeriod.status).toBe(400)
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('a client link shows only the projects carrying that client', async () => {
    const f = await fixture()
    try {
        const client = await f.createClient('North Pier')
        const otherClient = await f.createClient('Atelier Rue')
        await f.assignClient(f.project.id, client.id)
        const other = await f.createProject(f.owner.cookie, 'Atelier project')
        const otherChannel = await f.channel(f.owner.cookie, other.id, 'Atelier channel')
        await f.assignClient(other.id, otherClient.id)
        await f.post(f.owner.cookie, f.project.id, 'North Pier post', {
            scheduledAt: f.now() + 60 * 60 * 1_000,
        })
        await f.post(f.owner.cookie, other.id, 'Atelier secret', {
            scheduledAt: f.now() + 60 * 60 * 1_000,
            channelId: otherChannel,
        })

        const created = await f.shareClient(f.owner.cookie, client.id, {
            kind: 'calendar',
            label: 'North Pier client',
            expiresInDays: 7,
        })
        const link = (await created.json()) as CreatedShareLink
        const html = await (await f.anonymous(link.path)).text()
        expect(html).toContain('North Pier post')
        expect(html).not.toContain('Atelier secret')
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('an unknown or malformed token answers not found', async () => {
    const f = await fixture()
    try {
        const unknown = await f.anonymous(`/share/${'A'.repeat(43)}`)
        expect(unknown.status).toBe(404)
        const malformed = await f.anonymous('/share/not-a-token')
        expect(malformed.status).toBe(404)
        const preview = await f.anonymous(`/share/${'A'.repeat(43)}/p/publication-1`)
        expect(preview.status).toBe(404)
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
            lastStatus = (await f.anonymous(`/share/${token}`)).status
        }
        expect(lastStatus).toBe(429)

        const firstElsewhere = await other.anonymous(`/share/${token}`)
        expect(firstElsewhere.status).toBe(404)
    } finally {
        await closeTestDatabase(f.database)
        await closeTestDatabase(other.database)
    }
})

it('answers the recipient in their own language and direction', async () => {
    const f = await fixture()
    try {
        await f.post(f.owner.cookie, f.project.id, 'Tide tables', {
            scheduledAt: f.now() + 60 * 60 * 1_000,
        })
        const created = await f.shareProject(f.owner.cookie, f.project.id, 'Client')
        const link = (await created.json()) as CreatedShareLink

        const french = await f.anonymous(link.path, 'fr')
        const frenchHtml = await french.text()
        expect(frenchHtml).toContain('lang="fr"')
        expect(frenchHtml).toContain('dir="ltr"')

        const arabic = await f.anonymous(link.path, 'ar')
        const arabicHtml = await arabic.text()
        expect(arabicHtml).toContain('lang="ar"')
        expect(arabicHtml).toContain('dir="rtl"')
        // The post's own content keeps its direction inside the Arabic page.
        expect(arabicHtml).toContain('Tide tables')
    } finally {
        await closeTestDatabase(f.database)
    }
})
