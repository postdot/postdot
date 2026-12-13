import { createFileRoute } from '@tanstack/react-router'

import { EditorialArticle } from '@/components/editorial-page'
import { featureSource } from '@/lib/editorial'
import { localeBeforeLoad } from '@/lib/lang-route'

export const Route = createFileRoute('/$lang/features/$slug')({
    beforeLoad: ({ params, location }) => localeBeforeLoad({ params, location }),
    loader: async ({ params, context }) =>
        (await import('@/lib/editorial-route')).loadEditorialPage(
            'features',
            params.slug,
            context.locale
        ),
    head: ({ loaderData }) => loaderData?.head ?? {},
    component: Page,
})

function Page() {
    const { slug, locale } = Route.useLoaderData()
    const page = featureSource.getPage([slug], { language: locale })
    return page ? <EditorialArticle page={page} section="features" locale={locale} /> : null
}
