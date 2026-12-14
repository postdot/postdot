import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { blueskyChannelProfile, type BlueskyThreadRead } from '@postdot/bluesky'
import { createAccessStore, createManualStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createMastodonThreadReader, mastodonChannelProfile } from '@postdot/mastodon'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import type { ProjectInboxResponse } from './inbox-routes'

const baseURL = 'http://localhost:3000'
const blueskyRoot = 'at://did:plc:inbox/app.bsky.feed.post/root'
const start = 1_800_000_000_000

/**
 * One project with a Bluesky channel and a Mastodon channel, each with a
 * delivered publication whose comment snapshots hold readable replies.
 */
test('the project inbox reads every publication comment with filters and live access', async () => {
    const database = (await openTestDatabase()).database
    const auth = createAuth(database, {
        baseURL,
        secret: 'inbox-fixture-secret-which-is-long-enough',
        allowAdditionalSignups: true,
    })
    let clock = start
    const mastodonContext = () =>
        Response.json({
            descendants: [
                {
                    id: '101',
                    in_reply_to_id: '100',
                    visibility: 'public',
                    account: { acct: 'reader@original.example' },
                    content: '<p>Très utile</p>',
                    spoiler_text: '',
                    created_at: new Date(start + 3000).toISOString(),
                },
            ],
        })
    const mastodonStatus = () => Response.json({ id: '100', visibility: 'public' })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(1),
        publisherEncryptionKeyId: 'test',
        mastodon: {
            fetcher: async input => {
                expect(String(input).startsWith('https://original.example/')).toBe(true)
                return String(input).endsWith('/context') ? mastodonContext() : mastodonStatus()
            },
        },
    })
    const app = createApp({
        auth,
        database,
        publisher,
        allowAdditionalSignups: true,
        manualStore: { now: () => ++clock },
        mastodonCommentsReader: createMastodonThreadReader({
            fetcher: async input =>
                String(input).endsWith('/context') ? mastodonContext() : mastodonStatus(),
        }),
        blueskyCommentsReader: {
            async getPostThread(uri): Promise<BlueskyThreadRead> {
                expect(uri).toBe(blueskyRoot)
                return {
                    kind: 'available',
                    requestedUri: uri,
                    truncated: false,
                    root: {
                        kind: 'post',
                        uri,
                        parentUri: null,
                        authorDid: 'did:plc:inbox',
                        authorHandle: 'inbox.test',
                        text: 'Source',
                        createdAt: start,
                        externalUrl: null,
                        replies: [
                            {
                                kind: 'post',
                                uri: 'at://did:plc:ada/app.bsky.feed.post/one',
                                parentUri: uri,
                                authorDid: 'did:plc:ada',
                                authorHandle: 'ada.test',
                                text: 'Loving this release',
                                createdAt: start + 1000,
                                externalUrl: 'https://bsky.app/profile/ada.test/post/one',
                                replies: [],
                            },
                            {
                                kind: 'post',
                                uri: 'at://did:plc:bob/app.bsky.feed.post/two',
                                parentUri: uri,
                                authorDid: 'did:plc:bob',
                                authorHandle: 'bob.test',
                                text: 'Any plans for podcasts?',
                                createdAt: start + 2000,
                                externalUrl: null,
                                replies: [],
                            },
                        ],
                    },
                }
            },
        },
    })
    async function request(path: string, cookie: string, method = 'GET', data?: unknown) {
        return app.handle(
            new Request(baseURL + path, {
                method,
                headers: {
                    cookie,
                    origin: baseURL,
                    ...(data === undefined ? {} : { 'content-type': 'application/json' }),
                },
                ...(data === undefined ? {} : { body: JSON.stringify(data) }),
            })
        )
    }
    async function signup(email: string) {
        const response = await request('/api/auth/sign-up/email', '', 'POST', {
            email,
            name: 'Inbox reader',
            password: 'inbox-fixture-password',
        })
        expect(response.status).toBe(200)
        const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? ''
        const body = (await response.json()) as { user: { id: string } }
        return { cookie, id: body.user.id }
    }
    async function publishedPublication(
        projectId: string,
        ownerId: string,
        channelId: string,
        external: { id: string; url: string | null }
    ) {
        const manual = createManualStore(database)
        const created = (await manual.createPost({
            projectId,
            subjectId: ownerId,
            sourceContent: {
                body: { format: 'plain_text', text: 'Source post about release notes' },
                media: [],
            },
            publications: [{ channelId, deliveryMode: 'manual' }],
        }))!
        const publicationId = created.publications[0]!.id
        const editor = (await manual.getPublicationEditorState(projectId, publicationId, ownerId))!
        await manual.promotePublicationDraft({
            projectId,
            publicationId,
            subjectId: ownerId,
            expectedRevision: editor.draft.revision,
            scheduledAt: clock + 1000,
        })
        // Model an already delivered item; never execute a provider publication.
        await database.sql
            .statement(
                "update publications set state = 'published', external_id = ?1, published_at = ?2, published_by_actor_id = created_by_actor_id, external_url = ?3 where id = ?4"
            )
            .run(external.id, start, external.url, publicationId)
        return publicationId
    }
    try {
        const owner = await signup('inbox-owner@postdot.local')
        const made = await request('/api/projects', owner.cookie, 'POST', {
            name: 'Inbox project',
            timeZone: 'UTC',
        })
        expect(made.status).toBe(201)
        const { project } = (await made.json()) as { project: { id: string } }
        const manual = createManualStore(database)
        const bluesky = (await manual.createChannel({
            projectId: project.id,
            subjectId: owner.id,
            name: 'Bluesky',
            profile: blueskyChannelProfile,
        }))!
        const mastodon = (await manual.createChannel({
            projectId: project.id,
            subjectId: owner.id,
            name: 'Mastodon',
            profile: mastodonChannelProfile,
        }))!
        const blueskyPublication = await publishedPublication(project.id, owner.id, bluesky.id, {
            id: blueskyRoot,
            url: null,
        })
        const mastodonPublication = await publishedPublication(project.id, owner.id, mastodon.id, {
            id: '100',
            url: 'https://original.example/@owner/100',
        })
        const inboxPath = `/api/projects/${project.id}/inbox`
        const readInbox = async (query = '', cookie = owner.cookie) =>
            (await (await request(`${inboxPath}${query}`, cookie)).json()) as ProjectInboxResponse

        // Nothing has been synced yet: a readable empty inbox, not an error.
        expect(await readInbox()).toEqual({
            comments: [],
            total: 0,
            unrepliedCount: 0,
            nextOffset: null,
        })
        for (const publicationId of [blueskyPublication, mastodonPublication]) {
            const refreshed = await request(
                `/api/projects/${project.id}/publications/${publicationId}/comments/refresh`,
                owner.cookie,
                'POST',
                {}
            )
            expect(refreshed.status).toBe(200)
        }

        const all = await readInbox()
        expect(all.total).toBe(3)
        expect(all.unrepliedCount).toBe(3)
        expect(all.nextOffset).toBeNull()
        expect(all.comments.map(comment => comment.body)).toEqual([
            'Très utile',
            'Any plans for podcasts?',
            'Loving this release',
        ])
        expect(all.comments[0]).toMatchObject({
            publicationId: mastodonPublication,
            channelId: mastodon.id,
            channelName: 'Mastodon',
            provider: 'mastodon',
            authorHandle: 'reader@original.example',
            replied: false,
            replyCount: 0,
            parentPublicationSnippet: 'Source post about release notes',
        })
        expect(all.comments[2]).toMatchObject({
            id: 'at://did:plc:ada/app.bsky.feed.post/one',
            publicationId: blueskyPublication,
            channelId: bluesky.id,
            channelName: 'Bluesky',
            provider: 'bluesky',
            authorName: null,
            authorHandle: 'ada.test',
            canReply: true,
            replied: false,
        })
        expect(all.comments[2]!.publishedAt).toBe(start + 1000)

        const byChannel = await readInbox(`?channelId=${bluesky.id}`)
        expect(byChannel.comments).toHaveLength(2)
        expect(byChannel.total).toBe(2)
        expect(byChannel.comments.every(comment => comment.channelId === bluesky.id)).toBe(true)

        expect((await readInbox('?q=podcast')).comments.map(comment => comment.body)).toEqual([
            'Any plans for podcasts?',
        ])
        expect((await readInbox('?q=ADA')).comments.map(comment => comment.authorHandle)).toEqual([
            'ada.test',
        ])
        // A literal wildcard is a character of the search text, not a pattern.
        const byWildcard = await readInbox('?q=%25')
        expect(byWildcard.comments).toHaveLength(0)
        expect(byWildcard.total).toBe(0)

        const firstPage = await readInbox('?limit=1')
        expect(firstPage.comments).toHaveLength(1)
        expect(firstPage.total).toBe(3)
        expect(firstPage.nextOffset).toBe(1)
        const secondPage = await readInbox('?limit=1&offset=1')
        expect(secondPage.comments.map(comment => comment.body)).toEqual([
            'Any plans for podcasts?',
        ])
        expect(secondPage.nextOffset).toBe(2)
        expect((await request(`${inboxPath}?limit=500`, owner.cookie)).status).toBe(422)

        // A delivered reply marks its comment answered, and the header count follows.
        const actor = await database.sql
            .statement<{ id: string }, [string, string]>(
                'select id from actors where project_id = ?1 and subject_id = ?2'
            )
            .get(project.id, owner.id)
        expect(actor).not.toBeNull()
        await database.sql
            .statement(
                `insert into publication_comment_replies
                     (id, project_id, publication_id, actor_id, root_uri, parent_uri, text, connection_id,
                      credential_id, account_id, provider_id, record_key, state, attempts, created_at, updated_at)
                 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'sent', 1, ?13, ?13)`
            )
            .run(
                crypto.randomUUID(),
                project.id,
                blueskyPublication,
                actor!.id,
                blueskyRoot,
                'at://did:plc:bob/app.bsky.feed.post/two',
                'Thanks for asking',
                'connection-1',
                'credential-1',
                'account-1',
                'bluesky',
                'record-key-1',
                start
            )
        const replied = await readInbox('?status=replied')
        expect(replied.comments).toHaveLength(1)
        expect(replied.comments[0]).toMatchObject({
            body: 'Any plans for podcasts?',
            replied: true,
            replyCount: 1,
        })
        expect(replied.total).toBe(3)
        expect(replied.unrepliedCount).toBe(2)
        const unreplied = await readInbox('?status=unreplied')
        expect(unreplied.comments).toHaveLength(2)
        expect(unreplied.comments.every(comment => !comment.replied)).toBe(true)

        // Reading needs project access only; a stranger sees the same hidden 404 as elsewhere.
        const stranger = await signup('inbox-stranger@postdot.local')
        expect((await request(inboxPath, stranger.cookie)).status).toBe(404)
        expect((await request(inboxPath, '')).status).toBe(401)
        const viewer = await signup('inbox-viewer@postdot.local')
        const access = createAccessStore(database)
        await access.updateInstanceMembership({
            actorUserId: owner.id,
            userId: viewer.id,
            role: 'member',
        })
        expect(
            await access.grantProjectUserAccess({
                projectId: project.id,
                userId: viewer.id,
                role: 'viewer',
            })
        ).not.toBeNull()
        expect((await request(inboxPath, viewer.cookie)).status).toBe(200)
        expect((await readInbox('', viewer.cookie)).total).toBe(3)
        expect((await request('/api/projects/foreign-project/inbox', viewer.cookie)).status).toBe(
            404
        )

        // A snapshot written before the inbox existed still answers it: the rows are
        // rebuilt from the stored snapshot on the next read.
        await database.sql.statement('delete from project_inbox_comments').run()
        const rebuilt = await readInbox('', viewer.cookie)
        expect(rebuilt.total).toBe(3)
        expect(rebuilt.comments.map(comment => comment.provider)).toEqual([
            'mastodon',
            'bluesky',
            'bluesky',
        ])

        // A removed publication leaves the inbox with its snapshot.
        await database.sql
            .statement('delete from publications where id = ?1')
            .run(mastodonPublication)
        const afterDeletion = await readInbox()
        expect(afterDeletion.total).toBe(2)
        expect(afterDeletion.comments.map(comment => comment.channelName)).toEqual([
            'Bluesky',
            'Bluesky',
        ])
    } finally {
        await closeTestDatabase(database)
    }
})
