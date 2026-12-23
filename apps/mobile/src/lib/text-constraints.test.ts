import { describe, expect, it } from 'bun:test'

import { countGraphemes, getBodyTextConstraint } from './text-constraints'

function profileWithBodyLimit(maxGraphemes: unknown) {
    return {
        fieldBindings: [
            { id: 'headline', semantic: 'headline', path: '/headline' },
            { id: 'body', semantic: 'primary_text', path: '/body' },
        ],
        capabilities: {
            textFields: [
                { bindingId: 'headline', maxGraphemes: 280 },
                { bindingId: 'body', maxGraphemes },
            ],
        },
    }
}

describe('getBodyTextConstraint', () => {
    it('reads the primary text grapheme limit by semantic binding', () => {
        expect(getBodyTextConstraint(profileWithBodyLimit(500))).toEqual({ maxGraphemes: 500 })
    })
    it('returns no limit for missing or malformed profile data', () => {
        expect(getBodyTextConstraint(null)).toBeNull()
        expect(getBodyTextConstraint(undefined)).toBeNull()
        expect(getBodyTextConstraint(profileWithBodyLimit('invalid'))).toEqual({
            maxGraphemes: null,
        })
        expect(getBodyTextConstraint({ fieldBindings: [] })).toBeNull()
    })
})

describe('countGraphemes', () => {
    it('counts grapheme clusters, not code units or code points', () => {
        expect(countGraphemes('👩‍💻')).toBe(1)
        expect(countGraphemes('👩‍💻a')).toBe(2)
        expect(countGraphemes('')).toBe(0)
        expect(countGraphemes('é')).toBe(1)
    })
})
