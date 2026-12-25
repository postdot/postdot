import { defineI18n } from 'fumadocs-core/i18n'

/**
 * Documentation languages. English keeps its historical URLs (`/docs/...`):
 * `hideLocale: 'default-locale'` shows the prefix only for the other
 * languages (`/fr/docs/...`, `/es/docs/...`, `/de/docs/...`, `/it/docs/...`,
 * `/pt/docs/...`, `/pt-pt/docs/...`, `/nl/docs/...`, `/pl/docs/...`,
 * `/ja/docs/...`, `/zh/docs/...`, `/ko/docs/...`, `/id/docs/...`,
 * `/ru/docs/...`, `/tr/docs/...`, `/vi/docs/...`, `/th/docs/...`,
 * `/hi/docs/...`, `/ar/docs/...`, `/fa/docs/...`, `/ur/docs/...`).
 * Untranslated pages fall back to English content, so no locale tree has
 * broken links or missing pages.
 *
 * `parser: 'dot'` is what makes `page.fr.mdx` the French version of
 * `page.mdx`, and `meta.fr.json` the French sidebar of a folder. It reads the
 * tag between the last two dots, so a hyphenated tag such as `pt-pt` works
 * exactly like a two-letter one: `page.pt-pt.mdx` is the European Portuguese
 * version of `page.mdx`, served under `/pt-pt/...`.
 */
export const i18n = defineI18n({
    languages: [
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
        'pt-pt',
        'ar',
        'fa',
        'ur',
    ],
    defaultLanguage: 'en',
    hideLocale: 'default-locale',
    fallbackLanguage: 'en',
    parser: 'dot',
})

export type DocsLanguage = (typeof i18n.languages)[number]

/**
 * Each language named in itself, for the switcher. Small and fixed, so it
 * stays in this module: the per-language catalogs load on demand instead
 * (see `locale-data.ts` and `site-copy/index.ts`).
 */
export const languageNames: Record<DocsLanguage, string> = {
    en: 'English',
    fr: 'Français',
    es: 'Español',
    de: 'Deutsch',
    it: 'Italiano',
    pt: 'Português',
    nl: 'Nederlands',
    pl: 'Polski',
    ja: '日本語',
    zh: '简体中文',
    ko: '한국어',
    id: 'Bahasa Indonesia',
    ru: 'Русский',
    tr: 'Türkçe',
    vi: 'Tiếng Việt',
    th: 'ไทย',
    hi: 'हिन्दी',
    'pt-pt': 'Português (Portugal)',
    ar: 'العربية',
    fa: 'فارسی',
    ur: 'اردو',
}

/** English, served without a prefix. */
export const defaultLocale: DocsLanguage = i18n.defaultLanguage

/** Every locale that lives under a prefix. */
export const translatedLocales: DocsLanguage[] = i18n.languages.filter(
    locale => locale !== defaultLocale
)

/**
 * Locales written right to left. Arabic, Persian and Urdu share the Arabic
 * script and the right-to-left base direction, so the document carries
 * `dir="rtl"`, and everything that must keep its own direction (code, paths,
 * flags of meaning) opts back into `ltr`.
 */
const RTL_LOCALES = new Set<DocsLanguage>(['ar', 'fa', 'ur'])

/** Whether a locale is written right to left. */
export function isRtlLocale(locale: string | undefined | null): boolean {
    return RTL_LOCALES.has(locale as DocsLanguage)
}

/**
 * The base direction of a locale, for `<html dir>` and for the few containers
 * that must not inherit it. An unknown or missing locale reads left to right,
 * which is the direction of the default language.
 */
export function localeDir(locale: string | undefined | null): 'ltr' | 'rtl' {
    return isRtlLocale(locale) ? 'rtl' : 'ltr'
}

/**
 * The locale a route parameter names, or `undefined` for anything else.
 *
 * Routes validate `$lang` against this before they resolve a page, so
 * `/xx/docs/...` is a 404 instead of a page tree for a language that does not
 * exist.
 */
