import { describe, expect, test } from 'bun:test'

import {
    extractMessageStrings,
    findVocabularyViolations,
    stripPlaceholders,
    validateAllowlist,
} from './i18n-vocabulary'

describe('i18n-vocabulary guard', () => {
    test('extracts string values and plural match values', () => {
        expect(extractMessageStrings('Plain text')).toEqual(['Plain text'])
        expect(
            extractMessageStrings([
                {
                    declarations: ['input count', 'local countPlural = count: plural'],
                    selectors: ['countPlural'],
                    match: {
                        'countPlural=one': '{count} channel',
                        'countPlural=other': '{count} channels',
                    },
                },
            ])
        ).toEqual(['{count} channel', '{count} channels'])
    })

    test('ignores interpolation variable names while catching rendered terms', () => {
        expect(stripPlaceholders('{target} media in this channel · {source} in the post')).toBe(
            '  media in this channel ·   in the post'
        )
        const emptyAllowlist = new Map<string, string>()
        expect(
            findVocabularyViolations(
                'en',
                {
                    source_review_media: '{target} media in this channel · {source} in the post',
                },
                emptyAllowlist
            )
        ).toEqual([])
    })

    test('matches banned terms case-insensitively on Unicode word boundaries', () => {
        const emptyAllowlist = new Map<string, string>()
        const enViolations = findVocabularyViolations(
            'en',
            {
                ok_substring: 'Targeting and profiling are distinct from the banned nouns',
                bad_plural: [
                    {
                        match: {
                            one: '{count} Target',
                            other: '{count} targets',
                        },
                    },
                ],
                bad_json: 'Paste JSON here',
            },
            emptyAllowlist
        )
        expect(enViolations.map(v => `${v.key}:${v.value}`)).toEqual([
            'bad_plural:{count} Target',
            'bad_plural:{count} targets',
            'bad_json:Paste JSON here',
        ])

        /* cspell:disable */
        const frViolations = findVocabularyViolations(
            'fr',
            {
                fr_rev: 'Révision 2',
                fr_tag: 'Gérer les tags',
                fr_ws: 'Mon workspace',
            },
            emptyAllowlist
        )
        const itViolations = findVocabularyViolations(
            'it',
            {
                it_profile: 'Profilo del canale',
                it_review: 'Richiede revisione',
                it_json: 'Incolla il JSON',
            },
            emptyAllowlist
        )
        /* cspell:disable */
        const ptViolations = findVocabularyViolations(
            'pt',
            {
                pt_profile: 'Perfil do canal',
                pt_instance: 'Esta instância do Postdot',
                pt_review: 'Precisa de revisão',
                pt_json: 'Cole o JSON',
            },
            emptyAllowlist
        )
        /* cspell:disable */
        const nlViolations = findVocabularyViolations(
            'nl',
            {
                nl_profile: 'Profiel van het kanaal',
                nl_instance: 'Deze instantie van Postdot',
                nl_review: 'Controle vereist',
                nl_json: 'Plak de JSON',
            },
            emptyAllowlist
        )
        /* cspell:disable */
        const plViolations = findVocabularyViolations(
            'pl',
            {
                pl_profile: 'Profil kanału',
                pl_instance: 'Ta instancja Postdot',
                pl_review: 'Wymagany przegląd',
                pl_json: 'Wklej JSON',
            },
            emptyAllowlist
        )
        /* cspell:enable */
        expect(frViolations.map(v => v.key)).toEqual(['fr_rev', 'fr_tag', 'fr_ws'])
        expect(itViolations.map(v => v.key)).toEqual(['it_profile', 'it_json'])
        // The Portuguese word for review stays allowed; the word for instance never names Postdot.
        expect(ptViolations.map(v => v.key)).toEqual(['pt_profile', 'pt_instance', 'pt_json'])
        // The Dutch word for review stays allowed; the word for instance never names Postdot.
        expect(nlViolations.map(v => v.key)).toEqual(['nl_profile', 'nl_instance', 'nl_json'])
        // The Polish word for review stays allowed; the word for instance never names Postdot.
        expect(plViolations.map(v => v.key)).toEqual(['pl_profile', 'pl_instance', 'pl_json'])
    })

    test('honors allowlist entries and requires non-empty reasons', () => {
        const allowlist = new Map([['account_profile', 'Account settings user profile']])
        expect(
            findVocabularyViolations(
                'en',
                {
                    account_profile: 'Profile',
                    channel_thing: 'Channel profile',
                },
                allowlist
            ).map(v => v.key)
        ).toEqual(['channel_thing'])

        expect(() => validateAllowlist(new Map([['bad_key', '   ']]))).toThrow(
            /must include a non-empty reason/
        )
    })
})
