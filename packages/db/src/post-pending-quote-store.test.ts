import { expect, test } from 'bun:test'

import { createPostPendingQuoteStore, MAX_POST_PENDING_QUOTES } from './post-pending-quote-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

test('keeps a post’s pending quotes once each and removes them with the post', async () => {
    const { database } = await openTestDatabase()
    try {
        const { sql } = database
        const workspace = await seedTestWorkspace(database)
        await sql
            .statement(
                `insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
                 values ('project', 'Editorial', 'UTC', ?1, 100, 100)`
            )
            .run(workspace)
        await sql
            .statement(
                `insert into actors (id, project_id, kind, display_name, created_at, updated_at)
                 values ('actor', 'project', 'human', 'Ada', 100, 100)`
            )
            .run()
        await sql
            .statement(
                `insert into posts (id, project_id, source_content, created_by_actor_id)
                 values ('post', 'project', '{"media":[]}', 'actor')`
            )
            .run()
        const store = createPostPendingQuoteStore(database)
        const quote = {
            id: 'quote-1',
            label: "Quote-tweet from the founder's account",
            text: 'Big milestone on Postdot.',
            createdAt: 200,
        }
        expect(await store.add('project', 'post', quote)).toEqual(quote)
        // The same text again (a second split, or Undo then split) is not a second quote.
        expect(
            await store.add('project', 'post', { ...quote, id: 'quote-2', createdAt: 300 })
        ).toEqual(quote)
        expect(await store.list('project', 'post')).toEqual([quote])
        expect(await store.list('other', 'post')).toEqual([])

        for (let index = 1; index < MAX_POST_PENDING_QUOTES; index++)
            await store.add('project', 'post', {
                ...quote,
                id: `more-${index}`,
                text: `Quote ${index}`,
            })
        expect(
            await store.add('project', 'post', { ...quote, id: 'over', text: 'One too many' })
        ).toBeNull()

        expect(await store.remove('project', 'post', 'quote-1')).toBe(true)
        expect(await store.remove('project', 'post', 'quote-1')).toBe(false)
        await sql.statement(`delete from posts where id = 'post'`).run()
        expect(await store.list('project', 'post')).toEqual([])
    } finally {
        await closeTestDatabase(database)
    }
})
