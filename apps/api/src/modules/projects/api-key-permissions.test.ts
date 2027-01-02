import { describe, expect, it } from 'bun:test'

import {
    apiKeyHasCapability,
    canApiKeyAccessRequest,
    capabilitiesForPermissions,
    permissionsForCapabilities,
    requiredApiKeyCapability,
} from './api-key-permissions'

describe('user API-key capability policy', () => {
    it.each([
        ['GET', '/api/projects/project-1/marketing', 'project:read'],
        ['PATCH', '/api/projects/project-1/marketing', 'project:manage'],
        ['GET', '/api/projects/project-1/campaigns', 'project:read'],
        ['POST', '/api/projects/project-1/campaigns', 'publication:draft'],
        ['PATCH', '/api/projects/project-1/campaigns/campaign-1', 'publication:draft'],
        ['DELETE', '/api/projects/project-1/campaigns/campaign-1', 'publication:draft'],
        ['GET', '/api/projects/project-1/posts/post-1/marketing', 'project:read'],
        ['PATCH', '/api/projects/project-1/posts/post-1/marketing', 'publication:draft'],
        ['POST', '/api/projects/project-1/utm-preview', 'project:read'],
        ['GET', '/api/projects/project-1/analytics/provider/x', 'project:read'],
        ['GET', '/api/projects/project-1/analytics/provider/x/latest', 'project:read'],
        ['POST', '/api/projects/project-1/analytics/provider/x/collect', 'analytics:refresh'],
        ['GET', '/api/projects/project-1/analytics/provider/linkedin', 'project:read'],
        ['GET', '/api/projects/project-1/analytics/provider/linkedin/latest', 'project:read'],
        [
            'POST',
            '/api/projects/project-1/analytics/provider/linkedin/collect',
            'analytics:refresh',
        ],
        ['GET', '/api/projects/project-1/automations', 'automation:read'],
        ['POST', '/api/projects/project-1/automations', 'automation:write'],
        ['GET', '/api/projects/project-1/automations/automation-1', 'automation:read'],
        ['PATCH', '/api/projects/project-1/automations/automation-1', 'automation:write'],
        ['DELETE', '/api/projects/project-1/automations/automation-1', 'automation:write'],
        ['POST', '/api/projects/project-1/automations/automation-1/run', 'automation:write'],
        ['GET', '/api/projects/project-1/automations/automation-1/runs', 'automation:read'],
        ['GET', '/api/projects/project-1/feeds', 'project:read'],
        ['POST', '/api/projects/project-1/feeds', 'project:manage'],
        ['GET', '/api/projects/project-1/feeds/items', 'project:read'],
        ['PUT', '/api/projects/project-1/feeds/settings', 'project:manage'],
        ['PATCH', '/api/projects/project-1/feeds/feed-1', 'project:manage'],
        ['DELETE', '/api/projects/project-1/feeds/feed-1', 'project:manage'],
        ['GET', '/api/settings/feeds', 'instance:admin'],
        ['PUT', '/api/settings/feeds', 'instance:admin'],
        ['GET', '/api/workspaces', 'project:read'],
        ['GET', '/api/projects', 'project:read'],
        ['POST', '/api/projects', 'project:manage'],
        ['PATCH', '/api/projects/project-1', 'project:manage'],
        ['GET', '/api/projects/project-1/publications/publication-1/destination', 'project:read'],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/confirm-destination',
            'publication:dispatch',
        ],
        ['GET', '/api/projects/project-1/publications/publication-1/comments', 'project:read'],
        [
            'GET',
            '/api/projects/project-1/publications/publication-1/platform-review',
            'project:read',
        ],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/platform-review',
            'publication:dispatch',
        ],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/comments/refresh',
            'publication:manage',
        ],
        [
            'GET',
            '/api/projects/project-1/publications/publication-1/comments/replies',
            'project:read',
        ],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/comments/replies',
            'publication:dispatch',
        ],
        ['GET', '/api/projects/project-1/publications/publication-1/first-comment', 'project:read'],
        [
            'PUT',
            '/api/projects/project-1/publications/publication-1/first-comment',
            'publication:dispatch',
        ],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/first-comment/cancel',
            'publication:dispatch',
        ],
        ['GET', '/api/projects/project-1/channels', 'project:read'],
        ['PUT', '/api/projects/project-1/publication-composer-draft', 'publication:draft'],
        ['POST', '/api/projects/project-1/posts', 'publication:draft'],
        ['POST', '/api/projects/project-1/posts/import-csv', 'publication:draft'],
        ['GET', '/api/projects/project-1/posts/import/template.csv', 'project:read'],
        ['GET', '/api/projects/project-1/analytics/export.csv', 'project:read'],
        ['GET', '/api/projects/project-1/publications/export.csv', 'project:read'],
        ['PATCH', '/api/projects/project-1/posts/post-1', 'publication:draft'],
        ['PUT', '/api/projects/project-1/posts/post-1/composition', 'publication:draft'],
        ['POST', '/api/projects/project-1/posts/post-1/cancel', 'publication:dispatch'],
        ['POST', '/api/projects/project-1/posts/post-1/duplicate', 'publication:draft'],
        ['GET', '/api/projects/project-1/posts/post-1/pending-quotes', 'project:read'],
        ['POST', '/api/projects/project-1/posts/post-1/pending-quotes', 'publication:draft'],
        [
            'DELETE',
            '/api/projects/project-1/posts/post-1/pending-quotes/quote-1',
            'publication:draft',
        ],
        ['DELETE', '/api/projects/project-1/posts/post-1', 'publication:delete'],
        ['POST', '/api/projects/project-1/posts/post-1/restore', 'publication:delete'],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/remove-remote',
            'publication:remove_remote',
        ],
        ['POST', '/api/projects/project-1/posts/post-1/purge', 'publication:permanently_delete'],
        ['GET', '/api/projects/project-1/trash/posts', 'project:read'],
        ['GET', '/api/projects/project-1/policy', 'project:read'],
        ['PUT', '/api/projects/project-1/policy', 'project:access_manage'],
        ['GET', '/api/settings/backups', 'instance:admin'],
        ['POST', '/api/settings/backups', 'instance:admin'],
        ['PUT', '/api/settings/backups', 'instance:admin'],
        ['GET', '/api/settings/backups/history', 'instance:admin'],
        ['DELETE', '/api/settings/backups/postdot-2026-12-25-0412.tar', 'instance:admin'],
        ['PUT', '/api/settings/backups/bucket', null],
        ['DELETE', '/api/settings/backups/bucket', null],
        ['DELETE', '/api/settings/backups/check', null],
        ['POST', '/api/settings/backups/restore', null],
        ['POST', '/api/settings/backups/uploads', null],
        ['PUT', '/api/settings/backups/uploads/upload-1', null],
        ['POST', '/api/settings/backups/postdot-1.tar/check', null],
        ['POST', '/api/settings/backups/postdot-1.tar/download', null],
        ['GET', '/api/settings/backups/downloads/ticket', null],
        ['GET', '/api/settings/trash', 'instance:admin'],
        ['PUT', '/api/settings/trash', 'instance:admin'],
        ['GET', '/api/access/key', 'project:read'],
        ['GET', '/api/settings/analytics', 'instance:admin'],
        ['PUT', '/api/settings/analytics', 'instance:admin'],
        ['GET', '/api/projects/project-1/analytics/top-publications', 'project:read'],
        ['GET', '/api/projects/project-1/analytics/engagement', 'project:read'],
        ['GET', '/api/projects/project-1/channels/channel-1/best-time/matrix', 'project:read'],
        ['GET', '/api/workspaces/workspace-1/analytics', 'project:read'],
        ['GET', '/api/analytics/provider-metrics', 'project:read'],
        ['GET', '/api/settings/updates', 'instance:admin'],
        ['PUT', '/api/settings/updates', 'instance:admin'],
        ['GET', '/api/settings/updates/latest', 'instance:admin'],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/draft/promote',
            'publication:dispatch',
        ],
        ['PATCH', '/api/projects/project-1/publications/schedule', 'publication:dispatch'],
        ['PATCH', '/api/projects/project-1/publications/cancel', 'publication:dispatch'],
        ['PATCH', '/api/projects/project-1/publications/restore', 'publication:draft'],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/retry',
            'publication:dispatch',
        ],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/publish',
            'publication:record',
        ],
        ['GET', '/api/assistant/lent-tab', 'browser:lend'],
        ['POST', '/api/extension/studio-frame', 'browser:lend'],
        ['POST', '/api/assistant/lent-tab/loan-1/next', 'browser:lend'],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/publish/undo',
            'publication:record',
        ],
        ['POST', '/api/projects/project-1/channels', 'channel:manage'],
        ['GET', '/api/projects/project-1/audit-events', 'project:read'],
        ['GET', '/api/projects/project-1/channel-occupancy', 'project:read'],
        ['POST', '/api/projects/project-1/publications/publication-1/move', 'publication:manage'],
        ['GET', '/api/workspaces/workspace-1/channels', 'project:read'],
        ['POST', '/api/workspaces/workspace-1/channels/channel-1/attachments', 'channel:share'],
        ['POST', '/api/workspaces/workspace-1/channels/channel-1/withdraw', 'channel:share'],
        ['POST', '/api/workspaces/workspace-1/channels/channel-1/management', 'channel:share'],
        ['GET', '/api/workspaces/workspace-1/channels/channel-1/cadence', 'project:read'],
        ['PUT', '/api/workspaces/workspace-1/channels/channel-1/cadence', 'channel:manage'],
        ['GET', '/api/projects/project-1/channels/channel-1/cadence', 'project:read'],
        ['PUT', '/api/projects/project-1/channels/channel-1/cadence', 'channel:manage'],
        ['GET', '/api/projects/project-1/publications/publication-1/cadence', 'project:read'],
        [
            'PUT',
            '/api/projects/project-1/publications/publication-1/recurrence',
            'publication:manage',
        ],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/cadence-override',
            'publication:dispatch',
        ],
        ['GET', '/api/projects/project-1/channels/channel-1/sharing', 'project:read'],
        ['GET', '/api/projects/project-1/past-posts', 'project:read'],
        ['GET', '/api/projects/project-1/channels/channel-1/past-posts', 'project:read'],
        ['POST', '/api/projects/project-1/channels/channel-1/past-posts', 'publication:manage'],
        [
            'POST',
            '/api/projects/project-1/channels/channel-1/past-posts/stop',
            'publication:manage',
        ],
        [
            'DELETE',
            '/api/projects/project-1/channels/channel-1/past-posts',
            'publication:permanently_delete',
        ],
        ['POST', '/api/projects/project-1/channels/channel-1/attachments', 'channel:share'],
        [
            'POST',
            '/api/projects/project-1/channels/channel-1/attachments/project-2/withdraw',
            'channel:share',
        ],
        ['POST', '/api/projects/project-1/channels/channel-1/management', 'channel:share'],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/draft/adopt-profile',
            'publication:draft',
        ],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/draft/assess-adoption',
            'publication:draft',
        ],
        [
            'GET',
            '/api/projects/project-1/publications/publication-1/draft/adoptions',
            'project:read',
        ],
        [
            'POST',
            '/api/projects/project-1/channels/channel-1/publisher/custom-http/connect',
            'channel:manage',
        ],
        ['POST', '/api/projects/project-1/media/uploads', 'media:manage'],
        ['POST', '/api/projects/project-1/media/imports/google-drive/authorize', 'media:manage'],
        ['GET', '/api/projects/project-1/media/imports/google-drive/import-1', 'project:read'],
        ['DELETE', '/api/projects/project-1/media/asset-1', 'media:manage'],
        ['POST', '/api/projects/project-1/media/asset-1/permanent', 'media:permanently_delete'],
        ['GET', '/api/projects/project-1/media/retention', 'project:read'],
        ['PUT', '/api/projects/project-1/media/retention', 'media:manage'],
        ['GET', '/api/projects/project-1/media/asset-1/retention', 'project:read'],
        ['PUT', '/api/projects/project-1/media/asset-1/retention', 'media:manage'],
        ['GET', '/api/settings/media', 'instance:admin'],
        ['PUT', '/api/settings/media', 'instance:admin'],
        ['GET', '/api/settings/labs', 'instance:admin'],
        ['PUT', '/api/settings/labs', 'instance:admin'],
        ['GET', '/api/settings/error-reporting', 'instance:admin'],
        ['PUT', '/api/settings/error-reporting', 'instance:admin'],
        ['GET', '/api/projects/project-1/analytics/provider/devto', 'project:read'],
        ['GET', '/api/projects/project-1/analytics/provider/facebook', 'project:read'],
        ['GET', '/api/projects/project-1/analytics/provider/facebook/latest', 'project:read'],
        [
            'POST',
            '/api/projects/project-1/analytics/provider/facebook/collect',
            'analytics:refresh',
        ],
        ['GET', '/api/projects/project-1/analytics/provider/instagram', 'project:read'],
        ['GET', '/api/projects/project-1/analytics/provider/instagram/latest', 'project:read'],
        [
            'POST',
            '/api/projects/project-1/analytics/provider/instagram/collect',
            'analytics:refresh',
        ],
        ['GET', '/api/projects/project-1/analytics/provider/mastodon/latest', 'project:read'],
        [
            'POST',
            '/api/projects/project-1/analytics/provider/mastodon/collect',
            'analytics:refresh',
        ],
        ['POST', '/api/projects/project-1/analytics/provider/bluesky/collect', 'analytics:refresh'],
        ['GET', '/api/access', 'project:read'],
        ['GET', '/api/access/members', 'instance:admin'],
        ['POST', '/api/access/members', 'instance:admin'],
        ['PATCH', '/api/access/members/user-1', 'instance:admin'],
        ['GET', '/api/access/members/user-1/api-keys', 'instance:admin'],
        ['DELETE', '/api/access/members/user-1/api-keys/key-1', 'instance:admin'],
        ['GET', '/api/access/invitations', 'instance:admin'],
        ['POST', '/api/access/invitations', 'instance:admin'],
        ['DELETE', '/api/access/invitations/inv-1', 'instance:admin'],
        ['GET', '/api/api-keys', 'api_key:manage'],
        ['POST', '/api/api-keys', 'api_key:manage'],
        ['PATCH', '/api/api-keys/key-1', 'api_key:manage'],
        ['DELETE', '/api/api-keys/key-1', 'api_key:manage'],
        ['GET', '/api/categories', 'project:read'],
        ['GET', '/api/channel-profile-presets', 'project:read'],
        ['POST', '/api/categories', 'instance:admin'],
        ['PATCH', '/api/categories/cat-1', 'instance:admin'],
        ['POST', '/api/categories/cat-1/archive', 'instance:admin'],
        ['POST', '/api/categories/cat-1/restore', 'instance:admin'],
        ['PATCH', '/api/projects/project-1/category', 'publication:draft'],
        ['GET', '/api/search', 'project:read'],
        ['GET', '/api/resource-removals', 'project:read'],
        ['GET', '/api/settings/email', 'instance:admin'],
        ['PUT', '/api/settings/email', 'instance:admin'],
        ['POST', '/api/settings/email/test', 'instance:admin'],
        ['GET', '/api/settings/security', 'instance:admin'],
        ['PUT', '/api/settings/security', 'instance:admin'],
        ['GET', '/api/settings/recovery', 'instance:admin'],
        ['POST', '/api/settings/recovery/resume', 'instance:admin'],
        ['GET', '/api/settings/provider-applications', 'instance:admin'],
        ['POST', '/api/settings/provider-applications', 'instance:admin'],
        ['PATCH', '/api/settings/provider-applications/app-1', 'instance:admin'],
        ['GET', '/api/settings/provider-applications/app-1/usage', 'instance:admin'],
        ['POST', '/api/workspaces', 'workspace:manage'],
        ['GET', '/api/workspaces/workspace-1', 'project:read'],
        ['GET', '/api/workspaces/workspace-1/lifecycle', 'project:read'],
        ['DELETE', '/api/workspaces/workspace-1/lifecycle', 'project:permanently_delete'],
        ['POST', '/api/workspaces/workspace-1/lifecycle/archive', 'workspace:manage'],
        ['POST', '/api/workspaces/workspace-1/lifecycle/restore', 'workspace:manage'],
        ['PATCH', '/api/workspaces/workspace-1/members/member-1', 'workspace:manage'],
        ['DELETE', '/api/workspaces/workspace-1/members/member-1', 'workspace:manage'],
        ['POST', '/api/workspaces/workspace-1/teams', 'workspace:manage'],
        ['PATCH', '/api/workspaces/workspace-1/teams/team-1', 'workspace:manage'],
        ['DELETE', '/api/workspaces/workspace-1/teams/team-1', 'workspace:manage'],
        ['GET', '/api/workspaces/workspace-1/teams/team-1/members', 'project:read'],
        ['POST', '/api/workspaces/workspace-1/teams/team-1/members', 'workspace:manage'],
        ['DELETE', '/api/workspaces/workspace-1/teams/team-1/members/user-1', 'workspace:manage'],
        ['GET', '/api/workspaces/workspace-1/invitations', 'workspace:manage'],
        ['POST', '/api/workspaces/workspace-1/invitations', 'workspace:manage'],
        ['DELETE', '/api/workspaces/workspace-1/invitations/inv-1', 'workspace:manage'],
        ['GET', '/api/projects/project-1/membership', 'project:read'],
        ['GET', '/api/projects/project-1/members', 'project:read'],
        ['PATCH', '/api/projects/project-1/members/member-1', 'project:access_manage'],
        ['DELETE', '/api/projects/project-1/members/member-1', 'project:access_manage'],
        ['GET', '/api/projects/project-1/links-page', 'project:read'],
        ['PUT', '/api/projects/project-1/links-page', 'project:manage'],
        ['GET', '/api/projects/project-1/links-page/channels', 'project:read'],
        ['POST', '/api/projects/project-1/links-page/preview', 'project:read'],
        ['GET', '/api/projects/project-1/user-grants', 'project:read'],
        ['POST', '/api/projects/project-1/user-grants', 'project:access_manage'],
        ['PATCH', '/api/projects/project-1/user-grants/user-1', 'project:access_manage'],
        ['DELETE', '/api/projects/project-1/user-grants/user-1', 'project:access_manage'],
        ['GET', '/api/projects/project-1/team-grants', 'project:read'],
        ['POST', '/api/projects/project-1/team-grants', 'project:access_manage'],
        ['PATCH', '/api/projects/project-1/team-grants/team-1', 'project:access_manage'],
        ['DELETE', '/api/projects/project-1/team-grants/team-1', 'project:access_manage'],
        ['GET', '/api/projects/project-1/invitations', 'project:access_manage'],
        ['POST', '/api/projects/project-1/invitations', 'project:access_manage'],
        ['DELETE', '/api/projects/project-1/invitations/inv-1', 'project:access_manage'],
        ['POST', '/api/projects/project-1/invitations/inv-1/resend', 'project:access_manage'],
        ['GET', '/api/projects/project-1/webhooks', 'webhook:manage'],
        ['POST', '/api/projects/project-1/webhooks', 'webhook:manage'],
        ['GET', '/api/projects/project-1/webhooks/webhook-1', 'webhook:manage'],
        ['PATCH', '/api/projects/project-1/webhooks/webhook-1', 'webhook:manage'],
        ['DELETE', '/api/projects/project-1/webhooks/webhook-1', 'webhook:manage'],
        ['POST', '/api/projects/project-1/webhooks/webhook-1/pause', 'webhook:manage'],
        ['POST', '/api/projects/project-1/webhooks/webhook-1/resume', 'webhook:manage'],
        ['POST', '/api/projects/project-1/webhooks/webhook-1/rotate-secret', 'webhook:manage'],
        ['POST', '/api/projects/project-1/webhooks/webhook-1/test', 'webhook:manage'],
        ['GET', '/api/projects/project-1/webhooks/webhook-1/deliveries', 'webhook:manage'],
        [
            'POST',
            '/api/projects/project-1/webhooks/webhook-1/deliveries/delivery-1/redeliver',
            'webhook:manage',
        ],
        ['GET', '/api/projects/project-1/publications/approval-requests', 'project:read'],
        ['GET', '/api/projects/project-1/share-links', 'project:read'],
        ['POST', '/api/projects/project-1/share-links', 'publication:manage'],
        ['DELETE', '/api/projects/project-1/share-links/link-1', 'publication:manage'],
        ['GET', '/api/workspaces/workspace-1/clients/client-1/share-links', 'project:read'],
        ['POST', '/api/workspaces/workspace-1/clients/client-1/share-links', 'workspace:manage'],
        [
            'DELETE',
            '/api/workspaces/workspace-1/clients/client-1/share-links/link-1',
            'workspace:manage',
        ],
        ['GET', '/api/projects/project-1/publications/publication-1/review-links', 'project:read'],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/review-links',
            'publication:manage',
        ],
        [
            'DELETE',
            '/api/projects/project-1/publications/publication-1/review-links/link-1',
            'publication:manage',
        ],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/approval-request/approve',
            'publication:approve',
        ],
        [
            'POST',
            '/api/projects/project-1/publications/publication-1/approval-request/reject',
            'publication:approve',
        ],
        [
            'POST',
            '/api/projects/project-1/channels/channel-1/publisher/devto/connect',
            'channel:manage',
        ],
        [
            'POST',
            '/api/projects/project-1/channels/channel-1/publisher/discord/connect',
            'channel:manage',
        ],
        [
            'POST',
            '/api/projects/project-1/channels/channel-1/publisher/telegram/connect',
            'channel:manage',
        ],
        [
            'GET',
            '/api/identity-images/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
            'project:read',
        ],
        ['PUT', '/api/projects/project-1/name', 'project:manage'],
        ['PUT', '/api/projects/project-1/website', 'project:manage'],
        ['POST', '/api/projects/project-1/image', 'project:manage'],
        ['POST', '/api/projects/project-1/image/url', 'project:manage'],
        ['POST', '/api/projects/project-1/image/favicon', 'project:manage'],
        ['DELETE', '/api/projects/project-1/image', 'project:manage'],
        ['PUT', '/api/workspaces/workspace-1/name', 'workspace:manage'],
        ['PUT', '/api/workspaces/workspace-1/website', 'workspace:manage'],
        ['POST', '/api/workspaces/workspace-1/image', 'workspace:manage'],
        ['POST', '/api/workspaces/workspace-1/image/url', 'workspace:manage'],
        ['POST', '/api/workspaces/workspace-1/image/favicon', 'workspace:manage'],
        ['DELETE', '/api/workspaces/workspace-1/image', 'workspace:manage'],
        ['PUT', '/api/projects/project-1/channels/channel-1/website', 'channel:manage'],
        ['POST', '/api/projects/project-1/channels/channel-1/image', 'channel:manage'],
        ['POST', '/api/projects/project-1/channels/channel-1/image/url', 'channel:manage'],
        ['POST', '/api/projects/project-1/channels/channel-1/image/favicon', 'channel:manage'],
        ['DELETE', '/api/projects/project-1/channels/channel-1/image', 'channel:manage'],
        ['GET', '/api/projects/project-1/channels/channel-1/profile', 'project:read'],
        ['POST', '/api/projects/project-1/channels/channel-1/profile/upgrade', 'channel:manage'],
        ['POST', '/api/projects/project-1/channels/channel-1/profile-drafts', 'channel:manage'],
        [
            'POST',
            '/api/projects/project-1/channels/channel-1/profile-drafts/version-1/preview',
            'channel:manage',
        ],
        [
            'POST',
            '/api/projects/project-1/channels/channel-1/profile-drafts/version-1/activate',
            'channel:manage',
        ],
        ['GET', '/api/projects/project-1/browser', 'browser:read'],
        ['POST', '/api/projects/project-1/browser/sessions', 'browser:write'],
        ['POST', '/api/projects/project-1/browser/sessions/queue/cancel', 'browser:write'],
        ['GET', '/api/projects/project-1/browser/sessions/queue/ticket-1', 'browser:read'],
        ['POST', '/api/projects/project-1/browser/navigate', 'browser:write'],
        ['POST', '/api/projects/project-1/browser/history/back', 'browser:write'],
        ['POST', '/api/projects/project-1/browser/history/forward', 'browser:write'],
        ['POST', '/api/projects/project-1/browser/reload', 'browser:write'],
        ['POST', '/api/projects/project-1/browser/sessions/default/clear', 'browser:manage'],
        ['POST', '/api/projects/project-1/browser/sessions/my-blog/clear', 'browser:manage'],
        ['GET', '/api/assistant/memories', 'memory:read'],
        ['GET', '/api/assistant/memories/export', 'memory:read'],
        ['POST', '/api/assistant/memories', 'memory:write'],
        ['PATCH', '/api/assistant/memories/memory-1', 'memory:write'],
        ['DELETE', '/api/assistant/memories/memory-1', 'memory:write'],
        ['DELETE', '/api/assistant/memories', 'memory:write'],
        ['GET', '/api/assistant/memory-settings', 'memory:read'],
        ['PUT', '/api/assistant/memory-settings', 'memory:write'],
        ['GET', '/api/user/notification-settings', 'notifications:read'],
        ['PATCH', '/api/user/notification-settings/preferences', 'notifications:write'],
        ['PUT', '/api/user/notification-settings/channels/ntfy', 'notifications:write'],
        ['DELETE', '/api/user/notification-settings/channels/telegram', 'notifications:write'],
        ['POST', '/api/user/notification-settings/channels/email/test', 'notifications:write'],
        ['GET', '/api/notifications', 'notifications:read'],
        ['POST', '/api/notifications/notification-1/read', 'notifications:write'],
        ['POST', '/api/notifications/notification-1/archive', 'notifications:write'],
        ['GET', '/api/notification-preferences', 'notifications:read'],
        ['PATCH', '/api/notification-preferences/publication_failed', 'notifications:write'],
        ['GET', '/api/projects/project-1/notifications', 'notifications:read'],
        [
            'POST',
            '/api/projects/project-1/notifications/notification-1/read',
            'notifications:write',
        ],
        [
            'POST',
            '/api/projects/project-1/notifications/notification-1/archive',
            'notifications:write',
        ],
        ['GET', '/api/projects/project-1/notification-preferences', 'notifications:read'],
        [
            'PATCH',
            '/api/projects/project-1/notification-preferences/publication_failed',
            'notifications:write',
        ],
        ['GET', '/api/user/push-devices', 'notifications:read'],
        ['POST', '/api/user/push-devices', 'notifications:write'],
        ['DELETE', '/api/user/push-devices/device-1', 'notifications:write'],
        ['POST', '/api/instance/push-identity/rotate', 'instance:admin'],
        ['GET', '/api/settings/assistant/memories', 'instance:admin'],
        ['DELETE', '/api/settings/assistant/memories', 'instance:admin'],
    ] as const)('maps %s %s to %s', (method, path, expected) => {
        expect(requiredApiKeyCapability(method, path)).toBe(expected)
    })

    it.each([
        ['GET', '/api/assistant/conversations'],
        ['POST', '/api/assistant/memory-undo'],
        ['PATCH', '/api/assistant/memories'],
        ['PUT', '/api/projects/project-1/publications/publication-1/first-comment/extra'],
        ['POST', '/api/projects/project-1/publications/publication-1/first-comment'],
        ['POST', '/api/projects/project-1/publications/publication-1/first-comment/cancel/extra'],
        ['POST', '/api/access/invitations/accept'],
        ['POST', '/api/workspaces/workspace-1/invitations/inv-1/accept'],
        ['DELETE', '/api/projects'],
        ['DELETE', '/api/projects/project-1'],
        ['GET', '/api/projects/project-1/browser/stream'],
        ['POST', '/api/projects/project-1/browser/control'],
        ['GET', '/api/projects/project-1/browser/audit'],
        ['GET', '/api/notifications/events'],
        ['GET', '/api/projects/project-1/events'],
        ['POST', '/api/projects/project-1/channels/channel-1/publisher/x/connect'],
        ['POST', '/api/projects/project-1/channels/channel-1/publisher/bluesky/connect'],
        ['POST', '/api/projects/project-1/channels/channel-1/publisher/linkedin/connect'],
        ['POST', '/api/projects/project-1/channels/channel-1/publisher/facebook/connect'],
        ['POST', '/api/projects/project-1/channels/channel-1/publisher/instagram/connect'],
        ['POST', '/api/projects/project-1/channels/channel-1/publisher/mastodon/connect'],
        ['GET', '/api/projects/project-1/channels/channel-1'],
        ['GET', '/api/projects/project-1'],
        ['GET', '/api/projects/project-1/publications/publication-1'],
        ['POST', '/api/projects/project-1/channels/channel-1/publisher/custom-http/connect/extra'],
        ['POST', '/api/projects/project-1/publications/publication-1/publish/extra'],
        ['POST', '/api/projects/project-1/publications/publication-1/draft/promote/extra'],
        ['POST', '/api/projects/project-1/channel-occupancy'],
        ['GET', '/api/projects/project-1/channel-occupancy/extra'],
        ['POST', '/api/channel-profile-presets'],
        ['GET', '/api/channel-profile-presets/extra'],
        ['GET', '/api/projects/project-1/channels/channel-1/profile/upgrade'],
        ['POST', '/api/projects/project-1/channels/channel-1/profile/upgrade/extra'],
        ['GET', '/api/projects/project-1/webhooks/webhook-1/test'],
        ['GET', '/api/projects/project-1/webhooks/webhook-1/deliveries/delivery-1/redeliver'],
        [
            'POST',
            '/api/projects/project-1/webhooks/webhook-1/deliveries/delivery-1/redeliver/extra',
        ],
        ['DELETE', '/api/projects/project-1/posts/post-1/pending-quotes'],
        ['GET', '/api/projects/project-1/posts/post-1/pending-quotes/quote-1'],
        ['GET', '/api/instance/users'],
        ['POST', '/api/projects/project-1/analytics/top-publications'],
        ['POST', '/api/analytics/provider-metrics'],
        ['PUT', '/api/analytics/provider-metrics'],
        ['GET', '/api/unregistered-project-operation'],
        ['POST', '/api/projects/project-1/inbox/assist'],
    ] as const)('keeps %s %s outside API-key access', (method, path) => {
        expect(requiredApiKeyCapability(method, path)).toBeNull()
        expect(canApiKeyAccessRequest(method, path, null)).toBe(false)
    })

    it('lets an unrestricted key inherit mapped actions but enforces a limited key exactly', () => {
        expect(
            canApiKeyAccessRequest('POST', '/api/projects/project-1/media/asset-1/permanent', null)
        ).toBe(true)
        expect(canApiKeyAccessRequest('POST', '/api/access/members', null, null)).toBe(true)
        expect(
            canApiKeyAccessRequest('POST', '/api/projects/project-1/media/asset-1/permanent', {
                media: ['manage'],
            })
        ).toBe(false)
        expect(
            canApiKeyAccessRequest('GET', '/api/projects/project-1/channels', {
                project: ['read'],
            })
        ).toBe(true)
        expect(
            canApiKeyAccessRequest('POST', '/api/projects/project-1/channels', {
                project: ['read'],
            })
        ).toBe(false)
    })

    it('blocks project-scoped keys from instance-wide and workspace administration routes', () => {
        const projectScoped = ['project-1']

        expect(canApiKeyAccessRequest('GET', '/api/access', null, projectScoped)).toBe(true)
        expect(canApiKeyAccessRequest('GET', '/api/categories', null, projectScoped)).toBe(true)
        expect(canApiKeyAccessRequest('GET', '/api/search', null, projectScoped)).toBe(true)
        expect(canApiKeyAccessRequest('GET', '/api/resource-removals', null, projectScoped)).toBe(
            true
        )
        expect(canApiKeyAccessRequest('POST', '/api/api-keys', null, projectScoped)).toBe(true)
        expect(
            canApiKeyAccessRequest('GET', '/api/workspaces/ws-1/channels', null, projectScoped)
        ).toBe(true)
        // A limited key reads the inbox of the projects it holds, never the personal one.
        expect(
            canApiKeyAccessRequest(
                'GET',
                '/api/projects/project-1/notifications',
                null,
                projectScoped
            )
        ).toBe(true)
        expect(canApiKeyAccessRequest('GET', '/api/notifications', null, projectScoped)).toBe(false)

        expect(canApiKeyAccessRequest('GET', '/api/access/members', null, projectScoped)).toBe(
            false
        )
        expect(canApiKeyAccessRequest('GET', '/api/assistant/search', null, projectScoped)).toBe(
            false
        )
        expect(canApiKeyAccessRequest('POST', '/api/categories', null, projectScoped)).toBe(false)
        expect(
            canApiKeyAccessRequest(
                'GET',
                '/api/settings/provider-applications',
                null,
                projectScoped
            )
        ).toBe(false)
        expect(canApiKeyAccessRequest('POST', '/api/workspaces', null, projectScoped)).toBe(false)
        expect(canApiKeyAccessRequest('GET', '/api/workspaces/ws-1', null, projectScoped)).toBe(
            false
        )
        expect(
            canApiKeyAccessRequest('POST', '/api/workspaces/ws-1/teams', null, projectScoped)
        ).toBe(false)
        expect(
            canApiKeyAccessRequest(
                'POST',
                '/api/workspaces/ws-1/lifecycle/archive',
                null,
                projectScoped
            )
        ).toBe(false)

        expect(canApiKeyAccessRequest('GET', '/api/access/members', null, null)).toBe(true)
        expect(canApiKeyAccessRequest('GET', '/api/assistant/search', null)).toBe(true)
        expect(canApiKeyAccessRequest('POST', '/api/workspaces', null, null)).toBe(true)
        expect(canApiKeyAccessRequest('GET', '/api/workspaces/ws-1', null, null)).toBe(true)
    })

    it('round-trips only the supported capability statements', () => {
        const permissions = permissionsForCapabilities([
            'project:read',
            'media:manage',
            'media:permanently_delete',
            'project:access_manage',
            'publication:approve',
            'publication:delete',
            'publication:permanently_delete',
            'webhook:manage',
            'workspace:manage',
            'api_key:manage',
            'instance:admin',
            'conversation:read',
            'conversation:write',
            'conversation:manage',
            'conversation:approve',
            'memory:read',
            'memory:write',
        ])
        expect(permissions).toEqual({
            project: ['read', 'access_manage'],
            media: ['manage', 'permanently_delete'],
            publication: ['approve', 'delete', 'permanently_delete'],
            webhook: ['manage'],
            workspace: ['manage'],
            api_key: ['manage'],
            instance: ['admin'],
            conversation: ['read', 'write', 'manage', 'approve'],
            memory: ['read', 'write'],
        })
        expect(capabilitiesForPermissions(permissions)).toEqual([
            'project:read',
            'publication:delete',
            'publication:permanently_delete',
            'media:manage',
            'media:permanently_delete',
            'project:access_manage',
            'publication:approve',
            'webhook:manage',
            'workspace:manage',
            'api_key:manage',
            'instance:admin',
            'conversation:read',
            'conversation:write',
            'conversation:manage',
            'conversation:approve',
            'memory:read',
            'memory:write',
        ])
        expect(capabilitiesForPermissions(null)).toBe('all')
        expect(capabilitiesForPermissions({ unknown: ['admin'] })).toEqual([])

        const readOnly = permissionsForCapabilities(['conversation:read'])
        for (const action of [
            'conversation:write',
            'conversation:manage',
            'conversation:approve',
        ] as const) {
            expect(apiKeyHasCapability(readOnly, action)).toBe(false)
            expect(apiKeyHasCapability(null, action)).toBe(true)
        }
    })
})

