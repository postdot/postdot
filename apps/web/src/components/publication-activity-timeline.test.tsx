import { describe, expect, test } from 'bun:test'

import type { AuditEvent } from '@/lib/api'

import {
    publicationActivityEntry,
    publicationActivityEvents,
} from './publication-activity-timeline'

function event(
    overrides: Partial<AuditEvent> & Pick<AuditEvent, 'action' | 'entityId'>
): AuditEvent {
    return {
        id: overrides.action,
        projectId: 'project',
        actorId: 'actor',
        entityType: 'publication',
        metadataJson: null,
        createdAt: 1_800_000_000_000,
        actorName: null,
        via: null,
        ...overrides,
    }
}

const context = { timeZone: 'UTC', locale: 'en' }

describe('publication activity history', () => {
    test('a cancellation names its channel and the state it left, never a provider called Manual', () => {
        const entry = publicationActivityEntry(
            event({
                action: 'publication.cancelled',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({
                    fromState: 'scheduled',
                    toState: 'cancelled',
                    deliveryMode: 'manual',
                    provider: 'manual',
                }),
            }),
            { ...context, channelName: 'Field Notes on Mastodon' }
        )
        expect(entry.title).toContain('Field Notes on Mastodon')
        expect(entry.title).toContain('cancelled')
        expect(entry.details.join(', ')).toContain('Changed from Scheduled to Cancelled')
        expect(entry.title).not.toContain('Provider')
        expect(entry.details.join(', ')).not.toContain('Manual')
    })

    test('a reschedule is one entry saying from when to when', () => {
        const entry = publicationActivityEntry(
            event({
                action: 'publication.rescheduled',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({
                    fromScheduledAt: 1_800_000_000_000,
                    scheduledAt: 1_800_003_600_000,
                    deliveryMode: 'manual',
                }),
            }),
            { ...context, channelName: 'Field Notes on LinkedIn' }
        )
        expect(entry.title).toContain('Field Notes on LinkedIn')
        expect(entry.title).toContain('Rescheduled from')
        expect(entry.title).toContain('to')
    })

    test('recording a manual publication is one record naming channel, change and person', () => {
        const at = 1_800_000_000_000
        const events = publicationActivityEvents(
            [
                event({
                    id: 'ready',
                    action: 'publication.ready',
                    entityId: 'pub-1',
                    createdAt: at,
                    metadataJson: JSON.stringify({
                        fromState: 'scheduled',
                        toState: 'ready',
                        provider: 'manual',
                    }),
                }),
                event({
                    id: 'published',
                    action: 'publication.published',
                    entityId: 'pub-1',
                    createdAt: at,
                    metadataJson: JSON.stringify({
                        fromState: 'ready',
                        toState: 'published',
                        provider: 'manual',
                        channelName: 'Field Notes on Mastodon',
                        actorName: 'Avery Morgan',
                    }),
                }),
                event({
                    id: 'other-post',
                    action: 'publication.cancelled',
                    entityId: 'pub-2',
                    createdAt: at,
                }),
            ],
            new Set(['pub-1'])
        )
        expect(events.map(item => item.action)).toEqual(['publication.published'])
        const entry = publicationActivityEntry(events[0]!, context)
        expect(entry.title).toContain('Field Notes on Mastodon')
        expect(entry.details.join(', ')).toContain('Changed from Scheduled to Published')
        expect(entry.details.join(', ')).toContain('by Avery Morgan')
        expect(entry.details.join(', ')).toContain('By hand')
    })

    test('a settings save names the schedule it moved, in the project zone shape', () => {
        const entry = publicationActivityEntry(
            event({
                action: 'publication.settings_changed',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({
                    scheduledAt: 1_800_000_000_000,
                    deliveryMode: 'manual',
                    changedFields: ['schedule'],
                }),
            }),
            context
        )
        expect(entry.title).toContain('Schedule moved to')
        expect(entry.title).toContain('Jan 15')
    })

    test('a settings save names options, and groups schedule with options in one entry', () => {
        const optionsOnly = publicationActivityEntry(
            event({
                action: 'publication.settings_changed',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({ changedFields: ['options'] }),
            }),
            context
        )
        expect(optionsOnly.title).toBe('Options changed')

        const both = publicationActivityEntry(
            event({
                action: 'publication.settings_changed',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({
                    scheduledAt: 1_800_000_000_000,
                    changedFields: ['schedule', 'options'],
                }),
            }),
            context
        )
        expect(both.title).toContain('Options changed')
        expect(both.title).toContain('Schedule moved to')
        expect(both.title).toContain(' and ')
    })

    test('a rebased text and a grouped text-plus-media update read by their fields', () => {
        const text = publicationActivityEntry(
            event({
                action: 'publication.draft.rebased',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({ changedFields: ['text'] }),
            }),
            context
        )
        expect(text.title).toBe('Text edited')

        const grouped = publicationActivityEntry(
            event({
                action: 'publication.settings_changed',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({ changedFields: ['text', 'media'] }),
            }),
            context
        )
        expect(grouped.title).toBe('Text and Media edited')
    })

    test('an update without a changed-fields record keeps the generic line, as before', () => {
        const legacy = publicationActivityEntry(
            event({
                action: 'publication.settings_changed',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({ scheduledAt: 1_800_000_000_000 }),
            }),
            context
        )
        expect(legacy.title).toBe('Publication updated')

        const unknownOnly = publicationActivityEntry(
            event({
                action: 'publication.draft.rebased',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({ changedFields: ['bogus'] }),
            }),
            context
        )
        // Fields it cannot name do not hide what the action itself says.
        expect(unknownOnly.title).toBe('Channel version updated')

        const scheduleWithoutTime = publicationActivityEntry(
            event({
                action: 'publication.settings_changed',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({ changedFields: ['schedule'] }),
            }),
            context
        )
        expect(scheduleWithoutTime.title).toBe('Publication updated')
    })

    test('a delivery change says the mode it changed to', () => {
        const entry = publicationActivityEntry(
            event({
                action: 'publication.delivery_mode_changed',
                entityId: 'pub-1',
                metadataJson: JSON.stringify({ deliveryMode: 'automatic' }),
            }),
            { ...context, channelName: 'Field Notes on Bluesky' }
        )
        expect(entry.title).toContain('Delivery changed')
        expect(entry.details.join(', ')).toContain('Publish automatically')
    })
})
