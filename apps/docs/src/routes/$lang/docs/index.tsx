import { createFileRoute } from '@tanstack/react-router'

import { DocsPageView } from '@/components/docs-page'
import { source } from '@/lib/source'

/** `/fr/docs`, `/es/docs`, … — the root page of every prefixed locale. */
export const Route = createFileRoute('/$lang/docs/')({
    loader: async ({ context }) =>
        (await import('@/lib/docs-route')).loadDocsPage([], context.locale),
    head: ({ loaderData }) => loaderData?.head ?? {},
    component: LocalizedDocsIndex,
})

function LocalizedDocsIndex() {
    const { slugs, lang, preloaded } = Route.useLoaderData()
    const page = source.getPage(slugs, { language: lang })
    return page ? <DocsPageView page={page} preloaded={preloaded} /> : null
}
