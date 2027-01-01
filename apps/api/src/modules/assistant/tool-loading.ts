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
    ],
    inbox: ['list_inbox_comments', 'reply_to_comment'],
    channel_health: ['list_channel_health'],
    voice: ['propose_voice'],
    methods: ['read_accounts', 'propose_method'],
    all_projects_analytics: ['read_workspace_analytics'],
} as const satisfies Record<string, readonly string[]>

type ToolSubject = keyof typeof toolSubjects

export const waitingToolNames: ReadonlySet<string> = new Set(Object.values(toolSubjects).flat())

/**
 * Subjects a bot opens on demand, beyond the ones above. A bot's first ask is usually to read,
 * write, or remember; these are the second ask. The Assistant keeps them at hand: it is asked
 * for them directly, in the open. `ask_connection` waits for nobody: connecting is a first ask.
 */
const dotToolSubjects = {
    ...toolSubjects,
    methods: [...toolSubjects.methods, 'use_method'],
    voice: [...toolSubjects.voice, 'keep_language'],
    inbox: [...toolSubjects.inbox, 'list_post_comments'],
    design: ['read_designs', 'edit_design', 'export_design', 'see_design'],
    versions: ['propose_versions', 'take_version'],
    results: [
        'list_top_publications',
        'show_performance',
        'read_best_time_matrix',
        'show_analytics',
    ],
    post_actions: [
        'cancel_post',
        'delete_post',
        'duplicate_post',
        'restore_post',
        'cancel_publications',
        'restore_publications',
        'delete_draft',
        'retry_failed',
        'add_post_comment',
        'attach_media',
        'list_manual_due',
    ],
    ideas: ['capture_idea', 'list_ideas'],
    shows: ['show_calendar', 'show_publications', 'show_post_preview', 'show_channels'],
} as const satisfies Record<string, readonly string[]>

export const dotWaitingToolNames: ReadonlySet<string> = new Set(
    Object.values(dotToolSubjects).flat()
)

export const openToolsName = 'open_tools'

/** A subject says more than its name only where the name is not enough. */
const subjectNotes: Partial<Record<ToolSubject | keyof typeof dotToolSubjects, string>> = {
    clients: 'of the workspace',
    client_review: '(links for people outside)',
    team_approval: '(send for approval, approve, reject, assign a post to a member)',
    repeat: '(publish again on a rhythm)',
    feeds: '(followed sites: list, follow, unfollow, read their articles)',
    channels:
        '(set up a channel, rename, archive or restore it, its posting rhythm and usual times, connect an account)',
    project_settings: '(a project’s name, time zone, website, icon)',
    sources:
        '(what you read: websites, GitHub, Notion, Drive, files: list, add, connect, rename, remove; not social profiles)',
    inbox: '(comments people wrote under posts, and replies)',
    channel_health: '(whether the channels can still publish)',
    voice: '(how a project speaks, the language of its posts)',
    methods: '(accounts they admire, what worked for the project, use or make a method)',
    design: '(a picture design or poster: open, change, export it)',
    versions: '(several versions to choose from, a post while the project has no channel yet)',
    results: '(what worked: how posts did, the best time to post, the numbers)',
    post_actions:
        '(cancel, delete, copy, restore or retry a post; add a comment or a picture to one; posts waiting to go out by hand)',
    ideas: '(save or list ideas for posts)',
    shows: '(show the calendar, a post, or the channels)',
}

function openToolsSpecFrom(
    subjectsMap: Record<string, readonly string[]>,
    offers: (tool: string) => boolean
) {
    const subjects = Object.keys(subjectsMap).filter(subject => subjectsMap[subject]!.some(offers))
    const listed = subjects.map(subject =>
        [subject, subjectNotes[subject as keyof typeof subjectNotes]]
            .filter(word => word !== undefined)
            .join(' ')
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

/** `offers` says which tools this kind of conversation may use: a subject without one is left out. */
export function openToolsSpecFor(offers: (tool: string) => boolean) {
    return openToolsSpecFrom(toolSubjects, offers)
}

/** The same, with the subjects a bot opens on demand. */
export function openToolsSpecForDot(offers: (tool: string) => boolean) {
    return openToolsSpecFrom(dotToolSubjects, offers)
}

export const openToolsSpec = openToolsSpecFor(() => true)

export function toolsOfSubject(subject: unknown, forDot = false): readonly string[] {
    if (typeof subject !== 'string') return []
    if (forDot && Object.hasOwn(dotToolSubjects, subject))
        return dotToolSubjects[subject as keyof typeof dotToolSubjects]
    return Object.hasOwn(toolSubjects, subject) ? toolSubjects[subject as ToolSubject] : []
}
