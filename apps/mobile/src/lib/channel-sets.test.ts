import { describe, expect, it } from 'bun:test'

import type { ProjectChannelSet } from '@postdot/client'

import { channelIdsForSet } from './channel-sets'

function channelSet(overrides: Partial<ProjectChannelSet> = {}): ProjectChannelSet {
    return {
        id: 'set-1',
        name: 'Weekly newsletter',
        channelIds: ['chan-1', 'chan-2'],
        activeChannelIds: ['chan-1', 'chan-2'],
        ...overrides,
    }
}

describe('channelIdsForSet', () => {
    it('selects the set channels still on offer, in set order', () => {
        expect(channelIdsForSet(channelSet(), ['chan-2', 'chan-3'])).toEqual(['chan-2'])
        expect(channelIdsForSet(channelSet(), ['chan-1', 'chan-2'])).toEqual(['chan-1', 'chan-2'])
    })

    it('deduplicates repeated ids', () => {
        expect(
            channelIdsForSet(channelSet({ activeChannelIds: ['chan-1', 'chan-1'] }), ['chan-1'])
        ).toEqual(['chan-1'])
    })
})
