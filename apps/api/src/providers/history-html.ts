import { decodeHTML } from 'entities'

const paragraphs = new Set([
    'p',
    'div',
    'blockquote',
    'ul',
    'ol',
    'pre',
    'figure',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
])

/**
 * The words of a message its network wrote in HTML. Paragraphs keep an empty line between them.
 * `drop` names what the network adds around the words of the author.
 */
export async function historyPlainText(html: string, drop?: string): Promise<string> {
    const marked = drop === undefined ? html : await without(html, drop)
    const response = new HTMLRewriter()
        .on('*', {
            element(element) {
                const { tagName } = element
                if (tagName === 'script' || tagName === 'style') element.remove()
                else if (tagName === 'br') element.replace('\n')
                else {
                    if (paragraphs.has(tagName)) element.after('\n\n')
                    else if (tagName === 'li') element.after('\n')
                    element.removeAndKeepContent()
                }
            },
        })
        .onDocument({
            comments(comment) {
                comment.remove()
            },
        })
        .transform(new Response(marked))
    return decodeHTML(await response.text())
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}

const without = (html: string, selector: string) =>
    new HTMLRewriter()
        .on(selector, {
            element(element) {
                element.remove()
            },
        })
        .transform(new Response(html))
        .text()