export function parseLocale(value: string | undefined | null): DocsLanguage | undefined {
    return i18n.languages.find(language => language === value)
}

/** The locale a pathname is written in; English when it carries no prefix. */
export function localeFromPathname(pathname: string): DocsLanguage {
    const [first] = pathname.split('/').filter(Boolean)
    return parseLocale(first) ?? defaultLocale
}

/** Public roots that exist in every language, English unprefixed. */
export const LOCALIZED_PUBLIC_ROOTS = [
    '/',
    '/docs',
    '/blog',
    '/features',
    '/alternatives',
    '/compare',
    '/legal',
    '/privacy',
] as const

/**
 * Whether a pathname belongs to a page that exists in every language: the
 * landing root, the documentation tree and the localized public pages
 * (blog, features, alternatives, legal, privacy, and the compare redirect
 * to alternatives). The switcher renders only there, so it never offers a
 * change that goes nowhere.
 */
export function isLocalizablePathname(pathname: string): boolean {
    const [first] = pathname.split('/').filter(Boolean)
    if (!first && !pathname.startsWith('/')) return false
    const unprefixed = parseLocale(first) ? pathname.slice(first!.length + 1) || '/' : pathname
    if (unprefixed === '/404') return false
    return LOCALIZED_PUBLIC_ROOTS.some(
        root => unprefixed === root || (root !== '/' && unprefixed.startsWith(`${root}/`))
    )
}

/** The unprefixed (English) form of a pathname, whatever prefix it carries. */
export function unprefixedPathname(pathname: string): string {
    const [first] = pathname.split('/').filter(Boolean)
    return parseLocale(first) ? pathname.slice(first!.length + 1) || '/' : pathname
}

/**
 * The `hreflang` alternates of a localized public page: the English address
 * plus one prefixed address per translated locale, plus `x-default`.
 */
export function localizedAlternates(unprefixed: string): { hrefLang: string; href: string }[] {
    const clean = unprefixedPathname(unprefixed)
    return [
        { hrefLang: defaultLocale, href: clean },
        ...translatedLocales.map(locale => ({
            hrefLang: locale,
            href: `/${locale}${clean === '/' ? '' : clean}`,
        })),
        { hrefLang: 'x-default', href: clean },
    ]
}

/**
 * The same page in another locale, keeping its query string and fragment.
 *
 * `/fr/docs/installation` read in Spanish is `/es/docs/installation`, and read
 * in English is `/docs/installation`: the prefix moves, the page does not.
 * The landing root moves the same way (`/` is `/fr`), and so do the localized
 * public pages (`/blog`, `/features`, `/alternatives`, `/legal`, `/privacy`
 * and their subpaths, listed in `LOCALIZED_PUBLIC_ROOTS`).
 */
