import { createFileRoute } from '@tanstack/react-router'

import { DocsPageView } from '@/components/docs-page'
import { source } from '@/lib/source'

export const Route = createFileRoute('/es/docs/')({
    loader: async () => (await import('@/lib/docs-route')).loadDocsPage([], 'es'),
    head: ({ loaderData }) => loaderData?.head ?? {},
    component: DocsIndexEs,
})

function DocsIndexEs() {
    const { slugs, lang, preloaded } = Route.useLoaderData()
    const page = source.getPage(slugs, { language: lang })
    return page ? <DocsPageView page={page} preloaded={preloaded} /> : null
}
