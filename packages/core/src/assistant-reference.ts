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

// A title never contains `@[`, so text typed right before a chip (`@[`) stays text.
const token =
    /@\[((?:(?!@\[)[^\]\n]){1,200})\]\((project|post|publication|channel|media):([\w-]{1,100}):([\w-]{1,100})\)/g

/** Brackets and line breaks in a title become spaces, so the token always parses back whole. */
export function assistantReferenceToken(reference: AssistantReference): string {
    const title =
        reference.title
            .replace(/[[\]\s]+/g, ' ')
            .trim()
            .slice(0, 200)
            .trim() || reference.kind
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

/**
 * A person mention (SPEC-021) is a server-resolved reference, not an identity or an authority.
 * It carries a user id the server checked against the conversation's audience, so a name typed
 * into a message never resolves to an account. A person has no project, so the token shape is
 * its own: the object form always names the project the object belongs to.
 */
const personToken = /@\[((?:(?!@\[)[^\]\n]){1,200})\]\(person:([\w-]{1,100})\)/g

export interface AssistantPersonReference {
    readonly id: string
    readonly name: string
}

/** Brackets and line breaks in a name become spaces, so the token always parses back whole. */
export function assistantPersonToken(person: AssistantPersonReference): string {
    const name =
        person.name
            .replace(/[[\]\s]+/g, ' ')
            .trim()
            .slice(0, 200)
            .trim() || 'person'
    return `@[${name}](person:${person.id})`
}

/** The user ids a message mentions, in first-appearance order, without duplicates. */
export function assistantPersonMentionIds(text: string): string[] {
    return [...new Set([...text.matchAll(personToken)].map(match => match[2]!))]
}

export function displayAssistantReferences(text: string): string {
    return text.replace(token, '@$1').replace(personToken, '@$1')
}
