import { expect, it } from 'bun:test'

import { parseApiError } from './api'
import { channelRefusal, channelStanding, typedDomains, withSlot } from './channel-care'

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

it('says everything that keeps a channel as it is, once', () => {
    const refused = (code: string, blockers: readonly string[] = []) =>
        parseApiError(409, { error: { code, message: 'In English', blockers } })
    expect(
        channelRefusal(refused('channel_lifecycle_conflict', ['publisher', 'shared', 'shared']))
    ).toEqual(['channel_blocked_publisher', 'channel_blocked_shared'])
    expect(channelRefusal(refused('channel_lifecycle_conflict', ['something_newer']))).toEqual([
        'channel_blocked_generic',
    ])
    expect(channelRefusal(refused('channel_lifecycle_conflict'))).toEqual([
        'channel_blocked_generic',
    ])
    expect(channelRefusal(refused('stale_revision'))).toEqual(['api_write_conflict'])
})

it('reads hosts typed one per line or between commas', () => {
    expect(typedDomains(' blog.example.com,\n\nexample.org , ')).toEqual([
        'blog.example.com',
        'example.org',
    ])
})
