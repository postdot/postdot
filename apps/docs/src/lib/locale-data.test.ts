import { describe, expect, it } from 'bun:test'

import { peekAlternativesTexts, preloadAlternativesTexts } from './alternatives-copy'
import { i18n, translatedLocales } from './i18n'
import { docsChromeFor, peekLocaleBundle, preloadLocale } from './locale-data'
import { peekPublicCopy, preloadPublicCopy } from './public-copy'

/** Every string leaf of a value, functions sampled with a placeholder label. */
function stringsOf(value: unknown, found: string[] = []): string[] {
    if (typeof value === 'string') found.push(value)
    else if (typeof value === 'function') found.push(String((value as (x: string) => string)('X')))
    else if (Array.isArray(value)) value.forEach(entry => stringsOf(entry, found))
    else if (value && typeof value === 'object')
        Object.values(value).forEach(entry => stringsOf(entry, found))
    return found
}

/** Every leaf path of a value, so a key present in one locale must exist in all. */
function keysOf(value: unknown, prefix = '', found = new Set<string>()): Set<string> {
    if (Array.isArray(value)) found.add(prefix)
    else if (value && typeof value === 'object')
        for (const [key, entry] of Object.entries(value))
            keysOf(entry, prefix ? `${prefix}.${key}` : key, found)
    else if (prefix) found.add(prefix)
    return found
}

describe('locale bundles', () => {
    it('loads a bundle per language, with chrome only outside English', async () => {
        await Promise.all(i18n.languages.map(locale => preloadLocale(locale)))

        expect(peekLocaleBundle('en')?.chrome).toBeNull()
        expect(peekLocaleBundle('en')?.ui).toEqual({ displayName: 'English' })
        for (const locale of translatedLocales) {
            expect(peekLocaleBundle(locale)?.chrome).toBe(docsChromeFor(locale))
            expect(docsChromeFor(locale)).not.toBeNull()
        }
    })

    it('gives every language the same site-copy keys as English', async () => {
        await Promise.all(i18n.languages.map(locale => preloadLocale(locale)))

        const english = keysOf(peekLocaleBundle('en')?.site)
        for (const locale of i18n.languages) {
            const keys = keysOf(peekLocaleBundle(locale)?.site)
            expect([...english].filter(key => !keys.has(key))).toEqual([])
            expect([...keys].filter(key => !english.has(key))).toEqual([])
        }
    })

    it('writes no em dash or en dash in any locale prose', async () => {
        await Promise.all([
            ...i18n.languages.map(locale => preloadLocale(locale)),
            ...i18n.languages.map(locale => preloadPublicCopy(locale)),
            ...i18n.languages.map(locale => preloadAlternativesTexts(locale)),
        ])

        for (const locale of i18n.languages) {
            const bundle = peekLocaleBundle(locale)
            const prose = [
                ...stringsOf(bundle?.site),
                ...stringsOf(bundle?.chrome),
                ...stringsOf(peekPublicCopy(locale)),
                ...stringsOf(peekAlternativesTexts(locale)),
            ]
            expect(prose.filter(text => /[—–]/.test(text))).toEqual([])
        }
    })

    it('keeps the French typographic apostrophe in French copy', async () => {
        await Promise.all([
            preloadLocale('fr'),
            preloadPublicCopy('fr'),
            preloadAlternativesTexts('fr'),
        ])

        const texts = [
            ...stringsOf(peekLocaleBundle('fr')?.site),
            ...stringsOf(peekPublicCopy('fr')),
            ...stringsOf(peekAlternativesTexts('fr')),
        ]
        expect(texts.some(text => text.includes('’'))).toBe(true)
        expect(texts.some(text => text.includes("'"))).toBe(false)
    })
})
