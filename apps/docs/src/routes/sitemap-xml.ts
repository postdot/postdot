import { createFileRoute } from '@tanstack/react-router'

import { editorialSections } from '@/lib/editorial'
import { translatedLocales } from '@/lib/i18n'
import { isTranslation } from '@/lib/markdown'
import { siteUrl } from '@/lib/social-metadata'
import { source } from '@/lib/source'

/** Prerendered to `/sitemap.xml`. Localized fallbacks duplicate English pages, so only real translations join the sitemap. */
export const Route = createFileRoute('/sitemap-xml')({
    server: {
        handlers: {
            GET: () => {
                const paths = [
                    '/',
                    ...translatedLocales.map(locale => `/${locale}`),
                    '/legal',
                    '/privacy',
                    ...translatedLocales.flatMap(locale => [
                        `/${locale}/legal`,
                        `/${locale}/privacy`,
                        ...editorialSections.flatMap(section => [
                            `/${locale}/${section.key}`,
                            ...section.source.getPages(locale).map(page => page.url),
                        ]),
                    ]),
                    ...editorialSections.flatMap(section => [
                        `/${section.key}`,
                        ...section.source.getPages('en').map(page => page.url),
                    ]),
                    ...source
                        .getPages()
                        .filter(
                            page =>
                                page.locale === 'en' ||
                                page.locale === undefined ||
                                isTranslation(page, page.locale)
                        )
                        .map(page => page.url),
                ]
                const urls = paths.map(path => `<url><loc>${siteUrl}${path}</loc></url>`).join('')
                return new Response(
                    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`,
                    { headers: { 'Content-Type': 'application/xml; charset=utf-8' } }
                )
            },
        },
    },
})
