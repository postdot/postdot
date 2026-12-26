import { describe, expect, it } from 'bun:test'

import { formatLocaleNumber } from './dates'
import {
    applicationForm,
    applicationInput,
    disableLoss,
    isComplete,
    type NetworkApplication,
} from './network-applications'
import { studioMessage, type Say } from './studio-messages'

const say: Say = (key, params = {}) =>
    studioMessage('en', key, params, value => formatLocaleNumber('en', value))
const saved: NetworkApplication = {
    id: 'a',
    providerId: 'linkedin',
    name: 'Ours',
    clientId: 'client',
    clientMetadataUrl: null,
    handleResolver: null,
    oauthMode: null,
    hasClientSecret: true,
    isDefault: true,
    state: 'active',
    quotePostsEnabled: false,
    meteredReadsEnabled: false,
    communityManagementEnabled: true,
    memberFeedReadEnabled: true,
}

describe('the application of a network', () => {
    it('keeps the saved secret unless another one is typed', () => {
        const form = applicationForm(saved)
        expect(isComplete('linkedin', form, saved)).toBe(true)
        expect(applicationInput('linkedin', form)).not.toHaveProperty('clientSecret')
        const typed = applicationInput('linkedin', { ...form, clientSecret: ' new ' })
        expect(typed.clientSecret).toBe('new')
    })
    it('asks a new one for its name, identifier and secret', () => {
        const form = { ...applicationForm(null), name: 'Ours', clientId: 'client' }
        expect(isComplete('x', form, null)).toBe(false)
        expect(isComplete('x', { ...form, clientSecret: 's' }, null)).toBe(true)
        expect(isComplete('x', { ...form, clientSecret: 's', name: ' ' }, null)).toBe(false)
    })
    it('tells a network only what it has', () => {
        const input = applicationInput('facebook', applicationForm(saved))
        expect(Object.keys(input).sort()).toEqual(['clientId', 'isDefault', 'name'])
    })
    it('turns off what depends on something turned off', () => {
        const form = { ...applicationForm(saved), communityManagementEnabled: false }
        expect(applicationInput('linkedin', form).memberFeedReadEnabled).toBe(false)
    })
    it('takes the address of a document for Bluesky, or none on one machine', () => {
        const local = { ...applicationForm(null), name: 'Sky' }
        expect(isComplete('bluesky', local, null)).toBe(true)
        expect(applicationInput('bluesky', local)).toEqual({
            name: 'Sky',
            isDefault: false,
            clientMetadataUrl: null,
            handleResolver: 'https://bsky.social',
        })
        expect(isComplete('bluesky', { ...local, local: false }, null)).toBe(false)
    })
})

it('says which channels and projects stop with an application', () => {
    const loss = (channels: number, names: readonly string[], count = names.length) =>
        disableLoss(
            { connectedChannelCount: channels, projectCount: count, projectNames: names },
            say,
            'en'
        )
    expect(loss(0, [])).toBe(say('provider_apps_disable_confirm_unused'))
    expect(loss(2, ['Studio', 'Atelier'])).toContain('Atelier')
    // Too many to name: they are counted.
    expect(loss(5, ['One', 'Two', 'Three'], 7)).toContain('7')
    expect(loss(5, ['One', 'Two', 'Three'], 7)).not.toContain('One')
})
