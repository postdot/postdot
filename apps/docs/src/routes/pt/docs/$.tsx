import { createFileRoute } from '@tanstack/react-router'

import { DocsPageView } from '@/components/docs-page'
import { source } from '@/lib/source'

export const Route = createFileRoute('/pt/docs/$')({
    loader: async ({ params }) =>
        (await import('@/lib/docs-route')).loadDocsPage(
            params._splat?.split('/').filter(Boolean) ?? [],
            'pt'
        ),
    head: ({ loaderData }) => loaderData?.head ?? {},
    component: DocsSplatPt,
})

function DocsSplatPt() {
    const { slugs, lang, preloaded } = Route.useLoaderData()
    const page = source.getPage(slugs, { language: lang })
    return page ? <DocsPageView page={page} preloaded={preloaded} /> : null
}
