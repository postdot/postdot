import { describe, expect, test } from 'bun:test'

import {
    CLIENT_APPROVED_NOTIFICATION_TITLE,
    CLIENT_CHANGES_NOTIFICATION_TITLE,
} from '@postdot/core'

import * as m from '@/paraglide/messages.js'

import {
    notificationContent,
    notificationOutcome,
    notificationWebhookPausedCopy,
} from './notification-content'

describe('notification content', () => {
    test('localizes owned delivery titles without changing stored copy', () => {
        const notification = {
            kind: 'publication_published' as const,
            title: 'Publication delivered',
            body: 'Postdot confirmed that the publication was delivered.',
        }
        expect(notificationContent(notification, 'fr')).toEqual({
            title: m.notification_delivered_title({}, { locale: 'fr' }),
        })
        expect(notificationContent(notification, 'en')).toEqual({
            title: 'Publication delivered',
        })
        expect(notification.title).toBe('Publication delivered')
    })

    test('retains the uncertainty and reconciliation distinctions', () => {
        expect(
            notificationContent(
                {
                    kind: 'publication_ambiguous',
                    title: 'Publication outcome unknown',
                    body: 'Postdot could not confirm whether the publication was delivered.',
                },
                'fr'
            )
        ).toEqual({
            title: m.notification_uncertain_title({}, { locale: 'fr' }),
        })
        expect(
            notificationContent(
                {
                    kind: 'publication_failed',
                    title: 'Publication reconciled as failed',
                    body: 'A previously uncertain publication was confirmed as failed.',
                },
                'en'
            )
        ).toEqual({
            title: 'Failure confirmed',
        })
        expect(
            notificationContent(
                {
                    kind: 'publication_published',
                    title: 'Publication reconciled as delivered',
                    body: 'A previously uncertain publication was confirmed as delivered.',
                },
                'fr'
            ).title
        ).toBe(m.notification_reconciled_delivered_title({}, { locale: 'fr' }))
        expect(
            notificationContent(
                {
                    kind: 'publication_failed',
                    title: 'Publication failed',
                    body: 'The publication could not be delivered and needs attention.',
                },
                'fr'
            ).title
        ).toBe(m.notification_failed_title({}, { locale: 'fr' }))
    })

    test('preserves unfamiliar titles even when the kind or title matches', () => {
        const custom = {
            kind: 'publication_failed' as const,
            title: 'Publication failed',
            body: 'A custom diagnostic supplied by an integration.',
        }
        expect(notificationContent(custom, 'fr')).toEqual({
            title: custom.title,
        })
        const mismatched = {
            kind: 'publication_failed' as const,
            title: 'Publication delivered',
            body: 'Postdot confirmed that the publication was delivered.',
        }
        expect(notificationContent(mismatched, 'fr')).toEqual({
            title: mismatched.title,
        })
    })

    test('localizes webhook paused notifications across all supported locales', () => {
        const paused = {
            kind: 'webhook_paused' as const,
            title: 'Webhook paused after delivery failures',
            body: 'Webhook hooks.example.com was paused after 3 days of failed deliveries.',
        }
        expect(notificationContent(paused, 'en').title).toBe(
            'Webhook paused after delivery failures'
        )
        expect(notificationContent(paused, 'fr').title).toBe(
            m.notification_webhook_paused_title({}, { locale: 'fr' })
        )
        expect(notificationContent(paused, 'de').title).toBe(
            m.notification_webhook_paused_title({}, { locale: 'de' })
        )
        expect(notificationContent(paused, 'es').title).toBe(
            m.notification_webhook_paused_title({}, { locale: 'es' })
        )
    })

    test('names the paused webhook host in the notification copy', () => {
        const paused = {
            kind: 'webhook_paused' as const,
            title: 'Webhook paused after delivery failures',
            body: 'Webhook hooks.example.com was paused after 3 days of failed deliveries.',
        }
        expect(notificationWebhookPausedCopy(paused, 'en')).toBe(
            'hooks.example.com was paused after 3 days of failed deliveries.'
        )
        expect(notificationWebhookPausedCopy({ ...paused, body: 'Custom' }, 'en')).toBeNull()
        expect(
            notificationWebhookPausedCopy({ ...paused, kind: 'publication_failed' }, 'en')
        ).toBeNull()
    })

    test('reads a client decision by its owned title, in the reader’s language', () => {
        const approved = {
            kind: 'client_review_decided' as const,
            title: CLIENT_APPROVED_NOTIFICATION_TITLE,
            body: 'A client reviewer approved the post before publication.',
        }
        const changes = {
            kind: 'client_review_decided' as const,
            title: CLIENT_CHANGES_NOTIFICATION_TITLE,
            body: 'A client reviewer asked for changes on the post.',
        }
        expect(notificationContent(approved, 'ar')).toEqual({
            title: m.notification_client_approved_title({}, { locale: 'ar' }),
        })
        expect(notificationContent(changes, 'en')).toEqual({
            title: 'Client requested changes',
        })
        expect(notificationOutcome(approved)).toBe('clientReview')
    })
})
