import { expect, test } from 'bun:test'

import { parseErrorReportingDsn } from './dsn'

test('derives only the tracker origin and public ingestion endpoint from a DSN', () => {
    const url = new URL('/tracker/42', 'https://tracker.example.invalid:8443')
    url.username = 'public-test-key'
    const parsed = parseErrorReportingDsn(url.href)
    expect(parsed?.origin).toBe(url.origin)
    const endpoint = new URL(parsed!.endpoint)
    expect(endpoint.origin).toBe(url.origin)
    expect(endpoint.pathname).toBe('/tracker/api/42/envelope/')
    expect(endpoint.username).toBe('')
    expect(endpoint.searchParams.get('sentry_key')).toBe(url.username)
    expect(endpoint.searchParams.get('sentry_version')).toBe('7')
})

test('rejects credentials and metadata that cannot belong in a public DSN', () => {
    const url = new URL('/42', 'https://tracker.example.invalid')
    url.username = 'public-test-key'
    for (const [property, value] of [
        ['password', 'private-secret'],
        ['search', '?private=secret'],
        ['hash', '#private'],
        ['protocol', 'http:'],
        ['pathname', '/invalid-project'],
        ['hostname', 'tracker.example.invalid;script-src'],
    ] as const) {
        const input = new URL(url.href)
        input[property] = value
        expect(parseErrorReportingDsn(input.href)).toBeNull()
    }
})
