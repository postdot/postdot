import { resolve } from 'node:path'

interface InlangSettings {
    baseLocale: string
    locales: string[]
}

interface MessageCatalog {
    [key: string]: unknown
}

interface LocaleCoverage {
    readonly unknownPlaceholders: readonly string[]
    locale: string
    translated: number
    total: number
    coverage: number
    missing: string[]
    extra: string[]
    unchanged: string[]
    unapprovedUnchanged: string[]
}

const rootDirectory = resolve(import.meta.dir, '..')
const webDirectory = resolve(rootDirectory, 'apps/web')
const settingsPath = resolve(webDirectory, 'project.inlang/settings.json')
const messagesDirectory = resolve(webDirectory, 'messages')
/**
 * Words every locale writes as the English one does. A tab label that is the acronym itself is
 * not an untranslated string, so it does not need a per-locale entry.
 */
const unchangedInEveryLocale: ReadonlySet<string> = new Set([
    'media_source_google_drive_label', // Google Drive is the product name in every supported locale.
    'backups_bucket_name', // Bucket is what S3 consoles call it in every language written in Latin script.
    'channel_dailydev_profile', // daily.dev brand name in every supported locale.
    'provider_dailydev_api_key_help', // URL path daily.dev/settings/api in every supported locale.
    'image_zoom_label', // Zoom is the loanword in most supported locales.
    'image_filter_noir_label', // Film noir names this look in every supported locale.
    'publication_gif_tab', // GIF is the acronym in every supported locale.
    'inbox_assist_category_spam_label', // Spam is the loanword in every supported locale.
])

