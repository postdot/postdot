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
            // `page.fr.mdx`/`page.es.mdx`/`page.de.mdx`/`page.it.mdx`/`page.pt.mdx`/`page.nl.mdx`/`page.pl.mdx` is a localized file of `page.mdx`, not its own slug.
            if (/\.[a-z]{2}$/.test(name)) continue
            slugs.push([...prefix, ...(name === 'index' ? [] : [name])].join('/'))
        }
    }
    return slugs.sort()
}

/** Where the markdown of a page is served, matching `getPageMarkdownUrl`. */
export function markdownOutputPath(
    slug: string,
    locale: 'en' | 'fr' | 'es' | 'de' | 'it' | 'pt' | 'nl' | 'pl' = 'en'
) {
    const segments = slug ? slug.split('/').map(encodeURIComponent) : []
    const base = locale === 'en' ? '/llms.mdx/docs' : `/llms.mdx/${locale}/docs`
    return `${base}/${[...segments, 'content.md'].join('/')}`
}

/** Slugs that have a localized file (`page.<locale>.mdx` serves the slug of `page.mdx`). */
export function collectLocalizedDocsSlugs(
    locale: 'fr' | 'es' | 'de' | 'it' | 'pt' | 'nl' | 'pl',
    dir: string = path.join(appRoot, 'content', 'docs'),
    prefix: string[] = []
): string[] {
    const slugs: string[] = []
    const suffix = `.${locale}.mdx`
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            const grouped = /^\((.+)\)$/.test(entry.name)
            slugs.push(
                ...collectLocalizedDocsSlugs(
                    locale,
                    path.join(dir, entry.name),
                    grouped ? prefix : [...prefix, entry.name]
                )
            )
        } else if (entry.name.endsWith(suffix)) {
            const name = entry.name.slice(0, -suffix.length)
            slugs.push([...prefix, ...(name === 'index' ? [] : [name])].join('/'))
        }
    }
    return slugs.sort()
}

export function collectFrDocsSlugs() {
    return collectLocalizedDocsSlugs('fr')
}

export function collectEsDocsSlugs() {
    return collectLocalizedDocsSlugs('es')
}

export function collectDeDocsSlugs() {
    return collectLocalizedDocsSlugs('de')
}

export function collectItDocsSlugs() {
    return collectLocalizedDocsSlugs('it')
}

export function collectPtDocsSlugs() {
    return collectLocalizedDocsSlugs('pt')
}

export function collectNlDocsSlugs() {
    return collectLocalizedDocsSlugs('nl')
}

export function collectPlDocsSlugs() {
    return collectLocalizedDocsSlugs('pl')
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
