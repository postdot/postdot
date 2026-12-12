import { describe, expect, it } from 'bun:test'

import { fontFor } from './theme'

describe('fontFor', () => {
    it('defaults to the regular instance', () => {
        expect(fontFor()).toBe('HostGrotesk')
        expect(fontFor(400)).toBe('HostGrotesk')
    })

    it('resolves each used weight to its own static instance', () => {
        expect(fontFor(500)).toBe('HostGroteskMedium')
        expect(fontFor(600)).toBe('HostGroteskSemiBold')
        expect(fontFor(700)).toBe('HostGroteskBold')
        expect(new Set([fontFor(400), fontFor(500), fontFor(600), fontFor(700)]).size).toBe(4)
    })
})
