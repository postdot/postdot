import { describe, expect, it } from 'bun:test'

import { supportedLocales, translate } from './i18n'
import {
    localizedPublicationFailure,
    publicationFailureCodes,
    publicationFailureKey,
    publicationFailureMessageKeys,
    type PublicationFailureCode,
} from './publication-failure'

describe('publication failure messages', () => {
    it('give every failure code a catalog entry in all 21 locales', () => {
        for (const code of Object.keys(publicationFailureCodes) as PublicationFailureCode[]) {
            const key = publicationFailureMessageKeys[code]
            for (const locale of supportedLocales) {
                const text = translate(locale, key)
                expect(text.trim().length, `${code}.${locale}`).toBeGreaterThan(0)
                if (locale !== 'en') {
                    expect(text, `${code}.${locale}`).not.toBe(translate('en', key))
                }
            }
        }
    })

    it('localize the known sentences and leave raw provider text unchanged', () => {
        /* cspell:disable */
        expect(localizedPublicationFailure('fa', publicationFailureCodes.media_rejected)).toBe(
            'ارائه‌دهنده فایل رسانه‌ای را رد کرد.'
        )
        expect(localizedPublicationFailure('fa', publicationFailureCodes.channel_unreachable)).toBe(
            'ارائه‌دهنده نتوانست به کانال دسترسی پیدا کند.'
        )
        expect(localizedPublicationFailure('fa', publicationFailureCodes.outcome_unconfirmed)).toBe(
            'ارائه‌دهنده نتیجه را تأیید نکرد.'
        )
        /* cspell:enable */
        expect(localizedPublicationFailure('fa', 'Rate limited by the provider')).toBe(
            'Rate limited by the provider'
        )
        expect(publicationFailureKey('Rate limited by the provider')).toBeNull()
    })

    it('recognize known sentences with surrounding whitespace and treat blanks as absent', () => {
        expect(publicationFailureKey(`  ${publicationFailureCodes.media_rejected} `)).toBe(
            'pub_failure_media_rejected'
        )
        expect(localizedPublicationFailure('en', '   ')).toBeNull()
        expect(localizedPublicationFailure('en', null)).toBeNull()
        expect(localizedPublicationFailure('en', undefined)).toBeNull()
    })
})
