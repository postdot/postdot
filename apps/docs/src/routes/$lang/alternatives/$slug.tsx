import { createFileRoute } from '@tanstack/react-router'

import { EditorialArticle } from '@/components/editorial-page'
import { comparisonSource } from '@/lib/editorial'
import { localeBeforeLoad } from '@/lib/lang-route'

export const Route = createFileRoute('/$lang/alternatives/$slug')({
    beforeLoad: ({ params, location }) => localeBeforeLoad({ params, location }),
    loader: async ({ params, context }) =>
        (await import('@/lib/editorial-route')).loadEditorialPage(
            'alternatives',
            params.slug,
            context.locale
        ),
    head: ({ loaderData }) => loaderData?.head ?? {},
    component: Page,
})

function Page() {
    const { slug, locale } = Route.useLoaderData()
    const page = comparisonSource.getPage([slug], { language: locale })
    return page ? <EditorialArticle page={page} section="alternatives" locale={locale} /> : null
}
