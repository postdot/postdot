import { createFileRoute } from '@tanstack/react-router'

import { DocsPageView } from '@/components/docs-page'
import { source } from '@/lib/source'

export const Route = createFileRoute('/pl/docs/')({
    loader: async () => (await import('@/lib/docs-route')).loadDocsPage([], 'pl'),
    head: ({ loaderData }) => loaderData?.head ?? {},
    component: DocsIndexPl,
})

function DocsIndexPl() {
    const { slugs, lang, preloaded } = Route.useLoaderData()
    const page = source.getPage(slugs, { language: lang })
    return page ? <DocsPageView page={page} preloaded={preloaded} /> : null
}
