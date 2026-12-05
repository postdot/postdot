import { expect, test } from 'bun:test'

import { loadPortableMigrations, runPortableMigrations } from './migrator'
import { testEngines } from './test-engines'

for (const engine of testEngines) {
    test(`clears old OIDC tokens while preserving sign-in linkage on ${engine.name}`, async () => {
        const { database, close } = await engine.open()
        try {
            const migrations = loadPortableMigrations()
            await runPortableMigrations(
                database,
                migrations.filter(migration => migration.id <= 35)
            )
            await database.sql.exec(`
                insert into "user" (id, name, email, updated_at)
                values ('person', 'Person', 'person@example.test', 1);
                insert into account (
                    id, issuer, account_id, provider_id, user_id, access_token,
                    refresh_token, id_token, access_token_expires_at, refresh_token_expires_at,
                    scope, password, updated_at
                ) values
                    ('link', 'https://id.example.test', 'subject', 'postdot-oidc', 'person',
                     'access', 'refresh', 'id-token', 2, 3, 'openid', null, 1),
                    ('password', null, 'person', 'credential', 'person',
                     null, null, null, null, null, null, 'password-hash', 1);
            `)
            await runPortableMigrations(database, migrations)
            expect(
                await database.sql
                    .statement(`
                select id, issuer, account_id, provider_id, user_id, access_token, refresh_token,
                       id_token, access_token_expires_at, refresh_token_expires_at, scope, password
                from account order by id
            `)
                    .values()
            ).toEqual([
                [
                    'link',
                    'https://id.example.test',
                    'subject',
                    'postdot-oidc',
                    'person',
                    null,
                    null,
                    null,
                    null,
                    null,
                    'openid',
                    null,
                ],
                [
                    'password',
                    null,
                    'person',
                    'credential',
                    'person',
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    'password-hash',
                ],
            ])
        } finally {
            await close()
        }
    })
}
