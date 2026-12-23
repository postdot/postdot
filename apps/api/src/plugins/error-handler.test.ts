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
        const refused = await post('{"name":1}')
        expect(refused.status).toBe(422)
        expect(await refused.json()).toEqual({
            error: {
                code: 'validation_error',
                message: 'The request does not match the expected shape: name must be string',
            },
        })
        expect((await post('{"name":"a"}')).status).toBe(200)
    })

    test('says which fields are wrong, without repeating what was sent', async () => {
        const shaped = new Elysia().use(createErrorHandler()).post(
            '/posts',
            {
                body: t.Object({
                    source: t.String(),
                    items: t.Array(
                        t.Object({
                            channelId: t.String({ minLength: 1 }),
                            mode: t.Union([t.Literal('manual'), t.Literal('automatic')]),
                            secret: t.String({ maxLength: 3 }),
                        })
                    ),
                }),
            },
            () => 'ok'
        )
        const response = await shaped.handle(
            new Request('http://localhost/posts', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    items: [{ channelId: '', mode: 'soon', secret: 'hunter2' }],
                }),
            })
        )
        const { message } = ((await response.json()) as { error: { message: string } }).error
        expect(message).toContain('body must have required properties source')
        expect(message).toContain('items.0.channelId must not have fewer than 1 characters')
        expect(message).toContain('items.0.mode must be manual or automatic')
        expect(message).toEndWith('and 1 more')
        expect(message).not.toContain('hunter2')
        expect(message).not.toContain('soon')
    })
})
