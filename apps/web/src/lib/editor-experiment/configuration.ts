import { mergeAttributes, type JSONContent } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import { MarkdownManager } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import { Marked, type marked } from 'marked'

import { providerEditorDialect, type ProviderEditorProfile } from '@/providers/editor-dialects'

import { articleImageUrl } from '../article-image-url'

export type EditorProfile = 'plain' | 'article' | ProviderEditorProfile

const ArticleImage = Image.extend({
    parseHTML() {
        return [
            {
                tag: 'img[src]',
                getAttrs: element =>
                    articleImageUrl(element.getAttribute('src') ?? '') ? null : false,
            },
        ]
    },
    renderHTML({ HTMLAttributes }) {
        return [
            'img',
            mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
                src: articleImageUrl(String(HTMLAttributes.src ?? '')) ?? undefined,
            }),
        ]
    },
    renderMarkdown(node) {
        const escape = (value: string) =>
            value.replaceAll('\\', '\\\\').replaceAll('[', '\\[').replaceAll(']', '\\]')
        const src = String(node.attrs?.src ?? '')
            .replaceAll('<', '%3C')
            .replaceAll('>', '%3E')
        const alt = escape(String(node.attrs?.alt ?? ''))
        const title = String(node.attrs?.title ?? '')
            .replaceAll('\\', '\\\\')
            .replaceAll('"', '\\"')
        return `![${alt}](<${src}>${title ? ` "${title}"` : ''})`
    },
}).configure({
    allowBase64: false,
    HTMLAttributes: {
        referrerpolicy: 'no-referrer',
        loading: 'lazy',
        class: 'my-3 max-h-48 max-w-full rounded-md object-contain object-left outline-offset-2 [&.ProseMirror-selectednode]:outline [&.ProseMirror-selectednode]:outline-primary',
    },
})

/** Editor affordances follow the destination's formatting dialect. */
export function editorExtensions(profile: EditorProfile) {
    const rich = profile !== 'plain'
    const article = profile === 'article'
    return [
        StarterKit.configure({
            bold: rich ? {} : false,
            italic: rich ? {} : false,
            strike: rich ? {} : false,
            code: rich ? {} : false,
            codeBlock: rich ? {} : false,
            // Post content reads in its own direction, not the interface locale's: every
            // block takes dir="auto", so Latin text stays LTR on an RTL page and Arabic
            // text stays RTL on an LTR page.
            paragraph: { HTMLAttributes: { dir: 'auto' } },
            blockquote: rich ? { HTMLAttributes: { dir: 'auto' } } : false,
            heading: article ? { levels: [2, 3], HTMLAttributes: { dir: 'auto' } } : false,
            bulletList: article ? {} : false,
            orderedList: article ? {} : false,
            listItem: article ? {} : false,
            listKeymap: article ? {} : false,
            link: article ? { openOnClick: false } : false,
            underline: false,
            horizontalRule: false,
            trailingNode: false,
        }),
        ...(providerEditorDialect(profile)?.extensions ?? []),
        ...(article ? [ArticleImage] : []),
    ]
}

export function plainDocument(text: string): JSONContent {
    return {
        type: 'doc',
        content: text.split('\n').map(line => ({
            type: 'paragraph',
            ...(line ? { content: [{ type: 'text', text: line }] } : {}),
        })),
    }
}

export function plainText(document: JSONContent): string {
    function inline(node: JSONContent): string {
        if (node.type === 'hardBreak') return '\n'
        return node.text ?? node.content?.map(inline).join('') ?? ''
    }
    return document.content?.map(inline).join('\n') ?? ''
}

interface PlainDocumentNode {
    readonly type: { readonly name: string }
    readonly text?: string
}

const plainLeafText = (leaf: PlainDocumentNode) =>
    leaf.type.name === 'hardBreak' ? '\n' : (leaf.text ?? '')

/**
 * The plain-text offsets of a document selection, or null when the selection selects
 * nothing or cannot be mapped safely. ProseMirror positions count node boundaries, so
 * they are never string offsets themselves; measuring the plain prefix before each end
 * gives the offsets `plainText` would report. The mapping is accepted only for a plain
 * document (paragraphs of text, exactly what `plainText` serializes) and only when the
 * sliced plain text equals the text between the document positions: a boundary the
 * mapping would misplace fails closed to the whole field instead of splicing the
 * proposal into the wrong place and losing the person's words around it.
 */
export function plainSelectionOffsets(
    doc: {
        readonly content: { readonly size: number }
        textBetween(
            from: number,
            to: number,
            blockSeparator?: string | null,
            leafText?: (leaf: PlainDocumentNode) => string
        ): string
        descendants(fn: (node: PlainDocumentNode) => boolean | void): void
    },
    from: number,
    to: number
): { readonly start: number; readonly end: number } | null {
    if (to <= from) return null
    let plain = true
    doc.descendants(node => {
        if (!['doc', 'paragraph', 'text', 'hardBreak'].includes(node.type.name)) plain = false
        return plain
    })
    if (!plain) return null
    const start = doc.textBetween(0, from, '\n', plainLeafText).length
    const end = doc.textBetween(0, to, '\n', plainLeafText).length
    if (end <= start) return null
    const full = doc.textBetween(0, doc.content.size, '\n', plainLeafText)
    if (full.slice(start, end) !== doc.textBetween(from, to, '\n', plainLeafText)) return null
    return { start, end }
}

export function markdownCodec(profile: Exclude<EditorProfile, 'plain'>) {
    // The manager uses Marked's instance methods, but its declaration expects the callable singleton.
    // A separate instance prevents Discord tokenizers leaking into the article configuration.
    return new MarkdownManager({
        extensions: editorExtensions(profile),
        marked: new Marked() as unknown as typeof marked,
    })
}

/** A run of two blank lines is spacing a Markdown document cannot hold between two blocks. */
const DoubleBlankLine = /\n[ \t]*\n[ \t]*\n/

/** Keep unsupported imported syntax in source mode instead of silently dropping it. */
export function requiresSourceMode(
    profile: EditorProfile,
    text: string,
    manager?: MarkdownManager
): boolean {
    if (profile === 'plain') return false
    // The Markdown editor writes exactly one blank line between blocks, so editing this text in
    // the rendered document would collapse the writer's own spacing (audit P12). Keep it as it
    // was written: the source field preserves the text exactly.
    if (DoubleBlankLine.test(text)) return true
    const codec = manager ?? markdownCodec(profile)
    function unsupported(token: unknown): boolean {
        if (typeof token !== 'object' || token === null) return false
        const item = token as Record<string, unknown>
        if (providerEditorDialect(profile)?.unsupported(item)) return true
        if (['html', 'table', 'hr'].includes(String(item.type))) return true
        // A block image cannot sit inside paragraph text in the editor schema.
        // Preserve this valid Markdown in source mode rather than losing surrounding text.
        if (item.type === 'paragraph' && Array.isArray(item.tokens)) {
            const tokens = item.tokens as Record<string, unknown>[]
            if (
                tokens.some(token => token.type === 'image') &&
                tokens.some(
                    token => token.type !== 'image' && String(token.raw ?? '').trim() !== ''
                )
            )
                return true
        }
        if (
            item.type === 'image' &&
            (profile !== 'article' || !articleImageUrl(String(item.href ?? '')))
        )
            return true
        if (item.type === 'heading' && ![2, 3].includes(Number(item.depth))) return true
        return ['tokens', 'items'].some(
            key => Array.isArray(item[key]) && item[key].some(unsupported)
        )
    }
    return codec.instance.lexer(text).some(unsupported)
}
