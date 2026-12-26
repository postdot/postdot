import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

/**
 * What the activity history says for actions that are not about one channel version of a
 * post. `publication-activity-timeline.tsx` names those, with their details. Every action the
 * server records has its sentence in one of the two: `activity-titles.test.ts` checks it.
 */
const titles: Readonly<Record<string, () => string>> = {
    'project.created': m.activity_project_created_message,
    'project.renamed': m.activity_project_renamed_message,
    'project.links_page_opened': m.activity_links_page_opened_message,
    'project.links_page_closed': m.activity_links_page_closed_message,
    'project.links_page_renamed': m.activity_links_page_renamed_message,
    'project.links_page_updated': m.activity_links_page_updated_message,
    'project.share_link_created': m.activity_share_link_created_message,
    'project.share_link_revoked': m.activity_share_link_revoked_message,
    'channel.created': m.activity_channel_added_message,
    'channel.project_attached': m.activity_channel_added_message,
    'channel.project_detached': m.activity_channel_removed_message,
    'channel.deleted': m.activity_channel_removed_message,
    'channel.renamed': m.activity_channel_renamed_message,
    'channel.archived': m.activity_channel_archived_message,
    'channel.past_posts_removed': m.past_posts_removed_label,
    'channel.restored': m.activity_channel_restored_message,
    'channel.cadence_updated': m.activity_channel_limits_message,
    'channel.management_transferred': m.activity_channel_manager_message,
    'channel.connection.attention': m.activity_account_attention_message,
    'channel.profile_activated': m.activity_channel_rules_message,
    'channel.profile_draft.created': m.activity_channel_rules_message,
    'channel.profile_draft.updated': m.activity_channel_rules_message,
    'publisher.connected': m.activity_account_connected_message,
    'publisher.disconnected': m.activity_account_disconnected_message,
    'project_tag.created': m.activity_tag_created_message,
    'project_tag.renamed': m.activity_tag_renamed_message,
    'project_tag.archived': m.activity_tag_archived_message,
    'project_tag.restored': m.activity_tag_restored_message,
    'campaign.created': m.activity_campaign_created_message,
    'campaign.updated': m.activity_campaign_updated_message,
    'campaign.deleted': m.activity_campaign_deleted_message,
    'post.source.updated': m.activity_post_edited_message,
    'post.bulk_edited': m.activity_post_edited_message,
    'post.marketing_updated': m.activity_post_edited_message,
    'publication.approval_requested': m.activity_approval_requested_message,
    'publication.approval_approved': m.activity_approval_approved_message,
    'publication.approval_rejected': m.activity_approval_rejected_message,
    'publication.approval_superseded': m.activity_approval_superseded_message,
    'publication.review_link_created': m.activity_review_link_created_message,
    'publication.review_link_revoked': m.activity_review_link_revoked_message,
    'publication.review_link_decided': m.activity_review_link_answered_message,
    'publication.tags_replaced': m.activity_tags_changed_message,
    'publication.deleted': m.activity_draft_deleted_message,
    'publication.purged': m.activity_draft_deleted_message,
    'publication.due': m.activity_publication_due_message,
    'publication.late': m.post_late_title,
    'publication.publish_undone': m.activity_publish_undone_message,
    'publication.recurrence_set': m.activity_recurrence_set_message,
    'publication.recurrence_spawned': m.activity_recurrence_spawned_message,
    'publication.cadence_confirmed': m.activity_limits_overridden_message,
    'publication.cadence_spacing_overridden': m.activity_limits_overridden_message,
    'publication.draft.rebased': m.activity_version_adapted_message,
    'publication.profile_adopted': m.activity_version_adapted_message,
    'publication.profile_assessed': m.activity_version_adapted_message,
    'publication_first_comment.enabled': m.activity_first_comment_planned_message,
    'publication_first_comment.requested': m.activity_first_comment_planned_message,
    'publication_first_comment.armed': m.activity_first_comment_planned_message,
    'publication_first_comment.started': m.activity_first_comment_planned_message,
    'publication_first_comment.recovered': m.activity_first_comment_planned_message,
    'publication_first_comment.sent': m.activity_first_comment_sent_message,
    'publication_first_comment.failed': m.activity_first_comment_failed_message,
    'publication_first_comment.ambiguous': m.activity_first_comment_failed_message,
    'publication_first_comment.suspended': m.activity_first_comment_cancelled_message,
    'publication_first_comment.cancelled': m.activity_first_comment_cancelled_message,
    'publication_reply.requested': m.activity_reply_written_message,
    'publication_reply.started': m.activity_reply_written_message,
    'publication_reply.sent': m.activity_reply_written_message,
    'publication_reply.recovered': m.activity_reply_written_message,
    'publication_reply.failed': m.activity_reply_failed_message,
    'publication_reply.ambiguous': m.activity_reply_failed_message,
}

/** Null for an action named elsewhere, or one a newer server records. */
export function activityTitle(
    action: string,
    metadata: Readonly<Record<string, unknown>> = {}
): string | null {
    // The only line an import writes, whatever it brought (SPEC-030).
    if (action === 'channel.past_posts_imported')
        return m.activity_past_posts_imported_message({
            count: formatMessageNumber(Number(metadata.count ?? 0)),
        })
    const title = titles[action]
    if (title !== undefined) return title()
    // Time zone, client, category, policy and the like: one sentence for all of them.
    return action.startsWith('project.') ? m.activity_project_settings_message() : null
}

/** The thing an action is about, when it is neither a post nor a channel. */
export function activitySubject(
    action: string,
    metadata: Readonly<Record<string, unknown>>
): string | null {
    if (!/^(?:project|project_tag|campaign)\./.test(action)) return null
    const { name } = metadata
    return typeof name === 'string' && name.trim() !== '' ? name : null
}
