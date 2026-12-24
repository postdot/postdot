import { loader } from 'fumadocs-core/source'
import { pageSchema } from 'fumadocs-core/source/schema'
import { defineCollections } from 'fumadocs-mdx/macro'

import { i18n, type DocsLanguage } from './i18n'

const editorialSchema = pageSchema.extend({
    date: pageSchema.shape.title
        .unwrap()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    author: pageSchema.shape.title.optional(),
})

/** A page with a guide shows the product: its words come with pictures (`product-page.tsx`). */
const featureSchema = editorialSchema.extend({
    guide: pageSchema.shape.title.optional(),
    /** The capture that stands for the page in the list. */
    picture: pageSchema.shape.title.optional(),
})

const blog = defineCollections({
    type: 'doc',
    dir: './content/blog',
    schema: editorialSchema,
    async: true,
    postprocess: { includeProcessedMarkdown: true },
})
const comparisons = defineCollections({
    type: 'doc',
    dir: './content/alternatives',
    schema: editorialSchema,
    async: true,
    postprocess: { includeProcessedMarkdown: true },
})
const features = defineCollections({
    type: 'doc',
    dir: './content/features',
    schema: featureSchema,
    async: true,
    postprocess: { includeProcessedMarkdown: true },
})

/**
 * Editorial collections carry the shared `i18n` config (`parser: 'dot'`,
 * `fallbackLanguage: 'en'`, `hideLocale: 'default-locale'`) with
 * `async: true` above, so `page.fr.mdx` is the French chunk of `page.mdx`
 * and every translated body loads as its own lazy chunk. English keeps the
 * unprefixed URLs; other locales live under `/<lang>/…` via `page.url`.
 */
export const blogSource = loader({
    baseUrl: '/blog',
    i18n,
    source: blog.toFumadocsSource(),
})
export const comparisonSource = loader({
    baseUrl: '/alternatives',
    i18n,
    source: comparisons.toFumadocsSource(),
})
export const featureSource = loader({
    baseUrl: '/features',
    i18n,
    source: features.toFumadocsSource(),
})

export const editorialSections = [
    {
        key: 'blog',
        title: 'Blog',
        description: 'Measurements, publishing workflows and the choices behind Postdot.',
        source: blogSource,
    },
    {
        key: 'alternatives',
        title: 'Alternatives',
        description:
            'Compare social media publishing tools by their workflows, teams, integrations and ownership.',
        source: comparisonSource,
    },
    {
        key: 'features',
        title: 'Publishing with Postdot',
        description: 'One workspace for your publishing, from manual channels to agent workflows.',
        source: featureSource,
    },
] as const

export type EditorialSection = (typeof editorialSections)[number]['key']
export type EditorialPage =
    | (typeof blogSource)['$inferPage']
    | (typeof comparisonSource)['$inferPage']
    | (typeof featureSource)['$inferPage']

export function getEditorialSection(section: EditorialSection) {
    return editorialSections.find(item => item.key === section)!
}

export function editorialImage(path: string) {
    return `/og${path}/image.png`
}

export function editorialMarkdown(path: string) {
    return `${path}.md`
}

export function sortedArticles(locale: DocsLanguage = 'en') {
    return blogSource
        .getPages(locale)
        .toSorted((a, b) => (b.data.date ?? '').localeCompare(a.data.date ?? ''))
}

/** The editorial source of a section, in the language of the reader. */
export function editorialPages(section: EditorialSection, locale: DocsLanguage = 'en') {
    return getEditorialSection(section).source.getPages(locale)
}
