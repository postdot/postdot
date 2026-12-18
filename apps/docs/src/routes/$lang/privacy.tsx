import { createFileRoute } from '@tanstack/react-router'

import { PrivacyContent } from '@/components/legal-content'
import { localizedAlternates } from '@/lib/i18n'
import { localeBeforeLoad } from '@/lib/lang-route'
import { preloadLocale } from '@/lib/locale-data'
import { withMaterial } from '@/lib/material'
import { preloadPublicCopy } from '@/lib/public-copy'
import { seo } from '@/lib/social-metadata'

export const Route = createFileRoute('/$lang/privacy')({
    beforeLoad: localeBeforeLoad,
    loader: async ({ context }) => {
        const pub = await preloadPublicCopy(context.locale)
        await preloadLocale(context.locale)
        return {
            locale: context.locale,
            title: pub.privacy.title,
            description: pub.privacy.description,
        }
    },
    head: ({ loaderData }) =>
        withMaterial(
            seo({
                title: loaderData?.title ?? '',
                description: loaderData?.description ?? '',
                image: '/og/home.png',
                path: `/${loaderData?.locale ?? 'en'}/privacy`,
                locale: loaderData?.locale ?? 'en',
                alternates: localizedAlternates('/privacy'),
            })
        ),
    component: Page,
})

function Page() {
    const { locale } = Route.useLoaderData()
    return <PrivacyContent locale={locale} />
}
