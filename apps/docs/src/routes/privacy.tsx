import { createFileRoute } from '@tanstack/react-router'

import { PrivacyContent } from '@/components/legal-content'
import { localizedAlternates } from '@/lib/i18n'
import { preloadLocale } from '@/lib/locale-data'
import { withMaterial } from '@/lib/material'
import { preloadPublicCopy } from '@/lib/public-copy'
import { seo } from '@/lib/social-metadata'

export const Route = createFileRoute('/privacy')({
    loader: async () => {
        const pub = await preloadPublicCopy('en')
        await preloadLocale('en')
        return { title: pub.privacy.title, description: pub.privacy.description }
    },
    head: ({ loaderData }) =>
        withMaterial(
            seo({
                title: loaderData?.title ?? 'Privacy policy',
                description: loaderData?.description ?? '',
                image: '/og/home.png',
                path: '/privacy',
                locale: 'en',
                alternates: localizedAlternates('/privacy'),
            })
        ),
    component: () => <PrivacyContent locale="en" />,
})
