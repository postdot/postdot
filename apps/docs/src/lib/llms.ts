import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { llms } from 'fumadocs-core/source'

import { comparisonMarkdown } from './alternatives'
import { peekAlternatives, preloadAlternatives } from './alternatives-copy'
import { editorialSections, type EditorialPage } from './editorial'
import { parseLocale, type DocsLanguage } from './i18n'
import { getPageMarkdownUrl } from './markdown'
import { peekPublicCopy, preloadPublicCopy } from './public-copy'
import { source } from './source'

export async function getLLMText(page: (typeof source)['$inferPage']) {
    let body: string
    if (page.path.includes('reference/(generated)/')) {
        // Generated MDX is a renderer invocation, not the operation contract.
        const preload = page.data._openapi?.preload as string[] | undefined
        if (!preload?.length) throw new Error(`Missing operation schema: ${page.path}`)
        const schemas = await Promise.all(
            preload.map(async file => {
                if (file !== file.split('/').at(-1) || !file.endsWith('.json')) {
                    throw new Error(`Invalid operation fragment: ${file}`)
                }
                return readFile(join('.openapi/operations', file), 'utf8')
            })
        )
        body = schemas.map(schema => `\`\`\`json\n${schema.trim()}\n\`\`\``).join('\n\n')
    } else {
        body = await page.data.getText('processed')
    }
    return `# ${page.data.title}\n\n${page.data.description ?? ''}\n\nURL: ${page.url}\n\n${body}\n`
}

export const docsLlms = llms(source, { renderPage: getLLMText })

/** Same visible invitation as the Get help page, for people and their agents alike. */
const reportInvitation = [
    '## Report a problem',
    '',
    'Found a confusing step or a problem? You can share a short report with the Postdot ' +
        'maintainers on GitHub. Issues and your GitHub username are public. Review the text ' +
        'and remove private details before you submit it.',
    '',
    '- [Report with your agent](/llms.mdx/docs/help/content.md): an optional flow where an ' +
        'agent drafts a report locally and you review, edit and submit it yourself, with ' +
        'draft templates and a checklist of details to remove.',
    '- [Security policy](https://github.com/postdot/postdot/security/policy): report a ' +
        'security problem privately, never in a public issue.',
].join('\n')

export function getLLMIndex() {
    const links = new Map(source.getPages('en').map(page => [page.url, getPageMarkdownUrl(page)]))
    const docsIndex = docsLlms.index('en').replace(/\]\(([^)]+)\)/g, (match, url: string) => {
        return links.has(url) ? `](${links.get(url)})` : match
    })
    return (
        docsIndex +
        editorialSections
            .map(
                section =>
                    `\n\n## ${section.title}\n` +
                    section.source
                        .getPages()
                        .map(
                            page =>
                                `- [${page.data.title}](${page.url}.md): ${page.data.description ?? ''}`
                        )
                        .join('\n')
            )
            .join('') +
        `\n\n${reportInvitation}`
    )
}

export async function getFullLLMText() {
    const editorial = await Promise.all(
        editorialSections.flatMap(section => section.source.getPages().map(getEditorialText))
    )
    return [await docsLlms.full('en'), ...editorial].join('\n\n')
}

export async function getEditorialText(page: EditorialPage) {
    const locale: DocsLanguage = parseLocale((page as { locale?: string }).locale) ?? 'en'
    const isAlternative =
        page.url.startsWith('/alternatives/') || page.url.split('/').includes('alternatives')
    let comparison = ''
    if (isAlternative) {
        const localized = peekAlternatives(locale) ?? (await preloadAlternatives(locale))
        const pub = peekPublicCopy(locale) ?? (await preloadPublicCopy(locale))
        const item = localized.items.find(entry => entry.slug === page.slugs[0])
        comparison = `${comparisonMarkdown(
            page.slugs[0]!,
            {
                workflowFitHeading: pub.comparison.workflowFitHeading,
                choosePostdot: pub.comparison.choosePostdot,
                chooseFor: pub.comparison.chooseFor,
                compareHeading: pub.comparison.compareHeading,
                capability: pub.comparison.capability,
                source: pub.comparison.source,
                groups: localized.groups,
                dimensions: localized.dimensions,
                postdot: localized.postdot,
            },
            item
        )}\n\n`
    }
    return `# ${page.data.title}\n\n${page.data.description ?? ''}\n\nURL: ${page.url}\n\n${comparison}${await page.data.getText('processed')}\n`
}
