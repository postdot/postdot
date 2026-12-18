import { createFileRoute } from '@tanstack/react-router'

import { AlternativesIndex } from '@/components/alternatives-index'
import { preloadAlternatives } from '@/lib/alternatives-copy'
import { localizedAlternates } from '@/lib/i18n'
import { preloadLocale } from '@/lib/locale-data'
import { preloadPublicCopy } from '@/lib/public-copy'
import { seo } from '@/lib/social-metadata'

export const Route = createFileRoute('/alternatives/')({
    loader: async () => {
        const pub = await preloadPublicCopy('en')
        await preloadLocale('en')
        await preloadAlternatives('en')
        return {
            title: pub.editorial.sections.alternatives.indexTitle,
            description: pub.editorial.sections.alternatives.indexDescription,
        }
    },
    head: ({ loaderData }) =>
        seo({
            title: loaderData?.title ?? 'Social media publishing alternatives',
            description: loaderData?.description ?? '',
            image: '/og/alternatives/image.png',
            path: '/alternatives',
            locale: 'en',
            alternates: localizedAlternates('/alternatives'),
        }),
    component: () => <AlternativesIndex locale="en" />,
})
