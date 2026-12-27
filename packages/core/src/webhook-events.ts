import type { DeliveryMode } from './model'

export const webhookEventTypes = [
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
] as const

export type WebhookEventType = (typeof webhookEventTypes)[number]

export const webhookTestEventType = 'webhook.test' as const

export const webhookDeliveryEventTypes = [...webhookEventTypes, webhookTestEventType] as const

export type WebhookDeliveryEventType = (typeof webhookDeliveryEventTypes)[number]

const webhookEventTypeSet = new Set<string>(webhookEventTypes)
const webhookDeliveryEventTypeSet = new Set<string>(webhookDeliveryEventTypes)

export function isWebhookEventType(value: string): value is WebhookEventType {
    return webhookEventTypeSet.has(value)
}

export function isWebhookDeliveryEventType(value: string): value is WebhookDeliveryEventType {
    return webhookDeliveryEventTypeSet.has(value)
}

export interface WebhookEventJournalRow {
    readonly id: string
    readonly sequence?: number
    readonly projectId: string | null
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadata?: Readonly<Record<string, unknown>> | null
    readonly metadataJson?: string | null
    readonly eventVersion?: number
    readonly createdAt: number
}

export interface MapJournalEventToWebhookOptions {
    readonly studioOrigin?: string | null
}

export interface WebhookEventLinks {
    readonly studio: string
    readonly api: string
}

export interface WebhookEventPostData {
    readonly postId: string
}

export interface WebhookEventPublicationData {
    readonly postId: string | null
    readonly publicationId: string
    readonly channelId: string | null
    readonly state: string | null
    readonly scheduledAt: string | null
    readonly deliveryMode: DeliveryMode | null
    readonly externalUrl: string | null
    readonly decision?: 'approved' | 'rejected'
}

export interface WebhookEventTestData {
    readonly webhookId: string
    readonly message: string
}

export type WebhookEventData =
    | WebhookEventPostData
    | WebhookEventPublicationData
    | WebhookEventTestData

export interface WebhookPublicEvent {
    readonly id: string
    readonly type: WebhookDeliveryEventType
    readonly createdAt: string
    readonly projectId: string
    readonly data: WebhookEventData
    readonly links: WebhookEventLinks
}

export interface CreateWebhookTestEventInput {
    readonly id: string
    readonly projectId: string
    readonly webhookId: string
    readonly createdAt: number
    readonly studioOrigin?: string | null
}

export function createWebhookTestEvent(input: CreateWebhookTestEventInput): WebhookPublicEvent {
    const eventId = input.id.startsWith('evt_') ? input.id : `evt_${input.id}`
    const encodedProject = encodeURIComponent(input.projectId)
    const encodedWebhook = encodeURIComponent(input.webhookId)
    return {
        id: eventId,
        type: webhookTestEventType,
        createdAt: new Date(input.createdAt).toISOString(),
        projectId: input.projectId,
        data: {
            webhookId: input.webhookId,
            message: 'Test event from Postdot.',
        },
        links: {
            studio: buildStudioUrl(
                `/dashboard/projects/${encodedProject}/settings`,
                input.studioOrigin
            ),
            api: `/api/projects/${encodedProject}/webhooks/${encodedWebhook}`,
        },
    }
}

/**
 * Pure mapper from an internal `audit_events` journal row to zero or one
 * stable public webhook event (SPEC-014).
 *
 * Payloads are strictly allow-listed to thin identifiers, states, timestamps,
 * delivery mode, external URL and links. Post text, titles and media are never
 * included.
 */
