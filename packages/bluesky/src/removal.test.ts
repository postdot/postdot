// cspell:ignore yihcrp
import { describe, expect, it } from 'bun:test'

import {
    BLUESKY_RECONNECT_FOR_DELETE_MESSAGE,
    deleteBlueskyPost,
    hasBlueskyDeleteScope,
    type BlueskyDeleteRecordInput,
} from './removal'

describe('hasBlueskyDeleteScope', () => {
    it('recognizes explicit delete scope and combined repo action scopes', () => {
        expect(hasBlueskyDeleteScope(['atproto', 'repo:app.bsky.feed.post?action=delete'])).toBe(
            true
        )
        expect(
            hasBlueskyDeleteScope([
                'atproto',
                'repo:app.bsky.feed.post?action=create&action=delete',
            ])
        ).toBe(true)
        expect(hasBlueskyDeleteScope(['atproto', 'transition:generic'])).toBe(true)
        expect(hasBlueskyDeleteScope(['atproto', 'repo:app.bsky.feed.post?action=create'])).toBe(
            false
        )
    })
})

describe('deleteBlueskyPost', () => {
    const did = 'did:plc:alice123'
    const uri = `at://${did}/app.bsky.feed.post/3k2yihcrp6f2c`

    it('calls com.atproto.repo.deleteRecord for a post owned by the connected DID', async () => {
        const calls: BlueskyDeleteRecordInput[] = []
        const outcome = await deleteBlueskyPost({
            uri,
            agent: {
                did,
                com: {
                    atproto: {
                        repo: {
                            async deleteRecord(params) {
                                calls.push(params)
                                return { success: true }
                            },
                        },
                    },
                },
            },
        })

        expect(outcome).toEqual({ type: 'removed' })
        expect(calls).toEqual([
            { repo: did, collection: 'app.bsky.feed.post', rkey: '3k2yihcrp6f2c' },
        ])
    })

    it('treats 404 or RecordNotFound as an idempotent removal', async () => {
        const outcome = await deleteBlueskyPost({
            uri,
            agent: {
                did,
                com: {
                    atproto: {
                        repo: {
                            async deleteRecord() {
                                throw Object.assign(new Error('Not found'), {
                                    status: 404,
                                    error: 'RecordNotFound',
                                })
                            },
                        },
                    },
                },
            },
        })

        expect(outcome).toEqual({ type: 'removed', alreadyGone: true })
    })

    it('asks the person to reconnect when Bluesky rejects with 403 or InvalidScope', async () => {
        const outcome = await deleteBlueskyPost({
            uri,
            agent: {
                did,
                com: {
                    atproto: {
                        repo: {
                            async deleteRecord() {
                                throw Object.assign(new Error('Scope missing'), {
                                    status: 403,
                                    error: 'InvalidScope',
                                })
                            },
                        },
                    },
                },
            },
        })

        expect(outcome).toEqual({
            type: 'permanent_failure',
            code: 'delete_permission_required',
            errorMessage: BLUESKY_RECONNECT_FOR_DELETE_MESSAGE,
        })
    })

    it('classifies 401 as authentication_required and timeout/5xx as ambiguous', async () => {
        const authFailure = await deleteBlueskyPost({
            uri,
            agent: {
                did,
                com: {
                    atproto: {
                        repo: {
                            async deleteRecord() {
                                throw Object.assign(new Error('Unauthorized'), { status: 401 })
                            },
                        },
                    },
                },
            },
        })
        expect(authFailure).toEqual({
            type: 'permanent_failure',
            code: 'authentication_required',
            errorMessage: 'Bluesky rejected the publisher session',
        })

        const timedOut = await deleteBlueskyPost({
            uri,
            agent: {
                did,
                com: {
                    atproto: {
                        repo: {
                            async deleteRecord() {
                                throw new DOMException('Timed out', 'TimeoutError')
                            },
                        },
                    },
                },
            },
        })
        expect(timedOut.type).toBe('ambiguous')
        if (timedOut.type === 'ambiguous') expect(timedOut.code).toBe('provider_timeout')
    })

    it('refuses to delete a URI belonging to a different DID', async () => {
        let called = false
        const outcome = await deleteBlueskyPost({
            uri: 'at://did:plc:other/app.bsky.feed.post/3k2yihcrp6f2c',
            agent: {
                did,
                com: {
                    atproto: {
                        repo: {
                            async deleteRecord() {
                                called = true
                            },
                        },
                    },
                },
            },
        })

        expect(called).toBe(false)
        expect(outcome).toEqual({
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: 'The Bluesky post does not belong to the connected account',
        })
    })
})
