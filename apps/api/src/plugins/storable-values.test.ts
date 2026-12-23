import { expect, test } from 'bun:test'

import { Elysia, t } from 'elysia'

import { createErrorHandler } from './error-handler'
import { createStorableValues, holdsUnstorableValue } from './storable-values'

test('a value no database can keep is refused before the route, wherever it hides', async () => {
    const failures: number[] = []
    let reached = 0
    const app = new Elysia()
        .use(createStorableValues())
        .use(createErrorHandler(undefined, (_route, status) => failures.push(status)))
        .post('/things/:id', { body: t.Any() }, () => {
            reached += 1
            return 'kept'
        })
    const post = (path: string, body: unknown) =>
        app.handle(
            new Request(`http://localhost${path}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
            })
        )
    for (const [path, body] of [
        ['/things/1', { name: '\u0000' }],
        ['/things/1', { list: [{ deep: 'a\u0000b' }] }],
        ['/things/1', { size: 1e308 }],
        ['/things/%00', {}],
        ['/things/1?q=%00', {}],
    ] as const) {
        const response = await post(path, body)
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: { code: 'invalid_input' } })
    }
    expect([reached, failures]).toEqual([0, []])
    const ordinary = { text: 'Été 🌊\n', price: 0.1, at: 1_800_000_000_000, none: null }
    expect((await post('/things/1', ordinary)).status).toBe(200)
})

test('files are not searched', () => {
    expect(holdsUnstorableValue({ file: new Blob(['\u0000']), raw: new Uint8Array(2) })).toBe(false)
})
