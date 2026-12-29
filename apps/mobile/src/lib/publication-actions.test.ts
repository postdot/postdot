import { describe, expect, it } from 'bun:test'

import { profileRemoteTraits } from './provider-capabilities'
import {
    composePostActions,
    publicationSheetActions,
    type PublicationActionsInput,
} from './publication-actions'

const NOW = 1_700_000_000_000

function input(overrides: Partial<PublicationActionsInput> = {}): PublicationActionsInput {
    return {
        role: 'owner',
        canRemovePublishedPosts: true,
        postContextComplete: true,
        publication: {
            id: 'pub-1',
            state: 'draft',
            deliveryMode: 'automatic',
            scheduledAt: null,
            publishedAt: null,
            externalId: null,
            reviewState: 'compatible',
            remoteRemoval: null,
        },
        postPublications: [{ id: 'pub-1', state: 'draft', channelId: 'ch-1' }],
        hasHeadline: false,
        canShareOut: true,
        handedOver: false,
        canMove: true,
        hasMoveTargets: true,
        traits: profileRemoteTraits(
            { profile: { execution: { kind: 'built_in', contractId: 'mastodon' } } },
            'mastodon'
        ),
        content: { text: 'Hello' },
        connectionScopes: undefined,
        pin: null,
        awaitingApproval: false,
        quoteNeedsReview: false,
        now: NOW,
        ...overrides,
    }
}

describe('publicationSheetActions — roles and permissions', () => {
    it('shows only read-only actions to a viewer in every state', () => {
        for (const state of [
            'draft',
            'planned',
            'scheduled',
            'published',
            'failed',
            'ambiguous',
            'cancelled',
        ] as const) {
            const actions = publicationSheetActions(
                input({
                    role: 'viewer',
                    canRemovePublishedPosts: false,
                    hasHeadline: true,
                    publication: {
                        id: 'pub-1',
                        state,
                        deliveryMode: state === 'published' ? 'automatic' : 'manual',
                        scheduledAt: state === 'scheduled' ? NOW + 60_000 : null,
                        publishedAt: state === 'published' ? NOW - 60_000 : null,
                        externalId: state === 'published' ? 'ext-1' : null,
                        reviewState: 'compatible',
                    },
                    postPublications: [
                        { id: 'pub-1', state, channelId: 'ch-1' },
                        { id: 'pub-2', state: 'scheduled', channelId: 'ch-2' },
                    ],
                    pin: { externalId: 'ext-1', reason: null, pinned: false },
                })
            )
            expect(actions.canWrite).toBe(false)
            expect(actions.primary).toBeNull()
            expect(actions.canReconcileAmbiguous).toBe(false)
            expect(actions.canEditInMenu).toBe(false)
            expect(actions.canDuplicatePost).toBe(false)
            expect(actions.canShareForReview).toBe(false)
            expect(actions.canDuplicateDraft).toBe(false)
            expect(actions.canSubmitForApproval).toBe(false)
            expect(actions.canMoveChannel).toBe(false)
            expect(actions.canRemoteEdit).toBe(false)
            expect(actions.canRemotePin).toBe(false)
            expect(actions.canCancelPublication).toBe(false)
            expect(actions.canCancelAllScheduled).toBe(false)
            expect(actions.canDeleteDraft).toBe(false)
            expect(actions.canRemoteRemove).toBe(false)
            expect(actions.canDeletePost).toBe(false)
            expect(actions.canCopyTitle).toBe(true)
        }
    })

    it('offers a retry instead of toggling a pin from a failed refresh', () => {
        const base = input()
        const actions = publicationSheetActions(
            input({
                publication: { ...base.publication, state: 'published', externalId: 'ext-1' },
                pin: { externalId: 'ext-1', reason: null, pinned: true },
                pinReadFailed: true,
            })
        )
        expect(actions.canRemotePin).toBe(false)
        expect(actions.retryPinRead).toBe(true)
    })

    it('explains a blocked pin to the editor without enabling it', () => {
        const base = input()
        const published = input({
            publication: { ...base.publication, state: 'published', externalId: 'ext-1' },
            pin: { externalId: 'ext-1', reason: 'pin_permission_required', pinned: false },
        })
        const actions = publicationSheetActions(published)
        expect(actions.canRemotePin).toBe(false)
        expect(actions.pinRefusal).toBe('pin_permission_required')
        expect(publicationSheetActions({ ...published, role: 'viewer' }).pinRefusal).toBeNull()
    })

    it('hides published-post deletion and remote removal from an editor when policy disallows it', () => {
        const pub = {
            id: 'pub-1',
            state: 'published' as const,
            deliveryMode: 'automatic' as const,
            scheduledAt: null,
            publishedAt: NOW - 60_000,
            externalId: 'ext-1',
            reviewState: 'compatible' as const,
        }
        const blockedEditor = publicationSheetActions(
            input({
                role: 'editor',
                canRemovePublishedPosts: false,
                publication: pub,
                postPublications: [{ id: 'pub-1', state: 'published', channelId: 'ch-1' }],
                pin: { externalId: 'ext-1', reason: null, pinned: false },
            })
        )
        expect(blockedEditor.canRemoteEdit).toBe(true)
        expect(blockedEditor.canRemotePin).toBe(true)
        expect(blockedEditor.canDuplicatePost).toBe(true)
        expect(blockedEditor.canRemoteRemove).toBe(false)
        expect(blockedEditor.canDeletePost).toBe(false)

        const allowedEditor = publicationSheetActions(
            input({
                role: 'editor',
                canRemovePublishedPosts: true,
                publication: pub,
                postPublications: [{ id: 'pub-1', state: 'published', channelId: 'ch-1' }],
            })
        )
        expect(allowedEditor.canRemoteRemove).toBe(true)
        expect(allowedEditor.canDeletePost).toBe(true)
        expect(allowedEditor.publishedPostPublicationIds).toEqual(['pub-1'])
    })

    it('withholds delete post while post context is incomplete or a channel is sending/ambiguous', () => {
        expect(publicationSheetActions(input({ postContextComplete: false })).canDeletePost).toBe(
            false
        )
        expect(
            publicationSheetActions(
                input({
                    postPublications: [
                        { id: 'pub-1', state: 'draft', channelId: 'ch-1' },
                        { id: 'pub-2', state: 'publishing', channelId: 'ch-2' },
                    ],
                })
            ).canDeletePost
        ).toBe(false)
        expect(
            publicationSheetActions(
                input({
                    postPublications: [
                        { id: 'pub-1', state: 'draft', channelId: 'ch-1' },
                        { id: 'pub-2', state: 'ambiguous', channelId: 'ch-2' },
                    ],
                })
            ).canDeletePost
        ).toBe(false)
    })
})

