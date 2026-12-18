import { describe, expect, test } from 'bun:test'

import { platformNeedsSetup, type ProviderReadiness } from './use-provider-setup'

const notConfigured: Partial<Record<string, ProviderReadiness>> = { linkedin: 'not_configured' }
const ready: Partial<Record<string, ProviderReadiness>> = { linkedin: 'ready' }

describe('platform setup', () => {
    test('a platform with no application and no answer needs setup', () => {
        expect(
            platformNeedsSetup({
                activeApplicationProviders: [],
                profileId: 'linkedin',
                readiness: notConfigured,
            })
        ).toBe(true)
    })

    test('an active application settles the platform', () => {
        expect(
            platformNeedsSetup({
                activeApplicationProviders: ['linkedin'],
                profileId: 'linkedin',
                readiness: notConfigured,
            })
        ).toBe(false)
    })

    test('a platform Studio reached does not need setup', () => {
        expect(
            platformNeedsSetup({
                activeApplicationProviders: [],
                profileId: 'linkedin',
                readiness: ready,
            })
        ).toBe(false)
    })

    test('a platform that is not brokered through an application never needs setup', () => {
        expect(
            platformNeedsSetup({
                activeApplicationProviders: [],
                profileId: 'manual-message',
                readiness: notConfigured,
            })
        ).toBe(false)
        expect(
            platformNeedsSetup({
                activeApplicationProviders: [],
                profileId: undefined,
                readiness: notConfigured,
            })
        ).toBe(false)
    })

    test('Studio not knowing the answer is not the same as the platform being unset', () => {
        expect(
            platformNeedsSetup({
                activeApplicationProviders: [],
                profileId: 'linkedin',
                readiness: { linkedin: 'unavailable' },
            })
        ).toBe(false)
    })
})
