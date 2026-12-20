/**
 * Studio client for the inbox assist route. Like the composer writing help, this is
 * the inbox's own transport: raw fetch against the session cookie, kept out of the
 * typed API client so the anonymous bundle stays untouched. A draft comes back as
 * text for review; this client never sends a reply.
 */

export type InboxAssistMode = 'triage' | 'draft_reply'
export type InboxAssistTone = 'friendly' | 'concise' | 'professional'
export type InboxAssistCategory = 'question' | 'praise' | 'feedback' | 'issue' | 'spam'
export type InboxAssistPriority = 'high' | 'normal' | 'low'

export interface InboxAssistResult {
    readonly mode: InboxAssistMode
    readonly category: InboxAssistCategory
    readonly needsReply: boolean
    readonly priority: InboxAssistPriority
    readonly summary: string
    readonly reply: string | null
}

export interface InboxAssistRequest {
    readonly commentId: string
    readonly publicationId?: string
    readonly mode: InboxAssistMode
    readonly tone?: InboxAssistTone
}

export class InboxAssistError extends Error {
    constructor(
        readonly code: string,
        readonly status: number,
        message: string
    ) {
        super(message)
        this.name = 'InboxAssistError'
    }
}

async function readError(response: Response): Promise<InboxAssistError> {
    try {
        const body = (await response.json()) as {
            error?: { code?: string; message?: string }
        }
        return new InboxAssistError(
            body.error?.code ?? 'inbox_assist_failed',
            response.status,
            body.error?.message ?? 'The assistant could not help with this comment.'
        )
    } catch {
        return new InboxAssistError(
            'inbox_assist_failed',
            response.status,
            'The assistant could not help with this comment.'
        )
    }
}

export async function assistInboxComment(
    projectId: string,
    request: InboxAssistRequest
): Promise<InboxAssistResult> {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/inbox/assist`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(request),
    })
    if (!response.ok) throw await readError(response)
    return (await response.json()) as InboxAssistResult
}

export type InboxAssistErrorKind = 'budget' | 'unavailable' | 'failed'

/** The plain-language bucket an assist failure shows in the inbox row. */
export function inboxAssistErrorKind(error: unknown): InboxAssistErrorKind {
    if (error instanceof InboxAssistError) {
        if (error.status === 429 || error.code === 'assistant_budget_exceeded') return 'budget'
        if (error.status === 503 || error.code === 'assistant_unavailable') return 'unavailable'
    }
    return 'failed'
}

/** Assist actions appear only for editors while the assistant is available to them. */
export function inboxAssistVisible(input: {
    readonly canReply: boolean
    readonly available: boolean
    readonly optedOut: boolean
}): boolean {
    return input.canReply && input.available && !input.optedOut
}