describe('publicationSheetActions — per state', () => {
    it('offers edit primary and draft-specific actions for a compatible unscheduled draft', () => {
        const actions = publicationSheetActions(input())
        expect(actions.primary).toBe('edit_post')
        expect(actions.canEditInMenu).toBe(false)
        expect(actions.canDuplicatePost).toBe(true)
        expect(actions.canShareForReview).toBe(true)
        expect(actions.canDuplicateDraft).toBe(true)
        expect(actions.canSubmitForApproval).toBe(true)
        expect(actions.canMoveChannel).toBe(true)
        expect(actions.canDeleteDraft).toBe(true)
        expect(actions.canDeletePost).toBe(true)
        expect(actions.canCancelPublication).toBe(false)
    })

    it('withholds submit for approval when draft requires review or already has a scheduledAt', () => {
        expect(
            publicationSheetActions(
                input({
                    publication: {
                        id: 'pub-1',
                        state: 'draft',
                        deliveryMode: 'automatic',
                        scheduledAt: null,
                        publishedAt: null,
                        externalId: null,
                        reviewState: 'review_required',
                    },
                })
            ).canSubmitForApproval
        ).toBe(false)
        expect(
            publicationSheetActions(
                input({
                    publication: {
                        id: 'pub-1',
                        state: 'draft',
                        deliveryMode: 'automatic',
                        scheduledAt: NOW + 60_000,
                        publishedAt: null,
                        externalId: null,
                        reviewState: 'compatible',
                    },
                })
            ).canSubmitForApproval
        ).toBe(false)
    })

    it('offers cancel-all only when another scheduled channel exists on the post', () => {
        const singleScheduled = publicationSheetActions(
            input({
                publication: {
                    id: 'pub-1',
                    state: 'scheduled',
                    deliveryMode: 'automatic',
                    scheduledAt: NOW + 60_000,
                    publishedAt: null,
                    externalId: null,
                    reviewState: 'compatible',
                },
                postPublications: [{ id: 'pub-1', state: 'scheduled', channelId: 'ch-1' }],
            })
        )
        expect(singleScheduled.primary).toBe('reschedule')
        expect(singleScheduled.canEditInMenu).toBe(true)
        expect(singleScheduled.canCancelPublication).toBe(true)
        expect(singleScheduled.canCancelAllScheduled).toBe(false)

        const multiScheduled = publicationSheetActions(
            input({
                publication: {
                    id: 'pub-1',
                    state: 'scheduled',
                    deliveryMode: 'automatic',
                    scheduledAt: NOW + 60_000,
                    publishedAt: null,
                    externalId: null,
                    reviewState: 'compatible',
                },
                postPublications: [
                    { id: 'pub-1', state: 'scheduled', channelId: 'ch-1' },
                    { id: 'pub-2', state: 'scheduled', channelId: 'ch-2' },
                ],
            })
        )
        expect(multiScheduled.canCancelAllScheduled).toBe(true)
        expect(multiScheduled.scheduledPostPublicationIds).toEqual(['pub-1', 'pub-2'])
    })

    it('shows ambiguous reconcile answers directly in the sheet and suppresses other primary actions', () => {
        const actions = publicationSheetActions(
            input({
                publication: {
                    id: 'pub-1',
                    state: 'ambiguous',
                    deliveryMode: 'automatic',
                    scheduledAt: NOW - 60_000,
                    publishedAt: null,
                    externalId: null,
                    reviewState: 'compatible',
                },
                postPublications: [{ id: 'pub-1', state: 'ambiguous', channelId: 'ch-1' }],
            })
        )
        expect(actions.canReconcileAmbiguous).toBe(true)
        expect(actions.primary).toBeNull()
        expect(actions.canDeletePost).toBe(false)

        const quoteAmbiguous = publicationSheetActions(
            input({
                publication: {
                    id: 'pub-1',
                    state: 'ambiguous',
                    deliveryMode: 'automatic',
                    scheduledAt: NOW - 60_000,
                    publishedAt: null,
                    externalId: null,
                    reviewState: 'compatible',
                },
                postPublications: [{ id: 'pub-1', state: 'ambiguous', channelId: 'ch-1' }],
                quoteNeedsReview: true,
            })
        )
        expect(quoteAmbiguous.canReconcileAmbiguous).toBe(false)
    })

    it('hides move when movement.canMove is false or no target channels remain', () => {
        expect(publicationSheetActions(input({ canMove: false })).canMoveChannel).toBe(false)
        expect(publicationSheetActions(input({ hasMoveTargets: false })).canMoveChannel).toBe(false)
    })
})

