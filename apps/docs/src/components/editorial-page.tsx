import defaultMdxComponents from 'fumadocs-ui/mdx'
import { type ComponentProps, type ReactNode, use } from 'react'

import { useAlternatives } from '@/lib/alternatives-copy'
import { type EditorialPage, type EditorialSection } from '@/lib/editorial'
import { type DocsLanguage, localizePath } from '@/lib/i18n'
import { usePublicCopy } from '@/lib/public-copy'

import { ComparisonMatrix, ComparisonOverview, ComparisonTry } from './comparison'
import { ThemedProductImage } from './product-image'
import { ProductPage, productComponents } from './product-page'
import { PublicFooter } from './public-footer'
import { PublicHeader } from './public-header'
import { Link } from './site-link'

import './public-home.css'
import './editorial-page.css'

function mdxComponents(tableLabel: string, locale: DocsLanguage) {
    return {
        ...defaultMdxComponents,
        a: ({ href = '', ...props }: ComponentProps<'a'>) => {
            // Downloads and static Markdown must bypass the application router.
            return /\.(?:md|csv|sh|py|zip|yaml)(?:$|[?#])/.test(href) ||
                href.startsWith('/research/') ? (
                <a href={href} {...props} />
            ) : (
                // Internal links in MDX are written unprefixed; keep the reader
                // in their language instead of dropping them back to English.
                <Link href={localizePath(href, locale)} {...props} />
            )
        },
        table: (props: ComponentProps<'table'>) => (
            <div className="editorial-table" role="region" aria-label={tableLabel} tabIndex={0}>
                <table {...props} />
            </div>
        ),
        img: (props: ComponentProps<'img'>) => <img loading="lazy" {...props} />,
    }
}

export function EditorialShell({ children }: { children: ReactNode }) {
    return (
        <div className="public-home editorial-site">
            <PublicHeader />
            <main id="main-content" tabIndex={-1}>
                {children}
            </main>
            <PublicFooter />
        </div>
    )
}

export function EditorialIndex({
    section,
    pages,
    locale = 'en',
}: {
    section: EditorialSection
    pages: EditorialPage[]
    locale?: DocsLanguage
}) {
    const copy = usePublicCopy(locale).editorial
    const area = copy.sections[section]
    return (
        <EditorialShell>
            <div className="editorial-index">
                <h1>{area.title}</h1>
                <p className="editorial-intro">{area.description}</p>
                {section === 'blog' ? (
                    <a className="editorial-read" href="/blog/rss.xml">
                        {copy.rssFeed}
                    </a>
                ) : null}
                <div className="editorial-list">
                    {picturedFirst(pages).map(page => (
                        <article
                            key={page.url}
                            data-pictured={pictureOf(page) === undefined ? undefined : true}>
                            <Picture page={page} />
                            {section === 'blog' && page.data.date ? (
                                <time dateTime={page.data.date}>
                                    {formatDate(page.data.date, locale)}
                                </time>
                            ) : null}
                            <h2>
                                <Link href={page.url}>{page.data.title}</Link>
                            </h2>
                            <p>{page.data.description}</p>
                            <Link className="editorial-read" href={page.url}>
                                {section === 'blog' ? copy.readArticle : copy.readMore}
                                <span className="sr-only">: {page.data.title}</span>
                            </Link>
                        </article>
                    ))}
                </div>
            </div>
        </EditorialShell>
    )
}

const pictureOf = (page: EditorialPage) => ('picture' in page.data ? page.data.picture : undefined)

const picturedFirst = (pages: EditorialPage[]) =>
    pages.toSorted(
        (one, other) =>
            Number(pictureOf(one) === undefined) - Number(pictureOf(other) === undefined)
    )

/** Beside a title that already says what it is, so it says nothing more. */
function Picture({ page }: { page: EditorialPage }) {
    const name = pictureOf(page)
    return name === undefined ? null : (
        <Link href={page.url} aria-hidden="true" tabIndex={-1} className="editorial-picture">
            <ThemedProductImage name={name} alt="" />
        </Link>
    )
}

function formatDate(value: string, locale: DocsLanguage) {
    return new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
    }).format(new Date(`${value}T00:00:00Z`))
}

