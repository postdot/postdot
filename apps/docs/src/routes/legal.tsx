import { createFileRoute } from '@tanstack/react-router'

import { LegalContent } from '@/components/legal-content'
import { localizedAlternates } from '@/lib/i18n'
import { preloadLocale } from '@/lib/locale-data'
import { withMaterial } from '@/lib/material'
import { preloadPublicCopy } from '@/lib/public-copy'
import { seo } from '@/lib/social-metadata'

export const Route = createFileRoute('/legal')({
    loader: async () => {
        const pub = await preloadPublicCopy('en')
        await preloadLocale('en')
        return { title: pub.legal.title, description: pub.legal.description }
    },
    head: ({ loaderData }) =>
        withMaterial(
            seo({
                title: loaderData?.title ?? 'Legal notice',
                description: loaderData?.description ?? '',
                image: '/og/home.png',
                path: '/legal',
                locale: 'en',
                alternates: localizedAlternates('/legal'),
            })
        ),
    component: () => <LegalContent locale="en" />,
})
