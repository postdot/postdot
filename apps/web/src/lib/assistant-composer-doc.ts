import {
    assistantReferenceKinds,
    assistantReferenceToken,
    splitAssistantMessageParts,
    type AssistantReferenceKind,
} from '@postdot/core'
import type { JSONContent } from '@tiptap/core'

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
