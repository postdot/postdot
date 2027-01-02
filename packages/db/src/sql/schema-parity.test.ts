import { describe, expect, test } from 'bun:test'

import { closeDatabase, createDatabase } from '../client'
import { applyLegacyChain } from './legacy-chain'
import { loadPortableMigrations, runPortableMigrations } from './migrator'
import { describeSchema, type SchemaDescription } from './schema-introspection'
import { postgresTestUrl, testEngines } from './test-engines'

async function portableSchema(
    engine: (typeof testEngines)[number],
    migrations = loadPortableMigrations()
): Promise<SchemaDescription> {
    const opened = await engine.open()
    try {
        await runPortableMigrations(opened.database, migrations)
        return await describeSchema(opened.database)
    } finally {
        await opened.close()
    }
}

describe('portable schema parity (ADR-097 §6)', () => {
    for (const engine of testEngines) {
        test(`applies the migrations after Assistant memory on ${engine.name}`, async () => {
            const migrations = loadPortableMigrations()
            const opened = await engine.open()
            try {
                const applied = await runPortableMigrations(
                    opened.database,
                    migrations.slice(0, 19)
                )
                expect(applied.applied.at(-1)).toBe('0018_assistant_memory')

                const upgraded = await runPortableMigrations(opened.database, migrations)
                expect(upgraded.applied).toEqual([
                    '0019_project_guidelines',
                    '0020_youtube_provider_application',
                    '0021_youtube_upload_checkpoints',
                    '0022_temporary_video_retention',
                    '0023_publication_remote_removal',
                    '0024_publication_remote_removal_error_code',
                    '0025_youtube_video_processing',
                    '0026_project_video_retention',
                    '0027_resumable_upload_checkpoints_view',
                    '0028_publication_remote_edits',
                    '0029_publication_remote_pins',
                    '0030_publication_remote_engagement',
                    '0031_provider_application_quote_posts',
                    '0032_channel_execution_mode',
                    '0033_provider_application_read_access',
                    '0034_installation_upgrade_steps',
                    '0035_post_pending_quotes',
                    '0036_clear_oidc_account_tokens',
                    '0037_stored_secret_key',
                    '0038_assistant_conversation_search',
                    '0039_installation_labs_settings',
                    '0040_assistant_web_search',
                    '0041_installation_error_reporting',
                    '0042_assistant_browser_publishing',
                    '0043_assistant_browser_profile_lifecycle',
                    '0044_assistant_browser_autonomy',
                    '0045_shared_assistant_conversations',
                    '0046_shared_assistant_turns',
                    '0047_assistant_due_run_recovery',
                    '0048_shared_assistant_approvals',
                    '0049_shared_assistant_search',
                    '0050_api_key_usage',
                    '0051_onboarding_checklist',
                    '0052_update_notice',
                    '0053_project_browser_sessions',
                    '0054_browser_tabs',
                    '0055_project_browser_access',
                    '0056_oauth_agent_signin',
                    '0057_installation_usage_telemetry',
                    '0058_onboarding_checklist_milestones',
                    '0059_tiktok_publish_checkpoints',
                    '0060_project_inbox_comments',
                    '0061_evergreen_recycling',
                    '0062_personal_notifications',
                    '0063_personal_notification_language_context',
                    '0064_mobile_push_devices',
                    '0065_queue_and_counts_indexes',
                    '0066_project_member_approval_policy',
                    '0067_channel_slots',
                    '0068_planned_publications',
                    '0069_recurrence_anchor',
                    '0070_thread_message_media',
                    '0071_weekly_digest',
                    '0072_publication_review_links',
                    '0073_channel_sets_and_signatures',
                    '0074_notification_inbox_undone_check_index',
                    '0075_client_groups',
                    '0076_review_links_without_request',
                    '0077_client_review_notification',
                    '0078_shared_assistant_message_blocks',
                    '0079_gif_picker',
                    '0080_media_asset_editor_state',
                    '0081_analytics_insights',
                    '0082_project_share_links',
                    '0083_post_comments',
                    '0084_post_assignee_and_tags',
                    '0085_project_feeds',
                    '0086_composer_assist',
                    '0087_recurrence_controls',
                    '0088_connection_health',
                    '0089_project_exports',
                    '0090_marketing_tools',
                    '0091_frozen_utm_params',
                    '0092_csv_import_receipts',
                    '0093_assistant_usage_budgets',
                    '0094_agentic_automations',
                    '0095_agentic_automations_indexes',
                    '0096_agentic_automations_event_triggers',
                    '0097_ai_media_generation',
                    '0098_gif_provider_giphy',
                    '0099_assistant_conversation_project',
                    '0100_post_submission',
                    '0101_notification_kinds',
                    '0102_channel_connection_links',
                    '0103_image_designs',
                    '0104_image_design_previous',
                    '0105_draw_designs_setting',
                    '0106_links_pages',
                    '0107_installation_backups',
                    '0108_past_posts',
                    '0109_publication_queue',
                    '0110_acted_through',
                    '0111_late_posts',
                    '0112_assistant_providers',
                    '0113_more_assistant_providers',
                    '0114_assistant_permissions',
                    '0115_dots',
                    '0116_dot_hands',
                    '0117_dot_promises',
                    '0118_project_sources',
                    '0119_source_screens',
                    '0120_post_versions',
                    '0121_bot_initiative',
                    '0122_project_methods',
                    '0123_detach_bot',
                    '0124_project_services',
                    '0125_service_application',
                    '0126_bot_turn_outage',
                    '0127_tiktok_resumable_checkpoints',
                    '0128_media_drive_imports',
                ])
                expect(await describeSchema(opened.database)).toEqual(await portableSchema(engine))
            } finally {
                await opened.close()
            }
        })
    }

    test('the portable baseline reproduces the frozen legacy chain exactly', async () => {
        const legacy = createDatabase(':memory:')
        try {
            applyLegacyChain(legacy.$client)
            const expected = await describeSchema(legacy)
            const baseline = loadPortableMigrations().slice(0, 1)
            expect(await portableSchema(testEngines[0]!, baseline)).toEqual(expected)
        } finally {
            closeDatabase(legacy)
        }
    })

    test.skipIf(postgresTestUrl === undefined)(
        'PostgreSQL and SQLite produce the same schema',
        async () => {
            const sqlite = await portableSchema(testEngines.find(e => e.name === 'sqlite')!)
            const postgres = await portableSchema(testEngines.find(e => e.name === 'postgres')!)
            expect(postgres).toEqual(sqlite)
        }
    )
})
