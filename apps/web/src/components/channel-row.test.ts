import { describe, expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

import {
    channelHealthExpiresAt,
    channelHealthNeedsReconnect,
    channelStatus,
    type ChannelHealthSummary,
} from './channel-row'

const soon = Date.UTC(2027, 0, 15)
const deadline = Date.UTC(2027, 2, 1)

function health(state: ChannelHealthSummary['state']): ChannelHealthSummary {
    return { state, tokenExpiresAt: soon, reconnectAt: deadline }
}

describe('channelStatus health precedence', () => {
    test('failing always wins, even when the token also expires soon', () => {
        const status = channelStatus({
            archived: false,
            connectionState: 'active',
            health: health('failing'),
            manual: false,
        })

        expect(status).toEqual({ label: m.channel_connection_failing_label(), tone: 'critical' })
    })

    test('reconnect_required wins over an expiring token', () => {
        const status = channelStatus({
            archived: false,
            connectionState: 'active',
            health: health('reconnect_required'),
            manual: false,
        })

        expect(status).toEqual({
            label: m.publisher_reconnect_required_status(),
            tone: 'attention',
        })
    })

    test('expires_soon is shown when nothing worse applies', () => {
        const status = channelStatus({
            archived: false,
            connectionState: 'active',
            health: health('expires_soon'),
            manual: false,
        })

        expect(status).toEqual({
            label: m.channel_connection_expires_soon_label(),
            tone: 'attention',
        })
    })

    test('a bare health state still resolves, failing first', () => {
        expect(
            channelStatus({
                archived: false,
                connectionState: 'active',
                health: 'failing',
                manual: false,
            })
        ).toEqual({ label: m.channel_connection_failing_label(), tone: 'critical' })
    })

    test('healthy quiet rows keep the connected word', () => {
        expect(
            channelStatus({
                archived: false,
                connectionState: 'active',
                health: health('healthy'),
                manual: false,
            })
        ).toEqual({ label: m.channel_connected(), tone: 'neutral' })
    })
})

describe('channelHealthExpiresAt', () => {
    test('the reconnect deadline is the date a person acts on', () => {
        expect(channelHealthExpiresAt(health('expires_soon'))).toBe(deadline)
    })

    test('falls back to the token expiry when no reconnect deadline exists', () => {
        expect(
            channelHealthExpiresAt({ state: 'failing', tokenExpiresAt: soon, reconnectAt: null })
        ).toBe(soon)
    })

    test('no date for a healthy connection or a bare state word', () => {
        expect(channelHealthExpiresAt(health('healthy'))).toBeNull()
        expect(channelHealthExpiresAt('expires_soon')).toBeNull()
        expect(channelHealthExpiresAt(null)).toBeNull()
        expect(channelHealthExpiresAt(undefined)).toBeNull()
    })
})

describe('channelHealthNeedsReconnect', () => {
    test('every state a person must act on asks for a reconnect', () => {
        expect(channelHealthNeedsReconnect(health('expires_soon'))).toBe(true)
        expect(channelHealthNeedsReconnect(health('reconnect_required'))).toBe(true)
        expect(channelHealthNeedsReconnect(health('failing'))).toBe(true)
        expect(channelHealthNeedsReconnect('expires_soon')).toBe(true)
    })

    test('healthy, missing and manual channels ask for nothing', () => {
        expect(channelHealthNeedsReconnect(health('healthy'))).toBe(false)
        expect(channelHealthNeedsReconnect(null)).toBe(false)
        expect(channelHealthNeedsReconnect(undefined)).toBe(false)
    })
})
