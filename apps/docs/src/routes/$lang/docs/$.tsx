import { createFileRoute } from '@tanstack/react-router'

import { DocsPageView } from '@/components/docs-page'
import { source } from '@/lib/source'

/** Any page of a prefixed locale, `/fr/docs/installation`. */
export const Route = createFileRoute('/$lang/docs/$')({
    loader: async ({ context, params }) =>
        (await import('@/lib/docs-route')).loadDocsPage(
            params._splat?.split('/').filter(Boolean) ?? [],
            context.locale
        ),
    head: ({ loaderData }) => loaderData?.head ?? {},
    component: LocalizedDocsPage,
})

function LocalizedDocsPage() {
    const { slugs, lang, preloaded } = Route.useLoaderData()
    const page = source.getPage(slugs, { language: lang })
    return page ? <DocsPageView page={page} preloaded={preloaded} /> : null
}