export function mapJournalEventToWebhookEvent(
    row: WebhookEventJournalRow,
    options: MapJournalEventToWebhookOptions = {}
): WebhookPublicEvent | null {
    if (row.projectId === null || row.projectId.trim().length === 0) return null
    if (row.eventVersion !== undefined && row.eventVersion !== 1) return null
    if (row.id.trim().length === 0 || row.entityId.trim().length === 0) return null
    if (!Number.isSafeInteger(row.createdAt) || row.createdAt < 0) return null

    const metadata = parseMetadata(row)
    const eventId = row.id.startsWith('evt_') ? row.id : `evt_${row.id}`
    const createdAt = new Date(row.createdAt).toISOString()
    const projectId = row.projectId

    if (row.entityType === 'post') {
        if (row.action === 'post.created') {
            return {
                id: eventId,
                type: 'post.created',
                createdAt,
                projectId,
                data: { postId: row.entityId },
                links: buildPostLinks(projectId, row.entityId, options.studioOrigin),
            }
        }
        if (row.action === 'post.deleted' || row.action === 'post.restored') {
            return {
                id: eventId,
                type: row.action,
                createdAt,
                projectId,
                data: { postId: row.entityId },
                links: buildPostLinks(projectId, row.entityId, options.studioOrigin),
            }
        }
        if (row.action === 'post.source.updated') {
            return {
                id: eventId,
                type: 'post.updated',
                createdAt,
                projectId,
                data: { postId: row.entityId },
                links: buildPostLinks(projectId, row.entityId, options.studioOrigin),
            }
        }
        return null
    }

    if (row.entityType !== 'publication') return null

    const publicationId = row.entityId
    const links = buildPublicationLinks(projectId, publicationId, options.studioOrigin)

    switch (row.action) {
        case 'publication.created': {
            const scheduledAt = optionalIsoTimestamp(metadata.scheduledAt)
            if (scheduledAt === null) return null
            if (metadata.state !== undefined && metadata.state !== 'scheduled') return null
            return {
                id: eventId,
                type: 'publication.scheduled',
                createdAt,
                projectId,
                data: publicationData(publicationId, metadata, {
                    state: 'scheduled',
                    scheduledAt,
                    externalUrl: null,
                }),
                links,
            }
        }

        case 'publication.target_promoted': {
            const scheduledAt = optionalIsoTimestamp(metadata.scheduledAt)
            if (scheduledAt === null) return null
            return {
                id: eventId,
                type: 'publication.scheduled',
                createdAt,
                projectId,
                data: publicationData(publicationId, metadata, {
                    state: 'scheduled',
                    scheduledAt,
                    externalUrl: null,
                }),
                links,
            }
        }

        case 'publication.rescheduled': {
            const scheduledAt = optionalIsoTimestamp(metadata.scheduledAt)
            if (scheduledAt === null) return null
            return {
                id: eventId,
                type: 'publication.scheduled',
                createdAt,
                projectId,
                data: publicationData(publicationId, metadata, {
                    state: 'scheduled',
                    scheduledAt,
                    externalUrl: null,
                }),
                links,
            }
        }

        case 'publication.cancelled': {
            return {
                id: eventId,
                type: 'publication.cancelled',
                createdAt,
                projectId,
                data: publicationData(publicationId, metadata, {
                    state: optionalNonBlankString(metadata.toState) ?? 'cancelled',
                    scheduledAt: optionalIsoTimestamp(metadata.scheduledAt),
                    externalUrl: null,
                }),
                links,
            }
        }

        case 'publication.approval_requested': {
            return {
                id: eventId,
                type: 'publication.review_requested',
                createdAt,
                projectId,
                data: publicationData(publicationId, metadata, {
                    state: 'pending_review',
                    scheduledAt: optionalIsoTimestamp(
                        metadata.proposedScheduledAt ?? metadata.scheduledAt
                    ),
                    externalUrl: null,
                }),
                links,
            }
        }

        case 'publication.approval_approved': {
            return {
                id: eventId,
                type: 'publication.review_decided',
                createdAt,
                projectId,
                data: {
                    ...publicationData(publicationId, metadata, {
                        state: 'scheduled',
                        scheduledAt: optionalIsoTimestamp(
                            metadata.scheduledAt ?? metadata.proposedScheduledAt
                        ),
                        externalUrl: null,
                    }),
                    decision: 'approved',
                },
                links,
            }
        }

        case 'publication.approval_rejected': {
            return {
                id: eventId,
                type: 'publication.review_decided',
                createdAt,
                projectId,
                data: {
                    ...publicationData(publicationId, metadata, {
                        state: 'draft',
                        scheduledAt: optionalIsoTimestamp(metadata.scheduledAt),
                        externalUrl: null,
                    }),
                    decision: 'rejected',
                },
                links,
            }
        }

        case 'publication.due': {
            return {
                id: eventId,
                type: 'publication.due',
                createdAt,
                projectId,
                data: publicationData(publicationId, metadata, {
                    state: optionalNonBlankString(metadata.state) ?? 'ready',
                    scheduledAt: optionalIsoTimestamp(metadata.scheduledAt),
                    deliveryMode: optionalDeliveryMode(metadata.deliveryMode) ?? 'manual',
                    externalUrl: null,
                }),
                links,
            }
        }

        case 'publication.published':
        case 'publication.execution.succeeded': {
            return {
                id: eventId,
                type: 'publication.published',
                createdAt,
                projectId,
                data: publicationData(publicationId, metadata, {
                    state: 'published',
                    scheduledAt: optionalIsoTimestamp(metadata.scheduledAt ?? metadata.runAt),
                    deliveryMode:
                        optionalDeliveryMode(metadata.deliveryMode) ??
                        (row.action === 'publication.execution.succeeded' ? 'automatic' : 'manual'),
                    externalUrl: optionalNonBlankString(metadata.externalUrl),
                }),
                links,
            }
        }

        case 'publication.removed': {
            return {
                id: eventId,
                type: 'publication.removed',
                createdAt,
                projectId,
                data: publicationData(publicationId, metadata, {
                    state: 'removed',
                    scheduledAt: optionalIsoTimestamp(metadata.scheduledAt),
                    deliveryMode: optionalDeliveryMode(metadata.deliveryMode) ?? 'automatic',
                    externalUrl: optionalNonBlankString(metadata.externalUrl),
                }),
                links,
            }
        }

        case 'publication.late':
        case 'publication.execution.failed': {
            // Only emit when the failure is final (never for retryable attempts).
            if (metadata.retryAt !== undefined && metadata.retryAt !== null) return null
            if (metadata.retryable === true) return null
            if (metadata.toState !== undefined && metadata.toState !== 'failed') return null
            return {
                id: eventId,
                type: 'publication.failed',
                createdAt,
                projectId,
                data: publicationData(publicationId, metadata, {
                    state: 'failed',
                    scheduledAt: optionalIsoTimestamp(metadata.scheduledAt ?? metadata.runAt),
                    deliveryMode: optionalDeliveryMode(metadata.deliveryMode) ?? 'automatic',
                    externalUrl: null,
                }),
                links,
            }
        }

        case 'publication.execution.ambiguous':
        case 'publication.execution.ambiguity_recovered': {
            return {
                id: eventId,
                type: 'publication.needs_review',
                createdAt,
                projectId,
                data: publicationData(publicationId, metadata, {
                    state: 'ambiguous',
                    scheduledAt: optionalIsoTimestamp(metadata.scheduledAt ?? metadata.runAt),
                    deliveryMode: optionalDeliveryMode(metadata.deliveryMode) ?? 'automatic',
                    externalUrl: null,
                }),
                links,
            }
        }

        case 'publication.reconciled': {
            if (metadata.toState === 'published') {
                return {
                    id: eventId,
                    type: 'publication.published',
                    createdAt,
                    projectId,
                    data: publicationData(publicationId, metadata, {
                        state: 'published',
                        scheduledAt: optionalIsoTimestamp(metadata.scheduledAt),
                        externalUrl: optionalNonBlankString(metadata.externalUrl),
                    }),
                    links,
                }
            }
            if (metadata.toState === 'failed') {
                return {
                    id: eventId,
                    type: 'publication.failed',
                    createdAt,
                    projectId,
                    data: publicationData(publicationId, metadata, {
                        state: 'failed',
                        scheduledAt: optionalIsoTimestamp(metadata.scheduledAt),
                        externalUrl: null,
                    }),
                    links,
                }
            }
            return null
        }

        default:
            return null
    }
}