export function localizePath(url: string, locale: DocsLanguage): string {
    if (!url.startsWith('/') || url.startsWith('//')) return url

    const end = url.search(/[?#]/)
    const pathname = end === -1 ? url : url.slice(0, end)
    const suffix = end === -1 ? '' : url.slice(end)
    const [first] = pathname.split('/').filter(Boolean)
    const unprefixed = parseLocale(first) ? pathname.slice(first!.length + 1) || '/' : pathname

    const localizable = isLocalizablePathname(pathname)
    if (!localizable) return unprefixed + suffix

    if (locale === defaultLocale) return unprefixed + suffix
    return `/${locale}${unprefixed === '/' ? '' : unprefixed}${suffix}`
}

/**
 * The navigation a reader performs when they pick another language: the same
 * page in that language, with the reading position kept.
 *
 * A language switch replaces the page in place, so the reader expects to keep
 * looking at what they were reading. The router resets the scroll to the top of
 * every committed navigation by default, which is what a fresh push to a page
 * already visited must keep doing, so the reset is opted out of here and
 * nowhere else. The path, query and fragment travel with the navigation, so an
 * anchored page keeps its anchor.
 */
export function languageSwitchNavigation(
    href: string,
    locale: DocsLanguage
): { readonly href: string; readonly resetScroll: false } {
    return { href: localizePath(href, locale), resetScroll: false }
}

/** The `hreflang` alternates of the landing page, one entry per language plus the default. */
export function landingAlternates(): { hrefLang: string; href: string }[] {
    return [
        { hrefLang: defaultLocale, href: '/' },
        ...translatedLocales.map(locale => ({ hrefLang: locale, href: `/${locale}` })),
        { hrefLang: 'x-default', href: '/' },
    ]
}

/**
 * The locale a reader picked by hand, kept for a year. It records an explicit
 * choice rather than a guess, so a later visit can honour it without asking
 * again.
 */
export const LOCALE_COOKIE = 'postdot-locale'

export function rememberLocale(locale: DocsLanguage) {
    if (typeof document === 'undefined') return
    document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${365 * 24 * 60 * 60}; SameSite=Lax`
}

/**
 * Slugs that have a real French file (the empty slug is the French root).
 * Keep in sync with the `*.fr.mdx` files under `content/docs`; `check:i18n`
 * fails when the two drift apart.
 */
export const FR_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Spanish file (the empty slug is the Spanish root).
 * Keep in sync with the `*.es.mdx` files under `content/docs`.
 */
export const ES_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real German file (the empty slug is the German root).
 * Keep in sync with the `*.de.mdx` files under `content/docs`.
 */
export const DE_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Italian file (the empty slug is the Italian root).
 * Keep in sync with the `*.it.mdx` files under `content/docs`.
 */
export const IT_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Dutch file (the empty slug is the Dutch root).
 * Keep in sync with the `*.nl.mdx` files under `content/docs`.
 */
export const NL_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Polish file (the empty slug is the Polish root).
 * Keep in sync with the `*.pl.mdx` files under `content/docs`.
 */
export const PL_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Portuguese file (the empty slug is the Portuguese root).
 * Keep in sync with the `*.pt.mdx` files under `content/docs`.
 */
export const PT_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Japanese file (the empty slug is the Japanese root).
 * Keep in sync with the `*.ja.mdx` files under `content/docs`.
 */
export const JA_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Chinese file (the empty slug is the Chinese root).
 * Keep in sync with the `*.zh.mdx` files under `content/docs`.
 */
export const ZH_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Korean file (the empty slug is the Korean root).
 * Keep in sync with the `*.ko.mdx` files under `content/docs`.
 */
export const KO_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Indonesian file (the empty slug is the Indonesian root).
 * Keep in sync with the `*.id.mdx` files under `content/docs`.
 */
export const ID_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Russian file (the empty slug is the Russian root).
 * Keep in sync with the `*.ru.mdx` files under `content/docs`.
 */
export const RU_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Turkish file (the empty slug is the Turkish root).
 * Keep in sync with the `*.tr.mdx` files under `content/docs`.
 */
export const TR_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Vietnamese file (the empty slug is the Vietnamese root).
 * Keep in sync with the `*.vi.mdx` files under `content/docs`.
 */
export const VI_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Thai file (the empty slug is the Thai root).
 * Keep in sync with the `*.th.mdx` files under `content/docs`.
 */
export const TH_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Hindi file (the empty slug is the Hindi root).
 * Keep in sync with the `*.hi.mdx` files under `content/docs`.
 */
export const HI_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real European Portuguese file (the empty slug is the
 * `pt-pt` root). Keep in sync with the `*.pt-pt.mdx` files under
 * `content/docs`.
 */
export const PT_PT_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Arabic file (the empty slug is the Arabic root).
 * Keep in sync with the `*.ar.mdx` files under `content/docs`.
 */
export const AR_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Persian file (the empty slug is the Persian root).
 * Keep in sync with the `*.fa.mdx` files under `content/docs`.
 */
export const FA_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Urdu file (the empty slug is the Urdu root).
 * Keep in sync with the `*.ur.mdx` files under `content/docs`.
 */
export const UR_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'links-page',
    'mobile-app',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/** The declared translations of every prefixed locale, checked against disk by `check:i18n`. */
export const TRANSLATED_DOC_SLUGS_BY_LOCALE: Record<string, readonly string[]> = {
    fr: FR_TRANSLATED_DOC_SLUGS,
    es: ES_TRANSLATED_DOC_SLUGS,
    de: DE_TRANSLATED_DOC_SLUGS,
    it: IT_TRANSLATED_DOC_SLUGS,
    pt: PT_TRANSLATED_DOC_SLUGS,
    nl: NL_TRANSLATED_DOC_SLUGS,
    pl: PL_TRANSLATED_DOC_SLUGS,
    ja: JA_TRANSLATED_DOC_SLUGS,
    zh: ZH_TRANSLATED_DOC_SLUGS,
    ko: KO_TRANSLATED_DOC_SLUGS,
    id: ID_TRANSLATED_DOC_SLUGS,
    ru: RU_TRANSLATED_DOC_SLUGS,
    tr: TR_TRANSLATED_DOC_SLUGS,
    vi: VI_TRANSLATED_DOC_SLUGS,
    th: TH_TRANSLATED_DOC_SLUGS,
    hi: HI_TRANSLATED_DOC_SLUGS,
    'pt-pt': PT_PT_TRANSLATED_DOC_SLUGS,
    ar: AR_TRANSLATED_DOC_SLUGS,
    fa: FA_TRANSLATED_DOC_SLUGS,
    ur: UR_TRANSLATED_DOC_SLUGS,
}

const BCP47_BY_LOCALE: Record<string, string> = {
    fr: 'fr-FR',
    es: 'es-ES',
    de: 'de-DE',
    it: 'it-IT',
    pt: 'pt-BR',
    nl: 'nl-NL',
    pl: 'pl-PL',
    ja: 'ja-JP',
    zh: 'zh-CN',
    ko: 'ko-KR',
    id: 'id-ID',
    ru: 'ru-RU',
    tr: 'tr-TR',
    vi: 'vi-VN',
    th: 'th-TH',
    hi: 'hi-IN',
    // European Portuguese is the one hyphenated tag: `pt-PT` keeps it apart
    // from the Brazilian `pt-BR` the `pt` locale names.
    'pt-pt': 'pt-PT',
    ar: 'ar',
    fa: 'fa-IR',
    ur: 'ur-PK',
}

/**
 * `fr-FR`/`es-ES`/`de-DE`/`it-IT`/`pt-BR`/`pt-PT`/`nl-NL`/`pl-PL`/`ja-JP`/
 * `zh-CN`/`ko-KR`/`id-ID`/`ru-RU`/`tr-TR`/`vi-VN`/`th-TH`/`hi-IN`/`ar`/`fa-IR`/
 * `ur-PK` only where the page itself is translated; fallback pages stay `en-US`.
 */
export function inLanguageForPathname(pathname: string) {
    // A bare locale is the localized landing page, translated in every language.
    const bare = parseLocale(pathname.split('/').filter(Boolean)[0])
    if (bare && bare !== defaultLocale && pathname === `/${bare}`) {
        return BCP47_BY_LOCALE[bare] ?? 'en-US'
    }
    // Localized public pages (blog, features, alternatives, legal, privacy)
    // are translated in every prefixed locale.
    if (bare && bare !== defaultLocale) {
        const unprefixed = unprefixedPathname(pathname)
        if (
            ['/blog', '/features', '/alternatives', '/legal', '/privacy'].some(
                root => unprefixed === root || unprefixed.startsWith(`${root}/`)
            )
        ) {
            return BCP47_BY_LOCALE[bare] ?? 'en-US'
        }
    }
    for (const [locale, slugs] of Object.entries(TRANSLATED_DOC_SLUGS_BY_LOCALE)) {
        const prefix = `/${locale}/docs`
        if (!pathname.startsWith(prefix)) continue
        const slug = pathname.slice(prefix.length).replace(/^\//, '')
        return slugs.includes(slug) ? (BCP47_BY_LOCALE[locale] ?? 'en-US') : 'en-US'
    }
    return 'en-US'
}
