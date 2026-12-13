import { createFileRoute } from '@tanstack/react-router'

import { defaultLocale, parseLocale } from '@/lib/i18n'
import {
    notFoundResponse,
    redirectWithoutLocalePrefix,
    respondWithPageMarkdown,
} from '@/lib/llms-page-route'

/** Prerendered to `/llms.mdx/<locale>/docs/<slug>/content.md`. */
export const Route = createFileRoute('/llms-page/$lang/docs/$')({
    server: {
        handlers: {
            GET: ({ params, request }) => {
                const locale = parseLocale(params.lang)
                if (!locale) return notFoundResponse()
                if (locale === defaultLocale) return redirectWithoutLocalePrefix(request)
                const slugs = params._splat?.split('/').filter(Boolean) ?? []
                return respondWithPageMarkdown(slugs, locale)
            },
        },
    },
})