it('editing a published channel uses dispatch permission', () => {
    const path = '/api/projects/project-1/publications/publication-1/edit-remote'
    expect(requiredApiKeyCapability('GET', path)).toBe('project:read')
    expect(requiredApiKeyCapability('POST', path)).toBe('publication:dispatch')
})

it('pinning a published channel uses dispatch permission', () => {
    const path = '/api/projects/project-1/publications/publication-1/pin-remote'
    expect(requiredApiKeyCapability('GET', path)).toBe('project:read')
    expect(requiredApiKeyCapability('POST', path)).toBe('publication:dispatch')
})

it('changing a reaction or repost uses dispatch permission', () => {
    const path = '/api/projects/project-1/publications/publication-1/engagement-remote'
    expect(requiredApiKeyCapability('GET', path)).toBe('project:read')
    expect(requiredApiKeyCapability('POST', path)).toBe('publication:dispatch')
})

it('recording a post published by hand never allows publishing, and publishing includes it', () => {
    const recorder = permissionsForCapabilities(['publication:record'])
    expect(apiKeyHasCapability(recorder, 'publication:record')).toBe(true)
    expect(apiKeyHasCapability(recorder, 'publication:dispatch')).toBe(false)
    const publisher = permissionsForCapabilities(['publication:dispatch'])
    expect(apiKeyHasCapability(publisher, 'publication:record')).toBe(true)
})
