import { createFileRoute } from '@tanstack/react-router'

import { DocsPageView } from '@/components/docs-page'
import { source } from '@/lib/source'

export const Route = createFileRoute('/de/docs/')({
    loader: async () => (await import('@/lib/docs-route')).loadDocsPage([], 'de'),
    head: ({ loaderData }) => loaderData?.head ?? {},
    component: DocsIndexDe,
})

function DocsIndexDe() {
    const { slugs, lang, preloaded } = Route.useLoaderData()
    const page = source.getPage(slugs, { language: lang })
    return page ? <DocsPageView page={page} preloaded={preloaded} /> : null
}
