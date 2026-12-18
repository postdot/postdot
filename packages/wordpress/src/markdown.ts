function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
}

function safeUrl(value: string): string | null {
    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:'
            ? value
            : null
    } catch {
        return null
    }
}

const codeSpanPattern = /`([^`\n]+)`/g
const imagePattern = /!\[([^\]\n]*)\]\(([^)\s]+)\)/g
const linkPattern = /\[([^\]\n]+)\]\(([^)\s]+)\)/g
const boldPattern = /\*\*([^*\n]+)\*\*|__([^_\n]+)__/g
const italicPattern = /\*([^*\n]+)\*|(?<![\w])_([^_\n]+)_(?![\w])/g
const strikePattern = /~~([^~\n]+)~~/g

function renderInline(text: string): string {
    const fragments: string[] = []
    function protect(html: string): string {
        const marker = `\ue000${fragments.length}\ue001`
        fragments.push(html)
        return marker
    }
    let rendered = escapeHtml(text).replace(codeSpanPattern, (_match, code: string) => {
        return protect(`<code>${code}</code>`)
    })
    rendered = rendered.replace(imagePattern, (match, alt: string, url: string) => {
        const target = safeUrl(url)
        return target === null ? match : protect(`<img src="${target}" alt="${alt}">`)
    })
    rendered = rendered.replace(linkPattern, (match, label: string, url: string) => {
        const target = safeUrl(url)
        return target === null
            ? match
            : `${protect(`<a href="${target}">`)}${label}${protect('</a>')}`
    })
    rendered = rendered
        .replace(boldPattern, (_match, strong: string | undefined, bold: string | undefined) => {
            const inner = strong ?? bold ?? ''
            return inner.length > 0 ? `<strong>${inner}</strong>` : _match
        })
        .replace(italicPattern, (_match, em: string | undefined, underline: string | undefined) => {
            const inner = em ?? underline ?? ''
            return inner.length > 0 ? `<em>${inner}</em>` : _match
        })
        .replace(strikePattern, (_match, inner: string) =>
            inner.length > 0 ? `<del>${inner}</del>` : _match
        )
    return rendered.replace(/\ue000(\d+)\ue001/g, (match, index: string) => {
        return fragments[Number(index)] ?? match
    })
}

const headingPattern = /^(#{1,6})\s+(.+?)\s*$/
const unorderedItemPattern = /^\s*[-*+]\s+(.+)$/
const orderedItemPattern = /^\s*\d+[.)]\s+(.+)$/
const blockquotePattern = /^>\s?(.*)$/
const fencePattern = /^```([A-Za-z0-9_-]*)\s*$/
const horizontalRulePattern = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/

/**
 * Convert the Markdown subset Postdot authors in (headings, paragraphs,
 * lists, quotes, code, links, images and emphasis) to clean HTML for the
 * WordPress REST API `content` field. Raw HTML in the source is escaped, so
 * post text can never inject markup into the WordPress site.
 */
export function markdownToWordPressHtml(markdown: string): string {
    const lines = markdown.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
    const blocks: string[] = []
    let index = 0

    while (index < lines.length) {
        const line = lines[index]!
        if (line.trim().length === 0) {
            index += 1
            continue
        }

        const fence = fencePattern.exec(line)
        if (fence !== null) {
            const language = fence[1]!
            const codeLines: string[] = []
            index += 1
            while (index < lines.length && !fencePattern.test(lines[index]!)) {
                codeLines.push(lines[index]!)
                index += 1
            }
            index += 1
            const className = language.length > 0 ? ` class="language-${language}"` : ''
            blocks.push(`<pre><code${className}>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
            continue
        }

        const heading = headingPattern.exec(line)
        if (heading !== null) {
            const level = heading[1]!.length
            blocks.push(`<h${level}>${renderInline(heading[2]!)}</h${level}>`)
            index += 1
            continue
        }

        if (horizontalRulePattern.test(line)) {
            blocks.push('<hr>')
            index += 1
            continue
        }

        if (blockquotePattern.test(line)) {
            const quoteLines: string[] = []
            while (index < lines.length) {
                const quoted = blockquotePattern.exec(lines[index]!)
                if (quoted === null) break
                quoteLines.push(quoted[1]!)
                index += 1
            }
            blocks.push(
                `<blockquote><p>${quoteLines.map(part => renderInline(part)).join('\n')}</p></blockquote>`
            )
            continue
        }

        if (unorderedItemPattern.test(line) || orderedItemPattern.test(line)) {
            const ordered = orderedItemPattern.test(line)
            const items: string[] = []
            while (index < lines.length) {
                const current = lines[index]!
                const match = ordered
                    ? orderedItemPattern.exec(current)
                    : unorderedItemPattern.exec(current)
                if (match === null) break
                items.push(`<li>${renderInline(match[1]!)}</li>`)
                index += 1
            }
            const tag = ordered ? 'ol' : 'ul'
            blocks.push(`<${tag}>\n${items.join('\n')}\n</${tag}>`)
            continue
        }

        const paragraphLines: string[] = []
        while (index < lines.length) {
            const current = lines[index]!
            if (
                current.trim().length === 0 ||
                fencePattern.test(current) ||
                headingPattern.test(current) ||
                horizontalRulePattern.test(current) ||
                blockquotePattern.test(current) ||
                unorderedItemPattern.test(current) ||
                orderedItemPattern.test(current)
            ) {
                break
            }
            paragraphLines.push(current)
            index += 1
        }
        blocks.push(`<p>${paragraphLines.map(part => renderInline(part)).join('\n')}</p>`)
    }

    return blocks.join('\n')
}
