import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Every MDX file of the docs collection, as URL slugs relative to `/docs`.
 * Parenthesized folders only group files, and `index` names its folder:
 * `(guides)/(studio)/providers/index.mdx` serves `/docs/providers`, and
 * `(guides)/index.mdx` serves `/docs` (the empty slug).
 */
export function collectDocsSlugs(
    dir: string = path.join(appRoot, 'content', 'docs'),
    prefix: string[] = []
): string[] {
    const slugs: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            const grouped = /^\(.+\)$/.test(entry.name)
            slugs.push(
                ...collectDocsSlugs(
                    path.join(dir, entry.name),
                    grouped ? prefix : [...prefix, entry.name]
                )
            )
        } else if (entry.name.endsWith('.mdx')) {
            const name = entry.name.slice(0, -'.mdx'.length)
            // `page.<locale>.mdx` is a localized file of `page.mdx`, not a slug of its own.
            // A locale tag is two letters, plus an optional two-letter region: `pt-pt` is
            // the hyphenated one, and it must not become a page of its own.
            if (/\.[a-z]{2}(-[a-z]{2})?$/.test(name)) continue
            slugs.push([...prefix, ...(name === 'index' ? [] : [name])].join('/'))
        }
    }
    return slugs.sort()
}

/** Where the markdown of a page is served, matching `getPageMarkdownUrl`. */
export function markdownOutputPath(slug: string, locale = 'en') {
    const segments = slug ? slug.split('/').map(encodeURIComponent) : []
    const base = locale === 'en' ? '/llms.mdx/docs' : `/llms.mdx/${locale}/docs`
    return `${base}/${[...segments, 'content.md'].join('/')}`
}

/** A localized page: the slug it serves and the file that holds it. */
export interface LocalizedDocFile {
    slug: string
    file: string
}

/** Localized files of a locale (`page.<locale>.mdx` serves the slug of `page.mdx`). */
export function collectLocalizedDocsFiles(
    locale: string,
    dir: string = path.join(appRoot, 'content', 'docs'),
    prefix: string[] = []
): LocalizedDocFile[] {
    const pages: LocalizedDocFile[] = []
    const suffix = `.${locale}.mdx`
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            const grouped = /^\((.+)\)$/.test(entry.name)
            pages.push(
                ...collectLocalizedDocsFiles(
                    locale,
                    path.join(dir, entry.name),
                    grouped ? prefix : [...prefix, entry.name]
                )
            )
        } else if (entry.name.endsWith(suffix)) {
            const name = entry.name.slice(0, -suffix.length)
            pages.push({
                slug: [...prefix, ...(name === 'index' ? [] : [name])].join('/'),
                file: path.join(dir, entry.name),
            })
        }
    }
    return pages.sort((a, b) => a.slug.localeCompare(b.slug))
}

/** Slugs that have a localized file (`page.<locale>.mdx` serves the slug of `page.mdx`). */
export function collectLocalizedDocsSlugs(locale: string): string[] {
    return collectLocalizedDocsFiles(locale).map(page => page.slug)
}

/** A localized editorial page: the slug it serves and the file that holds it. */
export interface LocalizedEditorialPage {
    section: 'blog' | 'alternatives' | 'features'
    slug: string
    url: string
    file: string
    locale: string
}

/** Localized files of a locale in an editorial collection (`page.<locale>.mdx`). */
export function collectLocalizedEditorialPages(locale: string): LocalizedEditorialPage[] {
    return (['blog', 'alternatives', 'features'] as const).flatMap(section =>
        collectLocalizedDocsFiles(locale, path.join(appRoot, 'content', section)).map(page => ({
            section,
            slug: page.slug,
            url: `/${locale}/${section}/${page.slug}`,
            file: page.file,
            locale,
        }))
    )
}

/** Editorial collections share flat, descriptive slugs outside the documentation tree. */
export function collectEditorialPages() {
    return (['blog', 'alternatives', 'features'] as const).flatMap(section =>
        collectDocsSlugs(path.join(appRoot, 'content', section)).map(slug => ({
            section,
            slug,
            url: `/${section}/${slug}`,
            file: path.join(appRoot, 'content', section, `${slug}.mdx`),
        }))
    )
}
