import { isStudioAssistant, type ActedThrough } from '@postdot/core'

import { studioKey, type StudioMessageKey } from './studio-messages'

/** What the history says for each action the server records, in Studio's words. */
const names: Readonly<Record<string, StudioMessageKey>> = {
    'campaign.created': studioKey('activity_campaign_created_message'),
    'campaign.deleted': studioKey('activity_campaign_deleted_message'),
    'campaign.updated': studioKey('activity_campaign_updated_message'),
    'channel.archived': studioKey('activity_channel_archived_message'),
    'channel.cadence_updated': studioKey('activity_channel_limits_message'),
    'channel.connection.attention': studioKey('activity_account_attention_message'),
    'channel.created': studioKey('activity_channel_added_message'),
    'channel.deleted': studioKey('activity_channel_removed_message'),
    'channel.management_transferred': studioKey('activity_channel_manager_message'),
    'channel.profile_activated': studioKey('activity_channel_rules_message'),
    'channel.profile_draft.created': studioKey('activity_channel_rules_message'),
    'channel.profile_draft.updated': studioKey('activity_channel_rules_message'),
    'channel.project_attached': studioKey('activity_channel_added_message'),
    'channel.project_detached': studioKey('activity_channel_removed_message'),
    'channel.renamed': studioKey('activity_channel_renamed_message'),
    'channel.past_posts_imported': studioKey('activity_past_posts_imported_message'),
    'channel.past_posts_removed': studioKey('past_posts_removed_label'),
    'channel.restored': studioKey('activity_channel_restored_message'),
    'idea.created': studioKey('activity_idea_created'),
    'post.assigned': studioKey('activity_post_assigned_message'),
    'post.bulk_edited': studioKey('activity_post_edited_message'),
    'post.created': studioKey('activity_post_created'),
    'post.deleted': studioKey('activity_post_deleted'),
    'post.marketing_updated': studioKey('activity_post_edited_message'),
    'post.purged': studioKey('activity_post_purged_message'),
    'post.restored': studioKey('activity_post_restored'),
    'post.source.updated': studioKey('activity_post_edited_message'),
    'post.unassigned': studioKey('activity_post_unassigned_message'),
    'post_comment.created': studioKey('activity_comment_created'),
    'post_comment.deleted': studioKey('activity_comment_deleted'),
    'post_comment.reopened': studioKey('activity_comment_reopened_message'),
    'post_comment.resolved': studioKey('activity_comment_resolved_message'),
    'post_comment.updated': studioKey('activity_comment_updated'),
    'project.created': studioKey('activity_project_created_message'),
    'project.links_page_closed': studioKey('activity_links_page_closed_message'),
    'project.links_page_opened': studioKey('activity_links_page_opened_message'),
    'project.links_page_renamed': studioKey('activity_links_page_renamed_message'),
    'project.links_page_updated': studioKey('activity_links_page_updated_message'),
    'project.renamed': studioKey('activity_project_renamed_message'),
    'project.share_link_created': studioKey('activity_share_link_created_message'),
    'project.share_link_revoked': studioKey('activity_share_link_revoked_message'),
    'project_tag.archived': studioKey('activity_tag_archived_message'),
    'project_tag.created': studioKey('activity_tag_created_message'),
    'project_tag.renamed': studioKey('activity_tag_renamed_message'),
    'project_tag.restored': studioKey('activity_tag_restored_message'),
    'publication.approval_approved': studioKey('activity_approval_approved_message'),
    'publication.approval_rejected': studioKey('activity_approval_rejected_message'),
    'publication.approval_requested': studioKey('activity_approval_requested_message'),
    'publication.approval_superseded': studioKey('activity_approval_superseded_message'),
    'publication.cadence_confirmed': studioKey('activity_limits_overridden_message'),
    'publication.cadence_spacing_overridden': studioKey('activity_limits_overridden_message'),
    'publication.cancelled': studioKey('publication_activity_cancelled'),
    'publication.created': studioKey('publication_activity_created'),
    'publication.created_by_move': studioKey('publication_move_event_created'),
    'publication.deleted': studioKey('activity_draft_deleted_message'),
    'publication.delivery_mode_changed': studioKey('publication_activity_delivery_changed'),
    'publication.destination_confirmed': studioKey('destination_confirmed'),
    'publication.draft.rebased': studioKey('activity_version_adapted_message'),
    'publication.due': studioKey('activity_publication_due_message'),
    'publication.late': studioKey('post_late_title'),
    'publication.edit_failed': studioKey('activity_publication_edit_failed'),
    'publication.edit_uncertain': studioKey('activity_publication_edit_uncertain'),
    'publication.edit_updated': studioKey('activity_publication_edit_updated'),
    'publication.execution.ambiguity_recovered': studioKey(
        'publication_activity_ambiguity_recovered'
    ),
    'publication.execution.ambiguous': studioKey('publication_activity_ambiguous'),
    'publication.execution.cancelled': studioKey('publication_activity_execution_cancelled'),
    'publication.execution.claim_recovered': studioKey('publication_activity_claim_recovered'),
    'publication.execution.claimed': studioKey('publication_activity_claimed'),
    'publication.execution.deferred': studioKey('publication_activity_retry_scheduled'),
    'publication.execution.effect_started': studioKey('publication_activity_effect_started'),
    'publication.execution.failed': studioKey('publication_activity_failed'),
    'publication.execution.retry_scheduled': studioKey('publication_activity_retry_scheduled'),
    'publication.execution.succeeded': studioKey('publication_activity_succeeded'),
    'publication.like_failed': studioKey('publication_engagement_activity_failed'),
    'publication.like_reconciled': studioKey('publication_engagement_activity_reconciled'),
    'publication.like_uncertain': studioKey('publication_engagement_activity_uncertain'),
    'publication.like_updated': studioKey('platform_review_like_added'),
    'publication.moved': studioKey('publication_move_event'),
    'publication.pin_failed': studioKey('publication_pin_activity_failed'),
    'publication.pin_reconciled': studioKey('publication_pin_activity_reconciled'),
    'publication.pin_uncertain': studioKey('publication_pin_activity_uncertain'),
    'publication.pin_updated': studioKey('publication_pin_activity_updated'),
    'publication.platform_action_reviewed': studioKey('platform_review_audit'),
    'publication.profile_adopted': studioKey('activity_version_adapted_message'),
    'publication.profile_assessed': studioKey('activity_version_adapted_message'),
    'publication.publish_undone': studioKey('activity_publish_undone_message'),
    'publication.published': studioKey('publication_activity_published'),
    'publication.purged': studioKey('activity_draft_deleted_message'),
    'publication.ready': studioKey('publication_activity_ready'),
    'publication.reconciled': studioKey('publication_activity_reconciled'),
    'publication.recurrence_set': studioKey('activity_recurrence_set_message'),
    'publication.recurrence_spawned': studioKey('activity_recurrence_spawned_message'),
    'publication.removal_ambiguous': studioKey('activity_publication_removal_ambiguous'),
    'publication.removal_failed': studioKey('activity_publication_removal_failed'),
    'publication.removed': studioKey('activity_publication_removed'),
    'publication.repost_failed': studioKey('publication_engagement_activity_failed'),
    'publication.repost_reconciled': studioKey('publication_engagement_activity_reconciled'),
    'publication.repost_uncertain': studioKey('publication_engagement_activity_uncertain'),
    'publication.repost_updated': studioKey('platform_review_repost_added'),
    'publication.rescheduled': studioKey('publication_activity_updated'),
    'publication.restored': studioKey('publication_activity_restored'),
    'publication.retry_requested': studioKey('publication_activity_retry_requested'),
    'publication.review_link_created': studioKey('activity_review_link_created_message'),
    'publication.review_link_decided': studioKey('activity_review_link_answered_message'),
    'publication.review_link_revoked': studioKey('activity_review_link_revoked_message'),
    'publication.settings_changed': studioKey('publication_activity_updated'),
    'publication.tags_replaced': studioKey('activity_tags_changed_message'),
    'publication.target_promoted': studioKey('publication_activity_target_promoted'),
    'publication_first_comment.ambiguous': studioKey('activity_first_comment_failed_message'),
    'publication_first_comment.armed': studioKey('activity_first_comment_planned_message'),
    'publication_first_comment.cancelled': studioKey('activity_first_comment_cancelled_message'),
    'publication_first_comment.enabled': studioKey('activity_first_comment_planned_message'),
    'publication_first_comment.failed': studioKey('activity_first_comment_failed_message'),
    'publication_first_comment.recovered': studioKey('activity_first_comment_planned_message'),
    'publication_first_comment.requested': studioKey('activity_first_comment_planned_message'),
    'publication_first_comment.sent': studioKey('activity_first_comment_sent_message'),
    'publication_first_comment.started': studioKey('activity_first_comment_planned_message'),
    'publication_first_comment.suspended': studioKey('activity_first_comment_cancelled_message'),
    'publication_reply.ambiguous': studioKey('activity_reply_failed_message'),
    'publication_reply.failed': studioKey('activity_reply_failed_message'),
    'publication_reply.recovered': studioKey('activity_reply_written_message'),
    'publication_reply.requested': studioKey('activity_reply_written_message'),
    'publication_reply.sent': studioKey('activity_reply_written_message'),
    'publication_reply.started': studioKey('activity_reply_written_message'),
    'publisher.connected': studioKey('activity_account_connected_message'),
    'publisher.disconnected': studioKey('activity_account_disconnected_message'),
}

