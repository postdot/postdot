import { notFound, redirect } from '@tanstack/react-router'

import { defaultLocale, localizePath, parseLocale, type DocsLanguage } from './i18n'

/**
 * Shared `$lang` guard for the localized public pages: an unknown language
 * is a 404, and `/en/<route>` redirects 301 to the unprefixed English URL.
 * Returns the validated locale as route context.
 */
export function localeBeforeLoad({
    params,
    location,
}: {
    params: { lang: string }
    location: { href: string }
}): { locale: DocsLanguage } {
    const locale = parseLocale(params.lang)
    if (!locale) throw notFound()
    if (locale === defaultLocale) {
        throw redirect({ href: localizePath(location.href, defaultLocale), statusCode: 301 })
    }
    return { locale }
}
