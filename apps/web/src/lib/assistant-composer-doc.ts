import {
    assistantReferenceKinds,
    assistantReferenceToken,
    splitAssistantMessageParts,
    type AssistantReferenceKind,
} from '@postdot/core'
import type { JSONContent } from '@tiptap/core'
import type { EditorState, Transaction } from '@tiptap/pm/state'

import type { PostdotMediaUploadPolicy } from '@/lib/postdot-media-upload'

export const ASSISTANT_MENTION_NODE = 'assistantMention'
export const ASSISTANT_MEDIA_NODE = 'assistantMedia'

const referenceKindSet = new Set<string>(assistantReferenceKinds)

export function isAssistantReferenceKind(value: unknown): value is AssistantReferenceKind {
    return typeof value === 'string' && referenceKindSet.has(value)
}

type InlineMarkType = 'bold' | 'italic' | 'strike' | 'code'

/*
 * Emphasis opens only at the start of the text or after a space, and its content neither starts
 * nor ends with a space, so `2 * 3 * 4` or `a ** b` stay literal. The composer serializes emphasis
 * with `*` and `~~`, so it has no underscore rules: `__init__` or `_handle_` keep their characters.
 */
export const assistantComposerBoldInputRegex = /(?:^|\s)(\*\*(?!\s)([^*]*[^*\s])\*\*)$/
export const assistantComposerBoldPasteRegex = /(?:^|\s)(\*\*(?!\s)([^*]*[^*\s])\*\*)/g
export const assistantComposerItalicInputRegex = /(?:^|\s)(\*(?!\s)([^*]*[^*\s])\*)$/
export const assistantComposerItalicPasteRegex = /(?:^|\s)(\*(?!\s)([^*]*[^*\s])\*)/g
export const assistantComposerStrikeInputRegex = /(?:^|\s)(~~(?!\s)([^~]*[^~\s])~~)$/
export const assistantComposerStrikePasteRegex = /(?:^|\s)(~~(?!\s)([^~]*[^~\s])~~)/g

