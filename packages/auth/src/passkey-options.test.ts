import { describe, expect, it } from 'bun:test'

import { loopbackTwin, resolvePasskeyOptions } from './index'

describe('passkey relying party', () => {
    it('uses the Studio host name and accepts the API origin too', () => {
        expect(
            resolvePasskeyOptions('https://api.example.com', ['https://postdot.example.com'])
        ).toEqual({
            rpID: 'postdot.example.com',
            origins: ['https://postdot.example.com', 'https://api.example.com'],
        })
    })

    it('falls back to the auth URL when no Studio origin is given', () => {
        expect(resolvePasskeyOptions('https://postdot.example.com', undefined)).toEqual({
            rpID: 'postdot.example.com',
            origins: ['https://postdot.example.com'],
        })
    })

    it('uses localhost for a loopback address, which browsers refuse as passkey domain', () => {
        expect(resolvePasskeyOptions('http://127.0.0.1:3000', ['http://127.0.0.1:5173'])).toEqual({
            rpID: 'localhost',
            origins: [
                'http://127.0.0.1:5173',
                'http://127.0.0.1:3000',
                'http://localhost:5173',
                'http://localhost:3000',
            ],
        })
        expect(loopbackTwin(new URL('https://postdot.example.com'))).toBeNull()
    })

    it('ignores wildcard trusted origins', () => {
        expect(
            resolvePasskeyOptions('https://postdot.example.com', ['https://*.example.com'])
        ).toEqual({ rpID: 'postdot.example.com', origins: ['https://postdot.example.com'] })
    })
})