export function EditorialArticle({
    page,
    section,
    locale = 'en',
}: {
    page: EditorialPage
    section: EditorialSection
    locale?: DocsLanguage
}) {
    const copy = usePublicCopy(locale).editorial
    const { toc } = use(page.data.load())
    const Content = page.data.body
    const area = copy.sections[section]
    const components = mdxComponents(copy.comparisonTableLabel, locale)
    const guide = 'guide' in page.data ? page.data.guide : undefined
    if (guide !== undefined)
        return (
            <ProductPage
                title={page.data.title}
                intro={page.data.description ?? ''}
                guide={guide}
                locale={locale}>
                <Content components={{ ...components, ...productComponents }} />
            </ProductPage>
        )
    return (
        <EditorialShell>
            <article className="editorial-article">
                <header className="editorial-heading">
                    <nav aria-label={copy.breadcrumb}>
                        <Link href={localizePath('/', locale)}>{copy.home}</Link>
                        <span aria-hidden="true">/</span>
                        <Link href={localizePath(`/${section}`, locale)}>{area.title}</Link>
                    </nav>
                    <h1>{page.data.title}</h1>
                    <p className="editorial-intro">{page.data.description}</p>
                    <div className="editorial-meta">
                        {page.data.author ? <span>{copy.byAuthor(page.data.author)}</span> : null}
                        {page.data.date ? (
                            <span>
                                {section === 'blog' ? '' : copy.reviewed}
                                <time dateTime={page.data.date}>
                                    {formatDate(page.data.date, locale)}
                                </time>
                            </span>
                        ) : null}
                        <a href={`${page.url}.md`}>{copy.readAsMarkdown}</a>
                    </div>
                </header>
                {section === 'alternatives' ? (
                    <EditorialComparison page={page} locale={locale} toc={toc} />
                ) : null}
                <div className="editorial-layout">
                    <div className="editorial-prose">
                        <Content components={components} />
                    </div>
                    <aside className="editorial-toc" aria-label={copy.onThisPageLabel}>
                        <p>{copy.onThisPage}</p>
                        <nav>
                            {toc
                                .filter(item => item.depth === 2)
                                .map(item => (
                                    <a key={item.url} href={item.url}>
                                        {item.title}
                                    </a>
                                ))}
                        </nav>
                        <Link
                            href={localizePath('/docs/installation', locale)}
                            className="home-action">
                            {copy.installPostdot}
                        </Link>
                    </aside>
                </div>
            </article>
        </EditorialShell>
    )
}

/**
 * Alternatives-only blocks of an article. Rendered only for the alternatives
 * section, so blog and features articles never suspend on the alternatives
 * chunk (which their loaders deliberately do not preload).
 */
function EditorialComparison({
    page,
    locale,
    toc,
}: {
    page: EditorialPage
    locale: DocsLanguage
    toc: { depth: number; url: string; title: ReactNode }[]
}) {
    const copy = usePublicCopy(locale).editorial
    const alternatives = useAlternatives(locale)
    const alternative = alternatives.items.find(item => item.slug === (page.slugs[0] ?? ''))
    if (!alternative) return null
    return (
        <>
            <nav className="comparison-jumps" aria-label={copy.jumpsLabel}>
                <a href="#workflow-fit">{copy.whichToolFits}</a>
                <a href="#capability-comparison">{copy.atAGlance}</a>
                {toc
                    .filter(item => item.depth === 2)
                    .map(item => (
                        <a key={item.url} href={item.url}>
                            {item.title}
                        </a>
                    ))}
            </nav>
            <ComparisonOverview item={alternative} locale={locale} />
            <ComparisonTry locale={locale} />
            <ComparisonMatrix item={alternative} locale={locale} />
        </>
    )
}