// Same opening rule as the input rules, so a restored draft shows what typing would have shown.
const inlineMarkdownPattern =
    /(?<![@\\])\[([^\]\n]+)\]\((https?:\/\/[^\s()]+)\)|(?<!`)`([^`\n]+)`|(?<!\S)\*\*\*([^*\s](?:[^*\n]*[^*\s])?)\*\*\*|(?<!\S)\*\*([^*\s](?:[^*\n]*[^*\s])?)\*\*|(?<!\S)~~([^~\s](?:[^~\n]*[^~\s])?)~~|(?<!\S)\*([^*\s](?:[^*\n]*[^*\s])?)\*/g

function parseInlineMarkdownText(text: string): JSONContent[] {
    if (text.length === 0) return []
    const nodes: JSONContent[] = []
    let cursor = 0
    // A fresh matcher per call: link labels parse recursively and must not reset the caller's.
    const pattern = new RegExp(inlineMarkdownPattern.source, 'g')
    let match = pattern.exec(text)
    while (match !== null) {
        if (match.index > cursor) {
            nodes.push({ type: 'text', text: text.slice(cursor, match.index) })
        }
        const [, linkText, linkHref, codeText, boldItalicText, boldText, strikeText, italicText] =
            match
        if (linkText !== undefined && linkHref !== undefined) {
            for (const node of parseInlineMarkdownText(linkText)) {
                nodes.push({
                    ...node,
                    marks: [...(node.marks ?? []), { type: 'link', attrs: { href: linkHref } }],
                })
            }
        } else if (codeText !== undefined) {
            nodes.push({ type: 'text', text: codeText, marks: [{ type: 'code' }] })
        } else if (boldItalicText !== undefined) {
            nodes.push({
                type: 'text',
                text: boldItalicText,
                marks: [{ type: 'bold' }, { type: 'italic' }],
            })
        } else if (boldText !== undefined) {
            nodes.push({ type: 'text', text: boldText, marks: [{ type: 'bold' }] })
        } else if (strikeText !== undefined) {
            nodes.push({ type: 'text', text: strikeText, marks: [{ type: 'strike' }] })
        } else if (italicText !== undefined) {
            nodes.push({ type: 'text', text: italicText, marks: [{ type: 'italic' }] })
        }
        cursor = match.index + match[0].length
        match = pattern.exec(text)
    }
    if (cursor < text.length) {
        nodes.push({ type: 'text', text: text.slice(cursor) })
    }
    return nodes
}

function parseInlineNodes(line: string): JSONContent[] {
    const parts = splitAssistantMessageParts(line)
    if (parts.length === 0) return []
    const nodes: JSONContent[] = []
    for (const part of parts) {
        if (part.type === 'text') {
            nodes.push(...parseInlineMarkdownText(part.text))
            continue
        }
        if (part.reference.kind === 'media') {
            nodes.push({
                type: ASSISTANT_MEDIA_NODE,
                attrs: {
                    projectId: part.reference.projectId,
                    id: part.reference.id,
                    title: part.reference.title,
                    uploading: false,
                    previewUrl: null,
                },
            })
            continue
        }
        nodes.push({
            type: ASSISTANT_MENTION_NODE,
            attrs: {
                kind: part.reference.kind,
                projectId: part.reference.projectId,
                id: part.reference.id,
                title: part.reference.title,
            },
        })
    }
    return nodes
}

function paragraphNode(line: string): JSONContent {
    const content = parseInlineNodes(line)
    return content.length === 0 ? { type: 'paragraph' } : { type: 'paragraph', content }
}

/**
 * Reads one list item: its marker line, then the lines indented by the marker's width, which the
 * serializer writes for nested lists, code and further paragraphs inside the item.
 */
function parseListItem(
    lines: readonly string[],
    index: number,
    markerLength: number
): { readonly node: JSONContent; readonly next: number } {
    const indent = ' '.repeat(markerLength)
    const first = (lines[index] ?? '').slice(markerLength)
    const rest: string[] = []
    let next = index + 1
    while (next < lines.length && (lines[next] ?? '').startsWith(indent)) {
        rest.push((lines[next] ?? '').slice(markerLength))
        next += 1
    }
    const content = [paragraphNode(first), ...(rest.length > 0 ? parseBlockLines(rest) : [])]
    return { node: { type: 'listItem', content }, next }
}

function parseBlockLines(lines: readonly string[]): JSONContent[] {
    const blocks: JSONContent[] = []
    let index = 0

    while (index < lines.length) {
        const line = lines[index] ?? ''

        const fenceOpen = /^```([a-zA-Z0-9_-]*)$/.exec(line)
        if (fenceOpen) {
            let closeIndex = -1
            for (let scan = index + 1; scan < lines.length; scan++) {
                if (lines[scan] === '```') {
                    closeIndex = scan
                    break
                }
            }
            if (closeIndex !== -1) {
                const codeText = lines.slice(index + 1, closeIndex).join('\n')
                const language = fenceOpen[1] || null
                blocks.push({
                    type: 'codeBlock',
                    attrs: { language },
                    ...(codeText.length > 0 ? { content: [{ type: 'text', text: codeText }] } : {}),
                })
                index = closeIndex + 1
                continue
            }
        }

        const heading = /^(#{1,3}) (.*)$/.exec(line)
        if (heading) {
            const level = heading[1]!.length
            const content = parseInlineNodes(heading[2] ?? '')
            blocks.push({
                type: 'heading',
                attrs: { level },
                ...(content.length > 0 ? { content } : {}),
            })
            index += 1
            continue
        }

        if (line.startsWith('- ')) {
            const items: JSONContent[] = []
            while (index < lines.length && (lines[index] ?? '').startsWith('- ')) {
                const item = parseListItem(lines, index, 2)
                items.push(item.node)
                index = item.next
            }
            blocks.push({ type: 'bulletList', content: items })
            continue
        }

        const ordered = /^(\d+)\. /.exec(line)
        if (ordered) {
            const start = Number.parseInt(ordered[1]!, 10)
            const items: JSONContent[] = []
            while (index < lines.length) {
                const current = /^\d+\. /.exec(lines[index] ?? '')
                if (!current) break
                const item = parseListItem(lines, index, current[0].length)
                items.push(item.node)
                index = item.next
            }
            blocks.push({
                type: 'orderedList',
                attrs: { start: Number.isFinite(start) ? start : 1 },
                content: items,
            })
            continue
        }

        if (/^> ?/.test(line)) {
            const quoteLines: string[] = []
            while (index < lines.length && /^> ?/.test(lines[index] ?? '')) {
                quoteLines.push((lines[index] ?? '').replace(/^> ?/, ''))
                index += 1
            }
            blocks.push({
                type: 'blockquote',
                content: parseBlockLines(quoteLines),
            })
            continue
        }

        blocks.push(paragraphNode(line))
        index += 1
    }

    return blocks.length > 0 ? blocks : [{ type: 'paragraph' }]
}

/** Converts a serialized assistant draft string into a TipTap JSON document. */
export function parseAssistantComposerDoc(raw: string): JSONContent {
    const lines = raw.split('\n')
    return {
        type: 'doc',
        content: parseBlockLines(lines),
    }
}

/** Links in the composer are explicit http(s) addresses without credentials, nothing else. */
export function isComposerLinkHref(href: string): boolean {
    if (!/^https?:\/\//i.test(href)) return false
    try {
        const url = new URL(href)
        return !url.username && !url.password
    } catch {
        return false
    }
}

function decodeURISafe(value: string): string {
    try {
        return decodeURI(value)
    } catch {
        return value
    }
}

function wrapMarkedText(text: string, markTypes: ReadonlySet<InlineMarkType>): string {
    if (text.length === 0 || markTypes.size === 0) return text
    let output = text
    if (markTypes.has('code')) {
        const fence = output.includes('`') ? '``' : '`'
        const padded = output.startsWith('`') || output.endsWith('`') ? ` ${output} ` : output
        output = `${fence}${padded}${fence}`
    }
    const lead = /^\s*/.exec(output)?.[0] ?? ''
    const trail = /\s*$/.exec(output)?.[0] ?? ''
    const core = output.slice(lead.length, output.length - trail.length)
    if (core.length === 0) return output

    let wrapped = core
    if (markTypes.has('strike')) wrapped = `~~${wrapped}~~`
    if (markTypes.has('bold') && markTypes.has('italic')) wrapped = `***${wrapped}***`
    else if (markTypes.has('bold')) wrapped = `**${wrapped}**`
    else if (markTypes.has('italic')) wrapped = `*${wrapped}*`
    return `${lead}${wrapped}${trail}`
}

function serializeInlineNode(node: JSONContent): string {
    if (node.type === 'text') {
        const raw = node.text ?? ''
        const marks = new Set<InlineMarkType>()
        for (const mark of node.marks ?? []) {
            if (
                mark.type === 'bold' ||
                mark.type === 'italic' ||
                mark.type === 'strike' ||
                mark.type === 'code'
            ) {
                marks.add(mark.type)
            }
        }
        return wrapMarkedText(raw, marks)
    }
    if (node.type === 'hardBreak') return '\n'
    if (node.type === ASSISTANT_MENTION_NODE) {
        const attrs = node.attrs ?? {}
        const kind = isAssistantReferenceKind(attrs.kind) ? attrs.kind : 'post'
        const projectId = typeof attrs.projectId === 'string' ? attrs.projectId : ''
        const id = typeof attrs.id === 'string' ? attrs.id : ''
        const title = typeof attrs.title === 'string' ? attrs.title : kind
        if (!projectId || !id) return ''
        return assistantReferenceToken({ kind, projectId, id, title })
    }
    if (node.type === ASSISTANT_MEDIA_NODE) {
        const attrs = node.attrs ?? {}
        if (attrs.uploading === true) return ''
        const projectId = typeof attrs.projectId === 'string' ? attrs.projectId : ''
        const id = typeof attrs.id === 'string' ? attrs.id : ''
        const title = typeof attrs.title === 'string' ? attrs.title : 'media'
        if (!projectId || !id) return ''
        return assistantReferenceToken({ kind: 'media', projectId, id, title })
    }
    return node.content?.map(serializeInlineNode).join('') ?? ''
}

function linkHrefOf(node: JSONContent): string | undefined {
    const href = (node.marks ?? []).find(mark => mark.type === 'link')?.attrs?.href
    return typeof href === 'string' && isComposerLinkHref(href) ? href : undefined
}

/** Serializes inline content, writing one Markdown link around each run sharing an address. */
function serializeInline(nodes: readonly JSONContent[]): string {
    let output = ''
    let index = 0
    while (index < nodes.length) {
        const href = linkHrefOf(nodes[index]!)
        if (href === undefined) {
            output += serializeInlineNode(nodes[index]!)
            index += 1
            continue
        }
        let label = ''
        while (index < nodes.length && linkHrefOf(nodes[index]!) === href) {
            label += serializeInlineNode(nodes[index]!)
            index += 1
        }
        // Only explicit web addresses become Markdown links; an empty label stays nothing.
        output +=
            label.trim() === ''
                ? label
                : `[${label.replaceAll(']', '\\]')}](${encodeURI(decodeURISafe(href))})`
    }
    return output
}

function serializeBlockNode(block: JSONContent): string {
    if (block.type === 'heading') {
        const rawLevel = typeof block.attrs?.level === 'number' ? block.attrs.level : 2
        const level = Math.min(3, Math.max(1, Math.round(rawLevel)))
        const inline = serializeInline(block.content ?? [])
        return `${'#'.repeat(level)} ${inline}`
    }
    if (block.type === 'bulletList') {
        return (block.content ?? [])
            .map(item => {
                const body = (item.content ?? []).map(serializeBlockNode).join('\n')
                const [first = '', ...rest] = body.split('\n')
                return [`- ${first}`, ...rest.map(line => `  ${line}`)].join('\n')
            })
            .join('\n')
    }
    if (block.type === 'orderedList') {
        const rawStart = typeof block.attrs?.start === 'number' ? block.attrs.start : 1
        const start = Number.isFinite(rawStart) ? rawStart : 1
        return (block.content ?? [])
            .map((item, idx) => {
                const prefix = `${start + idx}. `
                const indent = ' '.repeat(prefix.length)
                const body = (item.content ?? []).map(serializeBlockNode).join('\n')
                const [first = '', ...rest] = body.split('\n')
                return [`${prefix}${first}`, ...rest.map(line => `${indent}${line}`)].join('\n')
            })
            .join('\n')
    }
    if (block.type === 'blockquote') {
        const body = (block.content ?? []).map(serializeBlockNode).join('\n')
        return body
            .split('\n')
            .map(line => (line.length > 0 ? `> ${line}` : '>'))
            .join('\n')
    }
    if (block.type === 'codeBlock') {
        const lang = typeof block.attrs?.language === 'string' ? block.attrs.language : ''
        const text = (block.content ?? []).map(child => child.text ?? '').join('')
        return `\`\`\`${lang}\n${text}\n\`\`\``
    }
    return serializeInline(block.content ?? [])
}

/** Serializes a TipTap JSON document back to the wire string with Markdown and inline reference tokens. */
export function serializeAssistantComposerDoc(doc: JSONContent): string {
    const blocks = doc.content ?? []
    // An empty list item or heading is formatting with nothing to send.
    if (!hasSendableContent(doc)) return ''
    return blocks.map(serializeBlockNode).join('\n')
}

function hasSendableContent(node: JSONContent): boolean {
    if (node.type === 'text') return (node.text ?? '').trim() !== ''
    if (node.type === ASSISTANT_MENTION_NODE) return true
    if (node.type === ASSISTANT_MEDIA_NODE) return node.attrs?.uploading !== true
    return (node.content ?? []).some(hasSendableContent)
}

export function hasUploadingAssistantMedia(doc: JSONContent): boolean {
    if (doc.type === ASSISTANT_MEDIA_NODE && doc.attrs?.uploading === true) return true
    return (doc.content ?? []).some(hasUploadingAssistantMedia)
}

/** True only when the document is a single empty paragraph with no formatting block or chip. */
export function isAssistantComposerDocEmpty(doc: JSONContent): boolean {
    const blocks = doc.content ?? []
    if (blocks.length === 0) return true
    if (blocks.length > 1) return false
    const first = blocks[0]
    if (!first || first.type !== 'paragraph') return false
    return (first.content ?? []).length === 0
}

/**
 * Whether a paste should upload the clipboard's files instead of pasting its text. Office apps
 * and browsers put an image rendering next to copied text, so files are taken only when the
 * clipboard has no text, or when its HTML is nothing but one image (a copied picture).
 */
export function shouldPasteClipboardFiles(clipboard: { getData(format: string): string }): boolean {
    const html = clipboard.getData('text/html')
    if (html.trim() !== '') return isLoneImageHtml(html)
    return clipboard.getData('text/plain').trim() === ''
}

function isLoneImageHtml(html: string): boolean {
    const body = html
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(head|style|script)\b[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/<\/?(?:html|body|meta|div|span|p|picture|source|figure|a)\b[^>]*>/gi, '')
        .replace(/&nbsp;/gi, ' ')
        .trim()
    return /^<img\b[^>]*>$/i.test(body)
}

/** What became of an upload started from the composer, keyed by its placeholder id. */
export type AssistantPendingUpload =
    | { readonly status: 'uploading' }
    | { readonly status: 'resolved'; readonly id: string; readonly title: string }
    | { readonly status: 'failed' }

/**
 * Resolves or removes upload placeholders outside the undo history, so Undo and Redo never bring
 * back a chip that still says it is uploading. A placeholder whose upload is no longer running
 * (resolved while undone, failed, or from another composer) is resolved or removed.
 */
export function settlePendingMediaTransaction(
    state: EditorState,
    uploads: ReadonlyMap<string, AssistantPendingUpload>
): Transaction | null {
    const targets: { pos: number; size: number; attrs: Record<string, unknown>; id: string }[] = []
    state.doc.descendants((node, pos) => {
        if (node.type.name !== ASSISTANT_MEDIA_NODE || node.attrs.uploading !== true) return true
        targets.push({ pos, size: node.nodeSize, attrs: node.attrs, id: String(node.attrs.id) })
        return false
    })
    const tr = state.tr
    // From the end, so earlier positions stay valid.
    for (const target of targets.toReversed()) {
        const upload = uploads.get(target.id)
        if (upload?.status === 'uploading') continue
        if (upload?.status === 'resolved') {
            tr.setNodeMarkup(target.pos, undefined, {
                ...target.attrs,
                id: upload.id,
                title: upload.title,
                uploading: false,
                previewUrl: null,
            })
        } else {
            tr.delete(target.pos, target.pos + target.size)
        }
    }
    if (!tr.docChanged) return null
    return tr.setMeta('addToHistory', false)
}

/**
 * Matches an active `@query` mention trigger immediately before the caret.
 * `\0` represents atomic inline chips so a chip cleanly terminates any earlier `@` sequence.
 */
export function detectMentionTrigger(
    textBeforeCaret: string
): { readonly query: string; readonly tokenLength: number } | null {
    const match = /(?:^|[\s\0])@([^@\n\0[\]]{0,60})$/.exec(textBeforeCaret)
    if (!match) return null
    const query = match[1] ?? ''
    return { query, tokenLength: query.length + 1 }
}

/** Checks a dropped or pasted file against the project's media upload policy. */
export function validateComposerMediaFile(
    file: { readonly name: string; readonly type: string; readonly size: number },
    policy: PostdotMediaUploadPolicy
): { readonly ok: true } | { readonly ok: false; readonly reason: 'size' | 'type' } {
    if (policy.maxFileSize !== null && file.size > policy.maxFileSize) {
        return { ok: false, reason: 'size' }
    }
    const normalizedType = file.type.trim().toLowerCase()
    const allowed =
        normalizedType !== '' &&
        policy.allowedContentTypes.some(pattern => {
            const candidate = pattern.trim().toLowerCase()
            if (candidate.endsWith('/*')) {
                return normalizedType.startsWith(candidate.slice(0, -1))
            }
            return normalizedType === candidate
        })
    if (!allowed) {
        return { ok: false, reason: 'type' }
    }
    return { ok: true }
}
