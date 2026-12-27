import { latePostErrorMessage } from '@postdot/core'
import { cn } from '@postdot/ui/lib/utils'
import { useEffect, useState } from 'react'

import { actedByLabel } from '@/components/agent-autonomy-choice'
import { activitySubject, activityTitle } from '@/lib/activity-titles'
import type { AuditEvent } from '@/lib/api'
import { api } from '@/lib/api'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

interface PublicationActivityTimelineProps {
    readonly projectId: string
    /** One channel version, or every version of a post when `publicationIds` is given. */
    readonly publicationId?: string
    readonly publicationIds?: readonly string[]
    /** The post itself, so post-level and comment events join its history. */
    readonly postId?: string
    /** The channel this list belongs to, when it is not already in the event metadata. */
    readonly channelName?: string
    /** Channel name by publication id, for the post-wide list. */
    readonly publicationChannels?: ReadonlyMap<string, string>
    readonly refreshKey?: number | string
    readonly timeZone: string
    readonly className?: string
}

interface LoadedActivity {
    readonly key: string
    readonly events: readonly AuditEvent[]
}

export interface PublicationActivityEntryText {
    readonly title: string
    readonly details: readonly string[]
}

export interface PublicationActivityContext {
    readonly channelName?: string | null
    readonly actorName?: string | null
    readonly timeZone: string
    readonly locale: string
}

/**
 * The events of these publications, newest first, with one record per event: recording a manual
 * publication writes a "ready" step and the "published" step at the same instant, and the history
 * shows that one change once, from the state it actually left.
 */
export function publicationActivityEvents(
    events: readonly AuditEvent[],
    publicationIds: ReadonlySet<string>,
    postId?: string
): AuditEvent[] {
    const sorted = events
        .filter(
            event =>
                (event.entityType === 'publication' && publicationIds.has(event.entityId)) ||
                (postId !== undefined &&
                    ((event.entityType === 'post' && event.entityId === postId) ||
                        (event.entityType === 'post_comment' &&
                            parseMetadata(event.metadataJson).postId === postId)))
        )
        .sort((left, right) => right.createdAt - left.createdAt || right.id.localeCompare(left.id))
    const publishedAt = new Set(
        sorted
            .filter(event => event.action === 'publication.published')
            .map(event => `${event.entityId}:${event.createdAt}`)
    )
    return sorted
        .flatMap(event => {
            if (event.action !== 'publication.ready') return [event]
            const key = `${event.entityId}:${event.createdAt}`
            if (!publishedAt.has(key)) return [event]
            return []
        })
        .map(event => {
            if (event.action !== 'publication.published') return event
            const ready = sorted.find(
                candidate =>
                    candidate.action === 'publication.ready' &&
                    candidate.entityId === event.entityId &&
                    candidate.createdAt === event.createdAt
            )
            const fromState = ready ? readText(parseMetadata(ready.metadataJson).fromState) : null
            if (!fromState) return event
            const metadata = parseMetadata(event.metadataJson)
            return {
                ...event,
                metadataJson: JSON.stringify({ ...metadata, fromState }),
            }
        })
}

/**
 * One history entry as a sentence in the reader's language: the channel it belongs to, what
 * changed, the old and new value, and who did it when the record names them (QA2A-3, QA1A-23).
 * A hand publication is a delivery mode, never a "provider" (ADR-103 §1).
 */
