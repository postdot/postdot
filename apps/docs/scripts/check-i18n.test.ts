import { describe, expect, it } from 'bun:test'

import { i18n, translatedLocales } from '../src/lib/i18n'
import { docsChromeFor, peekLocaleBundle, preloadLocale } from '../src/lib/locale-data'
import { compareSlugs, flattenKeys, missingKeys, unionKeys } from './check-i18n'

describe('flattenKeys', () => {
    it('walks nested catalogs into dotted paths and stops at values', () => {
        expect(flattenKeys({ a: 'x', b: { c: 'y', d: { e: () => 'z' } } })).toEqual([
            'a',
            'b.c',
            'b.d.e',
        ])
    })

    it('treats a missing or empty catalog as no keys', () => {
        expect(flattenKeys(undefined)).toEqual([])
        expect(flattenKeys({})).toEqual([])
    })

    it('does not count a key whose value is undefined as a translation', () => {
        expect(flattenKeys({ a: undefined, b: 'x' })).toEqual(['b'])
        expect(flattenKeys({ nested: { a: undefined } })).toEqual([])
    })
})

describe('unionKeys', () => {
    it('is the set every locale is held to, whichever one carries the key', () => {
        expect(unionKeys([{ a: 'x' }, { b: 'y' }, { a: 'z', c: { d: 'w' } }])).toEqual([
            'a',
            'b',
            'c.d',
        ])
    })

    it('ignores locales with no catalog at all', () => {
        expect(unionKeys([{ a: 'x' }, undefined, null])).toEqual(['a'])
    })
})

describe('missingKeys', () => {
    it('names the keys one locale still needs, in either direction', () => {
        const canonical = unionKeys([{ a: 'x', nested: { key: 'y' } }, { b: 'z' }])
        expect(missingKeys(canonical, { a: 'x' })).toEqual(['b', 'nested.key'])
        expect(missingKeys(canonical, { a: 'x', b: 'z', nested: { key: 'y' } })).toEqual([])
    })

    it('treats an absent catalog as entirely missing', () => {
        expect(missingKeys(['a'], undefined)).toEqual(['a'])
    })
})

describe('compareSlugs', () => {
    it('reports declared slugs with no file and files with no slug', () => {
        expect(compareSlugs(['', 'installation', 'mcp'], ['', 'mcp', 'concepts'])).toEqual({
            missing: ['installation'],
            orphans: ['concepts'],
        })
    })

    it('accepts an identical list', () => {
        expect(compareSlugs(['', 'mcp'], ['mcp', ''])).toEqual({ missing: [], orphans: [] })
    })
})

describe('the catalogs of the site', () => {
    it('gives every prefixed locale the same keys, whichever locale carries them', async () => {
        await Promise.all(translatedLocales.map(locale => preloadLocale(locale)))
        const ui = translatedLocales.map(locale => peekLocaleBundle(locale)?.ui)
        const chrome = translatedLocales.map(locale => docsChromeFor(locale))
        const canonicalUI = unionKeys(ui)
        const canonicalChrome = unionKeys(chrome)

        for (const [index, locale] of translatedLocales.entries()) {
            expect({ locale, missing: missingKeys(canonicalUI, ui[index]) }).toEqual({
                locale,
                missing: [],
            })
            expect({ locale, missing: missingKeys(canonicalChrome, chrome[index]) }).toEqual({
                locale,
                missing: [],
            })
        }
        expect(canonicalUI.length).toBeGreaterThan(60)
    })

    it('keeps English out of the prefixed list', () => {
        expect(translatedLocales).not.toContain(i18n.defaultLanguage)
    })
})
