import { describe, expect, it } from 'bun:test'

import { isLocalOrPrivateHost, isPublicHttpServerUrl, normalizeServerUrl } from './server-url'

describe('normalizeServerUrl', () => {
    it('keeps an https origin and drops the trailing slash', () => {
        expect(normalizeServerUrl('https://postdot.example.com/')).toBe(
            'https://postdot.example.com'
        )
    })
    it('defaults a bare host to https, never plain http', () => {
        expect(normalizeServerUrl('postdot.example.com')).toBe('https://postdot.example.com')
        expect(normalizeServerUrl('192.168.1.20:3000')).toBe('https://192.168.1.20:3000')
    })
    it('keeps explicit http only for local addresses', () => {
        expect(normalizeServerUrl('http://192.168.1.20:3000')).toBe('http://192.168.1.20:3000')
        expect(normalizeServerUrl('http://localhost:3000')).toBe('http://localhost:3000')
        expect(normalizeServerUrl('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000')
        expect(normalizeServerUrl('http://10.0.2.2:3000')).toBe('http://10.0.2.2:3000')
        expect(normalizeServerUrl('http://nas.local:3000')).toBe('http://nas.local:3000')
    })
    it('treats unspecified, dotted, and link-local hosts as local', () => {
        expect(normalizeServerUrl('http://0.0.0.0:3000')).toBe('http://0.0.0.0:3000')
        expect(isLocalOrPrivateHost('http://localhost.:3000')).toBe(true)
        expect(isLocalOrPrivateHost('http://[fe80::1]:3000')).toBe(true)
        expect(isLocalOrPrivateHost('http://[febf::1]:3000')).toBe(true)
        expect(isLocalOrPrivateHost('http://[fec0::1]:3000')).toBe(false)
        expect(isPublicHttpServerUrl('http://0.0.0.0:3000')).toBe(false)
    })
    it('rejects explicit http for public hosts', () => {
        expect(normalizeServerUrl('http://postdot.example.com')).toBeNull()
        expect(normalizeServerUrl('http://8.8.8.8:3000')).toBeNull()
        expect(isPublicHttpServerUrl('http://postdot.example.com')).toBe(true)
        expect(isPublicHttpServerUrl('http://192.168.1.20:3000')).toBe(false)
        expect(isPublicHttpServerUrl('https://postdot.example.com')).toBe(false)
        expect(isPublicHttpServerUrl('postdot.example.com')).toBe(false)
    })
    it('trims surrounding whitespace', () => {
        expect(normalizeServerUrl('  http://10.0.2.2:3000 ')).toBe('http://10.0.2.2:3000')
    })
    it('rejects empty input and urls with a path or credentials', () => {
        expect(normalizeServerUrl('')).toBeNull()
        expect(normalizeServerUrl('   ')).toBeNull()
        expect(normalizeServerUrl('https://example.com/app')).toBeNull()
        expect(normalizeServerUrl('https://user:pass@example.com')).toBeNull()
    })
    it('recognizes local and private hosts', () => {
        expect(isLocalOrPrivateHost('http://10.0.2.2:3000')).toBe(true)
        expect(isLocalOrPrivateHost('https://postdot.example.com')).toBe(false)
    })
    it('recognizes the real private ranges and loopback forms', () => {
        const local = [
            'http://10.255.255.1:3000',
            'http://172.16.0.1:3000',
            'http://172.31.255.255:3000',
            'http://192.168.0.1:3000',
            'http://127.0.0.2:3000',
            'http://[::1]:3000',
            'http://[fd12:3456::1]:3000',
            'http://[fc00::1]:3000',
            'http://nas.local:3000',
            'http://LOCALHOST:3000',
        ]
        for (const url of local) expect(isLocalOrPrivateHost(url), url).toBe(true)
    })
    it('never yields a cleartext address for a public host', () => {
        const typed = [
            'postdot.example.com',
            'POSTDOT.EXAMPLE.COM',
            'postdot.example.com:8443',
            'https://postdot.example.com/',
            'https://postdot.example.com:8443',
            'http://postdot.example.com',
            'http://postdot.example.com:8080',
            'HTTP://POSTDOT.EXAMPLE.COM',
            'http://8.8.8.8',
            'http://[2606:4700:4700::1111]:3000',
        ]
        for (const input of typed) {
            const normalized = normalizeServerUrl(input)
            if (normalized === null) continue
            expect(normalized.startsWith('https://'), input).toBe(true)
        }
    })
    it('refuses a scheme that could not carry the session', () => {
        const refused = [
            'ftp://postdot.example.com',
            'file:///etc/passwd',
            'javascript:alert(1)',
            'ws://postdot.example.com',
            'wss://postdot.example.com',
        ]
        for (const input of refused) expect(normalizeServerUrl(input), input).toBeNull()
    })
    it('treats plain http on a public host as the deliberate exception it is', () => {
        // Null means the caller has to explain that https is required, which
        // is what the connect screen does with this pair of answers.
        expect(normalizeServerUrl('http://postdot.example.com:8080')).toBeNull()
        expect(isPublicHttpServerUrl('http://postdot.example.com:8080')).toBe(true)
        expect(isPublicHttpServerUrl('HTTP://POSTDOT.EXAMPLE.COM')).toBe(true)
        expect(isPublicHttpServerUrl('  http://postdot.example.com  ')).toBe(true)
        // A local address keeps its plain http without a warning.
        expect(normalizeServerUrl('http://192.168.1.20:3000')).toBe('http://192.168.1.20:3000')
        expect(isPublicHttpServerUrl('http://192.168.1.20:3000')).toBe(false)
    })
    it('does not treat public lookalikes as private', () => {
        const remote = [
            'http://172.15.0.1:3000',
            'http://172.32.0.1:3000',
            'http://192.167.1.1:3000',
            'http://11.0.0.1:3000',
            'http://8.8.8.8:3000',
            'http://192.168.evil.example.com:3000',
            'http://[2606:4700:4700::1111]:3000',
            'https://postdot.example.com',
        ]
        for (const url of remote) expect(isLocalOrPrivateHost(url), url).toBe(false)
    })
})