export function publicationActivityEntry(
    event: AuditEvent,
    context: PublicationActivityContext
): PublicationActivityEntryText {
    const metadata = parseMetadata(event.metadataJson)
    const channelName = context.channelName ?? readText(metadata.channelName)
    const actorName = context.actorName ?? readText(metadata.actorName)
    const details: string[] = []

    const fromState = readText(metadata.fromState)
    const toState = readText(metadata.toState)
    const fromLabel = fromState === null ? null : publicationActivityStateLabel(fromState)
    const toLabel = toState === null ? null : publicationActivityStateLabel(toState)
    if (fromLabel !== null && toLabel !== null && fromState !== toState)
        details.push(m.publication_activity_state_change({ from: fromLabel, to: toLabel }))

    let title: string
    if (event.action === 'publication.rescheduled') {
        const from = readFiniteNumber(metadata.fromScheduledAt)
        const to = readFiniteNumber(metadata.scheduledAt)
        title =
            from !== null && to !== null
                ? m.publication_activity_rescheduled_message({
                      from: formatProjectDateTime(from, context.timeZone, context.locale),
                      to: formatProjectDateTime(to, context.timeZone, context.locale),
                  })
                : m.publication_activity_updated()
    } else {
        // An update whose record names the changed fields says so in one short title
        // ("Text and media edited", "Schedule moved to …"); without that record the
        // generic line stays, exactly as older entries have always read.
        title =
            publicationActivityTitle(event) ??
            changedFieldsTitle(metadata, context) ??
            activityTitle(event.action, metadata) ??
            m.publication_activity_updated()
    }

    const subject = activitySubject(event.action, metadata)
    if (subject !== null) details.push(subject)

    if (event.action === 'publication.delivery_mode_changed') {
        const mode = readText(metadata.deliveryMode)
        if (mode === 'manual') details.push(m.publication_new_manual_publication())
        if (mode === 'automatic') details.push(m.publication_new_automatic_publication())
    }
    const manualDeliveryActions = new Set([
        'publication.ready',
        'publication.published',
        'publication.publish_undone',
        'publication.reconciled',
    ])
    if (
        readText(metadata.provider) === 'manual' &&
        manualDeliveryActions.has(event.action) &&
        details.every(detail => detail !== m.publication_new_manual_publication())
    )
        details.push(m.publication_activity_manual_delivery())

    const attempt = readFiniteNumber(metadata.attempt)
    if (attempt !== null)
        details.push(m.publication_activity_attempt({ attempt: formatMessageNumber(attempt) }))
    if (event.action === 'publication.platform_action_reviewed') {
        if (metadata.observed === 'done') details.push(m.platform_review_done())
        if (metadata.observed === 'not_done') details.push(m.platform_review_not_done())
    }
    const retryAt = readFiniteNumber(metadata.retryAt)
    if (retryAt !== null)
        details.push(
            m.publication_activity_retry_at({
                date: formatProjectDateTime(retryAt, context.timeZone, context.locale),
            })
        )
    // An agent has its own line, with the person it acted for.
    if (actorName !== null && event.via == null)
        details.push(m.publication_activity_by({ name: actorName }))

    return {
        title:
            channelName !== null && channelName !== ''
                ? m.publication_activity_channel_title({ channel: channelName, title })
                : title,
        details,
    }
}

export function PublicationActivityTimeline({
    projectId,
    publicationId,
    publicationIds,
    postId,
    channelName,
    publicationChannels,
    refreshKey,
    timeZone,
    className,
}: PublicationActivityTimelineProps) {
    const { locale } = useLanguage()
    const ids = publicationIds ?? (publicationId === undefined ? [] : [publicationId])
    const idsKey = ids.join(':')
    const publicationKey = `${projectId}:${idsKey}:${postId ?? ''}`
    const [activity, setActivity] = useState<LoadedActivity | null>(null)

    useEffect(() => {
        let active = true
        void api
            .listAuditEvents(projectId)
            .then(response => {
                if (!active) return
                setActivity({
                    key: publicationKey,
                    events: publicationActivityEvents(
                        response.events,
                        new Set(idsKey === '' ? [] : idsKey.split(':')),
                        postId
                    ),
                })
            })
            .catch(() => {
                if (active) setActivity({ key: publicationKey, events: [] })
            })

        return () => {
            active = false
        }
    }, [projectId, publicationKey, idsKey, refreshKey])

    if (activity?.key !== publicationKey || activity.events.length === 0) return null

    return (
        <section
            className={cn(
                'mt-5 rounded-xl bg-surface-inset/45 px-4 py-4 shadow-surface page-sm:px-5',
                className
            )}
            data-publication-activity="true">
            {/* The disclosure that holds this list already says "Activity": repeating the
                heading inside it reads as two stacked titles (QA1A-7). */}
            <ol className="space-y-3">
                {activity.events.map(event => {
                    const entry = publicationActivityEntry(event, {
                        channelName:
                            channelName ?? publicationChannels?.get(event.entityId) ?? null,
                        timeZone,
                        locale,
                    })
                    return (
                        <li className="flex min-w-0 gap-3" key={event.id}>
                            <span
                                aria-hidden="true"
                                className={cn(
                                    'mt-1.5 size-2 shrink-0 rounded-full',
                                    activityDotClass(event.action)
                                )}
                            />
                            <div className="min-w-0 flex-1">
                                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                                    <p className="text-sm font-medium" dir="auto">
                                        {entry.title}
                                    </p>
                                    <time
                                        className="shrink-0 text-xs text-muted-foreground"
                                        dateTime={new Date(event.createdAt).toISOString()}>
                                        {formatProjectDateTime(event.createdAt, timeZone, locale)}
                                    </time>
                                </div>
                                <PublicationActivityDetails event={event} details={entry.details} />
                            </div>
                        </li>
                    )
                })}
            </ol>
        </section>
    )
}

