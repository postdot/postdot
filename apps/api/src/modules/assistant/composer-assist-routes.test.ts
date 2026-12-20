import { describe, expect, test } from 'bun:test'

import type { PostdotAuth } from '@postdot/auth'

import {
    ComposerAssistForbiddenError,
    ComposerAssistValidationError,
    type ComposerAssistService,
} from './composer-assist'
import { createComposerAssistRoutes } from './composer-assist-routes'

/**
 * Route authorization for the composer transport: session cookie only, never a delegated
 * token. The stub auth answers the session the real guard asks for, and the stub service
 * records whether the request ever reached it.
 */

const auth = {
    api: {
        getSession: async () => ({ user: { id: 'ada' } }),
    },
} as unknown as PostdotAuth

const body = JSON.stringify({
    action: 'improve',
    projectId: 'project-1',
    scope: { kind: 'shared' },
    field: 'body',
    text: 'hello world',
})

function openRoutes() {
    const calls: string[] = []
    const service = {
        propose: async (
            _userId: string,
            request: { readonly action: string; readonly instruction?: string }
        ) => {
            calls.push('propose')
            if (request.action === 'custom' && !request.instruction?.trim()) {
                throw new ComposerAssistValidationError(
                    'Tell writing help what to change, then try again'
                )
            }
            throw new ComposerAssistForbiddenError('You do not have editor access to this project')
        },
        generateAltText: async (_userId: string, request: { readonly assetId: string }) => {
            calls.push('generateAltText')
            return { assetId: request.assetId, proposedText: 'A red kite' }
        },
        status: async () => {
            calls.push('status')
            return { available: true, optedOut: false, usage: {} }
        },
        setOptOut: async () => {
            calls.push('setOptOut')
        },
    } as unknown as ComposerAssistService
    return { app: createComposerAssistRoutes({ auth, service }), calls }
}

function proposalRequest(headers: Record<string, string>) {
    return new Request('http://localhost/api/assistant/composer-assist', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body,
    })
}

describe('composer assist routes', () => {
    test('a request without a session cookie is unauthorized and never reaches the service', async () => {
        const { app, calls } = openRoutes()
        const response = await app.handle(proposalRequest({}))
        expect(response.status).toBe(401)
        expect(calls).toHaveLength(0)
    })

    test('a delegated API key is not a session, even with a cookie header present', async () => {
        const { app, calls } = openRoutes()
        const response = await app.handle(
            proposalRequest({ cookie: 'session=abc', 'x-api-key': 'key-1' })
        )
        expect(response.status).toBe(401)
        expect(calls).toHaveLength(0)
    })

    test('a bearer token is not a session either', async () => {
        const { app, calls } = openRoutes()
        const response = await app.handle(
            proposalRequest({ cookie: 'session=abc', authorization: 'Bearer key-1' })
        )
        expect(response.status).toBe(401)
        expect(calls).toHaveLength(0)
    })

    test('a signed-in person without project scope receives the forbidden problem', async () => {
        const { app, calls } = openRoutes()
        const response = await app.handle(proposalRequest({ cookie: 'session=abc' }))
        expect(response.status).toBe(403)
        const payload = (await response.json()) as { error: { code: string } }
        expect(payload.error.code).toBe('composer_assist_forbidden')
        expect(calls).toEqual(['propose'])
    })

    test('a custom request without an instruction answers the validation problem', async () => {
        const { app, calls } = openRoutes()
        const response = await app.handle(
            new Request('http://localhost/api/assistant/composer-assist', {
                method: 'POST',
                headers: { 'content-type': 'application/json', cookie: 'session=abc' },
                body: JSON.stringify({
                    action: 'custom',
                    projectId: 'project-1',
                    scope: { kind: 'shared' },
                    field: 'body',
                    text: 'hello world',
                }),
            })
        )
        expect(response.status).toBe(400)
        const payload = (await response.json()) as { error: { code: string } }
        expect(payload.error.code).toBe('composer_assist_invalid_request')
        expect(calls).toEqual(['propose'])
    })

    test('the alt-text route requires a session and returns the proposal', async () => {
        const { app, calls } = openRoutes()
        const unauthenticated = await app.handle(
            new Request('http://localhost/api/assistant/composer-assist/alt-text', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ projectId: 'project-1', assetId: 'asset-1' }),
            })
        )
        expect(unauthenticated.status).toBe(401)
        expect(calls).toHaveLength(0)
        const response = await app.handle(
            new Request('http://localhost/api/assistant/composer-assist/alt-text', {
                method: 'POST',
                headers: { 'content-type': 'application/json', cookie: 'session=abc' },
                body: JSON.stringify({ projectId: 'project-1', assetId: 'asset-1' }),
            })
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ assetId: 'asset-1', proposedText: 'A red kite' })
        expect(calls).toEqual(['generateAltText'])
    })

    test('the status route also requires a session', async () => {
        const { app, calls } = openRoutes()
        const response = await app.handle(
            new Request('http://localhost/api/assistant/composer-assist/status')
        )
        expect(response.status).toBe(401)
        expect(calls).toHaveLength(0)
    })
})
