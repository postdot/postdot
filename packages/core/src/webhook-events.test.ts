import { describe, expect, it } from 'bun:test'

import {
    createWebhookTestEvent,
    isWebhookDeliveryEventType,
    isWebhookEventType,
    mapJournalEventToWebhookEvent,
    webhookEventTypes,
    webhookTestEventType,
    type WebhookEventJournalRow,
} from './webhook-events'

const occurredAt = Date.UTC(2026, 10, 19, 10, 0, 0)
const scheduledAt = Date.UTC(2026, 10, 20, 14, 30, 0)
const studioOrigin = 'https://studio.postdot.example'

function row(overrides: Partial<WebhookEventJournalRow>): WebhookEventJournalRow {
    return {
        id: 'audit-1',
        sequence: 42,
        projectId: 'project-1',
        action: 'publication.published',
        entityType: 'publication',
        entityId: 'pub-1',
        metadata: {},
        eventVersion: 1,
        createdAt: occurredAt,
        ...overrides,
    }
}

describe('webhook event catalogue and journal mapping', () => {
    it('exports the exact SPEC-014 version 1 event catalogue', () => {
        expect(webhookEventTypes).toEqual([
            'post.created',
            'post.updated',
            'post.deleted',
            'post.restored',
            'publication.scheduled',
            'publication.cancelled',
            'publication.review_requested',
            'publication.review_decided',
            'publication.due',
            'publication.published',
            'publication.removed',
            'publication.failed',
            'publication.needs_review',
        ])
        expect(isWebhookEventType('publication.due')).toBe(true)
        expect(isWebhookEventType('publication.removed')).toBe(true)
        expect(isWebhookEventType('channel.created')).toBe(false)
    })

    it('maps publication.removed to an identifier-only webhook event', () => {
        const event = mapJournalEventToWebhookEvent(
            row({
                id: 'a-pub-removed',
                action: 'publication.removed',
                entityType: 'publication',
                entityId: 'pub-42',
                metadata: {
                    postId: 'post-9',
                    channelId: 'ch-3',
                    deliveryMode: 'automatic',
                    externalUrl: 'https://mastodon.example/@user/123',
                },
            })
        )
        expect(event).toMatchObject({
            type: 'publication.removed',
            data: {
                postId: 'post-9',
                publicationId: 'pub-42',
                channelId: 'ch-3',
                state: 'removed',
                deliveryMode: 'automatic',
                externalUrl: 'https://mastodon.example/@user/123',
            },
        })
    })

    it('maps post deletion and restoration to identifier-only events', () => {
        for (const action of ['post.deleted', 'post.restored'] as const) {
            const event = mapJournalEventToWebhookEvent(
                row({
                    id: `a-${action}`,
                    action,
                    entityType: 'post',
                    entityId: 'post-7',
                    metadataJson: JSON.stringify({ publicationCount: 2, states: { published: 1 } }),
                })
            )
            expect(event).toMatchObject({ type: action, data: { postId: 'post-7' } })
            expect(Object.keys(event?.data ?? {})).toEqual(['postId'])
        }
        expect(
            mapJournalEventToWebhookEvent(
                row({ action: 'post.purged', entityType: 'post', entityId: 'post-7' })
            )
        ).toBeNull()
    })

    it('maps post.created and post.source.updated without leaking titles, text or media', () => {
        const created = mapJournalEventToWebhookEvent(
            row({
                id: 'a-post-created',
                action: 'post.created',
                entityType: 'post',
                entityId: 'post-99',
                metadataJson: JSON.stringify({
                    title: 'Confidential launch draft title',
                    text: 'Secret body text',
                    media: [{ assetId: 'asset-1' }],
                }),
                metadata: undefined,
            }),
            { studioOrigin }
        )

        expect(created).toEqual({
            id: 'evt_a-post-created',
            type: 'post.created',
            createdAt: '2026-11-19T10:00:00.000Z',
            projectId: 'project-1',
            data: { postId: 'post-99' },
            links: {
                studio: 'https://studio.postdot.example/dashboard/projects/project-1/queue',
                api: '/api/projects/project-1/posts/post-99',
            },
        })
        const serializedCreated = JSON.stringify(created)
        expect(serializedCreated).not.toContain('Confidential')
        expect(serializedCreated).not.toContain('Secret body')
        expect(serializedCreated).not.toContain('asset-1')

        const updated = mapJournalEventToWebhookEvent(
            row({
                id: 'evt_already-prefixed',
                action: 'post.source.updated',
                entityType: 'post',
                entityId: 'post-99',
                metadata: {
                    fromSourceRevision: 1,
                    toSourceRevision: 2,
                    title: 'Updated title should never appear',
                },
            }),
            { studioOrigin }
        )

        expect(updated).toEqual({
            id: 'evt_already-prefixed',
            type: 'post.updated',
            createdAt: '2026-11-19T10:00:00.000Z',
            projectId: 'project-1',
            data: { postId: 'post-99' },
            links: {
                studio: 'https://studio.postdot.example/dashboard/projects/project-1/queue',
                api: '/api/projects/project-1/posts/post-99',
            },
        })
        expect(JSON.stringify(updated)).not.toContain('Updated title')
    })

    it('maps scheduling events and ignores unscheduled promotions or drafts', () => {
        const promotedScheduled = mapJournalEventToWebhookEvent(
            row({
                id: 'a-promoted',
                action: 'publication.target_promoted',
                metadata: {
                    targetRevisionId: 'rev-1',
                    sequence: 1,
                    scheduledAt,
                    deliveryMode: 'automatic',
                    provider: 'bluesky',
                },
            }),
            { studioOrigin }
        )
        expect(promotedScheduled).toEqual({
            id: 'evt_a-promoted',
            type: 'publication.scheduled',
            createdAt: '2026-11-19T10:00:00.000Z',
            projectId: 'project-1',
            data: {
                postId: null,
                publicationId: 'pub-1',
                channelId: null,
                state: 'scheduled',
                scheduledAt: '2026-11-20T14:30:00.000Z',
                deliveryMode: 'automatic',
                externalUrl: null,
            },
            links: {
                studio: 'https://studio.postdot.example/dashboard/projects/project-1/publications/pub-1',
                api: '/api/projects/project-1/publications/pub-1',
            },
        })

        // Draft promotion for approval has scheduledAt: null and must NOT fire publication.scheduled.
        expect(
            mapJournalEventToWebhookEvent(
                row({
                    action: 'publication.target_promoted',
                    metadata: { scheduledAt: null, deliveryMode: 'manual' },
                })
            )
        ).toBeNull()

        const rescheduled = mapJournalEventToWebhookEvent(
            row({
                id: 'a-rescheduled',
                action: 'publication.rescheduled',
                metadata: {
                    fromScheduledAt: occurredAt,
                    scheduledAt,
                    deliveryMode: 'manual',
                },
            })
        )
        expect(rescheduled?.type).toBe('publication.scheduled')
        expect(rescheduled?.data).toEqual({
            postId: null,
            publicationId: 'pub-1',
            channelId: null,
            state: 'scheduled',
            scheduledAt: '2026-11-20T14:30:00.000Z',
            deliveryMode: 'manual',
            externalUrl: null,
        })

        // publication.created maps to publication.scheduled only when scheduled at creation time.
        const createdScheduled = mapJournalEventToWebhookEvent(
            row({
                id: 'a-pub-created',
                action: 'publication.created',
                metadata: {
                    channelId: 'ch-1',
                    scheduledAt,
                    state: 'scheduled',
                    deliveryMode: 'manual',
                },
            })
        )
        expect(createdScheduled?.type).toBe('publication.scheduled')
        expect(createdScheduled?.data).toMatchObject({
            channelId: 'ch-1',
            state: 'scheduled',
            scheduledAt: '2026-11-20T14:30:00.000Z',
            deliveryMode: 'manual',
        })

        expect(
            mapJournalEventToWebhookEvent(
                row({
                    action: 'publication.created',
                    metadata: {
                        channelId: 'ch-1',
                        scheduledAt: null,
                        state: 'draft',
                        deliveryMode: 'manual',
                    },
                })
            )
        ).toBeNull()
    })

    it('maps cancellation, approval workflow, and due manual publication events', () => {
        const cancelled = mapJournalEventToWebhookEvent(
            row({
                id: 'a-cancel',
                action: 'publication.cancelled',
                metadata: {
                    fromState: 'scheduled',
                    toState: 'cancelled',
                    scheduledAt,
                    deliveryMode: 'automatic',
                    provider: 'mastodon',
                },
            })
        )
        expect(cancelled?.type).toBe('publication.cancelled')
        expect(cancelled?.data).toEqual({
            postId: null,
            publicationId: 'pub-1',
            channelId: null,
            state: 'cancelled',
            scheduledAt: '2026-11-20T14:30:00.000Z',
            deliveryMode: 'automatic',
            externalUrl: null,
        })
        // Companion execution cancellation is suppressed to avoid duplicate cancellation events.
        expect(
            mapJournalEventToWebhookEvent(
                row({
                    action: 'publication.execution.cancelled',
                    metadata: { toState: 'cancelled', lifecycleEvent: 'publication.cancelled' },
                })
            )
        ).toBeNull()

        const reviewRequested = mapJournalEventToWebhookEvent(
            row({
                id: 'a-req',
                action: 'publication.approval_requested',
                metadata: {
                    requestId: 'req-1',
                    targetRevisionId: 'rev-1',
                    proposedScheduledAt: scheduledAt,
                },
            })
        )
        expect(reviewRequested?.type).toBe('publication.review_requested')
        expect(reviewRequested?.data).toEqual({
            postId: null,
            publicationId: 'pub-1',
            channelId: null,
            state: 'pending_review',
            scheduledAt: '2026-11-20T14:30:00.000Z',
            deliveryMode: null,
            externalUrl: null,
        })

        const approved = mapJournalEventToWebhookEvent(
            row({
                id: 'a-app',
                action: 'publication.approval_approved',
                metadata: {
                    requestId: 'req-1',
                    proposedScheduledAt: scheduledAt,
                    scheduledAt,
                },
            })
        )
        expect(approved?.type).toBe('publication.review_decided')
        expect(approved?.data).toEqual({
            postId: null,
            publicationId: 'pub-1',
            channelId: null,
            state: 'scheduled',
            scheduledAt: '2026-11-20T14:30:00.000Z',
            deliveryMode: null,
            externalUrl: null,
            decision: 'approved',
        })

        const rejected = mapJournalEventToWebhookEvent(
            row({
                id: 'a-rej',
                action: 'publication.approval_rejected',
                metadata: {
                    requestId: 'req-1',
                    rejectionReason: 'Private reviewer note must not leak',
                },
            })
        )
        expect(rejected?.type).toBe('publication.review_decided')
        expect(rejected?.data).toEqual({
            postId: null,
            publicationId: 'pub-1',
            channelId: null,
            state: 'draft',
            scheduledAt: null,
            deliveryMode: null,
            externalUrl: null,
            decision: 'rejected',
        })
        expect(JSON.stringify(rejected)).not.toContain('Private reviewer note')

        const due = mapJournalEventToWebhookEvent(
            row({
                id: 'a-due',
                action: 'publication.due',
                metadata: {
                    postId: 'post-7',
                    channelId: 'ch-manual',
                    state: 'ready',
                    scheduledAt,
                    deliveryMode: 'manual',
                },
            }),
            { studioOrigin }
        )
        expect(due).toEqual({
            id: 'evt_a-due',
            type: 'publication.due',
            createdAt: '2026-11-19T10:00:00.000Z',
            projectId: 'project-1',
            data: {
                postId: 'post-7',
                publicationId: 'pub-1',
                channelId: 'ch-manual',
                state: 'ready',
                scheduledAt: '2026-11-20T14:30:00.000Z',
                deliveryMode: 'manual',
                externalUrl: null,
            },
            links: {
                studio: 'https://studio.postdot.example/dashboard/projects/project-1/publications/pub-1',
                api: '/api/projects/project-1/publications/pub-1',
            },
        })
    })

    it('maps published, final failed, needs_review, and reconciled outcomes accurately', () => {
        const manualPublished = mapJournalEventToWebhookEvent(
            row({
                id: 'a-man-pub',
                action: 'publication.published',
                metadata: {
                    fromState: 'ready',
                    toState: 'published',
                    externalId: 'ext-1',
                    externalUrl: 'https://social.example/posts/123',
                    deliveryMode: 'manual',
                    provider: 'manual',
                },
            })
        )
        expect(manualPublished?.type).toBe('publication.published')
        expect(manualPublished?.data).toEqual({
            postId: null,
            publicationId: 'pub-1',
            channelId: null,
            state: 'published',
            scheduledAt: null,
            deliveryMode: 'manual',
            externalUrl: 'https://social.example/posts/123',
        })

        const autoPublished = mapJournalEventToWebhookEvent(
            row({
                id: 'a-auto-pub',
                action: 'publication.execution.succeeded',
                metadata: {
                    fromState: 'publishing',
                    toState: 'published',
                    deliveryMode: 'automatic',
                    runAt: scheduledAt,
                    externalUrl: 'https://bsky.app/profile/example/post/abc',
                },
            })
        )
        expect(autoPublished?.type).toBe('publication.published')
        expect(autoPublished?.data).toMatchObject({
            state: 'published',
            deliveryMode: 'automatic',
            scheduledAt: '2026-11-20T14:30:00.000Z',
            externalUrl: 'https://bsky.app/profile/example/post/abc',
        })

        // Final failure maps to publication.failed.
        const finalFailed = mapJournalEventToWebhookEvent(
            row({
                id: 'a-fail',
                action: 'publication.execution.failed',
                metadata: {
                    fromState: 'publishing',
                    toState: 'failed',
                    outcome: 'permanent_failure',
                    deliveryMode: 'automatic',
                    runAt: scheduledAt,
                    errorMessage: '401 Unauthorized token',
                },
            })
        )
        expect(finalFailed?.type).toBe('publication.failed')
        expect(finalFailed?.data).toEqual({
            postId: null,
            publicationId: 'pub-1',
            channelId: null,
            state: 'failed',
            scheduledAt: '2026-11-20T14:30:00.000Z',
            deliveryMode: 'automatic',
            externalUrl: null,
        })
        expect(JSON.stringify(finalFailed)).not.toContain('401 Unauthorized')

        // Non-final failures / retries must NOT emit publication.failed.
        expect(
            mapJournalEventToWebhookEvent(
                row({
                    action: 'publication.execution.retry_scheduled',
                    metadata: { toState: 'ready', retryAt: scheduledAt + 60_000 },
                })
            )
        ).toBeNull()
        expect(
            mapJournalEventToWebhookEvent(
                row({
                    action: 'publication.execution.failed',
                    metadata: { toState: 'ready', retryAt: scheduledAt + 60_000 },
                })
            )
        ).toBeNull()
        expect(
            mapJournalEventToWebhookEvent(
                row({
                    action: 'publication.execution.failed',
                    metadata: { retryable: true },
                })
            )
        ).toBeNull()

        // Ambiguous outcomes map to publication.needs_review.
        const ambiguous = mapJournalEventToWebhookEvent(
            row({
                id: 'a-amb',
                action: 'publication.execution.ambiguous',
                metadata: {
                    fromState: 'publishing',
                    toState: 'ambiguous',
                    deliveryMode: 'automatic',
                    runAt: scheduledAt,
                },
            })
        )
        expect(ambiguous?.type).toBe('publication.needs_review')
        expect(ambiguous?.data).toMatchObject({ state: 'ambiguous' })

        const ambiguityRecovered = mapJournalEventToWebhookEvent(
            row({
                id: 'a-amb-rec',
                action: 'publication.execution.ambiguity_recovered',
                metadata: {
                    fromState: 'publishing',
                    toState: 'ambiguous',
                    deliveryMode: 'automatic',
                    runAt: scheduledAt,
                },
            })
        )
        expect(ambiguityRecovered?.type).toBe('publication.needs_review')

        // Reconciled outcomes map to published or failed.
        const reconciledPub = mapJournalEventToWebhookEvent(
            row({
                id: 'a-rec-pub',
                action: 'publication.reconciled',
                metadata: {
                    fromState: 'ambiguous',
                    toState: 'published',
                    deliveryMode: 'automatic',
                    externalUrl: 'https://mastodon.example/@user/1',
                },
            })
        )
        expect(reconciledPub?.type).toBe('publication.published')
        expect(reconciledPub?.data).toMatchObject({
            externalUrl: 'https://mastodon.example/@user/1',
        })

        const reconciledFail = mapJournalEventToWebhookEvent(
            row({
                id: 'a-rec-fail',
                action: 'publication.reconciled',
                metadata: {
                    fromState: 'ambiguous',
                    toState: 'failed',
                    deliveryMode: 'automatic',
                },
            })
        )
        expect(reconciledFail?.type).toBe('publication.failed')
    })

    it('returns null for workspace-scoped events, non-v1 events, and unmapped internal actions', () => {
        expect(mapJournalEventToWebhookEvent(row({ projectId: null }))).toBeNull()
        expect(mapJournalEventToWebhookEvent(row({ eventVersion: 2 }))).toBeNull()
        expect(
            mapJournalEventToWebhookEvent(row({ action: 'channel.created', entityType: 'channel' }))
        ).toBeNull()
        expect(
            mapJournalEventToWebhookEvent(row({ action: 'publication.execution.claimed' }))
        ).toBeNull()
        expect(
            mapJournalEventToWebhookEvent(row({ action: 'publication.tags_replaced' }))
        ).toBeNull()
    })

    it('builds synthetic webhook.test events outside the subscribable event catalogue', () => {
        expect(isWebhookEventType(webhookTestEventType)).toBe(false)
        expect(isWebhookDeliveryEventType(webhookTestEventType)).toBe(true)

        const testEvent = createWebhookTestEvent({
            id: 'test-1',
            projectId: 'project-1',
            webhookId: 'wh-1',
            createdAt: occurredAt,
            studioOrigin,
        })
        expect(testEvent).toEqual({
            id: 'evt_test-1',
            type: 'webhook.test',
            createdAt: '2026-11-19T10:00:00.000Z',
            projectId: 'project-1',
            data: {
                webhookId: 'wh-1',
                message: 'Test event from Postdot.',
            },
            links: {
                studio: 'https://studio.postdot.example/dashboard/projects/project-1/settings',
                api: '/api/projects/project-1/webhooks/wh-1',
            },
        })
    })
})
