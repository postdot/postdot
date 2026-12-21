import { describe, expect, test } from 'bun:test'

import { ApiError } from './api-error'
import {
    isAuthenticationRequiredError,
    loginPath,
    safeLoginContinuation,
    sessionRead,
    studioLoginContinuation,
} from './auth-required'

/** The answer the API gives a request whose session is gone (`plugins/auth.ts`). */
function authenticationRequired() {
    return new ApiError(401, 'unauthorized', 'Authentication required')
}

describe('isAuthenticationRequiredError', () => {
    test('recognizes the 401 the API answers without a session', () => {
        expect(isAuthenticationRequiredError(authenticationRequired())).toBe(true)
    })

    test('recognizes the declared codes even when a proxy rewrites the status', () => {
        for (const code of ['unauthorized', 'unauthenticated', 'authentication_required']) {
            expect(isAuthenticationRequiredError(new ApiError(400, code, ''))).toBe(true)
        }
    })

    test('leaves refusals that a retry can answer to the generic error state', () => {
        expect(isAuthenticationRequiredError(new ApiError(403, 'forbidden', 'Forbidden'))).toBe(
            false
        )
        expect(isAuthenticationRequiredError(new ApiError(404, 'not_found', 'Missing'))).toBe(false)
        expect(isAuthenticationRequiredError(new ApiError(500, 'internal_error', 'Boom'))).toBe(
            false
        )
        expect(isAuthenticationRequiredError(new TypeError('Failed to fetch'))).toBe(false)
        expect(isAuthenticationRequiredError(new Error('Authentication required'))).toBe(false)
        expect(isAuthenticationRequiredError(null)).toBe(false)
    })
})

describe('safeLoginContinuation', () => {
    test('keeps a Studio page with its query and fragment', () => {
        expect(
            safeLoginContinuation('/dashboard/projects/p1/overview?view=agenda&date=2027-01-01#top')
        ).toBe('/dashboard/projects/p1/overview?view=agenda&date=2027-01-01#top')
        expect(safeLoginContinuation('/dashboard')).toBe('/dashboard')
    })

    test('refuses addresses that would leave the site', () => {
        expect(safeLoginContinuation('//evil.example/dashboard')).toBeUndefined()
        expect(safeLoginContinuation('https://evil.example/dashboard')).toBeUndefined()
        expect(safeLoginContinuation('/\\evil.example/dashboard')).toBeUndefined()
        expect(safeLoginContinuation('/dashboard\u0000/../../evil')).toBeUndefined()
    })

    test('refuses paths outside the authenticated surface', () => {
        expect(safeLoginContinuation('/login')).toBeUndefined()
        expect(safeLoginContinuation('/invite?invitationId=1')).toBeUndefined()
        expect(safeLoginContinuation('dashboard')).toBeUndefined()
        expect(safeLoginContinuation('')).toBeUndefined()
        expect(safeLoginContinuation('   ')).toBeUndefined()
        expect(safeLoginContinuation(undefined)).toBeUndefined()
        expect(safeLoginContinuation(42)).toBeUndefined()
        expect(safeLoginContinuation(`/dashboard/${'x'.repeat(2048)}`)).toBeUndefined()
    })
})

describe('studioLoginContinuation', () => {
    test('carries the scope of the page a person asked for', () => {
        expect(
            studioLoginContinuation({
                pathname: '/dashboard/projects/p1/queue',
                search: { projectId: 'p1', workspaceId: 'w1', scope: 'mine', filter: 'draft' },
                hash: 'item-2',
            })
        ).toBe('/dashboard/projects/p1/queue?projectId=p1&workspaceId=w1&scope=mine#item-2')
    })

    test('drops search values that do not carry the person back to the page', () => {
        expect(
            studioLoginContinuation({
                pathname: '/dashboard/channels',
                search: '?projectId=p1&view=grid',
            })
        ).toBe('/dashboard/channels?projectId=p1')
    })

    test('accepts a fragment with or without its hash', () => {
        const parts = { pathname: '/dashboard', search: {}, hash: '#top' }
        expect(studioLoginContinuation(parts)).toBe('/dashboard#top')
        expect(studioLoginContinuation({ ...parts, hash: 'top' })).toBe('/dashboard#top')
    })

    test('has no continuation for a page sign-in cannot return to', () => {
        expect(studioLoginContinuation({ pathname: '/login', search: {} })).toBeUndefined()
        expect(studioLoginContinuation({ pathname: '/setup', search: {} })).toBeUndefined()
    })
})

describe('loginPath', () => {
    test('names the page the person asked for', () => {
        expect(loginPath('/dashboard/projects/p1/overview?view=agenda')).toBe(
            `/login?${new URLSearchParams({ continue: '/dashboard/projects/p1/overview?view=agenda' })}`
        )
    })

    test('asks for a plain sign-in when there is nothing to return to', () => {
        expect(loginPath(undefined)).toBe('/login')
    })
})

describe('sessionRead', () => {
    test('passes an answered read through', async () => {
        await expect(sessionRead(Promise.resolve({ ok: true }))).resolves.toEqual({ ok: true })
    })

    test('reads a 401 as no session, so a loader signs in instead of failing', async () => {
        await expect(sessionRead(Promise.reject(authenticationRequired()))).resolves.toBeNull()
    })

    test('keeps every other failure for the page that asked', async () => {
        const failure = new ApiError(500, 'internal_error', 'Boom')
        await expect(sessionRead(Promise.reject(failure))).rejects.toBe(failure)
    })
})
