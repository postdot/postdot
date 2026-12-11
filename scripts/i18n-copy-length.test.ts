import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
    buildBaseline,
    classifyCopyRole,
    copyLengthBudget,
    findCopyLengthViolations,
    longestMessageLength,
} from './i18n-copy-length'

const text = (length: number) => 'x'.repeat(length)

describe('i18n copy length guard', () => {
    test('classifies budgets by key role', () => {
        expect(classifyCopyRole('update_notice_available_title')).toBe('short')
        expect(classifyCopyRole('post_delete_scheduled_label')).toBe('short')
        expect(classifyCopyRole('webhooks_add_button')).toBe('short')
        expect(classifyCopyRole('queue_tab')).toBe('short')
        expect(classifyCopyRole('project_settings_heading')).toBe('short')
        expect(classifyCopyRole('project_timezone_description')).toBe('long')
        expect(classifyCopyRole('webhooks_url_hint')).toBe('long')
        expect(classifyCopyRole('telegram_token_help')).toBe('long')
        expect(classifyCopyRole('project_access_unconfirmed_note')).toBe('long')
        expect(classifyCopyRole('usage_telemetry_notice_body')).toBe('long')
        expect(classifyCopyRole('memory_explanation')).toBe('long')
        expect(classifyCopyRole('guideline_empty')).toBe('long')
        expect(classifyCopyRole('memory_settings_notice')).toBe('long')
        expect(classifyCopyRole('common_save')).toBe('default')
        expect(classifyCopyRole('webhooks_secret_rotated')).toBe('default')
        expect(copyLengthBudget('update_notice_available_title')).toBe(50)
        expect(copyLengthBudget('usage_telemetry_notice_body')).toBe(120)
        expect(copyLengthBudget('webhooks_secret_rotated')).toBe(100)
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
                    panel_body: text(100),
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
                key: 'panel_description',
                length: 121,
                budget: 120,
                baselineLength: null,
                reason: 'over-budget',
            },
            {
                key: 'panel_text',
                length: 101,
                budget: 100,
                baselineLength: null,
                reason: 'over-budget',
            },
            {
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
                key: 'now_short_description',
                length: 40,
                budget: 120,
                baselineLength: 150,
                reason: 'stale-baseline',
            },
            {
                key: 'removed_description',
                length: 0,
                budget: 120,
                baselineLength: 140,
                reason: 'stale-baseline',
            },
        ])
    })

    test('builds a baseline from over-budget keys only', () => {
        expect(
            buildBaseline({
                $schema: text(200),
                a_title: text(60),
                b_description: text(90),
                c_body: text(130),
            })
        ).toEqual({ a_title: 60, c_body: 130 })
    })

    test('the shipped English catalog matches the shipped baseline', () => {
        const root = resolveRoot()
        const catalog = JSON.parse(
            readFileSync(join(root, 'apps/web/messages/en.json'), 'utf8')
        ) as Record<string, unknown>
        const baseline = JSON.parse(
            readFileSync(join(root, 'scripts/i18n-copy-length-baseline.json'), 'utf8')
        ) as Record<string, number>
        expect(findCopyLengthViolations(catalog, baseline)).toEqual([])
    })
})

function resolveRoot(): string {
    return join(import.meta.dir, '..')
}
