/**
 * Tools that wait until a conversation needs them. A model reads every tool it is offered before
 * each answer, small models choose badly among seventy, and some providers refuse more than 64.
 * `open_tools` adds one subject to the conversation, for good; everything else is always offered.
 * Offering is all this decides: a waiting tool stays registered, so a card parked on it still runs.
 */
const toolSubjects = {
    tags: ['list_tags', 'create_tag', 'rename_tag', 'archive_tag', 'assign_tags'],
    channel_sets: [
        'list_channel_sets',
        'create_channel_set',
        'rename_channel_set',
        'delete_channel_set',
    ],
    signatures: ['list_signatures', 'create_signature', 'edit_signature', 'delete_signature'],
    clients: ['list_clients', 'create_client', 'rename_client', 'delete_client', 'assign_client'],
    campaigns: ['list_campaigns', 'set_post_campaign', 'read_campaign_results'],
    client_review: ['list_review_links', 'create_review_link', 'revoke_review_link'],
    team_approval: [
        'list_approval_requests',
        'submit_for_approval',
        'approve_publication_request',
        'reject_publication_request',
        'assign_post',
    ],
    repeat: ['set_publication_recurrence'],
    notifications: ['list_notifications', 'mark_notifications_read', 'show_notifications'],
    trash: ['restore_post', 'restore_publications'],
    feeds: ['read_feed_items'],
    all_projects_analytics: ['read_workspace_analytics'],
} as const satisfies Record<string, readonly string[]>

type ToolSubject = keyof typeof toolSubjects

export const waitingToolNames: ReadonlySet<string> = new Set(Object.values(toolSubjects).flat())

export const openToolsName = 'open_tools'

export const openToolsSpec = {
    name: openToolsName,
    description:
        'Get the tools for a subject that your other tools do not cover: tags; channel_sets; signatures; clients of the workspace; campaigns; client_review (links for people outside); team_approval (send for approval, approve, reject, assign a post to a member); repeat (publish again on a rhythm); notifications; trash (restore what was cancelled or deleted); feeds (articles from followed sites); all_projects_analytics. Call it before you say that something cannot be done.',
    parameters: {
        type: 'object',
        properties: {
            subject: { type: 'string', enum: Object.keys(toolSubjects) },
        },
        required: ['subject'],
        additionalProperties: false,
    },
}

export function toolsOfSubject(subject: unknown): readonly string[] {
    return typeof subject === 'string' && Object.hasOwn(toolSubjects, subject)
        ? toolSubjects[subject as ToolSubject]
        : []
}
