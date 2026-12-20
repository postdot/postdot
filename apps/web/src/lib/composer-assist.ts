import type {
    ComposerAssistAltTextProposal,
    ComposerAssistAltTextRequest,
    ComposerAssistProposal,
    ComposerAssistRequest,
} from '@postdot/core'
import { useQuery } from '@tanstack/react-query'

/**
 * Studio client for the composer writing-help routes. These are the composer's own
 * transport, like the assistant panel routes: raw fetch against the session cookie, not
 * the typed API client. Any error answers as "unavailable" so the spark buttons simply
 * stay hidden.
 */

export interface ComposerAssistStatus {
    readonly available: boolean
    readonly optedOut: boolean
    readonly usage: Readonly<Record<string, number>>
}

export class ComposerAssistError extends Error {
    constructor(
        readonly code: string,
        message: string
    ) {
        super(message)
        this.name = 'ComposerAssistError'
    }
}

async function readError(response: Response): Promise<ComposerAssistError> {
    try {
        const body = (await response.json()) as {
            error?: { code?: string; message?: string }
        }
        return new ComposerAssistError(
            body.error?.code ?? 'composer_assist_failed',
            body.error?.message ?? 'Writing help failed'
        )
    } catch {
        return new ComposerAssistError('composer_assist_failed', 'Writing help failed')
    }
}

export async function readComposerAssistStatus(): Promise<ComposerAssistStatus> {
    const response = await fetch('/api/assistant/composer-assist/status', {
        headers: { accept: 'application/json' },
    })
    if (!response.ok) {
        if (response.status === 404 || response.status === 401) {
            return { available: false, optedOut: false, usage: {} }
        }
        throw await readError(response)
    }
    return (await response.json()) as ComposerAssistStatus
}

export async function requestComposerAssistProposal(
    request: ComposerAssistRequest
): Promise<ComposerAssistProposal> {
    const response = await fetch('/api/assistant/composer-assist', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(request),
    })
    if (!response.ok) throw await readError(response)
    return (await response.json()) as ComposerAssistProposal
}

export async function requestComposerAltText(
    request: ComposerAssistAltTextRequest
): Promise<ComposerAssistAltTextProposal> {
    const response = await fetch('/api/assistant/composer-assist/alt-text', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(request),
    })
    if (!response.ok) throw await readError(response)
    return (await response.json()) as ComposerAssistAltTextProposal
}

export async function saveComposerAssistPreference(optedOut: boolean): Promise<void> {
    const response = await fetch('/api/assistant/composer-assist/preference', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ optedOut }),
    })
    if (!response.ok) throw await readError(response)
}

/** The status query every composer surface shares; cached briefly, never retried. */
export function useComposerAssistStatus() {
    return useQuery({
        queryKey: ['composer-assist-status'],
        queryFn: readComposerAssistStatus,
        staleTime: 30_000,
        retry: false,
        refetchOnWindowFocus: false,
    })
}
