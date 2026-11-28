# Alpha.10 CLI and MCP parity

The OpenAPI exporter assembled both release revisions using migrated in-memory SQLite. Alpha.9 is `b077b1d15`; alpha.10 is `5a6288a7d` (`v0.1.0-alpha.10`). The baseline client checkout is `79d8ee465` on the alpha.11 milestone. The exported route set is identical between alpha.10 and that checkout.

The table includes every added or changed operation, plus previously released operations missing from either client. Changes compare full operation objects by method and path, including response and documentation changes.

| Operation | Method and path | CLI command | MCP tool | Status |
| --- | --- | --- | --- | --- |
| Get the current user instance access summary | `GET /api/access` | `access summary` | `get_current_instance_access` | Changed. Covered before. |
| Accept an instance invitation for the current user | `POST /api/access/invitations/accept` | — | — | Earlier gap. Recipient signup or invitation acceptance. |
| Preview a public instance invitation | `GET /api/access/invitations/{token}` | — | — | Earlier gap. Recipient signup or invitation acceptance. |
| Provision an enabled instance member or service account with an optional initial API key | `POST /api/access/members` | `access members create` | `create_access_member` | Changed. Covered before. |
| List API keys owned by an instance member for administration/offboarding | `GET /api/access/members/{userId}/api-keys` | `access members api-keys` | `list_member_api_keys` | Changed. Covered before. |
| Remove the signed-in user avatar | `DELETE /api/account/avatar` | — | — | Earlier gap. Personal session profile or avatar bytes. |
| Replace the signed-in user avatar | `POST /api/account/avatar` | — | — | Earlier gap. Personal session profile or avatar bytes. |
| Read a personal avatar inside the authenticated app | `GET /api/account/avatars/{id}` | — | — | Earlier gap. Personal session profile or avatar bytes. |
| List API keys owned by the current user | `GET /api/api-keys` | `api-keys list` | `list_user_api_keys` | Changed. Covered before. |
| Create a user-owned Postdot API key | `POST /api/api-keys` | `api-keys create` | `create_user_api_key` | Changed. Covered before. |
| Update a user-owned Postdot API key | `PATCH /api/api-keys/{keyId}` | `api-keys update` | `update_user_api_key` | Changed. Covered before. |
| List instance project categories | `GET /api/categories` | `categories list` | `list_project_categories` | Earlier gap. CLI added. |
| Create an instance project category | `POST /api/categories` | `categories create` | `create_project_category` | Earlier gap. CLI added. |
| Rename an instance project category | `PATCH /api/categories/{categoryId}` | `categories rename` | `rename_project_category` | Earlier gap. CLI added. |
| Archive an instance project category | `POST /api/categories/{categoryId}/archive` | `categories archive` | `archive_project_category` | Earlier gap. CLI added. |
| Restore an archived instance project category | `POST /api/categories/{categoryId}/restore` | `categories restore` | `restore_project_category` | Earlier gap. CLI added. |
| List reusable built-in channel profile presets | `GET /api/channel-profile-presets` | `channels presets` | `list_channel_profile_presets` | Changed. CLI added. |
| Run live diagnostic checks for the installation | `POST /api/diagnostics/checks` | `diagnostics checks` | `run_diagnostic_checks` | Added. Covered before. |
| List recent installation problems | `GET /api/diagnostics/problems` | `diagnostics problems` | `list_diagnostic_problems` | Added. Covered before. |
| Download a shareable plain-text diagnostics report | `GET /api/diagnostics/report` | `diagnostics report` | `get_diagnostics_report` | Added. Covered before. |
| Read a processed identity image by content hash | `GET /api/identity-images/{sha256}` | — | — | Earlier gap. Binary response or signed media transport. |
| Claim the fresh Postdot instance and optionally mint an initial API key | `POST /api/instance/bootstrap` | `instance bootstrap` | — | Changed. Unauthenticated installation endpoint. MCP requires an API key. |
| Check whether first-run instance setup is available | `GET /api/instance/status` | `instance status` | — | Changed. Unauthenticated installation endpoint. MCP requires an API key. |
| Stream media through a short-lived signed URL | `GET /api/media/public/{token}` | — | — | Earlier gap. Binary response or signed media transport. |
| List signed-in user notification preferences | `GET /api/notification-preferences` | — | — | Changed. Personal session inbox or delivery preferences. |
| Update one signed-in user notification preference | `PATCH /api/notification-preferences/{kind}` | — | — | Changed. Personal session inbox or delivery preferences. |
| List the signed-in user notification inbox | `GET /api/notifications` | — | — | Changed. Personal session inbox or delivery preferences. |
| Stream user-visible updates over Server-Sent Events | `GET /api/notifications/events` | — | — | Earlier gap. Personal session inbox or delivery preferences. |
| Archive a user notification | `POST /api/notifications/{notificationId}/archive` | — | — | Changed. Personal session inbox or delivery preferences. |
| Mark a user notification as read | `POST /api/notifications/{notificationId}/read` | — | — | Changed. Personal session inbox or delivery preferences. |
| Complete a Bluesky publisher connection flow | `GET /api/oauth/bluesky/callback` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Complete Facebook authorization for Page selection | `GET /api/oauth/facebook/callback` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Complete direct Instagram account connection | `GET /api/oauth/instagram/callback` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Complete a LinkedIn publisher connection flow | `GET /api/oauth/linkedin/callback` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Complete a Mastodon publisher connection flow | `GET /api/oauth/mastodon/callback` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Complete an X (Twitter) publisher connection flow | `GET /api/oauth/x/callback` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Create a project | `POST /api/projects` | `projects create` | `create_project` | Earlier gap. CLI added. |
| Update the project scheduling timezone | `PATCH /api/projects/{projectId}` | `projects set-time-zone` | `update_project_time_zone` | Earlier gap. CLI added. |
| Read provider-neutral publication analytics | `GET /api/projects/{projectId}/analytics` | `analytics project` | `get_project_analytics` | Earlier gap. CLI added. |
| Read persisted Bluesky provider observations | `GET /api/projects/{projectId}/analytics/provider/bluesky` | `analytics bluesky history` | `get_bluesky_provider_analytics` | Changed. CLI added. MCP added. |
| Collect a bounded Bluesky provider observation snapshot | `POST /api/projects/{projectId}/analytics/provider/bluesky/collect` | `analytics bluesky collect` | `collect_bluesky_provider_analytics` | Earlier gap. CLI added. |
| Read the latest persisted Bluesky observation per publication metric | `GET /api/projects/{projectId}/analytics/provider/bluesky/latest` | `analytics bluesky latest` | `get_latest_bluesky_provider_analytics` | Earlier gap. CLI added. |
| Read persisted DEV.to provider observations | `GET /api/projects/{projectId}/analytics/provider/devto` | `analytics devto history` | `get_devto_provider_analytics` | Changed. CLI added. MCP added. |
| Collect one bounded DEV.to publication snapshot | `POST /api/projects/{projectId}/analytics/provider/devto/collect` | `analytics devto collect` | `collect_devto_provider_analytics` | Earlier gap. CLI added. |
| Read the latest persisted DEV.to observation per publication metric | `GET /api/projects/{projectId}/analytics/provider/devto/latest` | `analytics devto latest` | `get_latest_devto_provider_analytics` | Earlier gap. CLI added. |
| Read persisted Mastodon provider observations | `GET /api/projects/{projectId}/analytics/provider/mastodon` | `analytics mastodon history` | `get_mastodon_provider_analytics` | Changed. CLI added. MCP added. |
| Collect one bounded Mastodon publication snapshot | `POST /api/projects/{projectId}/analytics/provider/mastodon/collect` | `analytics mastodon collect` | `collect_mastodon_provider_analytics` | Earlier gap. CLI added. |
| Read the latest persisted Mastodon observation per publication metric | `GET /api/projects/{projectId}/analytics/provider/mastodon/latest` | `analytics mastodon latest` | `get_latest_mastodon_provider_analytics` | Earlier gap. CLI added. |
| List the audit events for a project | `GET /api/projects/{projectId}/audit-events` | — | — | Earlier gap. Human-session audit history. |
| Set or clear a project primary category | `PATCH /api/projects/{projectId}/category` | `projects set-category` | `set_project_primary_category` | Earlier gap. CLI added. |
| List time taken on shared channels by other projects | `GET /api/projects/{projectId}/channel-occupancy` | `channels occupancy` | `list_project_channel_occupancy` | Earlier gap. CLI added. |
| List channels in a project | `GET /api/projects/{projectId}/channels` | `channels list` | `list_project_channels` | Changed. Covered before. |
| Create a channel in a project | `POST /api/projects/{projectId}/channels` | `channels create` | `create_project_channel` | Earlier gap. CLI added. |
| Delete an empty archived channel | `DELETE /api/projects/{projectId}/channels/{channelId}` | `channels delete` | `delete_project_channel` | Earlier gap. CLI added. |
| Rename a channel in a project | `PATCH /api/projects/{projectId}/channels/{channelId}` | `channels rename` | `rename_project_channel` | Earlier gap. CLI added. |
| Archive a channel in a project | `POST /api/projects/{projectId}/channels/{channelId}/archive` | `channels archive` | `archive_project_channel` | Earlier gap. CLI added. |
| Let another project use a channel | `POST /api/projects/{projectId}/channels/{channelId}/attachments` | `channels attach` | `attach_project_channel` | Earlier gap. CLI added. |
| Withdraw a project from a channel | `POST /api/projects/{projectId}/channels/{channelId}/attachments/{attachedProjectId}/withdraw` | `channels withdraw` | `withdraw_project_channel` | Earlier gap. CLI added. |
| Read optional channel cadence | `GET /api/projects/{projectId}/channels/{channelId}/cadence` | `channels cadence` | `get_channel_cadence` | Earlier gap. CLI added. |
| Configure optional channel cadence | `PUT /api/projects/{projectId}/channels/{channelId}/cadence` | `channels set-cadence` | `configure_channel_cadence` | Earlier gap. CLI added. |
| Change the project that manages a channel | `POST /api/projects/{projectId}/channels/{channelId}/management` | `channels transfer` | `transfer_project_channel_management` | Earlier gap. CLI added. |
| Get the active and draft profile for a channel | `GET /api/projects/{projectId}/channels/{channelId}/profile` | `channels profile` | `get_channel_profile_state` | Changed. Covered before. |
| Create or update a channel profile draft | `POST /api/projects/{projectId}/channels/{channelId}/profile-drafts` | `channels save-profile-draft` | `save_channel_profile_draft` | Earlier gap. CLI added. MCP added. |
| Activate a channel profile draft | `POST /api/projects/{projectId}/channels/{channelId}/profile-drafts/{profileVersionId}/activate` | `channels activate-profile` | `activate_channel_profile` | Earlier gap. CLI added. MCP added. |
| Preview the impact of activating a channel profile draft | `POST /api/projects/{projectId}/channels/{channelId}/profile-drafts/{profileVersionId}/preview` | `channels preview-profile` | `preview_channel_profile_activation` | Earlier gap. CLI added. MCP added. |
| Upgrade a channel to the current shipped profile preset | `POST /api/projects/{projectId}/channels/{channelId}/profile/upgrade` | `channels upgrade-profile` | `upgrade_channel_profile` | Added. CLI added. |
| Disconnect the publisher from a project channel | `DELETE /api/projects/{projectId}/channels/{channelId}/publisher` | `publishers disconnect` | `disconnect_project_publisher` | Earlier gap. CLI added. |
| Start the Bluesky publisher connection flow | `POST /api/projects/{projectId}/channels/{channelId}/publisher/bluesky/connect` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Create a custom HTTP publisher connection | `POST /api/projects/{projectId}/channels/{channelId}/publisher/custom-http/connect` | `publishers connect-custom-http` | `create_custom_http_publisher_connection` | Earlier gap. CLI added. |
| Create a DEV.to publisher connection | `POST /api/projects/{projectId}/channels/{channelId}/publisher/devto/connect` | `publishers connect-devto` | `create_devto_publisher_connection` | Earlier gap. CLI added. |
| Create a Discord publisher connection | `POST /api/projects/{projectId}/channels/{channelId}/publisher/discord/connect` | `publishers connect-discord` | `create_discord_publisher_connection` | Earlier gap. CLI added. |
| Start Facebook Page authorization | `POST /api/projects/{projectId}/channels/{channelId}/publisher/facebook/connect` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| List authorized Facebook Page choices | `GET /api/projects/{projectId}/channels/{channelId}/publisher/facebook/pages` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Connect an explicitly selected Facebook Page | `POST /api/projects/{projectId}/channels/{channelId}/publisher/facebook/select` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Start direct Instagram professional account authorization | `POST /api/projects/{projectId}/channels/{channelId}/publisher/instagram/connect` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Start the LinkedIn publisher connection flow | `POST /api/projects/{projectId}/channels/{channelId}/publisher/linkedin/connect` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Start a Mastodon publisher connection flow | `POST /api/projects/{projectId}/channels/{channelId}/publisher/mastodon/connect` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Create a Telegram publisher connection | `POST /api/projects/{projectId}/channels/{channelId}/publisher/telegram/connect` | `publishers connect-telegram` | `create_telegram_publisher_connection` | Earlier gap. CLI added. |
| Start the X (Twitter) publisher connection flow | `POST /api/projects/{projectId}/channels/{channelId}/publisher/x/connect` | — | — | Earlier gap. Interactive browser authorization or account selection. |
| Restore an archived channel in a project | `POST /api/projects/{projectId}/channels/{channelId}/restore` | `channels restore` | `restore_project_channel` | Earlier gap. CLI added. |
| Read how a channel is shared with other projects | `GET /api/projects/{projectId}/channels/{channelId}/sharing` | `channels sharing` | `get_project_channel_sharing` | Earlier gap. CLI added. |
| Read personal project email alerts | `GET /api/projects/{projectId}/email-alerts` | — | — | Earlier gap. Personal session inbox or delivery preferences. |
| Enable or disable personal project email alerts | `PATCH /api/projects/{projectId}/email-alerts` | — | — | Earlier gap. Personal session inbox or delivery preferences. |
| Stream safe project updates over Server-Sent Events | `GET /api/projects/{projectId}/events` | — | — | Earlier gap. Studio realtime event stream. |
| List project access invitations | `GET /api/projects/{projectId}/invitations` | `projects invitations list` | `list_project_invitations` | Earlier gap. CLI added. |
| Invite a member to a project workspace | `POST /api/projects/{projectId}/invitations` | `projects invitations create` | `create_project_invitation` | Earlier gap. CLI added. |
| Cancel a project access invitation | `DELETE /api/projects/{projectId}/invitations/{invitationId}` | `projects invitations cancel` | `cancel_project_invitation` | Earlier gap. CLI added. |
| Resend a project access invitation | `POST /api/projects/{projectId}/invitations/{invitationId}/resend` | `projects invitations resend` | `resend_project_invitation` | Earlier gap. CLI added. |
| Permanently delete owned data and queue media cleanup | `DELETE /api/projects/{projectId}/lifecycle` | `projects delete` | `delete_project` | Earlier gap. CLI added. |
| Preview project retirement impact | `GET /api/projects/{projectId}/lifecycle` | `projects impact` | `get_project_lifecycle_impact` | Earlier gap. CLI added. |
| Archive a project with explicit pending-work cancellation | `POST /api/projects/{projectId}/lifecycle/archive` | `projects archive` | `archive_project` | Earlier gap. CLI added. |
| Restore a project without rescheduling work | `POST /api/projects/{projectId}/lifecycle/restore` | `projects restore` | `restore_project` | Earlier gap. CLI added. |
| Read project activity state | `GET /api/projects/{projectId}/lifecycle/state` | `projects lifecycle` | `get_project_lifecycle_state` | Earlier gap. CLI added. |
| Archive project media assets for deletion | `POST /api/projects/{projectId}/media/deletion-requests` | `media delete-many` | `request_media_deletions` | Earlier gap. CLI added. |
| List configured project media import sources | `GET /api/projects/{projectId}/media/sources` | `media sources` | `get_project_media_import_sources` | Earlier gap. CLI added. |
| Reserve a project media upload | `POST /api/projects/{projectId}/media/uploads` | `media upload` | — | Earlier gap. Local file transfer stays in CLI. |
| Stream bytes into a reserved media upload | `PUT /api/projects/{projectId}/media/uploads/{intentId}` | `media upload` | — | Earlier gap. Local file transfer stays in CLI. |
| Verify and finalize a project media upload | `POST /api/projects/{projectId}/media/uploads/{intentId}/finalize` | `media upload / media finalize` | — | Earlier gap. Local file transfer stays in CLI. |
| Archive a project media asset for deletion | `DELETE /api/projects/{projectId}/media/{assetId}` | `media delete` | `request_media_deletion` | Earlier gap. CLI added. |
| Stream verified media bytes for a project asset | `GET /api/projects/{projectId}/media/{assetId}/content` | — | — | Earlier gap. Binary response or signed media transport. |
| Permanently delete a trashed project media asset | `POST /api/projects/{projectId}/media/{assetId}/permanent` | `media purge` | `permanently_delete_project_media` | Earlier gap. CLI added. MCP added. |
| Restore a project media asset from the trash | `POST /api/projects/{projectId}/media/{assetId}/restore` | `media restore` | `restore_project_media` | Earlier gap. CLI added. |
| Describe project media usage | `GET /api/projects/{projectId}/media/{assetId}/usage` | `media usage` | `get_project_media_usage` | Earlier gap. CLI added. |
| List effective members of a project | `GET /api/projects/{projectId}/members` | `projects members list` | `list_project_members` | Earlier gap. CLI added. |
| Remove direct project access | `DELETE /api/projects/{projectId}/members/{memberId}` | `projects members remove` | `remove_project_member` | Earlier gap. CLI added. |
| Update a direct project member grant | `PATCH /api/projects/{projectId}/members/{memberId}` | `projects members update` | `update_project_member_role` | Earlier gap. CLI added. |
| Read the current user project membership | `GET /api/projects/{projectId}/membership` | `projects membership` | `get_project_membership` | Earlier gap. CLI added. |
| List the current human notification preferences | `GET /api/projects/{projectId}/notification-preferences` | — | — | Changed. Personal session inbox or delivery preferences. |
| Update one notification preference | `PATCH /api/projects/{projectId}/notification-preferences/{kind}` | — | — | Changed. Personal session inbox or delivery preferences. |
| List the current human notification inbox | `GET /api/projects/{projectId}/notifications` | — | — | Changed. Personal session inbox or delivery preferences. |
| Archive a notification | `POST /api/projects/{projectId}/notifications/{notificationId}/archive` | — | — | Changed. Personal session inbox or delivery preferences. |
| Mark a notification as read | `POST /api/projects/{projectId}/notifications/{notificationId}/read` | — | — | Changed. Personal session inbox or delivery preferences. |
| Read the current source post revision | `GET /api/projects/{projectId}/posts/{postId}` | `posts show` | `get_source_post` | Earlier gap. CLI added. |
| Save the shared source without modifying destinations | `PATCH /api/projects/{projectId}/posts/{postId}` | `posts save-source` | `save_post_source` | Earlier gap. CLI added. |
| Save post text and channel drafts in one transaction | `PUT /api/projects/{projectId}/posts/{postId}/composition` | `posts compose` | `save_post_composition` | Changed. Covered before. |
| Add unscheduled destination drafts to an existing source post | `POST /api/projects/{projectId}/posts/{postId}/destinations` | `posts add-destinations` | `add_post_destination_drafts` | Earlier gap. CLI added. |
| Discard the new-publication composer recovery point | `DELETE /api/projects/{projectId}/publication-composer-draft` | — | — | Earlier gap. Studio autosave state. |
| Read the current durable recovery point for a new publication | `GET /api/projects/{projectId}/publication-composer-draft` | — | — | Earlier gap. Studio autosave state. |
| Persist the new-publication composer recovery point | `PUT /api/projects/{projectId}/publication-composer-draft` | — | — | Earlier gap. Studio autosave state. |
| List recent publications and draft status | `GET /api/projects/{projectId}/publications` | `publications list` | `list_publication_summaries` | Changed. Covered before. |
| List publications awaiting human approval | `GET /api/projects/{projectId}/publications/approval-requests` | `publications approvals list` | `list_publication_approval_requests` | Earlier gap. CLI added. |
| Reschedule a group of queued publications | `PATCH /api/projects/{projectId}/publications/schedule` | `publications schedule` | `reschedule_publications` | Changed. Covered before. |
| Delete a publication that is still a draft | `DELETE /api/projects/{projectId}/publications/{publicationId}` | `publications delete-draft` | `delete_draft_publication` | Earlier gap. CLI added. |
| Submit a proposed publication schedule for human approval | `POST /api/projects/{projectId}/publications/{publicationId}/approval-request` | `publications approvals submit` | `submit_publication_for_approval` | Earlier gap. CLI added. |
| Approve a publication and schedule the reviewed revision | `POST /api/projects/{projectId}/publications/{publicationId}/approval-request/approve` | `publications approvals approve` | `approve_publication_request` | Earlier gap. CLI added. |
| Reject a publication approval request | `POST /api/projects/{projectId}/publications/{publicationId}/approval-request/reject` | `publications approvals reject` | `reject_publication_request` | Earlier gap. CLI added. |
| Read the stored comment snapshot | `GET /api/projects/{projectId}/publications/{publicationId}/comments` | — | — | Earlier gap. Human-session comment moderation. |
| Refresh the latest public comment snapshot | `POST /api/projects/{projectId}/publications/{publicationId}/comments/refresh` | — | — | Earlier gap. Human-session comment moderation. |
| Read outgoing conversation reply history | `GET /api/projects/{projectId}/publications/{publicationId}/comments/replies` | — | — | Earlier gap. Human-session comment moderation. |
| Request a text reply to a stored public comment | `POST /api/projects/{projectId}/publications/{publicationId}/comments/replies` | — | — | Earlier gap. Human-session comment moderation. |
| Explicitly accept the current destination for an existing selected target | `POST /api/projects/{projectId}/publications/{publicationId}/confirm-destination` | `publications confirm-destination` | `confirm_publication_destination` | Earlier gap. CLI added. |
| Read current destination confirmation and captured execution identities | `GET /api/projects/{projectId}/publications/{publicationId}/destination` | `publications destination` | `get_publication_destination` | Earlier gap. CLI added. |
| adoptPublicationDraftProfile | `POST /api/projects/{projectId}/publications/{publicationId}/draft/adopt-profile` | `publications adopt-profile` | `adopt_publication_draft_profile` | Earlier gap. CLI added. |
| listPublicationDraftAdoptions | `GET /api/projects/{projectId}/publications/{publicationId}/draft/adoptions` | `publications adoptions` | `list_publication_draft_adoptions` | Earlier gap. CLI added. |
| assessPublicationDraftAdoption | `POST /api/projects/{projectId}/publications/{publicationId}/draft/assess-adoption` | `publications assess-adoption` | `assess_publication_draft_adoption` | Earlier gap. CLI added. |
| Promote the current draft to an immutable target revision | `POST /api/projects/{projectId}/publications/{publicationId}/draft/promote` | `publications promote` | `promote_publication_draft` | Changed. Covered before. |
| Rebase a stale publication draft onto the current source | `POST /api/projects/{projectId}/publications/{publicationId}/draft/rebase` | `publications rebase` | `rebase_publication_draft` | Earlier gap. CLI added. |
| Create an independent copy of a draft publication | `POST /api/projects/{projectId}/publications/{publicationId}/duplicate` | `publications duplicate` | `duplicate_draft_publication` | Earlier gap. CLI added. |
| Read publication source, draft, profile, and selected target | `GET /api/projects/{projectId}/publications/{publicationId}/editor` | `publications show` | `get_publication_editor` | Changed. Covered before. |
| Read prepared first comment and its independent outcome | `GET /api/projects/{projectId}/publications/{publicationId}/first-comment` | `publications first-comment get` | `get_publication_first_comment` | Earlier gap. CLI added. |
| Save and enable a prepared first comment | `PUT /api/projects/{projectId}/publications/{publicationId}/first-comment` | `publications first-comment set` | `save_publication_first_comment` | Earlier gap. CLI added. |
| Cancel an unclaimed prepared first comment | `POST /api/projects/{projectId}/publications/{publicationId}/first-comment/cancel` | `publications first-comment cancel` | `cancel_publication_first_comment` | Earlier gap. CLI added. |
| Requeue a failed automatic publication using its current target | `POST /api/projects/{projectId}/publications/{publicationId}/retry` | `publications retry` | `retry_failed_publication` | Earlier gap. CLI added. |
| List tags assigned to a publication | `GET /api/projects/{projectId}/publications/{publicationId}/tags` | `publications tags list` | `list_publication_tags` | Earlier gap. CLI added. |
| Replace a publication tag set | `PUT /api/projects/{projectId}/publications/{publicationId}/tags` | `publications tags replace` | `replace_publication_tags` | Earlier gap. CLI added. |
| List project-scoped publication tags | `GET /api/projects/{projectId}/tags` | `tags list` | `list_project_tags` | Earlier gap. CLI added. |
| Create a project-scoped publication tag | `POST /api/projects/{projectId}/tags` | `tags create` | `create_project_tag` | Earlier gap. CLI added. |
| Rename a project-scoped publication tag | `PATCH /api/projects/{projectId}/tags/{tagId}` | `tags rename` | `rename_project_tag` | Earlier gap. CLI added. |
| Archive a project-scoped publication tag | `POST /api/projects/{projectId}/tags/{tagId}/archive` | `tags archive` | `archive_project_tag` | Earlier gap. CLI added. |
| Restore an archived project-scoped publication tag | `POST /api/projects/{projectId}/tags/{tagId}/restore` | `tags restore` | `restore_project_tag` | Earlier gap. CLI added. |
| List workspace groups granted access to a project | `GET /api/projects/{projectId}/team-grants` | `projects team-grants list` | `list_project_team_grants` | Earlier gap. CLI added. |
| Grant a workspace group access to a project | `POST /api/projects/{projectId}/team-grants` | `projects team-grants create` | `create_project_team_grant` | Earlier gap. CLI added. |
| Remove a workspace group from a project | `DELETE /api/projects/{projectId}/team-grants/{teamId}` | `projects team-grants remove` | `remove_project_team_grant` | Earlier gap. CLI added. |
| Update a project group access grant | `PATCH /api/projects/{projectId}/team-grants/{teamId}` | `projects team-grants update` | `update_project_team_grant` | Earlier gap. CLI added. |
| List direct user grants for a project | `GET /api/projects/{projectId}/user-grants` | `projects user-grants list` | `list_project_user_grants` | Earlier gap. CLI added. |
| Grant a Postdot user access to a project | `POST /api/projects/{projectId}/user-grants` | `projects user-grants create` | `create_project_user_grant` | Earlier gap. CLI added. |
| Remove a direct user grant from a project | `DELETE /api/projects/{projectId}/user-grants/{userId}` | `projects user-grants remove` | `remove_project_user_grant` | Earlier gap. CLI added. |
| Update a direct project user grant | `PATCH /api/projects/{projectId}/user-grants/{userId}` | `projects user-grants update` | `update_project_user_grant` | Earlier gap. CLI added. |
| List webhook subscriptions in a project | `GET /api/projects/{projectId}/webhooks` | `webhooks list` | `list_webhooks` | Added. Covered before. |
| Create a project webhook subscription | `POST /api/projects/{projectId}/webhooks` | `webhooks create` | `create_webhook` | Added. Covered before. |
| Delete a project webhook subscription | `DELETE /api/projects/{projectId}/webhooks/{webhookId}` | `webhooks delete` | `delete_webhook` | Added. Covered before. |
| Get a project webhook subscription | `GET /api/projects/{projectId}/webhooks/{webhookId}` | `webhooks show` | `get_webhook` | Added. CLI added. MCP added. |
| Update a project webhook subscription URL or subscribed events | `PATCH /api/projects/{projectId}/webhooks/{webhookId}` | `webhooks update` | `update_webhook` | Added. CLI added. MCP added. |
| List recent delivery attempts for a project webhook subscription | `GET /api/projects/{projectId}/webhooks/{webhookId}/deliveries` | `webhooks deliveries` | `list_webhook_deliveries` | Added. Covered before. |
| Redeliver a recorded project webhook delivery event | `POST /api/projects/{projectId}/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver` | `webhooks redeliver` | `redeliver_webhook_event` | Added. Covered before. |
| Pause a project webhook subscription | `POST /api/projects/{projectId}/webhooks/{webhookId}/pause` | `webhooks pause` | `pause_webhook` | Added. Covered before. |
| Resume a paused project webhook subscription | `POST /api/projects/{projectId}/webhooks/{webhookId}/resume` | `webhooks resume` | `resume_webhook` | Added. Covered before. |
| Rotate a project webhook signing secret | `POST /api/projects/{projectId}/webhooks/{webhookId}/rotate-secret` | `webhooks rotate-secret` | — | Added. Unclassified. |
| Send a synthetic test event to a project webhook subscription | `POST /api/projects/{projectId}/webhooks/{webhookId}/test` | `webhooks test` | `test_webhook` | Added. Covered before. |
| getRecoveryStatus | `GET /api/recovery/status` | `instance recovery-status` | — | Earlier gap. CLI added. Unauthenticated installation endpoint. MCP requires an API key. |
| List manageable archived resources and removal receipts | `GET /api/resource-removals` | `instance retirements` | `list_resource_retirements` | Earlier gap. CLI added. |
| Search current source posts, channels, media and accessible projects | `GET /api/search` | `search` | `search_postdot` | Changed. CLI added. |
| Read the assistant settings: provider, enabled models, default model and limits | `GET /api/settings/assistant` | `settings assistant get` | `get_assistant_settings` | Added. Covered before. |
| Save the assistant settings: provider, enabled models, default model and limits | `PUT /api/settings/assistant` | `settings assistant set` | `save_assistant_settings` | Added. Covered before. |
| List the models Postdot knows for an assistant provider | `GET /api/settings/assistant/models` | `settings assistant models` | `list_assistant_models` | Added. Covered before. |
| Check that a model provider answers, without saving | `POST /api/settings/assistant/test` | `settings assistant test` | `test_assistant_settings` | Added. Covered before. |
| Read installation sign-in security policy | `GET /api/settings/security` | `settings security get` | `get_security_settings` | Added. Covered before. |
| Update installation sign-in security policy | `PUT /api/settings/security` | `settings security set` | `save_security_settings` | Added. Covered before. |
| Read the installation identity provider (OIDC) settings | `GET /api/settings/single-sign-on` | `settings single-sign-on get` | `get_single_sign_on_settings` | Added. Covered before. |
| Save the installation identity provider (OIDC) settings | `PUT /api/settings/single-sign-on` | `settings single-sign-on set` | `save_single_sign_on_settings` | Added. Covered before. |
| Identify the packaged application release | `GET /api/version` | `instance version` | — | Earlier gap. CLI added. Unauthenticated installation endpoint. MCP requires an API key. |
| List authorized workspace channels and visible project usage | `GET /api/workspaces/{workspaceId}/channels` | `workspaces channels list` | `list_workspace_channels` | Earlier gap. CLI added. MCP added. |
| Attach a workspace channel to an authorized project | `POST /api/workspaces/{workspaceId}/channels/{channelId}/attachments` | `workspaces channels attach` | `attach_workspace_channel` | Earlier gap. CLI added. MCP added. |
| Read workspace channel cadence | `GET /api/workspaces/{workspaceId}/channels/{channelId}/cadence` | `workspaces channels cadence` | `get_workspace_channel_cadence` | Earlier gap. CLI added. MCP added. |
| Configure workspace channel cadence | `PUT /api/workspaces/{workspaceId}/channels/{channelId}/cadence` | `workspaces channels set-cadence` | `configure_workspace_channel_cadence` | Earlier gap. CLI added. MCP added. |
| Explicitly transfer or recover channel management | `POST /api/workspaces/{workspaceId}/channels/{channelId}/management` | `workspaces channels transfer` | `transfer_workspace_channel_management` | Earlier gap. CLI added. MCP added. |
| Withdraw a project from a workspace channel | `POST /api/workspaces/{workspaceId}/channels/{channelId}/withdraw` | `workspaces channels withdraw` | `withdraw_workspace_channel` | Earlier gap. CLI added. MCP added. |
| List pending workspace invitations | `GET /api/workspaces/{workspaceId}/invitations` | `workspaces invitations list` | `list_workspace_invitations` | Earlier gap. CLI added. |
| Invite a member to a workspace group | `POST /api/workspaces/{workspaceId}/invitations` | `workspaces invitations create` | `create_workspace_invitation` | Earlier gap. CLI added. |
| Cancel a workspace invitation | `DELETE /api/workspaces/{workspaceId}/invitations/{invitationId}` | `workspaces invitations cancel` | `cancel_workspace_invitation` | Earlier gap. CLI added. |
| Accept a workspace invitation | `POST /api/workspaces/{workspaceId}/invitations/{invitationId}/accept` | — | — | Earlier gap. Recipient signup or invitation acceptance. |
| Remove a member from a workspace | `DELETE /api/workspaces/{workspaceId}/members/{memberId}` | `workspaces members remove` | `remove_workspace_member` | Earlier gap. CLI added. |
| Update a workspace member role | `PATCH /api/workspaces/{workspaceId}/members/{memberId}` | `workspaces members update` | `update_workspace_member_role` | Earlier gap. CLI added. |
| Create a workspace group | `POST /api/workspaces/{workspaceId}/teams` | `workspaces teams create` | `create_workspace_team` | Earlier gap. CLI added. |
| Rename a workspace group | `PATCH /api/workspaces/{workspaceId}/teams/{teamId}` | `workspaces teams rename` | `rename_workspace_team` | Earlier gap. CLI added. |
| List members of a workspace group | `GET /api/workspaces/{workspaceId}/teams/{teamId}/members` | `workspaces teams members` | `list_workspace_team_members` | Earlier gap. CLI added. |
| Add a member to a workspace group | `POST /api/workspaces/{workspaceId}/teams/{teamId}/members` | `workspaces teams add-member` | `add_workspace_team_member` | Earlier gap. CLI added. |
| Remove a member from a workspace group | `DELETE /api/workspaces/{workspaceId}/teams/{teamId}/members/{userId}` | `workspaces teams remove-member` | `remove_workspace_team_member` | Earlier gap. CLI added. |
| Check API liveness | `GET /health` | `instance health` | — | Earlier gap. CLI added. Unauthenticated installation endpoint. MCP requires an API key. |
| Check runtime readiness | `GET /ready` | `instance readiness` | — | Earlier gap. CLI added. Unauthenticated installation endpoint. MCP requires an API key. |

## Routes outside the export

The API omits Better Auth routes and the Studio assistant conversation routes from the OpenAPI export. Better Auth sign-in, passkeys, and single sign-on callbacks use browser authentication. Studio assistant conversations and streams use human sessions. Installation settings for those features are in the table.
