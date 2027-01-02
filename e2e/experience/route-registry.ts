/**
 * Route registry for the web experience standard (SPEC-010).
 *
 * Each authenticated destination declares the scope it acts on, the shell that
 * frames it, the width class its content is expected to follow and its single
 * operator job. The experience audit measures the rendered application against
 * these declarations; a mismatch is a finding that cites the matching rule.
 *
 * Width classes follow the decisions recorded in SPEC-010 (2026-10-28). Pages that still render a
 * different width than declared are baseline findings (UX-392), not registry errors.
 */

export type ExperienceScope = 'project' | 'workspace' | 'personal' | 'installation'

/** `product` keeps the project navigation; `settings` replaces it with the configuration navigation. */
export type ExperienceShell = 'product' | 'settings'

/**
 * Width follows the page's job (SPEC-010 LAY-02). `work-surface` uses the available width;
 * the three columns are centered: `dashboard-column` (80 rem) holds blocks side by side,
 * `management-column` (64 rem) lists peer objects and their actions, and `reading-column` (48 rem)
 * holds settings, forms and preferences.
 */
export type ExperienceWidthClass =
    | 'work-surface'
    | 'dashboard-column'
    | 'management-column'
    | 'reading-column'

export type ExperienceRoute = {
    readonly id: string
    readonly path: (context: ExperienceContext) => string | null
    /** Object details retain their parent navigation destination. */
    readonly parent?: 'queue' | 'performance'
    readonly scope: ExperienceScope
    readonly shell: ExperienceShell
    readonly widthClass: ExperienceWidthClass
    readonly job: string
}

export type ExperienceContext = {
    readonly projectId: string
    readonly workspaceId: string
    readonly postId?: string
    readonly publicationId?: string
    readonly dotId?: string
}

