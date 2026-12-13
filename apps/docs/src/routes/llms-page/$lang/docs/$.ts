import { createFileRoute, notFound } from '@tanstack/react-router'

import { parseLocale } from '@/lib/i18n'
import { respondWithPageMarkdown } from '@/lib/llms-page-route'

/** Prerendered to `/llms.mdx/<locale>/docs/<slug>/content.md`. */
export const Route = createFileRoute('/llms-page/$lang/docs/$')({
    server: {
        handlers: {
            GET: ({ params }) => {
                const locale = parseLocale(params.lang)
                if (!locale) throw notFound()
                const slugs = params._splat?.split('/').filter(Boolean) ?? []
                return respondWithPageMarkdown(slugs, locale)
            },
        },
    },
})
