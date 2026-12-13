import { createFileRoute, notFound, redirect } from '@tanstack/react-router'

import { defaultLocale, localizePath, parseLocale } from '@/lib/i18n'

/**
 * A bare locale prefix, `/fr`.
 *
 * There is no localized landing page: the documentation is the localized
 * tree, so the prefix is sent to its first page instead of answering 404.
 * English and anything that is not a locale keep their own routes.
 */
export const Route = createFileRoute('/$lang/')({
    beforeLoad: ({ params }) => {
        const locale = parseLocale(params.lang)
        if (!locale) throw notFound()

        throw redirect({
            href: locale === defaultLocale ? '/' : localizePath('/docs', locale),
            statusCode: 301,
        })
    },
})
