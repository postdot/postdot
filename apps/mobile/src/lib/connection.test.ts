import { describe, expect, test } from 'bun:test'

import { accountOf, connectStart, readConnection, type Connection } from './connection'

const signedIn: Connection = {
    serverUrl: 'https://postdot.example.com',
    credentials: { kind: 'cookie', cookie: 'session=1' },
    userLabel: 'ana@example.test',
}

describe('the connection kept on the device', () => {
    test('is read back without asking the server', () => {
        expect(readConnection(JSON.stringify(signedIn)).connection).toEqual(signedIn)
    })

    test('is refused when damaged, or when its address is no longer accepted', () => {
        expect(readConnection('{')).toEqual({ connection: null, refusedUrl: null })
        expect(readConnection('null').connection).toBeNull()
        expect(
            readConnection(JSON.stringify({ ...signedIn, credentials: {} })).connection
        ).toBeNull()
        const plain = { ...signedIn, serverUrl: 'http://postdot.example.com' }
        expect(readConnection(JSON.stringify(plain))).toEqual({
            connection: null,
            refusedUrl: 'http://postdot.example.com',
        })
    })

    test('names an account without its secret, and tells two API keys apart', () => {
        const key = (token: string): Connection => ({
            ...signedIn,
            userLabel: 'API key',
            credentials: { kind: 'apiKey', token },
        })
        expect(accountOf(key('first-secret'))).not.toBe(accountOf(key('second-secret')))
        expect(accountOf(key('first-secret'))).not.toContain('first-secret')
        expect(accountOf(signedIn)).not.toContain('session=1')
    })
})

test('a known server is not typed again, and one no longer accepted is corrected', () => {
    expect(connectStart('https://postdot.example.com')).toEqual({
        step: 'auth',
        serverUrl: 'https://postdot.example.com',
        input: 'https://postdot.example.com',
    })
    expect(connectStart('http://postdot.example.com')).toEqual({
        step: 'server',
        serverUrl: null,
        input: 'http://postdot.example.com',
    })
    expect(connectStart(null)).toEqual({ step: 'server', serverUrl: null, input: '' })
})
