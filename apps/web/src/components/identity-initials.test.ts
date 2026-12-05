import { describe, expect, it } from 'bun:test'

import { identityInitials } from '@/components/identity-visuals'

describe('identity initials', () => {
    it('takes the first letter or digit of the first two words', () => {
        expect(identityInitials('Spring launch')).toBe('SL')
        expect(identityInitials('Newsroom')).toBe('N')
        expect(identityInitials('2026 roadmap')).toBe('2R')
    })

    it('never turns punctuation into an initial (GH #146)', () => {
        expect(identityInitials('X.com (@postdotapp) (manuel)')).toBe('XP')
        expect(identityInitials('Other (publish by hand)')).toBe('OP')
        expect(identityInitials('« Élan » vital')).toBe('ÉV')
        expect(identityInitials('(…)')).toBe('·')
    })
})
