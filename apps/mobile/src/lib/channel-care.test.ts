import { expect, it } from 'bun:test'

import { parseApiError } from './api'
import { channelRefusal, channelStanding, withSlot } from './channel-care'

const automatic = { state: 'active', executionMode: 'automatic' } as const

it('names the worst thing first, and stays quiet when all is well', () => {
    expect(channelStanding(automatic, 'active', 'healthy')).toMatchObject({
        word: 'channel_connected',
        tone: 'quiet',
    })
    expect(channelStanding(automatic, 'active', 'failing')).toMatchObject({
        word: 'channel_connection_failing_label',
        reconnect: true,
    })
    expect(channelStanding(automatic, null, null)?.word).toBe('channel_needs_connection')
    expect(channelStanding({ ...automatic, executionMode: 'manual' }, null, null)).toBeNull()
    expect(channelStanding({ ...automatic, state: 'archived' }, null, 'failing')?.tone).toBe(
        'quiet'
    )
})

it('keeps posting times in order and once', () => {
    const nine = { weekday: 1, minuteOfDay: 540 }
    const eight = { weekday: 1, minuteOfDay: 480 }
    expect(withSlot(withSlot([nine], eight), nine)).toEqual([eight, nine])
})

it('says what keeps a channel from being put away', () => {
    const refused = parseApiError(409, {
        error: { code: 'channel_lifecycle_conflict', message: '', blockers: ['active_work'] },
    })
    expect(channelRefusal(refused)).toBe('channel_blocked_work')
    expect(channelRefusal(parseApiError(409, { error: { code: 'write_conflict' } }))).toBe(
        'channel_blocked_generic'
    )
    expect(channelRefusal(new Error('offline'))).toBeNull()
})
