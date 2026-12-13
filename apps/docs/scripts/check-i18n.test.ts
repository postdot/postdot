import { describe, expect, it } from 'bun:test'

import { i18n, i18nUI, translatedLocales } from '../src/lib/i18n'
import { compareCatalogs, compareSlugs, flattenKeys } from './check-i18n'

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

    it('keeps the path of a key whose value is missing', () => {
        expect(flattenKeys({ a: undefined, b: 'x' })).toEqual(['a', 'b'])
    })
})

describe('compareCatalogs', () => {
    it('names the keys a locale still needs', () => {
        const { missing, extra } = compareCatalogs(
            { 'Search(search dialog)': 'reference', nested: { key: 'reference' } },
            { 'Search(search dialog)': 'translated' }
        )
        expect(missing).toEqual(['nested.key'])
        expect(extra).toEqual([])
    })

    it('reports a key the reference does not have, without calling it missing', () => {
        const { missing, extra } = compareCatalogs({ a: 'x' }, { a: 'y', b: 'z' })
        expect(missing).toEqual([])
        expect(extra).toEqual(['b'])
    })

    it('treats an absent catalog as entirely missing', () => {
        expect(compareCatalogs({ a: 'x' }, undefined).missing).toEqual(['a'])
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
    it('resolves a UI catalog for every prefixed language', () => {
        for (const locale of translatedLocales) {
            const catalog = i18nUI.provider(locale).translations
            expect(catalog?.displayName).toBeTruthy()
            expect(compareCatalogs(i18nUI.provider('fr').translations, catalog).missing).toEqual([])
        }
    })

    it('keeps English out of the prefixed list', () => {
        expect(translatedLocales).not.toContain(i18n.defaultLanguage)
    })
})