/** The sentence of an action; one a newer server records stays an update. */
export function activityName(action: string): StudioMessageKey {
    return (
        names[action] ??
        (action.startsWith('project.')
            ? studioKey('activity_project_settings_message')
            : studioKey('publication_activity_updated'))
    )
}

/** A person as history names them: alone, or with the agent that acted for them. */
export const actedBy = (
    say: (key: StudioMessageKey, params: { agent: string; person: string }) => string,
    person: string,
    via: ActedThrough | null | undefined
): string => {
    if (!via) return person
    const nobody = { agent: '', person: '' }
    const agent = isStudioAssistant(via) ? say(studioKey('assistant_title'), nobody) : via.name
    return say(studioKey('activity_agent_for_person_label'), { agent, person })
}

export interface ActivityEntry {
    readonly id: string
    readonly actorId: string
    readonly actorName: string
    /** The agent or key that acted for them. Servers before 0.14 do not say. */
    readonly via?: ActedThrough | null
    readonly action: string
    readonly postId: string | null
    readonly postTitle: string | null
    readonly publicationId: string | null
    readonly channelName: string | null
    readonly metadata: Readonly<Record<string, unknown>>
    readonly createdAt: number
}

export interface ActivityStep {
    readonly name: StudioMessageKey
    /** How many posts it is about, when the entry says so. */
    readonly count?: number
    readonly channels: readonly string[]
}

