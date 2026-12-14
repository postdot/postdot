import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
    buildBaseline,
    classifyCopyRole,
    copyLengthBudget,
    findBaselineGrowth,
    findCopyLengthViolations,
    findUnknownSuffixKeys,
    longestMessageLength,
    normalizeBaselines,
} from './i18n-copy-length'

const text = (length: number) => 'x'.repeat(length)
const root = join(import.meta.dir, '..')

describe('i18n copy length guard', () => {
    test('classifies budgets by final key segment', () => {
        expect(classifyCopyRole('update_notice_available_title')).toBe('short')
        expect(classifyCopyRole('post_delete_scheduled_label')).toBe('short')
        expect(classifyCopyRole('webhooks_add_button')).toBe('short')
        expect(classifyCopyRole('queue_tab')).toBe('short')
        expect(classifyCopyRole('project_settings_heading')).toBe('short')
        expect(classifyCopyRole('editor_tip')).toBe('short')
        expect(classifyCopyRole('project_timezone_description')).toBe('long')
        expect(classifyCopyRole('webhooks_url_hint')).toBe('long')
        expect(classifyCopyRole('telegram_token_help')).toBe('long')
        expect(classifyCopyRole('project_access_unconfirmed_note')).toBe('long')
        expect(classifyCopyRole('usage_telemetry_description')).toBe('long')
        expect(classifyCopyRole('memory_explanation')).toBe('long')
        expect(classifyCopyRole('guideline_empty')).toBe('long')
        expect(classifyCopyRole('memory_settings_notice')).toBe('long')
        expect(classifyCopyRole('release_summary')).toBe('long')
        expect(classifyCopyRole('media_caption')).toBe('long')
        expect(classifyCopyRole('help_intro')).toBe('long')
        expect(classifyCopyRole('smtp_warning')).toBe('long')
        expect(classifyCopyRole('toast_message')).toBe('long')
        expect(classifyCopyRole('common_save')).toBe('default')
        expect(classifyCopyRole('webhooks_secret_rotated')).toBe('default')
        expect(copyLengthBudget('update_notice_available_title')).toBe(50)
        expect(copyLengthBudget('usage_telemetry_description')).toBe(120)
        expect(copyLengthBudget('webhooks_secret_rotated')).toBe(100)
    })

    test('non-base locales get 1.35x the English budget', () => {
        expect(copyLengthBudget('panel_title', 'fr')).toBe(67)
        expect(copyLengthBudget('panel_description', 'fr')).toBe(162)
        expect(copyLengthBudget('panel_text', 'de')).toBe(135)
        expect(copyLengthBudget('panel_title', 'it')).toBe(67)
        expect(copyLengthBudget('panel_title', 'en')).toBe(50)
        expect(findCopyLengthViolations({ panel_description: text(162) }, {}, 'fr')).toEqual([])
        expect(findCopyLengthViolations({ panel_description: text(163) }, {}, 'fr')).toEqual([
            {
                locale: 'fr',
                key: 'panel_description',
                length: 163,
                budget: 162,
                baselineLength: null,
                reason: 'over-budget',
            },
        ])
    })

    test('measures the longest plural branch per key', () => {
        expect(longestMessageLength('short')).toBe(5)
        expect(
            longestMessageLength([
                { match: { one: '{count} day', other: '{count} days in the trash' } },
            ])
        ).toBe(25)
        expect(longestMessageLength(42)).toBe(0)
    })

    test('passes strings inside the budget', () => {
        expect(
            findCopyLengthViolations(
                {
                    panel_title: text(50),
                    panel_description: text(120),
                    panel_text: text(100),
                },
                {}
            )
        ).toEqual([])
    })

    test('flags new over-budget strings', () => {
        expect(
            findCopyLengthViolations(
                { panel_title: text(51), panel_description: text(121), panel_text: text(101) },
                {}
            )
        ).toEqual([
            {
                locale: 'en',
                key: 'panel_description',
                length: 121,
                budget: 120,
                baselineLength: null,
                reason: 'over-budget',
            },
            {
                locale: 'en',
                key: 'panel_text',
                length: 101,
                budget: 100,
                baselineLength: null,
                reason: 'over-budget',
            },
            {
                locale: 'en',
                key: 'panel_title',
                length: 51,
                budget: 50,
                baselineLength: null,
                reason: 'over-budget',
            },
        ])
    })

    test('accepts an exact baseline entry and flags lengthening beyond it', () => {
        const catalog = { long_description: text(150) }
        expect(findCopyLengthViolations(catalog, { long_description: 150 })).toEqual([])
        expect(
            findCopyLengthViolations({ long_description: text(151) }, { long_description: 150 })
        ).toEqual([
            {
                locale: 'en',
                key: 'long_description',
                length: 151,
                budget: 120,
                baselineLength: 150,
                reason: 'over-budget',
            },
        ])
        expect(
            findCopyLengthViolations({ long_description: text(140) }, { long_description: 150 })
        ).toEqual([
            {
                locale: 'en',
                key: 'long_description',
                length: 140,
                budget: 120,
                baselineLength: 150,
                reason: 'over-budget',
            },
        ])
    })

    test('flags stale baseline entries so the baseline only shrinks', () => {
        expect(
            findCopyLengthViolations(
                { now_short_description: text(40) },
                { now_short_description: 150, removed_description: 140 }
            )
        ).toEqual([
            {
                locale: 'en',
                key: 'now_short_description',
                length: 40,
                budget: 120,
                baselineLength: 150,
                reason: 'stale-baseline',
            },
            {
                locale: 'en',
                key: 'removed_description',
                length: 0,
                budget: 120,
                baselineLength: 140,
                reason: 'stale-baseline',
            },
        ])
    })

    test('builds a baseline from over-budget keys only, per locale budget', () => {
        expect(
            buildBaseline({
                $schema: text(200),
                a_title: text(60),
                b_description: text(90),
                c_body: text(130),
            })
        ).toEqual({ a_title: 60, c_body: 130 })
        expect(buildBaseline({ a_title: text(60) }, 'fr')).toEqual({})
        expect(buildBaseline({ a_title: text(70) }, 'fr')).toEqual({ a_title: 70 })
    })

    test('baseline growth against the base ref flags grew and new entries only', () => {
        expect(
            findBaselineGrowth(
                { a_description: 90, gone_description: 80 },
                { a_description: 100, gone_description: 80, fixed_description: 150 }
            )
        ).toEqual([])
        expect(
            findBaselineGrowth({ grew_description: 130, new_title: 60 }, { grew_description: 120 })
        ).toEqual([
            { locale: 'en', key: 'grew_description', length: 130, baseLength: 120, kind: 'grew' },
            { locale: 'en', key: 'new_title', length: 60, baseLength: null, kind: 'new' },
        ])
    })

    test('unknown suffix check flags new keys with novel segments only', () => {
        const base = { existing_mismatch: text(10), old_title: 'Old' }
        expect(
            findUnknownSuffixKeys(
                {
                    existing_mismatch: text(12),
                    fresh_title: 'New title',
                    fresh_consequence: text(10),
                    another_mismatch: text(10),
                },
                base
            )
        ).toEqual(['fresh_consequence'])
    })

    test('normalizeBaselines accepts the legacy flat shape', () => {
        expect(normalizeBaselines({ a_title: 60 })).toEqual({ en: { a_title: 60 } })
        expect(normalizeBaselines({ fr: { a_title: 70 } })).toEqual({ fr: { a_title: 70 } })
        expect(normalizeBaselines(null)).toEqual({})
    })

    test('the shipped catalogs match the shipped baselines in every locale', () => {
        const baselines = normalizeBaselines(
            JSON.parse(
                readFileSync(join(root, 'scripts/i18n-copy-length-baseline.json'), 'utf8')
            ) as unknown
        )
        for (const locale of [
            'en',
            'fr',
            'es',
            'de',
            'it',
            'pt',
            'nl',
            'pl',
            'ja',
            'zh',
            'ko',
            'id',
            'ru',
            'tr',
            'vi',
            'th',
            'hi',
        ]) {
            const catalog = JSON.parse(
                readFileSync(join(root, `apps/web/messages/${locale}.json`), 'utf8')
            ) as Record<string, unknown>
            expect(findCopyLengthViolations(catalog, baselines[locale] ?? {}, locale)).toEqual([])
        }
    })
})
