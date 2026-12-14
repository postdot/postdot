import { resolve } from 'node:path'

interface InlangSettings {
    baseLocale: string
    locales: string[]
}

interface MessageCatalog {
    [key: string]: unknown
}

interface LocaleCoverage {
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
const allowedUnchangedByLocale = new Map<string, ReadonlySet<string>>([
    [
        'fr',
        new Set([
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
            'channel_threads_profile',
            'channel_pinterest_profile',

            'channel_micropub_profile',
            'misskey_visibility_public', // Public is spelled the same in French.
            'channel_discord_profile',
            'channel_instagram_profile',
            'channel_linkedin_profile',
            'channel_mastodon_profile',
            'channel_telegram_profile',
            'channel_x_profile',
            'delivery_engagement_title',
            'performance_engagements',
            'performance_interactions',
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
            'common_revision',
            'date_time_picker_date',
            'editor_markdown',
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
        ]),
    ],
    [
        'es',
        new Set([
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
            'editor_target_compatible',
            'editor_target_no',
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
        ]),
    ],
    [
        'de',
        new Set([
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
            'common_revision',
            'editor_format_link',
            'editor_lab_spoiler',
            'editor_markdown',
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
        ]),
    ],
    [
        'it',
        // Brand names, technical terms and English loanwords Italian Studio copy uses as is.
        new Set([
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
            'editor_target_no',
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
        ]),
    ],
    [
        'pt',
        // Brand names, URLs, units and words spelled the same in Portuguese.
        new Set([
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
        ]),
    ],
    [
        'nl',
        // Brand names, URLs, units and words spelled the same in Dutch.
        new Set([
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
        ]),
    ],
    [
        'pl',
        // Brand names, URLs, units and words spelled the same in Polish.
        new Set([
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
        report.unapprovedUnchanged.length > 0
)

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

    if (report.unchanged.length > 0 && report.locale !== settings.baseLocale) {
        console.log(`  unchanged-as-base: ${report.unchanged.join(', ')}`)
    }

    if (report.unapprovedUnchanged.length > 0) {
        console.log(
            `  unchanged-as-base (not allowlisted): ${report.unapprovedUnchanged.join(', ')}`
        )
    }
}

if (hasFailure) {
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
    const allowedUnchanged = allowedUnchangedByLocale.get(locale) ?? new Set<string>()
    const unapprovedUnchanged = unchanged.filter(key => !allowedUnchanged.has(key))

    return {
        locale,
        translated,
        total: baseKeys.length,
        coverage: translated / baseKeys.length,
        missing,
        extra,
        unchanged,
        unapprovedUnchanged,
    }
}

async function readCatalog(locale: string): Promise<MessageCatalog> {
    const path = resolve(messagesDirectory, `${locale}.json`)
    const value = await Bun.file(path).json()

    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`Localization catalog must be a JSON object: ${path}`)
    }

    return value as MessageCatalog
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
