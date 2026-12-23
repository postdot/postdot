import { describe, expect, test } from 'bun:test'

import { Elysia, t } from 'elysia'

import { createErrorHandler } from './error-handler'

describe('error handler', () => {
    const failures: number[] = []
    const app = new Elysia()
        .use(createErrorHandler(undefined, (_route, status) => failures.push(status)))
        .post('/things', { body: t.Object({ name: t.String() }) }, ({ body }) => body)

    const post = (body: string, contentType = 'application/json') =>
        app.handle(
            new Request('http://localhost/things', {
                method: 'POST',
                headers: { 'content-type': contentType },
                body,
            })
        )

    test.each(['', '{broken'])(
        'a JSON body that cannot be read is the caller’s mistake (%p)',
        async body => {
            const response = await post(body)
            expect(response.status).toBe(400)
            expect(await response.json()).toEqual({
                error: { code: 'invalid_body', message: 'The request body could not be read' },
            })
            expect(failures).toEqual([])
        }
    )

    test('a body that reads well but has the wrong shape stays a validation error', async () => {
        expect((await post('{"name":1}')).status).toBe(422)
        expect((await post('{"name":"a"}')).status).toBe(200)
    })
})
