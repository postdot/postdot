export const assistantReferenceKinds = ['project', 'post', 'publication', 'channel'] as const
export type AssistantReferenceKind = (typeof assistantReferenceKinds)[number]

export interface AssistantReference {
    readonly kind: AssistantReferenceKind
    readonly projectId: string
    readonly id: string
    readonly title: string
}

const token =
    /@\[([^\]\n]{1,200})\]\((project|post|publication|channel):([\w-]{1,100}):([\w-]{1,100})\)/g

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

export function displayAssistantReferences(text: string): string {
    return text.replace(token, '@$1')
}
