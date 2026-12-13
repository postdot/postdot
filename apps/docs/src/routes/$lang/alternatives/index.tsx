import { createFileRoute } from '@tanstack/react-router'

import { AlternativesIndex } from '@/components/alternatives-index'
import { preloadAlternatives } from '@/lib/alternatives-copy'
import { localizedAlternates } from '@/lib/i18n'
import { localeBeforeLoad } from '@/lib/lang-route'
import { preloadLocale } from '@/lib/locale-data'
import { preloadPublicCopy } from '@/lib/public-copy'
import { seo } from '@/lib/social-metadata'

export const Route = createFileRoute('/$lang/alternatives/')({
    beforeLoad: localeBeforeLoad,
    loader: async ({ context }) => {
        const pub = await preloadPublicCopy(context.locale)
        await preloadLocale(context.locale)
        await preloadAlternatives(context.locale)
        return {
            locale: context.locale,
            title: pub.editorial.sections.alternatives.indexTitle,
            description: pub.editorial.sections.alternatives.indexDescription,
        }
    },
    head: ({ loaderData }) =>
        seo({
            title: loaderData?.title ?? '',
            description: loaderData?.description ?? '',
            image: '/og/alternatives/image.png',
            path: `/${loaderData?.locale ?? 'en'}/alternatives`,
            locale: loaderData?.locale ?? 'en',
            alternates: localizedAlternates('/alternatives'),
        }),
    component: Page,
})

function Page() {
    const { locale } = Route.useLoaderData()
    return <AlternativesIndex locale={locale} />
}
