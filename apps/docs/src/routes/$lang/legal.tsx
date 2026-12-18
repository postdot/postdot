import { createFileRoute } from '@tanstack/react-router'

import { LegalContent } from '@/components/legal-content'
import { localizedAlternates } from '@/lib/i18n'
import { localeBeforeLoad } from '@/lib/lang-route'
import { preloadLocale } from '@/lib/locale-data'
import { withMaterial } from '@/lib/material'
import { preloadPublicCopy } from '@/lib/public-copy'
import { seo } from '@/lib/social-metadata'

export const Route = createFileRoute('/$lang/legal')({
    beforeLoad: localeBeforeLoad,
    loader: async ({ context }) => {
        const pub = await preloadPublicCopy(context.locale)
        await preloadLocale(context.locale)
        return {
            locale: context.locale,
            title: pub.legal.title,
            description: pub.legal.description,
        }
    },
    head: ({ loaderData }) =>
        withMaterial(
            seo({
                title: loaderData?.title ?? '',
                description: loaderData?.description ?? '',
                image: '/og/home.png',
                path: `/${loaderData?.locale ?? 'en'}/legal`,
                locale: loaderData?.locale ?? 'en',
                alternates: localizedAlternates('/legal'),
            })
        ),
    component: Page,
})

function Page() {
    const { locale } = Route.useLoaderData()
    return <LegalContent locale={locale} />
}
