import { afterEach, describe, expect, test } from 'bun:test'

import { ApiError } from './api-error'
import { authApi, jsonBody, requestBoundary } from './auth-api'

const realFetch = globalThis.fetch

afterEach(() => {
    globalThis.fetch = realFetch
})

function stubFetch(makeResponse: () => Response) {
    const calls: { readonly url: string; readonly init: RequestInit | undefined }[] = []
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return makeResponse()
    }) as typeof fetch
    return calls
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

describe('auth api transport', () => {
    test('sends same-origin credentials and a JSON content type with a body', async () => {
        const calls = stubFetch(() => jsonResponse({ ok: true }))
        const result = await requestBoundary<{ readonly ok: boolean }>(
            '/api/thing',
            jsonBody({ answer: 42 })
        )
        expect(result).toEqual({ ok: true })
        expect(calls).toHaveLength(1)
        expect(calls[0]?.init?.credentials).toBe('same-origin')
        const headers = calls[0]?.init?.headers as Record<string, string>
        expect(headers['content-type']).toBe('application/json')
        expect(calls[0]?.init?.body).toBe(JSON.stringify({ answer: 42 }))
    })

    test('omits the content type when there is no body', async () => {
        const calls = stubFetch(() => jsonResponse({ ok: true }))
        await requestBoundary('/api/thing')
        expect(calls[0]?.init?.credentials).toBe('same-origin')
        const headers = calls[0]?.init?.headers as Record<string, string>
        expect(headers['content-type']).toBeUndefined()
    })

    test('signIn posts the credentials as JSON to the sign-in endpoint', async () => {
        const calls = stubFetch(() => jsonResponse({ user: { id: 'ada' }, session: { id: 's1' } }))
        await authApi.signIn('ada@postdot.local', 'correct horse')
        expect(calls).toHaveLength(1)
        expect(calls[0]?.url).toBe('/api/auth/sign-in/email')
        expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
            email: 'ada@postdot.local',
            password: 'correct horse',
        })
    })

    test('an error body becomes an ApiError with the server status, code and message', async () => {
        stubFetch(() =>
            jsonResponse(
                { error: { code: 'invalid_credentials', message: 'Invalid email or password' } },
                401
            )
        )
        let caught: unknown = null
        try {
            await authApi.signIn('ada@postdot.local', 'wrong')
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(ApiError)
        expect(caught).toMatchObject({
            status: 401,
            code: 'invalid_credentials',
            message: 'Invalid email or password',
        })
    })
})
