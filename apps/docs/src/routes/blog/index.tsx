import { createFileRoute } from '@tanstack/react-router'

import { EditorialIndex } from '@/components/editorial-page'
import { editorialImage, sortedArticles } from '@/lib/editorial'
import { localizedAlternates } from '@/lib/i18n'
import { preloadLocale } from '@/lib/locale-data'
import { preloadPublicCopy } from '@/lib/public-copy'
import { seo } from '@/lib/social-metadata'

export const Route = createFileRoute('/blog/')({
    loader: async () => {
        const pub = await preloadPublicCopy('en')
        await preloadLocale('en')
        return {
            title: pub.editorial.sections.blog.title,
            description: pub.editorial.sections.blog.description,
        }
    },
    head: ({ loaderData }) => {
        const head = seo({
            title: loaderData?.title ?? 'Blog',
            description: loaderData?.description ?? '',
            image: editorialImage('/blog'),
            path: '/blog',
            locale: 'en',
            alternates: localizedAlternates('/blog'),
        })
        return {
            ...head,
            links: [
                ...head.links,
                {
                    rel: 'alternate',
                    type: 'application/rss+xml',
                    title: 'Postdot blog',
                    href: '/blog/rss.xml',
                },
            ],
        }
    },
    component: () => <EditorialIndex section="blog" pages={sortedArticles('en')} locale="en" />,
})