function PublicationActivityDetails({
    event,
    details,
}: {
    readonly event: AuditEvent
    readonly details: readonly string[]
}) {
    const metadata = parseMetadata(event.metadataJson)
    const error = activityErrorText(metadata)
    const externalUrl = safeExternalUrl(readText(metadata.externalUrl))

    return (
        <>
            {details.length > 0 ? (
                <p className="mt-0.5 text-xs text-muted-foreground" dir="auto">
                    {details.join(', ')}
                </p>
            ) : null}
            {event.via != null && event.actorName !== null ? (
                <p className="mt-0.5 text-xs text-muted-foreground" dir="auto">
                    {actedByLabel(event.actorName, event.via)}
                </p>
            ) : null}
            {error !== null ? (
                <p className="mt-1 break-words text-xs text-state-failed" dir="auto">
                    {error}
                </p>
            ) : null}
            {externalUrl !== null ? (
                <a
                    dir="ltr"
                    className="mt-1 block w-fit max-w-full truncate text-xs text-primary underline-offset-2 hover:underline"
                    href={externalUrl}
                    rel="noreferrer"
                    target="_blank">
                    {externalUrl}
                </a>
            ) : null}
        </>
    )
}

/** Why a delivery failed, for every history that names the failure. */
export function activityErrorText(metadata: Readonly<Record<string, unknown>>): string | null {
    const message = readText(metadata.errorMessage)
    if (message === null) return null
    return m.publication_activity_error({
        message: message === latePostErrorMessage ? m.post_late_message() : message,
    })
}

const changedFieldOrder = ['text', 'media', 'schedule', 'options', 'channels'] as const
type ChangedField = (typeof changedFieldOrder)[number]

function readChangedFields(value: unknown): readonly ChangedField[] {
    if (!Array.isArray(value)) return []
    const present = new Set(value.filter((item): item is string => typeof item === 'string'))
    return changedFieldOrder.filter(field => present.has(field))
}

function changedFieldNoun(field: Exclude<ChangedField, 'schedule'>): string {
    switch (field) {
        case 'text':
            return m.publication_activity_changed_text_label()
        case 'media':
            return m.publication_activity_changed_media_label()
        case 'options':
            return m.publication_activity_changed_options_label()
        case 'channels':
            return m.publication_activity_changed_channels_label()
    }
}

function changedFieldSingle(field: Exclude<ChangedField, 'schedule'>): string {
    switch (field) {
        case 'text':
            return m.publication_activity_changed_text_message()
        case 'media':
            return m.publication_activity_changed_media_message()
        case 'options':
            return m.publication_activity_changed_options_message()
        case 'channels':
            return m.publication_activity_changed_channels_message()
    }
}

/**
 * The title for an update record that names its changed fields, grouped in one entry:
 * a single field keeps its own agreed wording, several fields share one verb, and a
 * schedule change carries the new time in the shared project-zone shape. A schedule
 * field without its recorded time names nothing, so the generic line can still win.
 */
function changedFieldsTitle(
    metadata: Readonly<Record<string, unknown>>,
    context: PublicationActivityContext
): string | null {
    const fields = readChangedFields(metadata.changedFields)
    if (fields.length === 0) return null
    const nounFields = fields.filter(
        (field): field is Exclude<ChangedField, 'schedule'> => field !== 'schedule'
    )
    const parts: string[] = []
    if (nounFields.length === 1) parts.push(changedFieldSingle(nounFields[0]!))
    else if (nounFields.length > 1) {
        const list = new Intl.ListFormat(context.locale, {
            style: 'long',
            type: 'conjunction',
        })
        parts.push(
            m.publication_activity_changed_many_message({
                fields: list.format(nounFields.map(changedFieldNoun)),
            })
        )
    }
    if (fields.includes('schedule')) {
        const at = readFiniteNumber(metadata.scheduledAt)
        if (at !== null)
            parts.push(
                m.publication_activity_changed_schedule_message({
                    date: formatProjectDateTime(at, context.timeZone, context.locale),
                })
            )
    }
    if (parts.length === 0) return null
    if (parts.length === 1) return parts[0]!
    const list = new Intl.ListFormat(context.locale, { style: 'long', type: 'conjunction' })
    return list.format(parts)
}

