import { describe, expect, it } from 'bun:test'

import { isNewerVersion, parseStableVersion } from './update-notice'

describe('release versions', () => {
    it('reads a stable version and rejects anything else', () => {
        expect(parseStableVersion('0.5.1')).toEqual({ major: 0, minor: 5, patch: 1 })
        expect(parseStableVersion(' 1.20.3 ')).toEqual({ major: 1, minor: 20, patch: 3 })
        expect(parseStableVersion('v0.5.1')).toBeNull()
        expect(parseStableVersion('0.5.1-alpha.2')).toBeNull()
        expect(parseStableVersion('0.5')).toBeNull()
        expect(parseStableVersion('')).toBeNull()
        expect(parseStableVersion(null)).toBeNull()
    })

    it('compares a release with the running version', () => {
        expect(isNewerVersion('0.5.1', '0.5.0')).toBe(true)
        expect(isNewerVersion('0.10.0', '0.9.9')).toBe(true)
        expect(isNewerVersion('1.0.0', '0.9.9')).toBe(true)
        expect(isNewerVersion('0.5.0', '0.5.1')).toBe(false)
        expect(isNewerVersion('0.5.1', '0.5.1')).toBe(false)
        expect(isNewerVersion('0.5.1', '0.5.0-alpha.1')).toBe(false)
        expect(isNewerVersion('0.5.1', '')).toBe(false)
    })
})