describe('publicationSheetActions — platform capabilities', () => {
    it('offers one Bluesky edit before five minutes and explains when editing closes', () => {
        const published = input({
            traits: profileRemoteTraits({ execution: { kind: 'built_in', contractId: 'bluesky' } }),
            publication: {
                ...input().publication,
                state: 'published',
                publishedAt: NOW,
                externalId: 'post-1',
            },
            postPublications: [{ id: 'pub-1', state: 'published', channelId: 'ch-1' }],
        })
        const deadline = NOW + 5 * 60_000
        const open = publicationSheetActions({ ...published, now: deadline - 1 })
        expect(open.canRemoteEdit).toBe(true)
        expect(open.editRefusal).toBeNull()

        for (const closed of [
            publicationSheetActions({ ...published, now: deadline }),
            publicationSheetActions({ ...published, alreadyEdited: true }),
        ]) {
            expect(closed.canRemoteEdit).toBe(false)
            expect(closed.editRefusal).toBe('publication_edit_once_closed_hint')
        }
    })

    it('enforces Telegram 48h removal window and poll edit restriction', () => {
        const telegram = profileRemoteTraits(
            { profile: { execution: { kind: 'built_in', contractId: 'telegram' } } },
            'telegram'
        )
        const fresh = publicationSheetActions(
            input({
                traits: telegram,
                content: { text: 'Update' },
                publication: {
                    id: 'pub-1',
                    state: 'published',
                    deliveryMode: 'automatic',
                    scheduledAt: null,
                    publishedAt: NOW - 10_000,
                    externalId: 'msg-1',
                    reviewState: 'compatible',
                },
                postPublications: [{ id: 'pub-1', state: 'published', channelId: 'ch-1' }],
            })
        )
        expect(fresh.canRemoteEdit).toBe(true)
        expect(fresh.canRemoteRemove).toBe(true)

        const pollAndExpired = publicationSheetActions(
            input({
                traits: telegram,
                content: { text: 'Vote', poll: { options: ['A', 'B'] } },
                publication: {
                    id: 'pub-1',
                    state: 'published',
                    deliveryMode: 'automatic',
                    scheduledAt: null,
                    publishedAt: NOW - 49 * 60 * 60 * 1000,
                    externalId: 'msg-1',
                    reviewState: 'compatible',
                },
                postPublications: [{ id: 'pub-1', state: 'published', channelId: 'ch-1' }],
            })
        )
        expect(pollAndExpired.canRemoteEdit).toBe(false)
        expect(pollAndExpired.editRefusal).toBe('publication_edit_poll_unavailable')
        expect(pollAndExpired.canRemoteRemove).toBe(false)
    })

    it('requires instagram_basic scope for Instagram remote removal and supports Custom HTTP retraction', () => {
        const instagram = profileRemoteTraits(
            { profile: { execution: { kind: 'built_in', contractId: 'instagram' } } },
            'instagram'
        )
        const pub = {
            id: 'pub-1',
            state: 'published' as const,
            deliveryMode: 'automatic' as const,
            scheduledAt: null,
            publishedAt: NOW - 10_000,
            externalId: 'ig-1',
            reviewState: 'compatible' as const,
        }
        expect(
            publicationSheetActions(
                input({ traits: instagram, publication: pub, connectionScopes: [] })
            ).canRemoteRemove
        ).toBe(false)
        expect(
            publicationSheetActions(
                input({
                    traits: instagram,
                    publication: pub,
                    connectionScopes: ['instagram_basic'],
                })
            ).canRemoteRemove
        ).toBe(true)

        const customHttp = profileRemoteTraits({
            profile: { execution: { kind: 'declarative_http', retraction: { method: 'DELETE' } } },
        })
        expect(
            publicationSheetActions(input({ traits: customHttp, publication: pub })).canRemoteRemove
        ).toBe(true)
    })

    it('hides remote actions once removed or while removal is ambiguous/running', () => {
        const base = {
            id: 'pub-1',
            state: 'published' as const,
            deliveryMode: 'automatic' as const,
            scheduledAt: null,
            publishedAt: NOW - 10_000,
            externalId: 'ext-1',
            reviewState: 'compatible' as const,
        }
        for (const state of ['removed', 'ambiguous', 'running'] as const) {
            const actions = publicationSheetActions(
                input({
                    publication: {
                        ...base,
                        remoteRemoval: {
                            state,
                            requestedAt: state === 'removed' ? null : NOW - 5_000,
                        },
                    },
                    pin: { externalId: 'ext-1', reason: null, pinned: true },
                })
            )
            expect(actions.canRemoteEdit).toBe(false)
            expect(actions.canRemotePin).toBe(false)
            expect(actions.canRemoteRemove).toBe(false)
        }
        const failed = publicationSheetActions(
            input({
                publication: {
                    ...base,
                    remoteRemoval: { state: 'failed', requestedAt: NOW - 5_000 },
                },
                pin: { externalId: 'ext-1', reason: null, pinned: true },
            })
        )
        expect(failed.canRemoteEdit).toBe(true)
        expect(failed.canRemotePin).toBe(true)
    })
})

