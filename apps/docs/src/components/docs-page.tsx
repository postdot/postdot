import type { OpenAPIPageProps_Preloaded } from 'fumadocs-openapi/ui'
import { Step, Steps } from 'fumadocs-ui/components/steps'
import { Tab, Tabs } from 'fumadocs-ui/components/tabs'
import { DocsPage, type FooterProps, PageFooter } from 'fumadocs-ui/layouts/notebook/page'
import defaultMdxComponents from 'fumadocs-ui/mdx'
import { DocsBody, DocsDescription, DocsTitle } from 'fumadocs-ui/page'
import { type ComponentProps, use, useMemo } from 'react'

import { getPageMarkdownAbsoluteUrl, getPageMarkdownUrl, translatedLocaleOf } from '@/lib/markdown'
import type { source } from '@/lib/source'

import { OpenAPIPage } from './api-page'
import { DocsFeedback } from './docs-feedback'
import { DocsFooter } from './docs-footer'
import { DocsPageActions } from './docs-page-actions'
import { PhoneScreens, ThemedProductImage } from './product-image'

type Page = NonNullable<ReturnType<typeof source.getPage>>
type Preloaded = OpenAPIPageProps_Preloaded['preloaded']

/** Renders one documentation page; its body chunk is preloaded by the route loader. */
export function DocsPageView({ page, preloaded }: { page: Page; preloaded?: Preloaded }) {
    const { toc } = use(page.data.load())
    const Content = page.data.body
    const markdownUrl = getPageMarkdownUrl(page)
    const components = useMemo(
        () => ({
            ...defaultMdxComponents,
            Step,
            Steps,
            Tab,
            Tabs,
            PhoneScreens,
            ThemedProductImage,
            OpenAPIPage: (props: ComponentProps<typeof OpenAPIPage>) => (
                <OpenAPIPage {...(preloaded ? { preloaded } : {})} {...props} />
            ),
        }),
        [preloaded]
    )
    // A localized URL serving untranslated English text keeps the localized
    // chrome, but the article itself must announce English to assistive technology.
    const fallback = page.locale !== undefined && page.locale !== 'en' && !translatedLocaleOf(page)
    const article = (
        <>
            <DocsTitle>{page.data.title}</DocsTitle>
            <DocsDescription>{page.data.description}</DocsDescription>
            <DocsPageActions
                markdownUrl={markdownUrl}
                absoluteMarkdownUrl={getPageMarkdownAbsoluteUrl(page)}
            />
            <DocsBody>
                <Content components={components} />
            </DocsBody>
        </>
    )
    return (
        <DocsPage toc={toc} full={page.data.full === true} slots={{ footer: PageEnd }}>
            {fallback ? <div lang="en">{article}</div> : article}
            <DocsFeedback />
        </DocsPage>
    )
}

/** Previous and next pages, then the project footer, at the end of every page. */
function PageEnd(props: FooterProps) {
    return (
        <>
            <PageFooter {...props} />
            <DocsFooter />
        </>
    )
}
