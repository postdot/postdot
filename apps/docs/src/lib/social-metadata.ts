import { type DocsLanguage, parseLocale, translatedLocales } from './i18n'
import { xHandle } from './project-links'

export const siteName = 'Postdot'
export const siteDescription =
    'Prepare, adapt and schedule social posts in your own workspace. Self-hosted publishing for people, agents and scripts.'

/** Absolute URL base for canonical and social links. */
export const siteUrl = (import.meta.env.VITE_SITE_URL ?? 'http://127.0.0.1:5174').replace(
    /\/+$/,
    ''
)

export function getOGImageUrl(slugs: string[], locale?: string) {
    // Every translated locale gets the card its own frontmatter produced.
    const translated = translatedLocales.includes(locale as DocsLanguage)
    const base = translated ? `/og/${locale}/docs` : '/og/docs'
    return `${base}/${[...slugs, 'image.png'].map(encodeURIComponent).join('/')}`
}

/**
 * `og:locale` tags: a language and a region joined with an underscore, so a
 * reader following the card lands on the right variant of the page.
 */
const OG_LOCALES: Record<string, string> = {
    fr: 'fr_FR',
    es: 'es_ES',
    de: 'de_DE',
    it: 'it_IT',
    pt: 'pt_BR',
    nl: 'nl_NL',
    pl: 'pl_PL',
    ja: 'ja_JP',
    zh: 'zh_CN',
    ko: 'ko_KR',
    id: 'id_ID',
    ru: 'ru_RU',
    tr: 'tr_TR',
    vi: 'vi_VN',
    th: 'th_TH',
    hi: 'hi_IN',
    'pt-pt': 'pt_PT',
    ar: 'ar_AR',
    fa: 'fa_IR',
    ur: 'ur_PK',
}

/** Head tags shared by every page: title, description, canonical and social cards. */
export function seo({
    title,
    description,
    image,
    path,
    type = 'website',
    canonicalPath,
    robots,
    locale,
    alternates,
}: {
    title: string
    description: string
    image: string
    path: string
    type?: 'website' | 'article'
    /** Canonical target when it differs from this page, e.g. an untranslated fallback points at English. */
    canonicalPath?: string
    robots?: string
    locale?: DocsLanguage
    alternates?: { hrefLang: string; href: string }[]
}) {
    const imageUrl = `${siteUrl}${image}`
    // The landing titles already carry the brand, at the root and at a bare locale.
    const isLanding =
        path === '/' || (path.startsWith('/') && parseLocale(path.slice(1)) !== undefined)
    const alt = isLanding ? title : `${title} | ${siteName}`
    return {
        links: [
            { rel: 'canonical', href: `${siteUrl}${canonicalPath ?? path}` },
            ...(alternates ?? []).map(alternate => ({
                rel: 'alternate',
                // `hrefLang` is the DOM property: `hreflang` makes React warn on every SSR render.
                hrefLang: alternate.hrefLang,
                href: `${siteUrl}${alternate.href}`,
            })),
        ],
        meta: [
            { title: isLanding ? title : `${title} | ${siteName}` },
            ...(description ? [{ name: 'description', content: description }] : []),
            ...(robots ? [{ name: 'robots', content: robots }] : []),
            { property: 'og:title', content: title },
            ...(description ? [{ property: 'og:description', content: description }] : []),
            { property: 'og:site_name', content: siteName },
            ...(locale
                ? [
                      {
                          property: 'og:locale',
                          content: OG_LOCALES[locale] ?? 'en_US',
                      },
                  ]
                : []),
            { property: 'og:type', content: type },
            { property: 'og:url', content: `${siteUrl}${path}` },
            { property: 'og:image', content: imageUrl },
            { property: 'og:image:width', content: '1200' },
            { property: 'og:image:height', content: '630' },
            { property: 'og:image:alt', content: alt },
            { name: 'twitter:card', content: 'summary_large_image' },
            ...(xHandle ? [{ name: 'twitter:site', content: xHandle }] : []),
            { name: 'twitter:title', content: title },
            ...(description ? [{ name: 'twitter:description', content: description }] : []),
            { name: 'twitter:image', content: imageUrl },
        ],
    }
}
