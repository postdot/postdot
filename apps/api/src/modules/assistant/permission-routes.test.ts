import { expect, test } from 'bun:test'

import type { ProjectPermissions } from '@postdot/core/assistant-permissions'

import { baseURL, createTestHarness } from './real-app-fixture'

async function fixture() {
    const harness = await createTestHarness()
    const ana = await harness.signUp('Ana', 'ana@postdot.test')
    const bo = await harness.signUp('Bo', 'bo@postdot.test')
    const project = await harness.createProject(ana.cookie, 'Bakery')
    const call = (headers: Record<string, string>, body?: object, id = project.id) =>
        harness.app.handle(
            new Request(`${baseURL}/api/assistant/permissions/${id}`, {
                method: body === undefined ? 'GET' : 'PUT',
                headers: { ...headers, 'content-type': 'application/json' },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
    const read = async (response: Response) => {
        expect(response.status).toBe(200)
        const { level, families } = (await response.json()) as ProjectPermissions
        const alone = families.filter(({ choice }) => choice === 'alone')
        return { level, alone: alone.map(({ family }) => family) }
    }
    return { ...harness, ana, bo, project, call, read }
}

test('a person starts at the essential, changes a level or one line, and keeps the others', async () => {
    const { ana, call, read } = await fixture()
    const as = { cookie: ana.cookie }
    expect(await read(await call(as))).toEqual({ level: 'essential', alone: ['write'] })
    expect(await read(await call(as, { level: 'alone' }))).toEqual({
        level: 'alone',
        alone: ['write', 'plan', 'publish', 'reply'],
    })
    expect(await read(await call(as, { family: 'publish', choice: 'ask' }))).toEqual({
        level: null,
        alone: ['write', 'plan', 'reply'],
    })
    expect(await read(await call(as, { family: 'spend', choice: 'alone' }))).toEqual({
        level: null,
        alone: ['write', 'plan', 'reply', 'spend'],
    })
    // A level says everything, what it always asks for included.
    expect(await read(await call(as, { level: 'each' }))).toEqual({ level: 'each', alone: [] })
    expect(await read(await call(as))).toEqual({ level: 'each', alone: [] })
    for (const body of [
        {},
        { level: 'root' },
        { family: 'keys', choice: 'alone' },
        { family: 'plan' },
    ])
        expect((await call(as, body)).status).toBe(400)
})

test('nobody reads or changes the permissions of somebody else, and no key does', async () => {
    const { ana, bo, call, read, credentials, database } = await fixture()
    await database.sql
        .statement("update member set role = 'member' where user_id = ?1")
        .run(bo.userId)
    expect((await call({ cookie: bo.cookie })).status).toBe(404)
    expect((await call({ cookie: bo.cookie }, { level: 'alone' })).status).toBe(404)
    expect((await call({}, { level: 'alone' })).status).toBe(401)
    const token = await credentials.ensure(ana.userId)
    for (const headers of [
        { authorization: `Bearer ${token}` },
        { 'x-api-key': token },
        // A key beside a session is still a request from a key.
        { cookie: ana.cookie, authorization: `Bearer ${token}` },
    ] as readonly Record<string, string>[]) {
        expect((await call(headers)).status).toBe(401)
        expect((await call(headers, { level: 'alone' })).status).toBe(401)
    }
    expect((await read(await call({ cookie: ana.cookie }))).level).toBe('essential')
})
