import { afterEach, describe, expect, test } from 'bun:test'

import {
    assistInboxComment,
    InboxAssistError,
    inboxAssistErrorKind,
    inboxAssistVisible,
} from './inbox-assist-api'

const originalFetch = globalThis.fetch

afterEach(() => {
    globalThis.fetch = originalFetch
})

describe('inboxAssistVisible', () => {
    test('shows only for editors while the assistant is available and not opted out', () => {
        expect(inboxAssistVisible({ canReply: true, available: true, optedOut: false })).toBe(true)
        expect(inboxAssistVisible({ canReply: false, available: true, optedOut: false })).toBe(
            false
        )
        expect(inboxAssistVisible({ canReply: true, available: false, optedOut: false })).toBe(
            false
        )
        expect(inboxAssistVisible({ canReply: true, available: true, optedOut: true })).toBe(false)
    })
})

describe('inboxAssistErrorKind', () => {
    test('maps the budget cap and the unconfigured assistant to their own messages', () => {
        expect(
            inboxAssistErrorKind(new InboxAssistError('assistant_budget_exceeded', 429, 'used up'))
        ).toBe('budget')
        expect(
            inboxAssistErrorKind(new InboxAssistError('assistant_unavailable', 503, 'off'))
        ).toBe('unavailable')
        expect(inboxAssistErrorKind(new InboxAssistError('inbox_assist_failed', 502, 'down'))).toBe(
            'failed'
        )
        expect(inboxAssistErrorKind(new Error('network down'))).toBe('failed')
        expect(inboxAssistErrorKind(null)).toBe('failed')
    })
})

describe('assistInboxComment', () => {
    test('posts to the project inbox assist route and reads the result', async () => {
        const seen: { url: string; init?: RequestInit }[] = []
        globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
            seen.push({ url: String(input), init })
            return Response.json({
                mode: 'triage',
                category: 'spam',
                needsReply: false,
                priority: 'low',
                summary: 'Advertises a giveaway.',
                reply: null,
            })
        }) as typeof fetch
        const result = await assistInboxComment('project 1', {
            commentId: 'at://example/one',
            publicationId: 'publication-1',
            mode: 'draft_reply',
            tone: 'concise',
        })
        expect(result.category).toBe('spam')
        expect(seen).toHaveLength(1)
        expect(seen[0]!.url).toBe('/api/projects/project%201/inbox/assist')
        expect(seen[0]!.init?.method).toBe('POST')
        expect(JSON.parse(String(seen[0]!.init?.body))).toEqual({
            commentId: 'at://example/one',
            publicationId: 'publication-1',
            mode: 'draft_reply',
            tone: 'concise',
        })
    })

    test('a budget refusal surfaces its code and status for the inbox row', async () => {
        globalThis.fetch = (async () =>
            Response.json(
                { error: { code: 'assistant_budget_exceeded', message: 'used up' } },
                { status: 429 }
            )) as unknown as typeof fetch
        const error = await assistInboxComment('project-1', {
            commentId: 'one',
            mode: 'triage',
        }).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(InboxAssistError)
        expect(inboxAssistErrorKind(error)).toBe('budget')
    })
})
