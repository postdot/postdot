import { describe, expect, it } from 'bun:test'

import {
    inLanguageForPathname,
    isLocalizablePathname,
    isRtlLocale,
    languageSwitchNavigation,
    localizePath,
    localeDir,
    localeFromPathname,
    parseLocale,
    translatedLocales,
} from './i18n'

describe('parseLocale', () => {
    it('accepts only the configured languages', () => {
        expect(parseLocale('fr')).toBe('fr')
        expect(parseLocale('en')).toBe('en')
        expect(parseLocale('xx')).toBeUndefined()
        expect(parseLocale('fr-FR')).toBeUndefined()
        expect(parseLocale(undefined)).toBeUndefined()
    })

    it('lists every prefixed locale once, in switcher order', () => {
        expect(translatedLocales).toEqual([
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
            'pt-pt',
            'ar',
            'fa',
            'ur',
        ])
    })
})

describe('localeDir', () => {
    it('writes right to left only for the Arabic-script languages', () => {
        expect(localeDir('ar')).toBe('rtl')
        expect(localeDir('fa')).toBe('rtl')
        expect(localeDir('ur')).toBe('rtl')
        expect(localeDir('en')).toBe('ltr')
        expect(localeDir('pt-pt')).toBe('ltr')
        expect(isRtlLocale('he')).toBe(false)
    })
})

describe('isLocalizablePathname', () => {
    it('accepts the landing root and the documentation tree, in any prefix', () => {
        expect(isLocalizablePathname('/')).toBe(true)
        expect(isLocalizablePathname('/fr')).toBe(true)
        expect(isLocalizablePathname('/docs')).toBe(true)
        expect(isLocalizablePathname('/fr/docs/installation')).toBe(true)
    })

    it('accepts the localized public pages in any prefix', () => {
        expect(isLocalizablePathname('/blog')).toBe(true)
        expect(isLocalizablePathname('/fr/blog/post')).toBe(true)
        expect(isLocalizablePathname('/alternatives/postiz')).toBe(true)
        expect(isLocalizablePathname('/de/legal')).toBe(true)
        expect(isLocalizablePathname('/privacy')).toBe(true)
        expect(isLocalizablePathname('/features/agent-workflows')).toBe(true)
    })

    it('rejects unknown and error paths, so the switcher never renders there', () => {
        expect(isLocalizablePathname('/404')).toBe(false)
        expect(isLocalizablePathname('/design')).toBe(false)
        expect(isLocalizablePathname('/unknown-page')).toBe(false)
    })
})

describe('localeFromPathname', () => {
    it('reads the prefix of a localized URL', () => {
        expect(localeFromPathname('/fr/docs/installation')).toBe('fr')
        expect(localeFromPathname('/pl/docs')).toBe('pl')
    })

    it('falls back to English for unprefixed paths and the root', () => {
        expect(localeFromPathname('/')).toBe('en')
        expect(localeFromPathname('/docs')).toBe('en')
        expect(localeFromPathname('/fr')).toBe('fr')
    })

    it('does not mistake a page for a locale', () => {
        expect(localeFromPathname('/design')).toBe('en')
        expect(localeFromPathname('/design/docs')).toBe('en')
        expect(localeFromPathname('/documentation')).toBe('en')
    })
})

describe('localizePath', () => {
    it('adds the prefix of another language to the same page', () => {
        expect(localizePath('/docs', 'fr')).toBe('/fr/docs')
        expect(localizePath('/docs/installation', 'es')).toBe('/es/docs/installation')
    })

    it('moves an existing prefix instead of stacking two', () => {
        expect(localizePath('/fr/docs/installation', 'de')).toBe('/de/docs/installation')
        expect(localizePath('/pl/docs', 'nl')).toBe('/nl/docs')
    })

    it('drops the prefix for English', () => {
        expect(localizePath('/fr/docs/installation', 'en')).toBe('/docs/installation')
        expect(localizePath('/fr/docs', 'en')).toBe('/docs')
    })

    it('keeps the site root a root', () => {
        expect(localizePath('/', 'en')).toBe('/')
        expect(localizePath('/', 'fr')).toBe('/fr')
        expect(localizePath('/fr', 'en')).toBe('/')
    })

    it('keeps the query string and the fragment', () => {
        expect(localizePath('/docs/installation?tab=2#prerequisites', 'de')).toBe(
            '/de/docs/installation?tab=2#prerequisites'
        )
        expect(localizePath('/es/docs?q=1', 'en')).toBe('/docs?q=1')
    })

    it('leaves URLs that are not site paths alone', () => {
        expect(localizePath('https://example.com/docs', 'fr')).toBe('https://example.com/docs')
        expect(localizePath('//cdn.example.com/docs', 'fr')).toBe('//cdn.example.com/docs')
        expect(localizePath('#prerequisites', 'fr')).toBe('#prerequisites')
    })

    it('does not treat a page whose name starts with a language as localized', () => {
        expect(localizePath('/design', 'fr')).toBe('/design')
        expect(localizePath('/design', 'en')).toBe('/design')
    })

    it('prefixes the localized public pages like the documentation', () => {
        expect(localizePath('/blog', 'fr')).toBe('/fr/blog')
        expect(localizePath('/alternatives/postiz', 'de')).toBe('/de/alternatives/postiz')
        expect(localizePath('/features', 'pl')).toBe('/pl/features')
        expect(localizePath('/legal', 'es')).toBe('/es/legal')
        expect(localizePath('/fr/blog', 'de')).toBe('/de/blog')
        expect(localizePath('/fr/blog', 'en')).toBe('/blog')
        expect(localizePath('/en/privacy', 'fr')).toBe('/fr/privacy')
    })
})

describe('languageSwitchNavigation', () => {
    it('keeps the reading position when the reader picks another language', () => {
        // Issue #412: the router resets the scroll to the top of every committed
        // navigation, so a switch that takes the default jumped to the top of the
        // localized page instead of leaving the reader where they were.
        for (const locale of translatedLocales) {
            expect(languageSwitchNavigation('/docs/installation', locale)).toEqual({
                href: localizePath('/docs/installation', locale),
                resetScroll: false,
            })
        }
    })

    it('carries the query and the fragment to the localized page', () => {
        expect(languageSwitchNavigation('/docs/installation?tab=2#prerequisites', 'de')).toEqual({
            href: '/de/docs/installation?tab=2#prerequisites',
            resetScroll: false,
        })
        expect(languageSwitchNavigation('/', 'fr')).toEqual({ href: '/fr', resetScroll: false })
    })
})

describe('inLanguageForPathname', () => {
    it('names the translation language only where a real file exists', () => {
        expect(inLanguageForPathname('/fr/docs/installation')).toBe('fr-FR')
        expect(inLanguageForPathname('/pl/docs/installation')).toBe('pl-PL')
        expect(inLanguageForPathname('/fr/docs/packages')).toBe('en-US')
        expect(inLanguageForPathname('/docs/installation')).toBe('en-US')
        expect(inLanguageForPathname('/fr')).toBe('fr-FR')
        expect(inLanguageForPathname('/pl')).toBe('pl-PL')
        expect(inLanguageForPathname('/fr/blog/post')).toBe('fr-FR')
        expect(inLanguageForPathname('/de/legal')).toBe('de-DE')
        expect(inLanguageForPathname('/')).toBe('en-US')
    })
})
