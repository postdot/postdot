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
    feeds: ['list_feeds', 'add_feed', 'remove_feed', 'read_feed_items'],
    channels: [
        'create_channel',
        'rename_channel',
        'archive_channel',
        'restore_channel',
        'get_channel_cadence',
        'set_channel_cadence',
        'ask_connection',
        'check_channel_connection',
    ],
    project_settings: ['get_project_settings', 'update_project_settings'],
    sources: [
        'list_sources',
        'add_source',
        'rename_source',
        'refresh_source',
        'remove_source',
        'restore_source',
        'set_source_ours',
        'ask_connection',
    ],
    inbox: ['list_inbox_comments', 'reply_to_comment'],
    channel_health: ['list_channel_health'],
    voice: ['propose_voice'],
    methods: ['read_accounts', 'propose_method'],
    all_projects_analytics: ['read_workspace_analytics'],
} as const satisfies Record<string, readonly string[]>

type ToolSubject = keyof typeof toolSubjects

export const waitingToolNames: ReadonlySet<string> = new Set(Object.values(toolSubjects).flat())

export const openToolsName = 'open_tools'

/** A subject says more than its name only where the name is not enough. */
const subjectNotes: Partial<Record<ToolSubject, string>> = {
    clients: 'of the workspace',
    client_review: '(links for people outside)',
    team_approval: '(send for approval, approve, reject, assign a post to a member)',
    repeat: '(publish again on a rhythm)',
    feeds: '(followed sites / RSS and Atom feeds: list, add, remove, and read their articles)',
    channels:
        '(create a manual or automatic channel, rename, archive/restore, posting rhythm and usual times, or connect an account: a card takes the key, never a message)',
    project_settings:
        '(read or change a project’s name, time zone, website, and icon taken from its website)',
    sources:
        '(project websites, pages, GitHub/GitLab repositories, library files and notes: list, add, connect GitHub for private repositories, Notion or Google Drive, rename, read again, remove, mark as ours; not social profiles)',
    inbox: '(public comments under published posts, and replies)',
    channel_health: '(whether the channels can still publish)',
    voice: '(propose a sentence that says how a project speaks)',
    methods:
        '(read how accounts they admire communicate, or what worked for the project, and make a method of it)',
}

/** `offers` says which tools this kind of conversation may use: a subject without one is left out. */
export function openToolsSpecFor(offers: (tool: string) => boolean) {
    const subjects = (Object.keys(toolSubjects) as ToolSubject[]).filter(subject =>
        toolSubjects[subject].some(offers)
    )
    const listed = subjects.map(subject =>
        [subject, subjectNotes[subject]].filter(word => word !== undefined).join(' ')
    )
    return {
        name: openToolsName,
        description: `Get the tools for a subject that your other tools do not cover: ${listed.join('; ')}. Call it before you say that something cannot be done.`,
        parameters: {
            type: 'object',
            properties: { subject: { type: 'string', enum: subjects } },
            required: ['subject'],
            additionalProperties: false,
        },
    }
}

export const openToolsSpec = openToolsSpecFor(() => true)

export function toolsOfSubject(subject: unknown): readonly string[] {
    return typeof subject === 'string' && Object.hasOwn(toolSubjects, subject)
        ? toolSubjects[subject as ToolSubject]
        : []
}
