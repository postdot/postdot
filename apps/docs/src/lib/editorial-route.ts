import { notFound } from '@tanstack/react-router'

import { preloadAlternatives } from './alternatives-copy'
import {
    editorialImage,
    editorialMarkdown,
    getEditorialSection,
    type EditorialSection,
} from './editorial'
import { localizedAlternates, localizePath, unprefixedPathname, type DocsLanguage } from './i18n'
import { preloadLocale } from './locale-data'
import { officialProfiles } from './project-links'
import { preloadPublicCopy } from './public-copy'
import { seo, siteUrl } from './social-metadata'

export async function loadEditorialPage(
    section: EditorialSection,
    slug: string,
    locale: DocsLanguage = 'en'
) {
    const [bundle, pub] = await Promise.all([preloadLocale(locale), preloadPublicCopy(locale)])
    if (section === 'alternatives') await preloadAlternatives(locale)
    void bundle
    const page = getEditorialSection(section).source.getPage(slug.split('/').filter(Boolean), {
        language: locale,
    })
    if (!page) throw notFound()
    await page.data.preload()
    const unprefixed = unprefixedPathname(page.url)
    const sectionCopy = pub.editorial.sections[section]
    const head = seo({
        title: page.data.title,
        description: page.data.description ?? '',
        image: editorialImage(unprefixed),
        path: page.url,
        type: section === 'blog' ? 'article' : 'website',
        locale,
        alternates: localizedAlternates(unprefixed),
    })
    const jsonLd = {
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': section === 'blog' ? 'BlogPosting' : 'WebPage',
                '@id': `${siteUrl}${page.url}#page`,
                url: `${siteUrl}${page.url}`,
                headline: page.data.title,
                description: page.data.description,
                inLanguage: locale,
                ...(section === 'blog' && page.data.date ? { datePublished: page.data.date } : {}),
                ...(page.data.author
                    ? {
                          author: {
                              '@type': 'Person',
                              name: page.data.author,
                              url: 'https://github.com/saoudi-h',
                          },
                      }
                    : {}),
                image: `${siteUrl}${editorialImage(unprefixed)}`,
                isPartOf: { '@id': `${siteUrl}/#website` },
                ...(section === 'blog' ? { mainEntityOfPage: `${siteUrl}${page.url}` } : {}),
                publisher: {
                    '@type': 'Organization',
                    name: 'Postdot',
                    url: siteUrl,
                    sameAs: officialProfiles,
                },
            },
            {
                '@type': 'BreadcrumbList',
                itemListElement: [
                    {
                        '@type': 'ListItem',
                        position: 1,
                        name: pub.editorial.home,
                        item: `${siteUrl}${localizePath('/', locale)}`,
                    },
                    {
                        '@type': 'ListItem',
                        position: 2,
                        name: sectionCopy.title,
                        item: `${siteUrl}${localizePath(`/${section}`, locale)}`,
                    },
                    {
                        '@type': 'ListItem',
                        position: 3,
                        name: page.data.title,
                        item: `${siteUrl}${page.url}`,
                    },
                ],
            },
        ],
    }
    return {
        slug,
        locale,
        head: {
            ...head,
            links: [
                ...head.links,
                { rel: 'alternate', type: 'text/markdown', href: editorialMarkdown(page.url) },
            ],
            scripts: [
                {
                    type: 'application/ld+json',
                    children: JSON.stringify(jsonLd).replace(/</g, '\\u003c'),
                },
            ],
        },
    }
}
