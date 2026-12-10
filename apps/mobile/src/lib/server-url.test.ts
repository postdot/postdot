import { describe, expect, it } from 'bun:test'

import { isLocalOrPrivateHost, normalizeServerUrl } from './server-url'

describe('normalizeServerUrl', () => {
    it('keeps an https origin and drops the trailing slash', () => {
        expect(normalizeServerUrl('https://postdot.example.com/')).toBe(
            'https://postdot.example.com'
        )
    })
    it('adds http for a bare host with a port', () => {
        expect(normalizeServerUrl('192.168.1.20:3000')).toBe('http://192.168.1.20:3000')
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
})