export const experienceRoutes: readonly ExperienceRoute[] = [
    {
        id: 'projects-directory',
        path: ({ workspaceId }) => `/dashboard?projectId=none&workspaceId=${workspaceId}`,
        scope: 'workspace',
        shell: 'product',
        widthClass: 'management-column',
        job: 'Choose or create a project',
    },
    {
        id: 'overview',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/overview`,
        scope: 'project',
        shell: 'product',
        widthClass: 'dashboard-column',
        job: 'See what waits, what the week holds, and what goes out next',
    },
    {
        id: 'calendar',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/calendar`,
        scope: 'project',
        shell: 'product',
        widthClass: 'work-surface',
        job: 'Scan publication timing',
    },
    {
        id: 'new-publication',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/publications/new`,
        scope: 'project',
        shell: 'product',
        widthClass: 'dashboard-column',
        job: 'Compose one source fan-out',
    },
    {
        id: 'incoming-share',
        path: () => '/dashboard/share',
        scope: 'personal',
        shell: 'product',
        widthClass: 'reading-column',
        job: 'Turn what another app shared into a post or an idea',
    },
    {
        id: 'queue',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/queue`,
        scope: 'project',
        shell: 'product',
        widthClass: 'work-surface',
        job: 'Prioritize lifecycle and human-action work',
    },
    {
        id: 'project-channels',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/channels`,
        scope: 'project',
        shell: 'product',
        widthClass: 'management-column',
        job: 'Manage destination identity and connection readiness',
    },
    {
        id: 'post-detail',
        path: ({ projectId, postId }) =>
            postId === undefined ? null : `/dashboard/projects/${projectId}/posts/${postId}`,
        parent: 'queue',
        scope: 'project',
        shell: 'product',
        widthClass: 'dashboard-column',
        job: 'Review the shared source and all destination publications',
    },
    {
        id: 'publication-detail',
        path: ({ projectId, publicationId }) =>
            publicationId === undefined
                ? null
                : `/dashboard/projects/${projectId}/publications/${publicationId}`,
        parent: 'queue',
        scope: 'project',
        shell: 'product',
        widthClass: 'dashboard-column',
        job: 'Edit a destination draft or inspect its retained execution and source context',
    },
    {
        id: 'media',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/media`,
        scope: 'project',
        shell: 'product',
        widthClass: 'work-surface',
        job: 'Manage reusable verified assets',
    },
    {
        id: 'performance',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/performance`,
        scope: 'project',
        shell: 'product',
        widthClass: 'work-surface',
        job: 'Read publication performance',
    },
    {
        id: 'performance-report',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/report`,
        parent: 'performance',
        scope: 'project',
        shell: 'product',
        widthClass: 'work-surface',
        job: 'Inspect every stored performance reading',
    },
    {
        id: 'project-inbox',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/inbox`,
        scope: 'project',
        shell: 'product',
        widthClass: 'management-column',
        job: 'Read and reply to comments',
    },
    {
        id: 'project-ideas',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/ideas`,
        scope: 'project',
        shell: 'product',
        widthClass: 'management-column',
        job: 'Capture ideas for future posts',
    },
    {
        id: 'project-automations',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/automations`,
        scope: 'project',
        shell: 'product',
        widthClass: 'management-column',
        job: 'Manage agentic automations and their run history',
    },
    {
        id: 'project-activity',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/activity`,
        scope: 'project',
        shell: 'product',
        widthClass: 'reading-column',
        job: 'Review who changed what',
    },
    {
        id: 'project-browser',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/browser`,
        scope: 'project',
        shell: 'product',
        widthClass: 'work-surface',
        job: 'Use the assistant browser in this project',
    },
    {
        id: 'project-tags',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/tags`,
        scope: 'project',
        shell: 'product',
        widthClass: 'reading-column',
        job: 'Maintain project tags',
    },
    {
        id: 'project-links-page',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/links-page`,
        scope: 'project',
        shell: 'product',
        widthClass: 'management-column',
        job: 'Write the public links page of a project',
    },
    {
        id: 'project-bots',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/bots`,
        scope: 'project',
        shell: 'product',
        widthClass: 'reading-column',
        job: 'Say what the Assistant and the bots of a project read, and how they write',
    },
    {
        id: 'project-methods',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/methods`,
        scope: 'project',
        shell: 'product',
        widthClass: 'reading-column',
        job: 'Choose a way of going about posts',
    },
    {
        id: 'project-people',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/access`,
        scope: 'project',
        shell: 'product',
        widthClass: 'reading-column',
        job: 'Manage project members and invitations',
    },
    {
        id: 'project-settings',
        path: ({ projectId }) => `/dashboard/projects/${projectId}/settings`,
        scope: 'project',
        shell: 'product',
        widthClass: 'reading-column',
        job: 'Set the project time zone, archive or delete the project',
    },
    {
        id: 'workspace-channels',
        path: ({ workspaceId }) =>
            `/dashboard/channels?workspaceId=${workspaceId}&projectId=none&scope=workspace`,
        scope: 'workspace',
        shell: 'product',
        widthClass: 'management-column',
        job: 'Manage shared channels and their project use',
    },
    {
        id: 'workspace-performance',
        path: ({ workspaceId }) => `/dashboard/workspace/performance?workspaceId=${workspaceId}`,
        scope: 'workspace',
        shell: 'product',
        widthClass: 'work-surface',
        job: 'Read performance across workspace projects',
    },
    {
        id: 'workspace-people',
        path: ({ workspaceId }) =>
            `/dashboard/settings/workspace/people?workspaceId=${workspaceId}`,
        scope: 'workspace',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Manage workspace people, invitations and groups',
    },
    {
        id: 'workspace-settings',
        path: ({ workspaceId }) =>
            `/dashboard/settings/workspace/settings?workspaceId=${workspaceId}`,
        scope: 'workspace',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Archive or permanently delete the workspace',
    },
    {
        id: 'new-bot',
        path: () => '/dashboard/bots/new',
        scope: 'personal',
        shell: 'product',
        widthClass: 'reading-column',
        job: 'Create a bot',
    },
    {
        id: 'bot-conversation',
        path: ({ dotId }) => (dotId === undefined ? null : `/dashboard/bots/${dotId}`),
        scope: 'personal',
        shell: 'product',
        widthClass: 'reading-column',
        job: 'Talk with a bot and answer its cards',
    },
    {
        id: 'bot-about',
        path: ({ dotId }) => (dotId === undefined ? null : `/dashboard/bots/${dotId}/about`),
        scope: 'personal',
        shell: 'product',
        widthClass: 'reading-column',
        job: 'Read and change what a bot is after, remembers and may do',
    },
    {
        id: 'personal-general',
        path: () => '/dashboard/preferences',
        scope: 'personal',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Set personal preferences',
    },
    {
        id: 'personal-account',
        path: () => '/dashboard/preferences/account',
        scope: 'personal',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Maintain the personal profile and security',
    },
    {
        id: 'personal-api-keys',
        path: () => '/dashboard/preferences/api-keys',
        scope: 'personal',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Manage personal API keys',
    },
    {
        id: 'personal-assistant-memory',
        path: () => '/dashboard/preferences/assistant-memory',
        scope: 'personal',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Review what the assistant remembers',
    },
    {
        id: 'personal-assistant-permissions',
        path: () => '/dashboard/preferences/assistant-permissions',
        scope: 'personal',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Review what the assistant remembers',
    },
    {
        id: 'personal-notifications',
        path: () => '/dashboard/preferences/notifications',
        scope: 'personal',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Choose which notifications to receive',
    },
    {
        id: 'resource-archives',
        path: () => '/dashboard/settings/archives',
        scope: 'installation',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Restore manageable archived resources or inspect their removal progress',
    },
    {
        id: 'installation-general',
        path: () => '/dashboard/settings/general',
        scope: 'installation',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Check the installed version and recovery status',
    },
    {
        id: 'installation-security',
        path: () => '/dashboard/settings/security',
        scope: 'installation',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Manage required two-factor authentication and single sign-on',
    },
    {
        id: 'installation-assistant',
        path: () => '/dashboard/settings/assistant',
        scope: 'installation',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Configure models, providers and dictation',
    },
    {
        id: 'installation-email',
        path: () => '/dashboard/settings/email',
        scope: 'installation',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Configure installation email delivery',
    },
    {
        id: 'installation-backups',
        path: () => '/dashboard/settings/backups',
        scope: 'installation',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Make, keep and restore backups',
    },
    {
        id: 'installation-access',
        path: () => '/dashboard/settings/access',
        scope: 'installation',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Manage installation members and invitations',
    },
    {
        id: 'installation-provider-applications',
        path: () => '/dashboard/settings/provider-applications',
        scope: 'installation',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Configure platform setup',
    },
    {
        id: 'installation-help',
        path: () => '/dashboard/settings/help',
        scope: 'installation',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Find documentation and community help',
    },
    {
        id: 'installation-diagnostics',
        path: () => '/dashboard/settings/diagnostics',
        scope: 'installation',
        shell: 'settings',
        widthClass: 'reading-column',
        job: 'Run installation health checks',
    },
]
