/** `media` names a file of the project's media library, attached from the composer (SPEC-019). */
export const assistantReferenceKinds = [
    'project',
    'post',
    'publication',
    'channel',
    'media',
] as const
export type AssistantReferenceKind = (typeof assistantReferenceKinds)[number]

export interface AssistantReference {
    readonly kind: AssistantReferenceKind
    readonly projectId: string
    readonly id: string
    readonly title: string
}

export type AssistantMessagePart =
    | { readonly type: 'text'; readonly text: string }
    | { readonly type: 'reference'; readonly reference: AssistantReference }

const token =
    /@\[([^\]\n]{1,200})\]\((project|post|publication|channel|media):([\w-]{1,100}):([\w-]{1,100})\)/g

export function assistantReferenceToken(reference: AssistantReference): string {
    const title =
        reference.title
            .replace(/[\]\n\r]/g, ' ')
            .trim()
            .slice(0, 200) || reference.kind
    return `@[${title}](${reference.kind}:${reference.projectId}:${reference.id})`
}

export function assistantReferenceSpans(text: string) {
    return [...text.matchAll(token)].map(match => ({
        start: match.index,
        end: match.index + match[0].length,
        reference: {
            title: match[1]!,
            kind: match[2] as AssistantReferenceKind,
            projectId: match[3]!,
            id: match[4]!,
        },
    }))
}

export function parseAssistantReferences(text: string): AssistantReference[] {
    return assistantReferenceSpans(text).map(span => span.reference)
}

/** Splits a serialized assistant message into ordered text runs and reference tokens. */
export function splitAssistantMessageParts(text: string): AssistantMessagePart[] {
    const spans = assistantReferenceSpans(text)
    if (spans.length === 0) return text === '' ? [] : [{ type: 'text', text }]
    const parts: AssistantMessagePart[] = []
    let cursor = 0
    for (const span of spans) {
        if (span.start > cursor) {
            parts.push({ type: 'text', text: text.slice(cursor, span.start) })
        }
        parts.push({ type: 'reference', reference: span.reference })
        cursor = span.end
    }
    if (cursor < text.length) {
        parts.push({ type: 'text', text: text.slice(cursor) })
    }
    return parts
}

export function displayAssistantReferences(text: string): string {
    return text.replace(token, '@$1')
}

/**
 * Appends media attachments to a message as reference tokens on their own last line, so the
 * conversation stores them with the text and the tools resolve them like any `@` reference.
 */
export function withAssistantAttachments(
    text: string,
    attachments: readonly AssistantReference[]
): string {
    const tokens = attachments
        .filter(reference => reference.kind === 'media')
        .map(assistantReferenceToken)
    return tokens.length === 0 ? text : `${text.trimEnd()}\n\n${tokens.join(' ')}`.trimStart()
}

/** Separates the trailing attachment line of a message from the text a person wrote. */
export function splitAssistantAttachments(text: string): {
    readonly text: string
    readonly attachments: AssistantReference[]
} {
    const lines = text.split('\n')
    const last = lines.at(-1) ?? ''
    const spans = assistantReferenceSpans(last)
    const onlyMedia =
        spans.length > 0 &&
        spans.every(span => span.reference.kind === 'media') &&
        last.replace(token, '').trim() === ''
    if (!onlyMedia) return { text, attachments: [] }
    return {
        text: lines.slice(0, -1).join('\n').trimEnd(),
        attachments: spans.map(span => span.reference),
    }
}