function publicationData(
    publicationId: string,
    metadata: Readonly<Record<string, unknown>>,
    overrides: {
        readonly state: string | null
        readonly scheduledAt: string | null
        readonly deliveryMode?: DeliveryMode | null
        readonly externalUrl: string | null
    }
): WebhookEventPublicationData {
    return {
        postId: optionalNonBlankString(metadata.postId),
        publicationId,
        channelId: optionalNonBlankString(metadata.channelId),
        state: overrides.state,
        scheduledAt: overrides.scheduledAt,
        deliveryMode:
            overrides.deliveryMode !== undefined
                ? overrides.deliveryMode
                : optionalDeliveryMode(metadata.deliveryMode),
        externalUrl: overrides.externalUrl,
    }
}

function parseMetadata(row: WebhookEventJournalRow): Readonly<Record<string, unknown>> {
    if (row.metadata !== undefined && row.metadata !== null) {
        return row.metadata
    }
    if (row.metadataJson === undefined || row.metadataJson === null) return {}
    try {
        const parsed: unknown = JSON.parse(row.metadataJson)
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed as Readonly<Record<string, unknown>>
        }
    } catch {
        // Malformed metadata degrades to empty object so mapping stays pure and safe.
    }
    return {}
}

function optionalNonBlankString(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

function optionalDeliveryMode(value: unknown): DeliveryMode | null {
    return value === 'manual' || value === 'automatic' ? value : null
}

function optionalIsoTimestamp(value: unknown): string | null {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
        return new Date(value).toISOString()
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Date.parse(value)
        if (!Number.isNaN(parsed)) return new Date(parsed).toISOString()
    }
    return null
}

function buildStudioUrl(path: string, studioOrigin?: string | null): string {
    if (studioOrigin === undefined || studioOrigin === null || studioOrigin.trim().length === 0) {
        return path
    }
    try {
        return new URL(path, studioOrigin).toString()
    } catch {
        return path
    }
}

function buildPostLinks(
    projectId: string,
    postId: string,
    studioOrigin?: string | null
): WebhookEventLinks {
    const encodedProject = encodeURIComponent(projectId)
    const encodedPost = encodeURIComponent(postId)
    return {
        studio: buildStudioUrl(`/dashboard/projects/${encodedProject}/queue`, studioOrigin),
        api: `/api/projects/${encodedProject}/posts/${encodedPost}`,
    }
}

function buildPublicationLinks(
    projectId: string,
    publicationId: string,
    studioOrigin?: string | null
): WebhookEventLinks {
    const encodedProject = encodeURIComponent(projectId)
    const encodedPublication = encodeURIComponent(publicationId)
    return {
        studio: buildStudioUrl(
            `/dashboard/projects/${encodedProject}/publications/${encodedPublication}`,
            studioOrigin
        ),
        api: `/api/projects/${encodedProject}/publications/${encodedPublication}`,
    }
}
