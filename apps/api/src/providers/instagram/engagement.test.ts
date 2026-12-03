import { describe, expect, test } from 'bun:test'

import type { ExternalEffectOutcome } from '@postdot/core'
import { INSTAGRAM_UNIFIED_COMMENTS_PERMISSION } from '@postdot/instagram'

import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { EngagementContext, PreparedFirstComment } from '../engagement-contract'
import { instagramEngagement } from './engagement'

const pageToken = 'synthetic-instagram-token'

function context(input: {
    readonly accountId?: string
    readonly scopes?: readonly string[]
    readonly eligible?: boolean
    readonly response?: () => Response
}) {
    const requests: { url: URL; init?: RequestInit }[] = []
    let dispatched = 0
    const publisher = {
        instagramFetcher: async (url: string | URL | Request, init?: RequestInit) => {
            requests.push({ url: new URL(String(url)), init })
            return input.response?.() ?? Response.json({ id: '17895695668004999' })
        },
        credentialStore: {
            withPublisherCredentialRefresh: async (
                _projectId: string,
                _credentialId: string,
                callback: (value: unknown) => Promise<unknown>
            ) =>
                callback({
                    credential: {
                        externalAccountId: input.accountId ?? '1234567890',
                        scopes: input.scopes ?? [
                            'instagram_basic',
                            'instagram_content_publish',
                            INSTAGRAM_UNIFIED_COMMENTS_PERMISSION,
                        ],
                    },
                    secrets: {
                        accessToken: pageToken,
                        providerSession: JSON.stringify({
                            graphOrigin: 'https://graph.facebook.com',
                        }),
                    },
                }),
        },
    } as unknown as PublisherRuntime
    const value: EngagementContext = {
        publisher,
        signal: new AbortController().signal,
        now: 1_800_000_000_000,
        stillEligible: async () => input.eligible ?? true,
        onDispatch: () => {
            dispatched += 1
        },
    }
    return {
        value,
        requests,
        get dispatched() {
            return dispatched
        },
    }
}

const work = {
    projectId: 'project-1',
    credentialId: 'credential-1',
    accountId: '1234567890',
    rootUri: '17895695668004550',
    text: 'First comment from Postdot',
} as unknown as PreparedFirstComment

describe('Instagram engagement', () => {
    test('a first comment posts once to the post comments edge with the token in a header', async () => {
        const ctx = context({})
        expect(await instagramEngagement.firstComment(work, ctx.value)).toEqual({
            type: 'published',
            externalId: '17895695668004999',
        })
        expect(ctx.dispatched).toBe(1)
        expect(ctx.requests).toHaveLength(1)
        expect(ctx.requests[0]!.url.pathname).toEndWith('/17895695668004550/comments')
        expect(ctx.requests[0]!.url.origin).toBe('https://graph.facebook.com')
        expect(ctx.requests[0]!.url.toString()).not.toContain(pageToken)
    })

    test('refuses without a request when the account changed, the scope is missing or the work is stale', async () => {
        const cases: [Parameters<typeof context>[0], string][] = [
            [
                { accountId: '5555555555' },
                'The confirmed publication does not belong to the connected Instagram account',
            ],
            [
                { scopes: ['instagram_basic', 'instagram_content_publish'] },
                'Reconnect the Instagram account with permission to manage comments',
            ],
            [{ eligible: false }, 'The first comment is no longer eligible for dispatch'],
        ]
        for (const [input, errorMessage] of cases) {
            const ctx = context(input)
            const outcome: ExternalEffectOutcome = await instagramEngagement.firstComment(
                work,
                ctx.value
            )
            expect(outcome).toEqual({
                type: 'permanent_failure',
                effectOccurred: false,
                errorMessage,
            })
            expect(ctx.requests).toHaveLength(0)
            expect(ctx.dispatched).toBe(0)
        }
    })

    test('a lost response after sending stays uncertain and Business Use Case throttles stay retryable', async () => {
        const lost = context({
            response: () => {
                throw new TypeError('connection reset')
            },
        })
        expect(await instagramEngagement.firstComment(work, lost.value)).toMatchObject({
            type: 'ambiguous',
        })
        const throttled = context({
            response: () =>
                Response.json({ error: { code: 80_001, message: 'throttled' } }, { status: 400 }),
        })
        expect(await instagramEngagement.firstComment(work, throttled.value)).toEqual({
            type: 'retryable_failure',
            effectOccurred: false,
            errorMessage: 'Instagram rate limited the comment request',
        })
    })
})
