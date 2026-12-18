import { createFileRoute } from '@tanstack/react-router'

import { PublicHome } from '@/components/public-home'
import { landingAlternates } from '@/lib/i18n'
import { preloadLocale } from '@/lib/locale-data'
import { withMaterial } from '@/lib/material'
import { seo } from '@/lib/social-metadata'

export const Route = createFileRoute('/')({
    loader: async () => {
        const bundle = await preloadLocale('en')
        return { title: bundle.site.meta.title, description: bundle.site.meta.description }
    },
    head: ({ loaderData }) =>
        withMaterial(
            seo({
                title: loaderData?.title ?? '',
                description: loaderData?.description ?? '',
                image: '/og/home.png',
                path: '/',
                locale: 'en',
                alternates: landingAlternates(),
            })
        ),
    component: Home,
})

function Home() {
    return <PublicHome locale="en" />
}
