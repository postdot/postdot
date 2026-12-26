// cspell:ignore demandées demande
import { describe, expect, it } from 'bun:test'

import { personalNotificationActionLabel, personalNotificationText } from './messages'

/**
 * A client decision reads as the verdict the reviewer chose, in the reader's language, with the
 * reviewer's name and the post title in place. The projection stores neither sentence in one
 * language: it stores the reviewer and the verdict in the delivery context.
 */
describe('client review copy', () => {
    it('says that a late post waits, not that it failed', () => {
        const alert = (late: boolean) =>
            personalNotificationText({
                locale: 'en',
                kind: 'publication_failed',
                postTitle: 'Harbour mornings',
                channelName: 'Bluesky',
                late,
            })
        expect(alert(true).title).toContain('too late')
        expect(alert(true).body).toContain('Harbour mornings (Bluesky)')
        expect(alert(false).title).toBe('Publication failed')
    })

    it('writes an approval with the reviewer and the post', () => {
        expect(
            personalNotificationText({
                locale: 'en',
                kind: 'client_review_decided',
                postTitle: 'Harbour mornings',
                channelName: 'Bluesky',
                reviewer: 'Camille Roux',
                decision: 'approved',
            })
        ).toMatchObject({
            title: 'Client approved the post',
            body: 'Camille Roux approved Harbour mornings.',
        })
    })

    it('writes a change request with the comment left on the post', () => {
        expect(
            personalNotificationText({
                locale: 'fr',
                kind: 'client_review_decided',
                postTitle: 'Les matins du port',
                channelName: 'Bluesky',
                reviewer: 'Camille Roux',
                decision: 'changes_requested',
            })
        ).toMatchObject({
            title: 'Modifications demandées',
            body: 'Camille Roux demande des modifications sur Les matins du port.',
        })
    })

    it('writes Arabic right to left, without a Latin fallback or a gendered verb', () => {
        const text = personalNotificationText({
            locale: 'ar',
            kind: 'client_review_decided',
            postTitle: 'صباح المرفأ',
            channelName: 'Bluesky',
            reviewer: 'كاميل رو',
            decision: 'approved',
        })
        expect(text).toMatchObject({
            title: 'موافقة العميل',
            body: 'موافقة على صباح المرفأ من كاميل رو.',
        })
    })

    it('keeps the reviewer and the post in their own runs, so a Latin name keeps its order', () => {
        const copy = personalNotificationText({
            locale: 'fr',
            kind: 'client_review_decided',
            postTitle: 'Les matins du port',
            channelName: 'Bluesky',
            reviewer: 'Camille Roux',
            decision: 'changes_requested',
        })
        expect(
            copy.segments.filter(segment => segment.isolate).map(segment => segment.text)
        ).toEqual(['Camille Roux', 'Les matins du port'])
        // The runs spell the body back, so a channel that sends plain text loses nothing.
        expect(copy.segments.map(segment => segment.text).join('')).toBe(copy.body)
    })

    it('falls back to a generic line when the post title is gone', () => {
        expect(
            personalNotificationText({
                locale: 'en',
                kind: 'client_review_decided',
                postTitle: null,
                channelName: null,
                reviewer: 'Camille Roux',
                decision: 'approved',
            }).body
        ).toBe('A client approved a post.')
    })

    it('keeps both verdicts, with a reviewer placeholder, in every shipped language', () => {
        const locales = [
            'en',
            'de',
            'fr',
            'es',
            'it',
            'pt',
            'pt-pt',
            'nl',
            'pl',
            'ru',
            'tr',
            'ja',
            'zh',
            'ko',
            'id',
            'vi',
            'th',
            'hi',
            'ar',
            'fa',
            'ur',
        ]
        for (const locale of locales) {
            // The alert's button speaks the reader's language too: no locale keeps the English.
            expect(personalNotificationActionLabel(locale).trim()).not.toBe('')
            if (locale !== 'en') {
                expect(personalNotificationActionLabel(locale)).not.toBe(
                    personalNotificationActionLabel('en')
                )
            }
            const approved = personalNotificationText({
                locale,
                kind: 'client_review_decided',
                postTitle: 'A post',
                channelName: 'A channel',
                reviewer: 'Camille Roux',
                decision: 'approved',
            })
            const changes = personalNotificationText({
                locale,
                kind: 'client_review_decided',
                postTitle: 'A post',
                channelName: 'A channel',
                reviewer: 'Camille Roux',
                decision: 'changes_requested',
            })
            expect({ locale, title: approved.title }).not.toEqual({ locale, title: '' })
            expect(approved.title).not.toBe(changes.title)
            expect(approved.body).toContain('Camille Roux')
            expect(approved.body).toContain('A post')
            expect(changes.body).toContain('Camille Roux')
            // No placeholder survives a render.
            expect(`${approved.title}${approved.body}`).not.toContain('{')
            expect(`${changes.title}${changes.body}`).not.toContain('{')
        }
    })
})
