import { Database } from 'bun:sqlite'

import { chromium } from '@playwright/test'

import { DEMO_EMAIL, DEMO_PASSWORD, seed, startInstallation } from './product-screenshots'

const installation = await startInstallation()

try {
    const browser = await chromium.launch({ args: ['--disable-gpu'] })
    try {
        await seed(browser, installation.webOrigin, Date.now())
    } finally {
        await browser.close()
    }
    seedInboxComments(installation.databaseFile)
} catch (error) {
    await installation.stop()
    throw error
}

console.log(`Studio URL: ${installation.webOrigin}`)
console.log(`Demo email: ${DEMO_EMAIL}`)
console.log(`Demo password: ${DEMO_PASSWORD}`)
console.log('Press Ctrl+C to stop the disposable installation.')

await new Promise<void>(() => {})

/**
 * Seed three readable comments on the first published Bluesky post so the
 * project inbox has something to show: two waiting for a reply (one that
 * can be answered here, one that cannot) and one already answered. Rows go straight into
 * the inbox tables the read model serves; no provider sync runs in a demo.
 */
function seedInboxComments(databaseFile: string): void {
    const database = new Database(databaseFile)
    try {
        const publication = database
            .query(
                `select publications.id as id, publications.project_id as projectId,
                        publications.external_url as externalUrl
                 from publications
                 inner join project_channel_contexts as channels
                   on channels.project_id = publications.project_id
                  and channels.id = publications.channel_id
                 inner join project_channel_profile_contexts as profiles
                   on profiles.project_id = channels.project_id
                  and profiles.channel_id = channels.id
                  and profiles.id = channels.profile_version_id
                 where publications.state = 'published'
                   and json_extract(profiles.profile_json, '$.id') = 'bluesky'
                 order by publications.published_at asc
                 limit 1`
            )
            .get() as { id: string; projectId: string; externalUrl: string | null } | null
        if (publication === null) {
            throw new Error('Demo seed has no published Bluesky publication for inbox comments')
        }
        const actor = database
            .query(
                `select id from actors
                 where project_id = ?1 and id not like 'system:%'
                 order by created_at asc limit 1`
            )
            .get(publication.projectId) as { id: string } | null
        if (actor === null) {
            throw new Error('Demo seed has no project actor for the seeded inbox reply')
        }

        const now = Date.now()
        const hour = 3_600_000
        const rootUri = 'at://did:plc:demo/app.bsky.feed.post/root'
        const comments = [
            {
                uri: 'at://did:plc:demo/app.bsky.feed.post/demo-reply-1',
                author: 'ana@example.test',
                body: 'This is the piece I send to every new reader. Thank you for writing it so plainly.',
                publishedAt: now - 2 * hour,
                canReply: 1,
            },
            {
                uri: 'at://did:plc:demo/app.bsky.feed.post/demo-reply-2',
                author: 'sam@example.test',
                body: 'The harbour photographs are superb. Which archive did they come from?',
                publishedAt: now - 26 * hour,
                canReply: 1,
            },
            {
                uri: 'at://did:plc:demo/app.bsky.feed.post/demo-reply-3',
                author: 'jo@example.test',
                body: 'Read this on the ferry this morning. The tide table now hangs above my desk.',
                publishedAt: now - 50 * hour,
                canReply: 0,
            },
        ]
        const insertComment = database.query(
            `insert into project_inbox_comments
               (project_id, publication_id, comment_uri, parent_uri, depth, author_handle, body, published_at, can_reply, external_url, fetched_at)
             values (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7, ?8, ?9, ?10)`
        )
        const insertReply = database.query(
            `insert into publication_comment_replies
               (id, project_id, publication_id, actor_id, root_uri, parent_uri, text,
                connection_id, credential_id, account_id, record_key, state, attempts,
                created_at, updated_at, provider_id)
             values ('demo-reply-sent-1', ?1, ?2, ?3, ?4, ?5, ?6,
                     'demo-connection', 'demo-credential', 'demo-account', 'demo-reply-1', 'sent', 1,
                     ?7, ?7, 'bluesky')`
        )

        database.transaction(() => {
            for (const comment of comments) {
                insertComment.run(
                    publication.projectId,
                    publication.id,
                    comment.uri,
                    rootUri,
                    comment.author,
                    comment.body,
                    comment.publishedAt,
                    comment.canReply,
                    publication.externalUrl,
                    now
                )
            }
            insertReply.run(
                publication.projectId,
                publication.id,
                actor.id,
                rootUri,
                comments[1]?.uri ?? '',
                'From the local archive, shared with permission. We printed the full set in March.',
                now - 24 * hour
            )
        })()
        console.log('Seeded demo inbox comments.')
    } finally {
        database.close()
    }
}