/** What one person did to one thing in one sitting. */
export interface ActivityGroup {
    readonly id: string
    readonly day: string
    /** The post, or the tag or channel it is about, when the entry names it. */
    readonly subject: string | null
    readonly actorName: string
    readonly via: ActedThrough | null
    readonly publicationId: string | null
    readonly createdAt: number
    readonly steps: readonly ActivityStep[]
}

const SITTING = 30 * 60_000

function subjectOf(entry: ActivityEntry): string | null {
    if (entry.postTitle !== null) return entry.postTitle
    if (!/^(?:project|project_tag|campaign)\./u.test(entry.action)) return null
    const { name } = entry.metadata
    return typeof name === 'string' && name.trim() !== '' ? name : null
}

/** Entries come newest first. The same step on several channels is told once. */
export function groupActivity(
    entries: readonly ActivityEntry[],
    dayOf: (timestamp: number) => string
): readonly ActivityGroup[] {
    const groups: ActivityEntry[][] = []
    for (const entry of entries) {
        const last = groups.at(-1)?.at(-1)
        if (
            last !== undefined &&
            entry.postId !== null &&
            last.postId === entry.postId &&
            last.actorId === entry.actorId &&
            last.via?.name === entry.via?.name &&
            last.createdAt - entry.createdAt <= SITTING &&
            dayOf(last.createdAt) === dayOf(entry.createdAt)
        )
            groups.at(-1)!.push(entry)
        else groups.push([entry])
    }
    return groups.map(group => {
        const lead = group[0]!
        const steps = new Map<StudioMessageKey, string[]>()
        const counts = new Map<StudioMessageKey, number>()
        // Oldest first: the steps read in the order they were done.
        for (const { action, channelName, metadata } of [...group].reverse()) {
            const name = activityName(action)
            if (typeof metadata.count === 'number')
                counts.set(name, (counts.get(name) ?? 0) + metadata.count)
            const channels = steps.get(name) ?? []
            if (channelName !== null && !channels.includes(channelName)) channels.push(channelName)
            steps.set(name, channels)
        }
        return {
            id: lead.id,
            day: dayOf(lead.createdAt),
            subject: subjectOf(lead),
            actorName: lead.actorName,
            via: lead.via ?? null,
            publicationId: group.find(entry => entry.publicationId !== null)?.publicationId ?? null,
            createdAt: lead.createdAt,
            steps: [...steps].map(([name, channels]) => ({
                name,
                channels,
                ...(counts.has(name) ? { count: counts.get(name)! } : {}),
            })),
        }
    })
}
