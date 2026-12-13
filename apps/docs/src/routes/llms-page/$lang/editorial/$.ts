import { createFileRoute } from '@tanstack/react-router'

import { editorialSections } from '@/lib/editorial'
import { defaultLocale, parseLocale } from '@/lib/i18n'
import { getEditorialText } from '@/lib/llms'
import { notFoundResponse } from '@/lib/llms-page-route'

/** Prerendered to `/<locale>/<section>/<slug>.md`. */
export const Route = createFileRoute('/llms-page/$lang/editorial/$')({
    server: {
        handlers: {
            GET: async ({ params, request }) => {
                const locale = parseLocale(params.lang)
                if (!locale) return notFoundResponse()
                if (locale === defaultLocale) {
                    const url = new URL(request.url)
                    const rest = url.pathname.replace(
                        '/llms-page/en/editorial',
                        '/llms-page/editorial'
                    )
                    return new Response(null, {
                        status: 301,
                        headers: { Location: `${rest}${url.search}` },
                    })
                }
                const [section, ...slugs] = params._splat?.split('/').filter(Boolean) ?? []
                const page = editorialSections
                    .find(item => item.key === section)
                    ?.source.getPage(slugs, { language: locale })
                if (!page) return notFoundResponse()
                return new Response(await getEditorialText(page), {
                    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
                })
            },
        },
    },
})
