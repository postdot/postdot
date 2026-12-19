import { describe, expect, it } from 'bun:test'

import {
    mobileChannelPresent,
    mobilePreferences,
    notificationKindLabelKey,
    withPreferenceEnabled,
    type PersonalNotificationSettingsShape,
} from './notifications'

const settings: PersonalNotificationSettingsShape = {
    channels: [
        { channel: 'email', configured: true },
        { channel: 'mobile', configured: true },
    ],
    preferences: [
        { eventKind: 'approval_waiting', channel: 'mobile', enabled: true },
        { eventKind: 'approval_waiting', channel: 'email', enabled: false },
        { eventKind: 'weekly_digest', channel: 'mobile', enabled: false },
    ],
}

describe('mobileChannelPresent', () => {
    it('sees the mobile column only when the server lists it', () => {
        expect(mobileChannelPresent(settings)).toBe(true)
        expect(
            mobileChannelPresent({
                channels: [{ channel: 'email', configured: true }],
                preferences: [],
            })
        ).toBe(false)
    })
})

describe('mobilePreferences', () => {
    it('reads the mobile rows in kind order, defaulting missing rows off', () => {
        expect(mobilePreferences(settings)).toEqual([
            { eventKind: 'approval_waiting', enabled: true },
            { eventKind: 'publication_failed', enabled: false },
            { eventKind: 'manual_due', enabled: false },
            { eventKind: 'client_review_decided', enabled: false },
            { eventKind: 'post_comment_mention', enabled: false },
            { eventKind: 'connection_needs_attention', enabled: false },
            { eventKind: 'post_assigned', enabled: false },
            { eventKind: 'weekly_digest', enabled: false },
        ])
    })
})

describe('notificationKindLabelKey', () => {
    it('names every kind with an existing catalog label', () => {
        expect(notificationKindLabelKey('approval_waiting')).toBe('notifications_approval_waiting')
        expect(notificationKindLabelKey('publication_failed')).toBe(
            'notifications_publication_failed'
        )
        expect(notificationKindLabelKey('manual_due')).toBe('queue_manual_due')
        expect(notificationKindLabelKey('client_review_decided')).toBe(
            'notifications_client_review'
        )
        expect(notificationKindLabelKey('weekly_digest')).toBe('notifications_weekly_digest')
    })
})

describe('withPreferenceEnabled', () => {
    it('flips one mobile row and leaves the rest alone', () => {
        const next = withPreferenceEnabled(settings.preferences, 'weekly_digest', true)
        expect(next).toHaveLength(3)
        expect(
            next.find(
                preference =>
                    preference.eventKind === 'weekly_digest' && preference.channel === 'mobile'
            )?.enabled
        ).toBe(true)
        expect(
            next.find(
                preference =>
                    preference.eventKind === 'approval_waiting' && preference.channel === 'email'
            )?.enabled
        ).toBe(false)
    })

    it('adds the row when the server has not materialized it yet', () => {
        const next = withPreferenceEnabled([], 'manual_due', true)
        expect(next).toEqual([{ eventKind: 'manual_due', channel: 'mobile', enabled: true }])
    })
})
