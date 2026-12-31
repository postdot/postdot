import { expect, test } from 'bun:test'

import { createDotStore } from './dot-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

for (const removed of ['bot', 'account']) {
    test(`removing the ${removed} detaches its bot from shared versions and methods`, async () => {
        const { database } = await openTestDatabase()
        try {
            const { sql } = database
            const workspace = await seedTestWorkspace(database)
            await sql
                .statement(`insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
                values ('garden', 'Garden', 'UTC', ?, 1, 1)`)
                .run(workspace)
            for (const id of ['ada', 'grace']) {
                await sql
                    .statement(`insert into "user" (id, name, email) values (?1, ?1, ?2)`)
                    .run(id, `${id}@example.test`)
                await sql
                    .statement(`insert into dots (id, user_id, name, face, created_at, updated_at)
                    values (?1, ?2, 'Jo', 'fern', 1, 1)`)
                    .run(`bot-${id}`, id)
                await sql
                    .statement(`insert into project_methods (id, project_id, dot_id, origin, name, serves, lines, state, created_at, updated_at)
                    values (?1, 'garden', ?2, 'project', 'Harvest', 'News', '[]', 'kept', 1, 1)`)
                    .run(id, `bot-${id}`)
                await sql
                    .statement(`insert into post_versions (id, project_id, dot_id, subject, channels, media, versions, created_at, updated_at)
                    values (?1, 'garden', ?2, 'Harvest', '[]', '[]', '[]', 1, 1)`)
                    .run(id, `bot-${id}`)
            }
            if (removed === 'bot') await createDotStore(database).remove('bot-ada')
            else await sql.statement(`delete from "user" where id = 'ada'`).run()

            for (const table of ['post_versions', 'project_methods']) {
                expect(
                    await sql.statement(`select id, dot_id from ${table} order by id`).all()
                ).toEqual([
                    { id: 'ada', dot_id: null },
                    { id: 'grace', dot_id: 'bot-grace' },
                ])
            }
        } finally {
            await closeTestDatabase(database)
        }
    })
}