const allowedUnchangedByLocale = new Map<string, ReadonlySet<string>>([
    [
        'fr',
        new Set([
            'source_tab', // The same word as in English.
            'dot_word_label', // The same word as in English.
            'assistant_settings_region_international_label', // The same word as in English.
            'agent_administration_label', // French "Administration".
            'links_page_orange_label', // Orange is spelled the same in French.
            'assistant_suggestions_label', // The same word in this locale.
            'planning_title', // The same word in this locale.
            'image_blur_pixels_label', // The same word in this locale.
            'image_saturation_label', // The same word in this locale.
            'image_page_label', // The same word in this locale.
            'image_photo_label', // The same word in this locale.
            'image_path_points_label', // The same word in this locale.
            'image_grain_label', // Grain is the French word English took.
            'image_picture_label', // The same word in this locale.
            'image_position_label', // The same word in this locale.
            'image_rotation_label', // Rotation is also the French noun.
            'image_rectangle_label', // Rectangle is also the French noun.
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'csv_import_mapping_date_format_us_label', // US and its example date keep the English abbreviation here.
            'post_comment_thread_title', // Discussion is the French noun too.
            'activity_kind_publication_label', // Publications is the French plural too.
            'image_format', // Format is the native French noun too.
            'image_preset_portrait_label', // Portrait is the native French noun too.
            'image_preset_story_label', // Story is the loanword French uses for this format.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'signatures_title', // Signature is the native French noun too.
            'publication_activity_changed_options_label', // Options is the native French noun too.
            'nav_client_label', // Client is the native French noun too.
            'clients_title',
            'assistant_action_list_signatures_label', // Signature is the native French noun too.
            'assistant_action_list_clients_label', // Client is the native French noun too.
            // French uses the same words: "Assistant", "publication(s)".
            'assistant_action_list_publications',
            'assistant_publications_count',
            'assistant_reference_publication', // Publication is also the French noun.
            'assistant_settings_title',
            'assistant_current_conversation',
            'assistant_reasoning_minimal', // Minimal is also the French adjective.
            'assistant_title',
            'browser_surface_conversation', // Conversation is also the French noun.
            'media_accessibility_badge',
            'help_docs',
            'identity_image', // Image is the native French noun too.
            'release_studio',
            'labs_settings_title',
            'auth_board_source_label',
            'media_info_usage_source',
            'campaign_color_violet_label', // Violet is the French noun too.
            'project_tags_post_count', // Post is the French noun too.
            'search_posts',
            'shared_participants', // Participant is the same French noun.
            'access_project_invitations_title',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_tiktok_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_wordpress_profile',
            'channel_misskey_profile',
            'channel_pixelfed_profile', // Pixelfed is the platform name in every locale.
            'channel_slack_profile',
            'channel_reddit_profile',
            'channel_medium_profile',
            'provider_reddit_subreddit_label',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'channel_matrix_profile',
            'channel_discourse_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_threads_profile',
            'channel_pinterest_profile',

            'channel_micropub_profile',
            'misskey_visibility_public', // Public is spelled the same in French.
            'channel_discord_profile',
            'discord_poll_question_label', // Question is the native French noun too.
            'inbox_assist_category_question_label', // Question is the native French noun too.
            'channel_instagram_profile',
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_telegram_profile',
            'channel_x_profile',
            'delivery_engagement_title',
            'performance_engagements',
            'performance_interactions',
            'performance_workspace_publications', // Publications is the French plural too.
            'source_review_source',
            'delivery_destination',
            'thread_count',
            'thread_message',
            'mastodon_visibility_public',
            'webhooks_title',
            'diagnostics_source_email',
            'diagnostics_source_publication',
            'diagnostics_source_webhook',
            'diagnostics_status_ok',
            'access_project_access_via_group',
            'api_keys_expiration',
            'calendar_event',
            'calendar_events',
            'calendar_view_agenda',
            'common_publication_count',
            'date_time_picker_date',
            'editor_markdown',
            'dot_card_quote_label',
            'editor_target_compatible',
            'editor_target_null',
            'media_editor_aspect_source',
            'media_filter_audio',
            'media_filter_documents',
            'media_filter_images',
            'media_info_animation',
            'media_info_dimensions',
            'media_info_format',
            'media_info_pages',
            'media_info_type',
            'media_info_usage_publication',
            'media_retention_minutes',
            'media_source_url',
            'media_source_url_hint',
            'media_source_webcam',
            'nav_channel_tooltip',
            'installation_assistant_title', // Assistant is also the French noun.
            'nav_preferences_general', // Interface is the French noun too.
            'nav_installation',
            'release_api', // Protocol acronym, identical in every supported locale.
            'nav_instance_settings',
            'nav_publications',
            'nav_workspace',
            'nav_workspace_settings',
            'notifications_title',
            'overview_publications',
            'poll_minutes',
            'provider_apps_active',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_name_placeholder',
            'provider_apps_provider',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_step_options', // Options is the native French noun too.
            'provider_discord_channel_placeholder',
            'provider_slack_channel_placeholder',
            'provider_matrix_room_placeholder',
            'provider_endpoint_placeholder',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_column_action',
            'queue_column_destination',
            'queue_column_publication',
            'queue_filter_aria',
            'queue_publications',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'es',
        new Set([
            'dot_word_label', // The same word as in English.
            'assistant_settings_region_china_label', // The same word as in English.
            'project_settings_general_tab', // The same word in this locale.
            'image_color_label', // The same word in this locale.
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'ideas_title', // Ideas is the Spanish noun too.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            'clients_color_label', // Color is the Spanish noun too.
            'campaign_color_label', // Color is the Spanish noun too.
            'media_accessibility_badge',
            'release_studio',
            'labs_settings_title',
            'labs_settings_experimental_badge', // Experimental is the Spanish adjective too.
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_tiktok_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_wordpress_profile',
            'channel_misskey_profile',
            'channel_pixelfed_profile', // Pixelfed is the platform name in every locale.
            'channel_slack_profile',
            'channel_reddit_profile',
            'channel_medium_profile',
            'provider_reddit_subreddit_label',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'channel_matrix_profile',
            'channel_discourse_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_threads_profile',
            'channel_pinterest_profile',

            'channel_micropub_profile',
            'channel_discord_profile',
            'channel_instagram_profile',
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_telegram_profile',
            'channel_x_profile',
            'media_settings_budget_unit', // GB is the Spanish unit too.
            'webhooks_title',
            'diagnostics_source_webhook',
            'diagnostics_status_ok',
            'thread_count',
            'access_project_role_editor',
            'add_destination_manual',
            'api_blockers',
            'calendar_view_agenda',
            'channel_manual',
            'common_manual',
            'common_token_count',
            'editor_lab_spoiler',
            'editor_markdown',
            'dot_card_quote_label',
            'editor_target_compatible',
            'editor_target_no',
            'voice_refuse_button',
            'media_bytes',
            'media_editor_aspect_source',
            'media_filter_audio',
            'media_info_no',
            'media_source_url',
            'media_source_url_hint',
            'nav_channel_tooltip',
            'nav_personal_settings',
            'installation_general_title', // General is also the Spanish adjective.
            'nav_preferences_general',
            'performance_boosts',
            'post_title',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_slack_channel_placeholder',
            'provider_matrix_room_placeholder',
            'provider_header_name_placeholder',
            'publication_activity_error',
            'publication_manual',
            'publication_move_mode_manual',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'queue_manual',
            'release_api',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'de',
        new Set([
            'method_in_project_label',
            'dot_name_label', // The same word as in English.
            'provider_dailydev_squad_label',
            'assistant_settings_region_china_label', // The same word as in English.
            'assistant_settings_region_international_label', // The same word as in English.
            'assistant_settings_region_label', // The same word as in English.
            'backups_bucket_region', // Region is also the German noun.
            'links_page_orange_label', // Orange is spelled the same in German.
            'links_page_links_heading', // Links is the native word in German too.
            'image_position_label', // The same word in this locale.
            'image_text_label', // The same word in this locale.
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'csv_import_mapping_field_text_label', // Text is spelled the same in German.
            'csv_import_mapping_field_link_label', // Link is the native word in this language too.
            'csv_import_mapping_field_tags_label', // Tags is spelled the same in German.
            'csv_import_mapping_date_format_us_label', // US and its example date keep the English abbreviation here.
            'activity_feed_filter_person_label', // Person is the German noun too.
            'image_format', // Format is the native German noun too.
            'image_preset_story_label', // Story is the loanword German uses for this format.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'channel_sets_name_label', // Name is spelled the same in German.
            'campaign_name_label', // Name is spelled the same in German.
            'signatures_text_label', // Text is spelled the same in German.
            'review_links_link', // Link is the native word in this language too.
            'publication_activity_changed_text_label', // Text is spelled the same in German.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            'assistant_reasoning_minimal', // Minimal is also the German adjective.
            'browser_details', // Details is also the German noun.
            'browser_surface_browser', // Browser is used in German as well.
            'browser_tabs_label', // Tabs is used in German as well.
            'media_accessibility_badge',
            'help_community_title',
            'identity_website', // Website is used in German as well.
            'release_studio',
            'labs_settings_title',
            'theme_option_system',
            'editor_constraint_source',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_tiktok_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_wordpress_profile',
            'channel_misskey_profile',
            'channel_pixelfed_profile', // Pixelfed is the platform name in every locale.
            'channel_slack_profile',
            'channel_reddit_profile',
            'channel_medium_profile',
            'provider_reddit_subreddit_label',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'medium_field_tags_label',
            'channel_matrix_profile',
            'channel_discourse_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_threads_profile',
            'channel_pinterest_profile',

            'channel_micropub_profile',
            'ghost_field_tags',
            'hashnode_field_tags',
            'channel_discord_profile',
            'channel_instagram_profile',
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_telegram_profile',
            'channel_x_profile',
            'media_settings_budget_unit', // GB is the German unit too.
            'youtube_category_comedy', // YouTube's German category names.
            'youtube_category_film',
            'youtube_category_gaming',
            'nav_new_project',
            'nav_new_workspace',
            'webhooks_title',
            'diagnostics_source_webhook',
            'diagnostics_status_ok',
            'passkeys_name_label',
            'passkeys_title',
            'passkeys_unnamed',
            'thread_count',
            'thread_title',
            'access_invite_email_placeholder',
            'access_project_role_editor',
            'access_role_admin',
            'access_workspace_invite_email_placeholder',
            'account_name',
            'api_blockers',
            'api_keys_name',
            'auth_name',
            'builder_optional',
            'builder_videos',
            'calendar_preview_status',
            'calendar_view_agenda',
            'editor_format_link',
            'editor_lab_spoiler',
            'editor_markdown',
            'dot_card_quote_label',
            'editor_sidebar_revision',
            'editor_target_null',
            'editor_target_text_field',
            'media_editor_aspect_source',
            'media_filter_audio',
            'media_filter_videos',
            'media_info_animation',
            'media_info_format',
            'media_sort_name_asc',
            'media_sort_name_desc',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'media_source_webcam',
            'nav_channel_tooltip',
            'nav_installation',
            'nav_instance_settings',
            'nav_workspace_role_admin',
            'nav_workspace_settings',
            'performance_boosts',
            'performance_reposts',
            'poll_option',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_slack_channel_placeholder',
            'provider_matrix_room_placeholder',
            'provider_endpoint_placeholder',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'publication_outcome_external_url_placeholder',
            'publication_preview_sample_author',
            'queue_filter_aria',
            'release_api',
            'request_body_format',
            'smtp_port',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'it',
        // Brand names, technical terms and English loanwords Italian Studio copy uses as is.
        new Set([
            'method_in_project_label',
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'csv_import_mapping_field_link_label', // Link is the loanword this locale uses too.
            'csv_import_mapping_preset_label', // Preset is the loanword this locale uses too.
            'csv_import_mapping_date_format_us_label', // US and its example date keep the English abbreviation here.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'review_links_link', // Link is the native word in this language too.
            'share_links_kind_report', // Report is the loanword Italian uses, as on the public page.
            'publication_activity_changed_media_label', // Media is the loanword Italian uses.
            'queue_bulk_edit_diff_add_tag_message', // Tag is the loanword Italian uses.
            'queue_bulk_edit_diff_remove_tag_message',
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            'publication_preview_linkedin_repost', // Repost is the loanword Italian LinkedIn uses.
            'auth_email',
            'auth_password',
            'browser_surface_browser', // Browser is used in Italian as well.
            'auth_board_source_label',
            'nav_media',
            'nav_channel_tooltip',
            'installation_email_title',
            'nav_home',
            'provider_apps_provider',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_x',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'queue_filter_aria',
            'publication_media_count',
            'publication_outcome_external_url_placeholder',
            'publication_activity_provider',
            'channel_linkedin_profile',
            'channel_bluesky_profile',
            'channel_mastodon_profile',
            'channel_discord_profile',
            'channel_devto_profile',
            'channel_tiktok_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_wordpress_profile',
            'channel_misskey_profile',
            'channel_pixelfed_profile', // Pixelfed is the platform name in every locale.
            'channel_slack_profile',
            'channel_reddit_profile',
            'channel_medium_profile',
            'provider_reddit_subreddit_label',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'channel_matrix_profile',
            'channel_discourse_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_threads_profile',
            'channel_pinterest_profile',

            'channel_micropub_profile',
            'misskey_visibility_home', // Home is the Italian feed name as well.
            'channel_x_profile',
            'channel_instagram_profile',
            'provider_instance_placeholder',
            'provider_discord_channel_placeholder',
            'provider_slack_channel_placeholder',
            'provider_matrix_room_placeholder',
            'provider_devto_api_key_help',
            'provider_endpoint_placeholder',
            'provider_header_name_placeholder',
            'media_title',
            'media_attachments_title',
            'media_accessibility_badge',
            'media_info_no',
            'media_info_usage_source',
            'media_source_webcam',
            'media_source_url',
            'media_source_url_placeholder',
            'media_source_url_hint',
            'media_filter_audio',
            'media_file_type',
            'access_invite_email',
            'access_project_role_editor',
            'access_project_invite_email',
            'editor_markdown',
            'dot_card_quote_label',
            'editor_target_no',
            'voice_refuse_button',
            'editor_target_null',
            'calendar_view_agenda',
            'publication_preview_repost',
            'api_blockers',
            'profile_field_media',
            'nav_preferences_account',
            'editor_lab_source',
            'editor_lab_spoiler',
            'editor_format_link',
            'smtp_password',
            'source_review_source',
            'post_title',
            'queue_view_posts',
            'channel_telegram_profile',
            'provider_apps_provider_instagram',
            'provider_apps_provider_facebook',
            'thread_title',
            'thread_count',
            'delivery_range',
            'release_studio',
            'labs_settings_title',
            'release_api',
            'help_community_title',
            'passkeys_unnamed',
            'sso_title',
            'diagnostics_status_ok',
            'diagnostics_check_database',
            'diagnostics_source_webhook',
            'diagnostics_source_media',
            'assistant_reference_post',
            'assistant_settings_provider',
            'assistant_reference_media',
            'assistant_usage_input',
            'assistant_usage_output',
            'media_settings_budget_unit',
            'youtube_category_gaming',
            'youtube_copyright',
            'guideline_topic_emoji',
            'platform_review_repost',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'pt',
        // Brand names, URLs, units and words spelled the same in Portuguese.
        new Set([
            'dot_word_label', // The same word as in English.
            'assistant_settings_region_china_label', // The same word as in English.
            'installation_backups_title', // Brazilian Portuguese says backups.
            'home_day_posts', // The same word in this locale.
            'image_blur_pixels_label', // The same word in this locale.
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'csv_import_mapping_field_link_label', // Link is the loanword this locale uses too.
            'csv_import_mapping_field_tags_label', // Tags is the loanword this locale uses too.
            'csv_import_mapping_preset_label', // Preset is the loanword this locale uses too.
            'csv_import_mapping_date_format_us_label', // US and its example date keep the English abbreviation here.
            'image_preset_story_label', // Story is the loanword Portuguese uses for this format.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'review_links_link', // Link is the native word in this language too.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            'nav_preferences_general', // Interface is the Portuguese noun too.
            'api_blockers',
            'assistant_approval_browser_origin',
            'assistant_duration_minutes',
            'assistant_duration_minutes_seconds',
            'assistant_duration_seconds',
            'assistant_reference_post',
            'auth_board_source_label',
            'calendar_view_agenda',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_tiktok_profile',
            'channel_discord_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_wordpress_profile',
            'channel_misskey_profile',
            'channel_pixelfed_profile', // Pixelfed is the platform name in every locale.
            'channel_slack_profile',
            'channel_reddit_profile',
            'channel_medium_profile',
            'provider_reddit_subreddit_label',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'medium_field_tags_label',
            'channel_matrix_profile',
            'channel_discourse_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_threads_profile',
            'channel_pinterest_profile',

            'channel_micropub_profile',
            'channel_instagram_profile',
            'channel_linkedin_profile',
            'channel_manual',
            'channel_mastodon_profile',
            'channel_telegram_profile',
            'channel_x_profile',
            'common_manual',
            'common_token_count',
            'delivery_range',
            'diagnostics_source_webhook',
            'diagnostics_status_ok',
            'editor_format_link',
            'editor_lab_spoiler',
            'editor_markdown',
            'dot_card_quote_label',
            'editor_target_null',
            'guideline_topic_emoji',
            'labs_settings_experimental_badge',
            'labs_settings_title',
            'media_accessibility_badge',
            'media_bytes',
            'media_editor_aspect_source',
            'media_info_usage_source',
            'media_settings_budget_unit',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'media_source_webcam',
            'nav_channel_tooltip',
            'performance_posts',
            'performance_reposts',
            'post_title',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_slack_channel_placeholder',
            'provider_matrix_room_placeholder',
            'provider_endpoint_placeholder',
            'provider_handle_placeholder',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'provider_telegram_channel_placeholder',
            'project_tags_post_count', // Post is the Portuguese noun too.
            'publication_manual',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'queue_manual',
            'release_api',
            'release_studio',
            'search_posts',
            'source_review_source',
            'thread_count',
            'access_invite_email_placeholder',
            'access_project_access_via_group',
            'access_project_role_editor',
            'access_workspace_invite_email_placeholder',
            'webhooks_title',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'nl',
        // Brand names, URLs, units and words spelled the same in Dutch.
        new Set([
            'method_in_project_label',
            'method_posts_count',
            'source_issues_label', // Dutch developers say issues, and open is the same word.
            'dot_word_label', // The same word as in English.
            'assistant_settings_region_china_label', // The same word as in English.
            'image_pen_label', // The same word in this locale.
            'image_filters_label', // Filters is also the Dutch plural.
            'planning_title', // The same word in this locale.
            'image_contrast_label', // The same word in this locale.
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'csv_import_mapping_field_link_label', // Link is the loanword this locale uses too.
            'csv_import_mapping_field_tags_label', // Tags is spelled the same in Dutch.
            'csv_import_mapping_preset_label', // Preset is the loanword this locale uses too.
            'csv_import_mapping_date_format_us_label', // US and its example date keep the English abbreviation here.
            'csv_import_mapping_date_format_eu_label', // EU is the abbreviation this locale uses too.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'review_links_link', // Link is the native word in this language too.
            'publication_activity_changed_media_label', // Media is spelled the same in Dutch.
            'queue_bulk_edit_tags_label', // Tags is spelled the same in Dutch.
            'queue_bulk_edit_diff_add_tag_message', // Tag is spelled the same in Dutch.
            'queue_bulk_edit_diff_remove_tag_message',
            'assistant_action_list_tags_label', // Tags is spelled the same in Dutch.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            'nav_preferences_general', // Interface is the Dutch noun too.
            'access_project_access_via_group',
            'api_blockers',
            'assistant_approval_browser_origin',
            'assistant_browser_title',
            'assistant_duration_minutes',
            'assistant_duration_minutes_seconds',
            'assistant_duration_seconds',
            'assistant_reasoning_max',
            'assistant_reference_media',
            'assistant_reference_project',
            'assistant_settings_model',
            'browser_details',
            'browser_surface_browser',
            'calendar_move_forward',
            'calendar_view_agenda',
            'calendar_view_week',
            'performance_week', // Week is the native Dutch noun too.
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_tiktok_profile',
            'channel_discord_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_wordpress_profile',
            'channel_misskey_profile',
            'channel_pixelfed_profile', // Pixelfed is the platform name in every locale.
            'channel_slack_profile',
            'channel_reddit_profile',
            'channel_medium_profile',
            'provider_reddit_subreddit_label',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'medium_field_tags_label',
            'channel_matrix_profile',
            'channel_discourse_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_threads_profile',
            'channel_pinterest_profile',

            'channel_micropub_profile',
            'channel_instagram_profile',
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_profile',
            'channel_telegram_profile',
            'channel_x_profile',
            'common_token_count',
            'configuration_provider_apps_title',
            'delivery_range',
            'devto_field_tags',
            'diagnostics_check_database',
            'diagnostics_check_platforms',
            'diagnostics_source_email',
            'diagnostics_source_media',
            'diagnostics_source_webhook',
            'diagnostics_status_ok',
            'editor_format_link',
            'editor_lab_source',
            'editor_lab_spoiler',
            'editor_markdown',
            'dot_card_quote_label',
            'editor_target_null',
            'filter_label',
            'ghost_field_tags',
            'hashnode_field_tags',
            'guideline_topic_emoji',
            'help_community_title',
            'identity_website',
            'labs_settings_title',
            'media_accessibility_badge',
            'media_attachments_title',
            'media_bytes',
            'media_filter_audio',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'media_source_webcam',
            'media_settings_budget_unit',
            'media_title',
            'nav_channel_tooltip',
            'nav_home',
            'nav_instance_provider_apps',
            'nav_media',
            'nav_preferences_account',
            'nav_project',
            'passkeys_title',
            'passkeys_unnamed',
            'performance_boosts',
            'performance_likes',
            'performance_reposts',
            'platform_review_repost',
            'poll_title',
            'profile_field_media',
            'project_tags_title',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_apps_title',
            'provider_discord_channel_placeholder',
            'provider_slack_channel_placeholder',
            'provider_matrix_room_placeholder',
            'provider_endpoint_placeholder',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'publication_media_count',
            'provider_apps_step_platform', // Platform is the native Dutch noun too.
            'publication_outcome_external_url_placeholder',
            'publication_preview_repost',
            'queue_filter_aria',
            'queue_section_later',
            'release_api',
            'release_studio',
            'shared_scope_project',
            'taxonomy_internal_tags',
            'taxonomy_tags',
            'thread_count',
            'webhooks_title',
            'youtube_category_gaming',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'pl',
        // Brand names, URLs, units and words spelled the same in Polish.
        new Set([
            'assistant_settings_region_label', // The same word as in English.
            'backups_bucket_folder_label', // Folder is also the Polish noun.
            'backups_bucket_region', // Region is also the Polish noun.
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'csv_import_mapping_field_link_label', // Link is the loanword this locale uses too.
            'csv_import_mapping_preset_label', // Preset is the loanword this locale uses too.
            'csv_import_mapping_date_format_us_label', // US and its example date keep the English abbreviation here.
            'image_format', // Format is the native Polish noun too.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'review_links_link', // Link is the native word in this language too.
            'publication_activity_changed_media_label', // Media is spelled the same in Polish.
            'queue_bulk_edit_diff_add_tag_message', // Tag is spelled the same in Polish.
            'queue_bulk_edit_diff_remove_tag_message',
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            'access_invite_email_placeholder',
            'access_role_admin',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'assistant_reference_media',
            'assistant_reference_post',
            'assistant_settings_model',
            'auth_board_source_label',
            'calendar_view_agenda',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_tiktok_profile',
            'channel_discord_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_telegram_profile',
            'channel_wordpress_profile',
            'channel_misskey_profile',
            'channel_pixelfed_profile', // Pixelfed is the platform name in every locale.
            'channel_slack_profile',
            'channel_reddit_profile',
            'channel_medium_profile',
            'provider_reddit_subreddit_label',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'channel_matrix_profile',
            'channel_discourse_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_threads_profile',
            'channel_pinterest_profile',

            'channel_micropub_profile',
            'channel_x_profile',
            'delivery_range',
            'diagnostics_source_email',
            'diagnostics_source_media',
            'diagnostics_source_webhook',
            'diagnostics_status_ok',
            'editor_format_link',
            'editor_lab_spoiler',
            'editor_markdown',
            'dot_card_quote_label',
            'editor_target_null',
            'guideline_topic_emoji',
            'media_accessibility_badge',
            'media_attachments_title',
            'media_filter_audio',
            'media_import',
            'media_info_format',
            'media_info_usage_source',
            'media_settings_budget_unit',
            'media_source_url_hint',
            'media_source_url_import',
            'media_source_url_placeholder',
            'media_title',
            'media_upload_image',
            'memory_topic_format',
            'nav_channel_tooltip',
            'nav_media',
            'nav_workspace_role_admin',
            'post_title',
            'profile_field_media',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_slack_channel_placeholder',
            'provider_matrix_room_placeholder',
            'provider_endpoint_placeholder',
            'provider_handle_placeholder',
            'provider_instance_placeholder',
            'publication_media_count',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'release_api',
            'release_studio',
            'request_body_format',
            'smtp_port',
            'source_review_source',
            'theme_system',
            'thread_count',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'ja',
        // Brand names, acronyms, URLs and units that stay in Latin script in Japanese.
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'access_invite_email_placeholder',
            'access_workspace_invite_email_placeholder',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'delivery_range',
            'diagnostics_check_platform',
            'diagnostics_source_webhook',
            'editor_markdown',
            'dot_card_quote_label',
            'media_accessibility_badge',
            'media_settings_budget_unit',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_handle_placeholder',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'release_api',
            'release_studio',
            'thread_count',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'zh',
        // Brand names, acronyms, URLs and units that stay in Latin script in Simplified Chinese.
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'access_invite_email_placeholder',
            'access_workspace_invite_email_placeholder',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'diagnostics_check_platform',
            'diagnostics_source_webhook',
            'editor_markdown',
            'dot_card_quote_label',
            'media_accessibility_badge',
            'media_settings_budget_unit',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_linkedin_community_management_enabled',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_handle_placeholder',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_flair_id_label',
            'reddit_field_nsfw_label',
            'release_api',
            'release_studio',
            'thread_count',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'ko',
        // Brand names, acronyms, URLs and units that stay in Latin script in Korean.
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            'access_invite_email_placeholder',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'diagnostics_check_platform',
            'editor_markdown',
            'dot_card_quote_label',
            'media_accessibility_badge',
            'media_settings_budget_unit',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_handle_placeholder',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'release_api',
            'release_studio',
            'thread_count',
            'webhooks_title',
            'personal_notifications_channel_ntfy_label',
        ]),
    ],
    [
        'id',
        // Brand names, acronyms, URLs and units spelled the same in Indonesian.
        new Set([
            'backups_bucket_folder_label', // Folder is the word Indonesian software uses.
            'image_style_tag_label', // The same word in this locale.
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'csv_import_mapping_preset_label', // Preset is the loanword this locale uses too.
            'csv_import_mapping_date_format_us_label', // US and its example date keep the English abbreviation here.
            'csv_import_mapping_date_format_eu_label', // EU is the abbreviation this locale uses too.
            'post_comment_edit_action', // Edit is the loanword this locale uses too.
            'image_font_label', // Font is the loanword Indonesian uses for a typeface.
            'image_format', // Format is the native Indonesian noun too.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'publication_activity_changed_media_label', // Media is spelled the same in Indonesian.
            'queue_bulk_edit_button', // Edit is spelled the same in Indonesian.
            'queue_bulk_edit_diff_add_tag_message', // Tag is spelled the same in Indonesian.
            'queue_bulk_edit_diff_remove_tag_message',
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            'access_invite_email',
            'access_invite_email_placeholder',
            'access_project_invite_email',
            'access_project_role_editor',
            'access_role_admin',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'assistant_reasoning_minimal',
            'assistant_reference_media',
            'assistant_settings_model',
            'auth_email',
            'calendar_view_agenda',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_manual',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'common_edit',
            'common_manual',
            'csv_import_column_status',
            'delivery_range',
            'diagnostics_source_media',
            'diagnostics_source_webhook',
            'diagnostics_status_ok',
            'editor_lab_source',
            'editor_lab_spoiler',
            'editor_markdown',
            'dot_card_quote_label',
            'editor_target_null',
            'guideline_topic_emoji',
            'installation_email_title',
            'labs_settings_title',
            'media_accessibility_badge',
            'media_attachments_title',
            'media_filter_audio',
            'media_info_format',
            'media_settings_budget_unit',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'media_source_webcam',
            'media_title',
            'memory_topic_format',
            'nav_channel_tooltip',
            'nav_media',
            'nav_workspace_role_admin',
            'passkeys_unnamed',
            'platform_review_edit',
            'profile_field_media',
            'provider_apps_client_id',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_client_secret',
            'provider_apps_edit_action',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_apps_step_platform',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_facebook_app_id',
            'provider_handle_placeholder',
            'provider_header_name_placeholder',
            'provider_instagram_app_id',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_reddit_subreddit_label',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_manual',
            'publication_media_count',
            'publication_outcome_external_url_placeholder',
            'publication_preview_repost',
            'queue_filter_aria',
            'queue_manual',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'release_api',
            'release_studio',
            'request_body_format',
            'request_source_boolean',
            'smtp_port',
            'thread_count',
            'youtube_category_gaming',
            'personal_notifications_channel_email',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'ru',
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            // Platform names, placeholders and units that are identical in ru.
            'access_invite_email_placeholder',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'delivery_range',
            'editor_markdown',
            'dot_card_quote_label',
            'installation_assistant_title',
            'media_accessibility_badge',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_id',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_client_secret',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_linkedin_community_management_enabled',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_facebook_app_id',
            'provider_handle_placeholder',
            'provider_header_name_placeholder',
            'provider_instagram_app_id',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'release_api',
            'release_studio',
            'thread_count',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'tr',
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            // Platform names, placeholders and units that are identical in tr.
            'access_invite_email_placeholder',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'assistant_approval_browser_origin',
            'assistant_settings_model',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'delivery_range',
            'diagnostics_source_webhook',
            'editor_lab_spoiler',
            'editor_markdown',
            'dot_card_quote_label',
            'guideline_topic_emoji',
            'installation_assistant_title',
            'media_accessibility_badge',
            'media_settings_budget_unit',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_linkedin_community_management_enabled',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_apps_step_platform',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_facebook_app_id',
            'provider_facebook_app_secret',
            'provider_handle_placeholder',
            'provider_hashnode_access_token',
            'provider_header_name_placeholder',
            'provider_instagram_app_id',
            'provider_instagram_app_secret',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'release_api',
            'release_studio',
            'thread_count',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'vi',
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'image_preset_story_label', // Story is the loanword Vietnamese uses for this format.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            // Platform names, placeholders and units that are identical in vi.
            'access_invite_email',
            'access_invite_email_placeholder',
            'access_project_invite_email',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'assistant_approval_browser_origin',
            'auth_email',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'delivery_range',
            'diagnostics_source_webhook',
            'editor_lab_spoiler',
            'editor_markdown',
            'dot_card_quote_label',
            'installation_assistant_title',
            'installation_email_title',
            'media_accessibility_badge',
            'media_settings_budget_unit',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'media_source_webcam',
            'nav_channel_tooltip',
            'provider_apps_client_id',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_client_secret',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_name_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_facebook_app_id',
            'provider_handle_placeholder',
            'provider_header_name_placeholder',
            'provider_instagram_app_id',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_reddit_subreddit_label',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'release_api',
            'release_studio',
            'sso_client_id',
            'sso_client_secret',
            'thread_count',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'th',
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            // Platform names, placeholders and units that are identical in th.
            'access_invite_email_placeholder',
            'access_workspace_invite_email_placeholder',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'delivery_range',
            'editor_markdown',
            'dot_card_quote_label',
            'installation_assistant_title',
            'media_accessibility_badge',
            'media_settings_budget_unit',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_id',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_client_secret',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_name_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_facebook_app_id',
            'provider_handle_placeholder',
            'provider_header_name_placeholder',
            'provider_instagram_app_id',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_reddit_subreddit_label',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'release_api',
            'release_studio',
            'sso_client_id',
            'sso_client_secret',
            'thread_count',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'hi',
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            // Platform names, placeholders and units that are identical in hi.
            'access_invite_email_placeholder',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'delivery_range',
            'diagnostics_check_platform',
            'editor_markdown',
            'dot_card_quote_label',
            'installation_assistant_title',
            'media_accessibility_badge',
            'media_settings_budget_unit',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_id',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_client_secret',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_linkedin_community_management_enabled',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_facebook_app_id',
            'provider_facebook_app_secret',
            'provider_handle_placeholder',
            'provider_hashnode_access_token',
            'provider_header_name_placeholder',
            'provider_instagram_app_id',
            'provider_instagram_app_secret',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'release_api',
            'release_studio',
            'thread_count',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'pt-pt',
        new Set([
            'dot_word_label', // The same word as in English.
            'assistant_settings_region_china_label', // The same word as in English.
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'csv_import_mapping_preset_label', // Preset is the loanword this locale uses too.
            'csv_import_mapping_date_format_us_label', // US and its example date keep the English abbreviation here.
            'image_preset_story_label', // Story is the loanword Portuguese uses for this format.
            'publication_emoji_standard_tab', // Emoji is the native word in this locale too.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            'nav_preferences_general', // Interface is the European Portuguese noun too.
            // Platform names, placeholders and units, plus Portuguese words that coincide with
            // English. Bare "Manual", "Editor", "Original" and "Agenda" are the pt-PT spelling.
            'access_invite_email_placeholder',
            'access_project_role_editor',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'assistant_approval_browser_origin',
            'assistant_duration_minutes',
            'assistant_duration_minutes_seconds',
            'assistant_duration_seconds',
            'calendar_view_agenda',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_manual',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'common_manual',
            'common_token_count',
            'delivery_range',
            'diagnostics_source_email',
            'diagnostics_source_webhook',
            'diagnostics_status_ok',
            'editor_markdown',
            'dot_card_quote_label',
            'guideline_topic_emoji',
            'labs_settings_experimental_badge',
            'labs_settings_title',
            'media_accessibility_badge',
            'media_bytes',
            'media_editor_aspect_source',
            'media_settings_budget_unit',
            'media_source_url',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_handle_placeholder',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_reddit_subreddit_label',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_manual',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'reddit_field_spoiler_label',
            'release_api',
            'release_studio',
            'thread_count',
            'webhooks_title',
            'personal_notifications_channel_ntfy_label',
            'personal_notifications_channel_telegram',
        ]),
    ],
    [
        'ar',
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            // Platform names, placeholders and units that are identical in Arabic. The three vendor
            // console paths keep the labels the vendor shows in its English interface.
            'access_invite_email_placeholder',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'delivery_range',
            'diagnostics_source_webhook',
            'editor_markdown',
            'dot_card_quote_label',
            'media_accessibility_badge',
            'media_settings_budget_unit',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_devto_api_key_help',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_ghost_admin_api_key_help',
            'provider_handle_placeholder',
            'provider_hashnode_access_token_help',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_reddit_subreddit_label',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'release_api',
            'release_studio',
            'thread_count',
            'webhooks_title',
            'personal_notifications_channel_ntfy_label',
        ]),
    ],
    [
        'fa',
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            // Platform names, placeholders and units that are identical in Persian. The vendor console
            // paths keep the labels the vendor shows in its English interface.
            'access_invite_email_placeholder',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'delivery_range',
            'editor_markdown',
            'dot_card_quote_label',
            'media_accessibility_badge',
            'media_settings_budget_unit',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_devto_api_key_help',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_ghost_admin_api_key_help',
            'provider_handle_placeholder',
            'provider_hashnode_access_token_help',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_reddit_subreddit_label',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'release_api',
            'release_studio',
            'thread_count',
            'personal_notifications_channel_ntfy_label',
        ]),
    ],
    [
        'ur',
        new Set([
            'csv_import_mapping_date_format_iso_label', // ISO and its example date are the same in this locale.
            'publication_activity_channel_title', // The channel separator is the same shape in this locale.
            // Platform names, placeholders and units that are identical in Urdu. The vendor console
            // paths keep the labels the vendor shows in its English interface.
            'access_invite_email_placeholder',
            'access_workspace_invite_email_placeholder',
            'api_blockers',
            'channel_bluesky_profile',
            'channel_devto_profile',
            'channel_discord_profile',
            'channel_discourse_profile',
            'channel_ghost_profile',
            'channel_hashnode_profile',
            'channel_instagram_profile',
            'channel_lemmy_profile',
            'channel_nostr_profile', // Nostr is the protocol name in every locale.
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_matrix_profile',
            'channel_medium_profile',
            'channel_micropub_profile',
            'channel_misskey_profile',
            'channel_pinterest_profile',
            'channel_pixelfed_profile',
            'channel_reddit_profile',
            'channel_slack_profile',
            'channel_telegram_profile',
            'channel_threads_profile',
            'channel_tiktok_profile',
            'channel_wordpress_profile',
            'channel_x_profile',
            'delivery_range',
            'diagnostics_check_platform',
            'editor_markdown',
            'dot_card_quote_label',
            'media_accessibility_badge',
            'media_settings_budget_unit',
            'media_source_url_hint',
            'media_source_url_placeholder',
            'nav_channel_tooltip',
            'provider_apps_client_metadata_url_placeholder',
            'provider_apps_handle_resolver_placeholder',
            'provider_apps_linkedin_community_management_enabled',
            'provider_apps_provider_bluesky',
            'provider_apps_provider_facebook',
            'provider_apps_provider_instagram',
            'provider_apps_provider_linkedin',
            'provider_apps_provider_x',
            'provider_devto_api_key_help',
            'provider_discord_channel_placeholder',
            'provider_endpoint_placeholder',
            'provider_ghost_admin_api_key_help',
            'provider_handle_placeholder',
            'provider_hashnode_access_token_help',
            'provider_header_name_placeholder',
            'provider_instance_placeholder',
            'provider_matrix_room_placeholder',
            'provider_reddit_subreddit_label',
            'provider_slack_channel_placeholder',
            'provider_telegram_channel_placeholder',
            'publication_outcome_external_url_placeholder',
            'queue_filter_aria',
            'reddit_field_nsfw_label',
            'release_api',
            'release_studio',
            'thread_count',
            'personal_notifications_channel_ntfy_label',
        ]),
    ],
])

const settings = (await Bun.file(settingsPath).json()) as InlangSettings
const baseCatalog = await readCatalog(settings.baseLocale)
const baseKeys = Object.keys(baseCatalog).toSorted()

if (baseKeys.length === 0) {
    throw new Error(`The base locale ${settings.baseLocale} has no messages`)
}

const reports = await Promise.all(settings.locales.map(locale => measureLocale(locale)))
const hasFailure = reports.some(
    report =>
        report.missing.length > 0 ||
        report.extra.length > 0 ||
        report.unknownPlaceholders.length > 0 ||
        report.unapprovedUnchanged.length > 0
)

// A key nobody reads is still translated 21 times. Any mention counts, tests included, so a key
// is reported only when nothing in the products names it.
const unusedKeys = await findUnusedKeys(baseKeys)

console.log(`i18n coverage (base locale: ${settings.baseLocale})`)
for (const report of reports) {
    console.log(
        `- ${report.locale}: ${formatPercentage(report.coverage)} ` +
            `(${report.translated}/${report.total} messages)`
    )

    if (report.missing.length > 0) {
        console.log(`  missing: ${report.missing.join(', ')}`)
    }

    if (report.extra.length > 0) {
        console.log(`  extra: ${report.extra.join(', ')}`)
    }

    if (report.unknownPlaceholders.length > 0) {
        console.log(`  placeholders nobody fills: ${report.unknownPlaceholders.join(', ')}`)
    }

    if (report.unchanged.length > 0 && report.locale !== settings.baseLocale) {
        console.log(`  unchanged-as-base: ${report.unchanged.join(', ')}`)
    }

    if (report.unapprovedUnchanged.length > 0) {
        console.log(
            `  unchanged-as-base (not allowlisted): ${report.unapprovedUnchanged.join(', ')}`
        )
    }
}

if (unusedKeys.length > 0)
    console.log(`unused messages, remove them from every locale: ${unusedKeys.join(', ')}`)

if (hasFailure || unusedKeys.length > 0) {
    throw new Error('Localization catalogs are incomplete or contain unknown message keys')
}

console.log('i18n coverage passed')

async function measureLocale(locale: string): Promise<LocaleCoverage> {
    const catalog = await readCatalog(locale)
    const keys = Object.keys(catalog).toSorted()
    const keySet = new Set(keys)
    const missing = baseKeys.filter(key => !keySet.has(key) || isEmptyMessage(catalog[key]))
    const extra = keys.filter(key => !Object.hasOwn(baseCatalog, key))
    const translated = baseKeys.length - missing.length
    const unchanged =
        locale === settings.baseLocale
            ? []
            : baseKeys.filter(
                  key =>
                      !missing.includes(key) &&
                      serializeMessage(catalog[key]) === serializeMessage(baseCatalog[key])
              )
    const allowedUnchanged = new Set([
        ...(allowedUnchangedByLocale.get(locale) ?? []),
        ...unchangedInEveryLocale,
    ])
    const unapprovedUnchanged = unchanged.filter(key => !allowedUnchanged.has(key))

    return {
        locale,
        translated,
        total: baseKeys.length,
        coverage: translated / baseKeys.length,
        missing,
        extra,
        unknownPlaceholders: keys.flatMap(key =>
            Object.hasOwn(baseCatalog, key)
                ? unknownPlaceholders(catalog[key], baseCatalog[key]).map(
                      name => `${key} {${name}}`
                  )
                : []
        ),
        unchanged,
        unapprovedUnchanged,
    }
}

/** The names a message prints that neither it nor the base message provides. */
function unknownPlaceholders(message: unknown, base: unknown) {
    const provided = new Set([
        ...messageParts(message).declared,
        ...messageParts(base).inputs,
        ...(typeof base === 'string' ? messageParts(base).printed : []),
    ])
    return [...new Set(messageParts(message).printed)].filter(name => !provided.has(name))
}

function messageParts(message: unknown) {
    const variants = typeof message === 'string' ? [{ match: { all: message } }] : message
    const parts = { declared: [] as string[], inputs: [] as string[], printed: [] as string[] }
    if (!Array.isArray(variants)) return parts
    for (const variant of variants as {
        readonly declarations?: readonly string[]
        readonly match?: Readonly<Record<string, string>>
    }[]) {
        for (const declaration of variant.declarations ?? []) {
            const [, kind, name] = /^(input|local) (\w+)/.exec(declaration) ?? []
            if (name === undefined) continue
            parts.declared.push(name)
            if (kind === 'input') parts.inputs.push(name)
        }
        for (const text of Object.values(variant.match ?? {}))
            for (const [, name] of text.matchAll(/\{(\w+)\}/g)) parts.printed.push(name!)
    }
    return parts
}

async function readCatalog(locale: string): Promise<MessageCatalog> {
    const path = resolve(messagesDirectory, `${locale}.json`)
    const value = await Bun.file(path).json()

    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`Localization catalog must be a JSON object: ${path}`)
    }

    return value as MessageCatalog
}

async function findUnusedKeys(keys: readonly string[]) {
    const unread = new Set(keys)
    const paths = (
        await Promise.all(
            ['apps/web', 'apps/mobile', 'packages/ui/src', 'scripts', 'e2e'].map(folder =>
                Array.fromAsync(
                    new Bun.Glob(`${folder}/**/*.{ts,tsx}`).scan({
                        cwd: rootDirectory,
                        onlyFiles: true,
                    })
                )
            )
        )
    ).flat()
    await Promise.all(
        paths
            // Generated catalogs name every key; dependencies and builds are not ours.
            .filter(path => !/node_modules|\/(?:dist|locales|paraglide|ios|android)\//.test(path))
            .map(async path => {
                const text = await Bun.file(resolve(rootDirectory, path)).text()
                for (const word of text.match(/\w+/g) ?? []) unread.delete(word)
            })
    )
    return [...unread].toSorted()
}

function isEmptyMessage(value: unknown) {
    if (typeof value === 'string') return value.trim().length === 0
    if (!Array.isArray(value)) return true
    return value.length === 0
}

function formatPercentage(value: number) {
    return `${(value * 100).toFixed(2)}%`
}

function serializeMessage(value: unknown) {
    return typeof value === 'string' ? value : JSON.stringify(value)
}
