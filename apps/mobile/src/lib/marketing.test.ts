import { describe, expect, it } from 'bun:test'

import type { PostdotClient } from '@postdot/client'

import { datesInOrder, readCampaigns } from './marketing'

function answering(enabled: boolean) {
    const asked: string[] = []
    const answer = (name: string, data: unknown) => ({
        get: async () => {
            asked.push(name)
            return { data, error: null, status: 200 }
        },
    })
    const client = {
        api: {
            projects: () => ({
                marketing: answer('marketing', { marketing: { enabled } }),
                campaigns: answer('campaigns', { campaigns: [] }),
            }),
        },
    } as unknown as PostdotClient
    return { client, asked }
}

describe('campaigns', () => {
    it('are not asked for while the tools are off, which the server answers as missing', async () => {
        const off = answering(false)
        expect(await readCampaigns(off.client, 'p1')).toBeNull()
        expect(off.asked).toEqual(['marketing'])
        expect(await readCampaigns(answering(true).client, 'p1')).toEqual([])
    })

    it('end after they start, when both days are known', () => {
        expect(datesInOrder({ startsAt: 2, endsAt: 2 })).toBe(false)
        expect(datesInOrder({ startsAt: 2, endsAt: null })).toBe(true)
        expect(datesInOrder({ startsAt: 2, endsAt: 3 })).toBe(true)
    })
})
