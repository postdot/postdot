import { describe, expect, test } from 'bun:test'

import type { ExternalEffectOutcome } from '@postdot/core'
import { FACEBOOK_COMMENT_WRITE_PERMISSION, FACEBOOK_PUBLISH_PERMISSIONS } from '@postdot/facebook'

import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { EngagementContext, PreparedFirstComment } from '../engagement-contract'
import { facebookEngagement } from './engagement'

const pageToken = 'synthetic-facebook-page-token'

function context(input: {
    readonly accountId?: string
    readonly scopes?: readonly string[]
    readonly eligible?: boolean
    readonly response?: () => Response
}) {
    const requests: { url: URL; init?: RequestInit }[] = []
    let dispatched = 0
    const publisher = {
        facebookFetcher: async (url: string | URL | Request, init?: RequestInit) => {
            requests.push({ url: new URL(String(url)), init })
            return input.response?.() ?? Response.json({ id: '9876543210_2001' })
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
                            ...FACEBOOK_PUBLISH_PERMISSIONS,
                            FACEBOOK_COMMENT_WRITE_PERMISSION,
                        ],
                    },
                    secrets: { accessToken: pageToken },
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
    rootUri: '1234567890_9876543210',
    text: 'First comment from Postdot',
} as unknown as PreparedFirstComment

describe('Facebook Page engagement', () => {
    test('a first comment posts once to the post comments edge with the Page token in a header', async () => {
        const ctx = context({})
        expect(await facebookEngagement.firstComment(work, ctx.value)).toEqual({
            type: 'published',
            externalId: '9876543210_2001',
        })
        expect(ctx.dispatched).toBe(1)
        expect(ctx.requests).toHaveLength(1)
        expect(ctx.requests[0]!.url.pathname).toEndWith('/1234567890_9876543210/comments')
        expect(ctx.requests[0]!.url.toString()).not.toContain(pageToken)
    })

    test('refuses without a request when the account changed, the scope is missing or the work is stale', async () => {
        const cases: [Parameters<typeof context>[0], string][] = [
            [
                { accountId: '5555555555' },
                'The confirmed publication does not belong to the connected Facebook Page',
            ],
            [
                { scopes: FACEBOOK_PUBLISH_PERMISSIONS },
                'Reconnect the Facebook Page with permission to manage comments',
            ],
            [{ eligible: false }, 'The comment is no longer eligible for dispatch'],
        ]
        for (const [input, errorMessage] of cases) {
            const ctx = context(input)
            const outcome: ExternalEffectOutcome = await facebookEngagement.firstComment(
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
        expect(await facebookEngagement.firstComment(work, lost.value)).toMatchObject({
            type: 'ambiguous',
        })
        const throttled = context({
            response: () =>
                Response.json({ error: { code: 80_001, message: 'throttled' } }, { status: 400 }),
        })
        expect(await facebookEngagement.firstComment(work, throttled.value)).toEqual({
            type: 'retryable_failure',
            effectOccurred: false,
            errorMessage: 'Facebook rate limited the comment request',
        })
    })
})