function publicationActivityTitle(event: AuditEvent): string | null {
    switch (event.action) {
        case 'publication.moved':
            return m.publication_move_event()
        case 'publication.created_by_move':
            return m.publication_move_event_created()
        case 'publication.destination_confirmed':
            return m.destination_confirmed()
        case 'publication.created':
            return m.publication_activity_created()
        case 'publication.target_promoted':
            return m.publication_activity_target_promoted()
        case 'publication.ready':
            return m.publication_activity_ready()
        case 'publication.published':
            return m.publication_activity_published()
        case 'publication.delivery_mode_changed':
            return m.publication_activity_delivery_changed()
        case 'publication.edit_updated':
            return m.activity_publication_edit_updated()
        case 'publication.edit_failed':
            return m.activity_publication_edit_failed()
        case 'publication.edit_uncertain':
            return m.activity_publication_edit_uncertain()
        case 'publication.like_updated':
            return parseMetadata(event.metadataJson).active === false
                ? m.platform_review_like_removed()
                : m.platform_review_like_added()
        case 'publication.repost_updated':
            return parseMetadata(event.metadataJson).active === false
                ? m.platform_review_repost_removed()
                : m.platform_review_repost_added()
        case 'publication.platform_action_reviewed':
            return m.platform_review_audit()
        case 'publication.like_failed':
        case 'publication.repost_failed':
            return m.publication_engagement_activity_failed()
        case 'publication.like_uncertain':
        case 'publication.repost_uncertain':
            return m.publication_engagement_activity_uncertain()
        case 'publication.like_reconciled':
        case 'publication.repost_reconciled':
            return m.publication_engagement_activity_reconciled()
        case 'publication.pin_updated':
            return m.publication_pin_activity_updated()
        case 'publication.pin_failed':
            return m.publication_pin_activity_failed()
        case 'publication.pin_uncertain':
            return m.publication_pin_activity_uncertain()
        case 'publication.pin_reconciled':
            return m.publication_pin_activity_reconciled()
        case 'publication.removed':
            return m.activity_publication_removed()
        case 'publication.removal_failed':
            return m.activity_publication_removal_failed()
        case 'publication.removal_ambiguous':
            return m.activity_publication_removal_ambiguous()
        case 'publication.reconciled':
            return m.publication_activity_reconciled()
        case 'publication.retry_requested':
            return m.publication_activity_retry_requested()
        case 'publication.cancelled':
            return m.publication_activity_cancelled()
        case 'publication.restored':
            return m.publication_activity_restored()
        case 'publication.execution.claimed':
            return m.publication_activity_claimed()
        case 'publication.execution.effect_started':
            return m.publication_activity_effect_started()
        case 'publication.execution.succeeded':
            return m.publication_activity_succeeded()
        case 'publication.execution.retry_scheduled':
        case 'publication.execution.deferred':
            return m.publication_activity_retry_scheduled()
        case 'publication.execution.failed':
            return m.publication_activity_failed()
        case 'publication.execution.ambiguous':
            return m.publication_activity_ambiguous()
        case 'publication.execution.claim_recovered':
            return m.publication_activity_claim_recovered()
        case 'publication.execution.ambiguity_recovered':
            return m.publication_activity_ambiguity_recovered()
        case 'publication.execution.cancelled':
            return m.publication_activity_execution_cancelled()
        case 'post.created':
            return m.activity_post_created()
        case 'post.deleted':
            return m.activity_post_deleted()
        case 'post.purged':
            return m.activity_post_purged_message()
        case 'post.restored':
            return m.activity_post_restored()
        case 'post_comment.created':
            return m.activity_comment_created()
        case 'post_comment.updated':
            return m.activity_comment_updated()
        case 'post_comment.deleted':
            return m.activity_comment_deleted()
        case 'post_comment.resolved':
            return m.activity_comment_resolved_message()
        case 'post_comment.reopened':
            return m.activity_comment_reopened_message()
        case 'post.assigned': {
            const name = readText(parseMetadata(event.metadataJson).assigneeName)
            return name === null
                ? m.activity_post_assigned_message()
                : m.activity_post_assigned_to_message({ name })
        }
        case 'post.unassigned':
            return m.activity_post_unassigned_message()
        case 'idea.created':
            return m.activity_idea_created()
        default:
            return null
    }
}

function publicationActivityStateLabel(state: string) {
    if (state === 'published') return m.publication_state_published()
    if (state === 'failed') return m.publication_state_failed()
    if (state === 'ready') return m.publication_state_ready()
    if (state === 'scheduled') return m.publication_state_queued()
    if (state === 'draft') return m.publication_state_draft()
    if (state === 'publishing') return m.publication_state_publishing()
    if (state === 'ambiguous') return m.publication_state_needs_review()
    if (state === 'cancelled') return m.publication_state_cancelled()
    return null
}

function activityDotClass(action: string) {
    if (action.includes('.failed') || action.includes('.ambiguous')) return 'bg-state-failed'
    if (action.includes('.succeeded') || action === 'publication.published') {
        return 'bg-state-published'
    }
    if (action.includes('.retry') || action === 'publication.reconciled') {
        return 'bg-state-attention'
    }
    return 'bg-primary/70'
}

function parseMetadata(metadataJson: string | null): Readonly<Record<string, unknown>> {
    if (metadataJson === null) return {}
    try {
        const parsed: unknown = JSON.parse(metadataJson)
        return isRecord(parsed) ? parsed : {}
    } catch {
        return {}
    }
}

function readText(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function readFiniteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function safeExternalUrl(value: string | null): string | null {
    if (value === null) return null
    try {
        const url = new URL(value)
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
    } catch {
        return null
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}
