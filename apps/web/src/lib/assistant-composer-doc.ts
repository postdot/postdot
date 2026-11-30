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

/** Converts a serialized assistant draft string into a TipTap JSON document. */
export function parseAssistantComposerDoc(raw: string): JSONContent {
    const lines = raw.split('\n')
    return {
        type: 'doc',
        content: lines.map(line => {
            const parts = splitAssistantMessageParts(line)
            if (parts.length === 0) return { type: 'paragraph' }
            return {
                type: 'paragraph',
                content: parts.map((part): JSONContent => {
                    if (part.type === 'text') return { type: 'text', text: part.text }
                    if (part.reference.kind === 'media') {
                        return {
                            type: ASSISTANT_MEDIA_NODE,
                            attrs: {
                                projectId: part.reference.projectId,
                                id: part.reference.id,
                                title: part.reference.title,
                                uploading: false,
                                previewUrl: null,
                            },
                        }
                    }
                    return {
                        type: ASSISTANT_MENTION_NODE,
                        attrs: {
                            kind: part.reference.kind,
                            projectId: part.reference.projectId,
                            id: part.reference.id,
                            title: part.reference.title,
                        },
                    }
                }),
            }
        }),
    }
}

/** Serializes a TipTap JSON document back to the wire string with inline reference tokens. */
export function serializeAssistantComposerDoc(doc: JSONContent): string {
    const blocks = doc.content ?? []
    if (blocks.length === 0) return ''
    return blocks
        .map(block => {
            const children = block.content ?? []
            return children.map(serializeInlineNode).join('')
        })
        .join('\n')
}

function serializeInlineNode(node: JSONContent): string {
    if (node.type === 'text') return node.text ?? ''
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

export function hasUploadingAssistantMedia(doc: JSONContent): boolean {
    return (doc.content ?? []).some(block =>
        (block.content ?? []).some(
            node => node.type === ASSISTANT_MEDIA_NODE && node.attrs?.uploading === true
        )
    )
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
