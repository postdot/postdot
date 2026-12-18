import { createFileRoute } from '@tanstack/react-router'

import { EditorialIndex } from '@/components/editorial-page'
import { editorialImage, featureSource } from '@/lib/editorial'
import { localizedAlternates } from '@/lib/i18n'
import { preloadLocale } from '@/lib/locale-data'
import { preloadPublicCopy } from '@/lib/public-copy'
import { seo } from '@/lib/social-metadata'

export const Route = createFileRoute('/features/')({
    loader: async () => {
        const pub = await preloadPublicCopy('en')
        await preloadLocale('en')
        return {
            title: pub.editorial.sections.features.title,
            description: pub.editorial.sections.features.description,
        }
    },
    head: ({ loaderData }) =>
        seo({
            title: loaderData?.title ?? 'Publishing with Postdot',
            description: loaderData?.description ?? '',
            image: editorialImage('/features'),
            path: '/features',
            locale: 'en',
            alternates: localizedAlternates('/features'),
        }),
    component: () => (
        <EditorialIndex section="features" pages={featureSource.getPages('en')} locale="en" />
    ),
})
