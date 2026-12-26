import type { StudioMessageKey } from './studio-messages'
import { studioKey } from './studio-messages'

/** What the assistant looks up and does, in the words of Studio. */
const names: Readonly<Record<string, StudioMessageKey>> = {
    read_reference: studioKey('assistant_references'),
    list_projects: studioKey('assistant_action_list_projects'),
    list_channels: studioKey('assistant_action_list_channels'),
    list_publications: studioKey('assistant_action_list_publications'),
    list_manual_due: studioKey('assistant_action_list_manual_due'),
    read_publication: studioKey('assistant_action_read_publication'),
    search: studioKey('assistant_action_search'),
    list_tags: studioKey('assistant_action_list_tags_label'),
    list_channel_sets: studioKey('assistant_action_list_channel_sets_label'),
    list_signatures: studioKey('assistant_action_list_signatures_label'),
    list_clients: studioKey('assistant_action_list_clients_label'),
    create_draft: studioKey('assistant_action_create_draft'),
    edit_draft: studioKey('assistant_action_edit_draft_label'),
    open_tools: studioKey('assistant_action_open_tools_label'),
    attach_media: studioKey('assistant_action_attach_media'),
    schedule_publications: studioKey('assistant_action_schedule_publications'),
    cancel_publications: studioKey('assistant_action_cancel_publications'),
    restore_publications: studioKey('publication_restore'),
    cancel_post: studioKey('assistant_action_cancel_post'),
    duplicate_post: studioKey('assistant_action_duplicate_post'),
    delete_post: studioKey('assistant_action_delete_post'),
    restore_post: studioKey('assistant_action_restore_post'),
    mark_published: studioKey('assistant_action_mark_published'),
    retry_failed: studioKey('assistant_action_retry_failed'),
    delete_draft: studioKey('assistant_action_delete_draft'),
    set_publication_recurrence: studioKey('publication_recurrence_title'),
    create_tag: studioKey('assistant_action_create_tag_label'),
    rename_tag: studioKey('assistant_action_rename_tag_label'),
    archive_tag: studioKey('assistant_action_archive_tag_label'),
    assign_tags: studioKey('assistant_action_assign_tags_label'),
    create_channel_set: studioKey('assistant_action_create_channel_set_label'),
    rename_channel_set: studioKey('assistant_action_rename_channel_set_label'),
    delete_channel_set: studioKey('assistant_action_delete_channel_set_label'),
    create_signature: studioKey('assistant_action_create_signature_label'),
    edit_signature: studioKey('assistant_action_edit_signature_label'),
    delete_signature: studioKey('assistant_action_delete_signature_label'),
    create_client: studioKey('assistant_action_create_client_label'),
    rename_client: studioKey('assistant_action_rename_client_label'),
    delete_client: studioKey('assistant_action_delete_client_label'),
    assign_client: studioKey('assistant_action_assign_client_label'),
    edit_design: studioKey('assistant_action_edit_design_label'),
    export_design: studioKey('assistant_action_export_design_label'),
    read_designs: studioKey('image_designs_title'),
    see_design: studioKey('assistant_action_see_design_label'),
    list_notifications: studioKey('assistant_action_notifications_list'),
    mark_notifications_read: studioKey('assistant_action_mark_notifications_read'),
    list_approval_requests: studioKey('assistant_action_approval_requests_list'),
    submit_for_approval: studioKey('assistant_action_submit_for_approval'),
    approve_publication_request: studioKey('assistant_action_approve_publication_request'),
    reject_publication_request: studioKey('assistant_action_reject_publication_request'),
    list_review_links: studioKey('assistant_action_list_review_links'),
    create_review_link: studioKey('assistant_action_create_review_link'),
    revoke_review_link: studioKey('assistant_action_revoke_review_link'),
    tab_read: studioKey('assistant_approval_lent_tab_label'),
    tab_open: studioKey('assistant_approval_lent_tab_label'),
    tab_upload: studioKey('assistant_approval_lent_tab_label'),
    tab_wait: studioKey('assistant_approval_lent_tab_label'),
    tab_screenshot: studioKey('assistant_approval_lent_tab_label'),
    tab_type: studioKey('assistant_action_browser_type'),
    tab_submit: studioKey('assistant_action_browser_submit'),
    tab_click: studioKey('assistant_action_browser_click'),
    tab_press: studioKey('assistant_action_browser_press'),
    browser_submit: studioKey('assistant_action_browser_submit'),
    browser_click: studioKey('assistant_action_browser_click'),
    browser_press: studioKey('assistant_action_browser_press'),
    browser_type: studioKey('assistant_action_browser_type'),
    remember: studioKey('assistant_action_remember'),
    propose_guideline: studioKey('guideline_action'),
    forget: studioKey('assistant_action_forget'),
    list_memories: studioKey('assistant_action_list_memories'),
}

const others = new Set(['search', 'see_design', 'read_reference', 'open_tools'])

/** Whether it only looks something up. */
export const isReadAction = (tool: string) => /^(?:list|read)_/u.test(tool) || others.has(tool)

/**
 * A tool without a name here cannot be allowed on the phone: the card invites a decline instead of
 * guessing what the call would do.
 */
export const approvalActionKey = (tool: string): StudioMessageKey | null => names[tool] ?? null

export function actionName(tool: string, say: (key: StudioMessageKey) => string): string {
    const key = names[tool]
    return key === undefined ? tool : say(key)
}
