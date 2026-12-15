// cspell:words Français العربية
import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { locales } from '@/paraglide/runtime.js'

import { LanguageLabel, languageFlags, languageLabels } from './language-switcher'

/** A flag is written as one pair of regional indicators, so it names a country and not a language. */
const countryFlag = /^\p{Regional_Indicator}{2}$/u

/**
 * What a screen reader reads: the markup without any `aria-hidden` subtree, which is the
 * only place a decorative flag may live (ADR-103, owner decision 2026-12-15).
 */
function accessibleText(html: string): string {
    return html
        .replace(/<span[^>]*aria-hidden="true"[^>]*>.*?<\/span>/g, '')
        .replace(/<[^>]+>/g, '')
        .trim()
}

describe('language selector flags', () => {
    test('every shipped locale has a country flag and a native name', () => {
        expect(Object.keys(languageFlags).sort()).toEqual([...locales].sort())
        expect(Object.keys(languageLabels).sort()).toEqual([...locales].sort())

        for (const locale of locales) {
            expect(languageFlags[locale]).toMatch(countryFlag)
            expect(languageLabels[locale]().length).toBeGreaterThan(0)
        }
    })

    test('the Portuguese variants keep their own flag', () => {
        expect(languageFlags.pt).toBe('🇧🇷')
        expect(languageFlags['pt-pt']).toBe('🇵🇹')
    })

    test('the flag is decorative and the accessible name is the native language name', () => {
        const html = renderToStaticMarkup(<LanguageLabel locale="fr" />)

        expect(html).toContain(languageFlags.fr)
        expect(html).toContain('aria-hidden="true"')
        expect(accessibleText(html)).toBe('Français')
    })

    test('no locale leaks its flag into the accessible name', () => {
        for (const locale of locales) {
            const html = renderToStaticMarkup(<LanguageLabel locale={locale} />)

            expect(html).toContain(languageFlags[locale])
            expect(accessibleText(html)).toBe(languageLabels[locale]())
            expect(accessibleText(html)).not.toMatch(/\p{Regional_Indicator}/u)
        }
    })
})
