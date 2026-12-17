import { describe, expect, test } from 'bun:test'

import { buildCallbackUrl, readInstallationPublicUrl } from './public-url'

describe('readInstallationPublicUrl', () => {
    test('reports a missing address instead of an empty callback', () => {
        expect(readInstallationPublicUrl(undefined)).toEqual({ value: null, problem: 'missing' })
        expect(readInstallationPublicUrl(null)).toEqual({ value: null, problem: 'missing' })
        expect(readInstallationPublicUrl('   ')).toEqual({ value: null, problem: 'missing' })
    })

    test('reports an address that is not an http origin as invalid', () => {
        expect(readInstallationPublicUrl('postdot.example')).toEqual({
            value: null,
            problem: 'invalid',
        })
        expect(readInstallationPublicUrl('ftp://postdot.example')).toEqual({
            value: null,
            problem: 'invalid',
        })
    })

    test('keeps a subdirectory deployment as the base path', () => {
        expect(readInstallationPublicUrl('https://postdot.example/postdot/')).toEqual({
            value: 'https://postdot.example/postdot',
            problem: null,
        })
    })

    test('drops a query string and a fragment, which no callback carries', () => {
        expect(readInstallationPublicUrl('https://postdot.example/base?tenant=1#top')).toEqual({
            value: 'https://postdot.example/base',
            problem: null,
        })
    })

    test('reports loopback hosts before plain http', () => {
        expect(readInstallationPublicUrl('http://localhost:3000')).toEqual({
            value: 'http://localhost:3000',
            problem: 'localhost',
        })
        expect(readInstallationPublicUrl('http://127.0.0.1:3000')).toEqual({
            value: 'http://127.0.0.1:3000',
            problem: 'localhost',
        })
        expect(readInstallationPublicUrl('http://[::1]:3000/api')).toEqual({
            value: 'http://[::1]:3000/api',
            problem: 'localhost',
        })
        expect(readInstallationPublicUrl('https://studio.localhost')).toEqual({
            value: 'https://studio.localhost',
            problem: 'localhost',
        })
        expect(readInstallationPublicUrl('https://localhost.example.test')).toEqual({
            value: 'https://localhost.example.test',
            problem: null,
        })
    })

    test('reports plain http on a public host, which providers refuse as a redirect', () => {
        expect(readInstallationPublicUrl('http://postdot.example')).toEqual({
            value: 'http://postdot.example',
            problem: 'plain_http',
        })
    })

    test('accepts one https public address without a problem', () => {
        expect(readInstallationPublicUrl('https://postdot.example/')).toEqual({
            value: 'https://postdot.example',
            problem: null,
        })
    })
})

describe('buildCallbackUrl', () => {
    test('drops the trailing slash of the base address', () => {
        expect(buildCallbackUrl('https://postdot.example/', '/api/oauth/x/callback')).toBe(
            'https://postdot.example/api/oauth/x/callback'
        )
        expect(buildCallbackUrl('https://postdot.example///', 'api/oauth/x/callback')).toBe(
            'https://postdot.example/api/oauth/x/callback'
        )
    })

    test('keeps a subdirectory deployment in the callback', () => {
        expect(buildCallbackUrl('https://postdot.example/postdot', '/api/oauth/x/callback')).toBe(
            'https://postdot.example/postdot/api/oauth/x/callback'
        )
        expect(buildCallbackUrl('https://postdot.example/postdot/', '/api/oauth/x/callback')).toBe(
            'https://postdot.example/postdot/api/oauth/x/callback'
        )
    })

    test('builds a loopback callback for a local development install', () => {
        expect(buildCallbackUrl('http://localhost:3000', '/api/oauth/linkedin/callback')).toBe(
            'http://localhost:3000/api/oauth/linkedin/callback'
        )
    })

    test('builds a plain http callback on a public host without rewriting the scheme', () => {
        expect(buildCallbackUrl('http://postdot.example', '/api/oauth/x/callback')).toBe(
            'http://postdot.example/api/oauth/x/callback'
        )
    })

    test('refuses an address or path that would produce a partial URL', () => {
        expect(() => buildCallbackUrl('', '/api/oauth/x/callback')).toThrow()
        expect(() => buildCallbackUrl('https://postdot.example', '')).toThrow()
    })
})
