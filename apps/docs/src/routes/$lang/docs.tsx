import { createFileRoute, notFound, redirect } from '@tanstack/react-router'

import { DocsRoot } from '@/components/docs-root'
import { defaultLocale, parseLocale } from '@/lib/i18n'

/**
 * The documentation tree of every prefixed locale, `/fr/docs/…`.
 *
 * One route renders all seven languages: the segment is validated against
 * `i18n.languages` before any page resolves, so an unknown language is a 404
 * rather than a page tree that does not exist, and English is redirected to
 * its unprefixed URL instead of publishing a second address for the same page.
 */
export const Route = createFileRoute('/$lang/docs')({
    beforeLoad: ({ params, location }) => {
        const locale = parseLocale(params.lang)
        if (!locale) throw notFound()

        if (locale === defaultLocale) {
            const unprefixed = location.href.replace(/^\/en(?=\/|$|\?|#)/, '')
            throw redirect({ href: unprefixed || '/', statusCode: 301 })
        }

        return { locale }
    },
    component: LocalizedDocsRoot,
})

function LocalizedDocsRoot() {
    const { locale } = Route.useRouteContext()
    return <DocsRoot lang={locale} />
}
