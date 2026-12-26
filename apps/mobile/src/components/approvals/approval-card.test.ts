import { describe, expect, it } from 'bun:test'

import type { QueuePublication } from '../../lib/queue'
import {
    approvalCanDecide,
    approvalCardText,
    approvalInspectorTarget,
    approvalMediaCount,
    approvalNewTimeSeed,
    approvalRequestedByCaller,
    approvalThumbnail,
    approvalTimePassed,
    hasApprovalThumbnail,
} from './approval-card'

function publication(overrides: Partial<QueuePublication> = {}): QueuePublication {
    return {
        id: 'pub-1',
        postId: 'post-1',
        channelId: 'channel-1',
        channelName: 'Blog',
        channelProfileId: 'bluesky',
        state: 'scheduled',
        draftRevision: 1,
        scheduledAt: null,
        publishedAt: null,
        deliveryMode: 'automatic',
        reviewState: 'compatible',
        postTitle: 'Launch day',
        sourceExcerpt: 'The autumn release is live.',
        draftReviewState: 'compatible',
        errorMessage: null,
        mediaCount: 0,
        mediaAssetIds: [],
        externalUrl: null,
        tagIds: [],
        unresolvedCommentCount: 0,
        assigneeUserId: null,
        clientReview: null,
        ...overrides,
    }
}

describe('approvalCardText', () => {
    it('headlines a real title above the excerpt', () => {
        expect(approvalCardText(publication())).toEqual({
            title: 'Launch day',
            excerpt: 'The autumn release is live.',
        })
    })

    it('lets the excerpt carry the card when there is no title', () => {
        expect(approvalCardText(publication({ postTitle: null }))).toEqual({
            title: null,
            excerpt: 'The autumn release is live.',
        })
    })

    it('is empty when the linked publication has not loaded yet', () => {
        expect(approvalCardText(undefined)).toEqual({ title: null, excerpt: null })
    })
})

describe('approvalThumbnail and approvalMediaCount', () => {
    it('previews the first attachment and counts the rest', () => {
        const item = publication({ mediaCount: 3, mediaAssetIds: ['a', 'b', 'c'] })
        expect(approvalThumbnail(item)).toEqual({ assetId: 'a', extraCount: 2 })
        expect(hasApprovalThumbnail(item)).toBe(true)
        expect(approvalMediaCount(item)).toBe(3)
    })

    it('falls back to the asset list when the count is missing', () => {
        const item = publication({ mediaAssetIds: ['a', 'b'] })
        expect(approvalMediaCount(item)).toBe(2)
        expect(approvalThumbnail(item)).toEqual({ assetId: 'a', extraCount: 1 })
    })

    it('reports no media without a publication or attachments', () => {
        expect(approvalThumbnail(undefined)).toBeNull()
        expect(hasApprovalThumbnail(undefined)).toBe(false)
        expect(approvalMediaCount(undefined)).toBe(0)
        expect(approvalMediaCount(publication())).toBe(0)
    })
})

describe('approvalInspectorTarget', () => {
    it('returns the linked publication for inspection', () => {
        const item = publication()
        expect(approvalInspectorTarget(item)).toBe(item)
    })

    it('returns null when there is nothing to inspect', () => {
        expect(approvalInspectorTarget(undefined)).toBeNull()
    })
})

describe('approvalCanDecide', () => {
    it('never offers a decision on the caller’s own request', () => {
        expect(approvalCanDecide({ requestedByCaller: true, canDecide: false })).toBe(false)
        expect(approvalCanDecide({ requestedByCaller: true })).toBe(false)
        // Their agent asked: the server leaves the decision to them.
        expect(approvalCanDecide({ requestedByCaller: true, canDecide: true })).toBe(true)
        expect(approvalRequestedByCaller({ requestedByCaller: true })).toBe(true)
        expect(approvalRequestedByCaller({ requestedByCaller: false })).toBe(false)
        expect(approvalRequestedByCaller({})).toBe(false)
    })

    it('honours a server refusal and leaves a plain request decidable', () => {
        expect(approvalCanDecide({ canDecide: false })).toBe(false)
        expect(approvalCanDecide({ canDecide: true, requestedByCaller: false })).toBe(true)
        expect(approvalCanDecide({})).toBe(true)
    })
})

describe('approvalTimePassed', () => {
    it('reports a proposed time that has gone by, boundary included', () => {
        expect(approvalTimePassed(999, 1_000)).toBe(true)
        expect(approvalTimePassed(1_000, 1_000)).toBe(true)
        expect(approvalTimePassed(1_001, 1_000)).toBe(false)
    })
})

describe('approvalNewTimeSeed', () => {
    it('keeps the proposed time while it is still ahead', () => {
        expect(approvalNewTimeSeed(10_000, 1_000)).toBe(10_000)
    })

    it('seeds the next whole hour when the proposed time has passed, never now', () => {
        const now = 1_000
        const seed = approvalNewTimeSeed(500, now)
        expect(seed).toBeGreaterThan(now + 3_600_000 - 60_000)
        expect(seed % 60_000).toBe(0)
    })
})