describe('composePostActions', () => {
    it('gates post actions by role, policy and channel states', () => {
        const viewer = composePostActions({
            role: 'viewer',
            canRemovePublishedPosts: false,
            policyLoaded: true,
            publications: [{ id: 'p1', state: 'scheduled', channelId: 'c1' }],
        })
        expect(viewer.canDuplicatePost).toBe(false)
        expect(viewer.canShareForReview).toBe(false)
        expect(viewer.canCancelAllScheduled).toBe(false)
        expect(viewer.canDeletePost).toBe(false)

        const editor = composePostActions({
            role: 'editor',
            canRemovePublishedPosts: false,
            policyLoaded: true,
            publications: [
                { id: 'p1', state: 'scheduled', channelId: 'c1' },
                { id: 'p2', state: 'published', channelId: 'c2' },
            ],
        })
        expect(editor.canDuplicatePost).toBe(true)
        expect(editor.canShareForReview).toBe(true)
        expect(editor.reviewPublicationId).toBe('p1')
        expect(editor.canCancelAllScheduled).toBe(true)
        expect(editor.scheduledPublicationIds).toEqual(['p1'])
        expect(editor.canDeletePost).toBe(false)

        const owner = composePostActions({
            role: 'owner',
            canRemovePublishedPosts: true,
            policyLoaded: true,
            publications: [
                { id: 'p1', state: 'scheduled', channelId: 'c1' },
                { id: 'p2', state: 'published', channelId: 'c2' },
            ],
        })
        expect(owner.canDeletePost).toBe(true)
        expect(owner.publishedPublicationIds).toEqual(['p2'])
    })
})

describe('publicationSheetActions — what has to happen first', () => {
    const failed = { ...input().publication, state: 'failed' as const }

    it('reconnects the channel before trying again', () => {
        expect(publicationSheetActions(input({ publication: failed })).primary).toBe('retry')
        expect(
            publicationSheetActions(input({ publication: failed, connectionNeedsRepair: true }))
                .primary
        ).toBe('reconnect')
    })

    it('does not offer another request before the approval list is known', () => {
        const unknown = publicationSheetActions(input({ awaitingApproval: null }))
        expect(unknown.canSubmitForApproval).toBe(false)
        expect(unknown.primary).toBe('edit_post')
        expect(
            publicationSheetActions(input({ awaitingApproval: false })).canSubmitForApproval
        ).toBe(true)
    })

    it('leaves the answer to a request in front, and editing in the menu', () => {
        const actions = publicationSheetActions(input({ awaitingApproval: true }))
        expect(actions.primary).toBeNull()
        expect(actions.canEditInMenu).toBe(true)
        expect(actions.canSubmitForApproval).toBe(false)
    })
})
