import { rankSearchMatch, searchWords } from '@postdot/core/settings-search'
import { ArchiveIcon } from '@solar-icons/react/linear/archive'
import { BellIcon } from '@solar-icons/react/linear/bell'
import { BookIcon } from '@solar-icons/react/linear/book'
import { Book2Icon } from '@solar-icons/react/linear/book-2'
import { CalendarMinimalisticIcon } from '@solar-icons/react/linear/calendar-minimalistic'
import { ChartIcon } from '@solar-icons/react/linear/chart'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { HeartPulseIcon } from '@solar-icons/react/linear/heart-pulse'
import { KeyMinimalisticIcon } from '@solar-icons/react/linear/key-minimalistic'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { LinkMinimalisticIcon } from '@solar-icons/react/linear/link-minimalistic'
import { NotebookBookmarkIcon } from '@solar-icons/react/linear/notebook-bookmark'
import { SettingsIcon } from '@solar-icons/react/linear/settings'
import { SettingsMinimalisticIcon } from '@solar-icons/react/linear/settings-minimalistic'
import { ShieldCheckIcon } from '@solar-icons/react/linear/shield-check'
import { TagIcon } from '@solar-icons/react/linear/tag'
import { UserIcon } from '@solar-icons/react/linear/user'
import { UserPlusRoundedIcon } from '@solar-icons/react/linear/user-plus-rounded'
import { UsersGroupTwoRoundedIcon } from '@solar-icons/react/linear/users-group-two-rounded'
import { Widget2Icon } from '@solar-icons/react/linear/widget-2'
import { Widget5Icon } from '@solar-icons/react/linear/widget-5'
import type { ComponentType, SVGProps } from 'react'

import type { ProjectMemberRole, WorkspaceRole } from '@/lib/api'
import { installOffered } from '@/lib/install-app'
import { installationSettings } from '@/lib/installation-settings'
import * as m from '@/paraglide/messages.js'

/**
 * The static index behind the Studio search for pages and settings (GitHub #197).
 * Each page lists the sections a person can jump to; a section anchor is the id of its
 * heading. Nothing here calls the API: visibility follows the roles the dashboard has
 * already loaded, so the search never lists a page the viewer cannot open.
 */

export interface SettingsViewer {
    readonly isInstanceAdmin: boolean
    readonly projectId: string | null
    readonly projectRole: ProjectMemberRole | null
    readonly workspaceId: string | null
    readonly workspaceRole: WorkspaceRole | null
    /** Labs features turned on for the installation; their settings appear only then. */
    readonly enabledLabsFeatures?: readonly string[]
}

type Icon = ComponentType<SVGProps<SVGSVGElement>>
type Text = () => string

/** `work` pages are product destinations; the others are settings. */
type Area = 'work' | 'personal' | 'resources' | 'project' | 'workspace' | 'installation'

interface SectionDefinition {
    readonly anchor: string | ((viewer: SettingsViewer) => string)
    readonly title: Text
    readonly keywords: Text
    readonly visible?: (viewer: SettingsViewer) => boolean
}

interface PageDefinition {
    readonly id: string
    readonly area: Area
    readonly icon: Icon
    readonly title: Text
    readonly keywords: Text
    readonly path: (viewer: SettingsViewer) => string
    readonly visible: (viewer: SettingsViewer) => boolean
    readonly sections?: readonly SectionDefinition[]
}

export interface SettingsSearchResult {
    readonly id: string
    readonly kind: 'page' | 'section'
    readonly settings: boolean
    readonly icon: Icon
    readonly title: string
    /** Where the result lives: the area for a page, the area and page for a section. */
    readonly context: string | null
    readonly href: string
}

const always = () => true
const isAdmin = (viewer: SettingsViewer) => viewer.isInstanceAdmin
const hasProject = (viewer: SettingsViewer) => viewer.projectId !== null
const managesWorkspace = (viewer: SettingsViewer) =>
    viewer.workspaceId !== null &&
    (viewer.workspaceRole === 'owner' || viewer.workspaceRole === 'admin')

function projectPath(destination: string) {
    return (viewer: SettingsViewer) =>
        `/dashboard/projects/${encodeURIComponent(viewer.projectId ?? '')}/${destination}`
}

function globalPath(path: string) {
    return (viewer: SettingsViewer) => {
        const search = new URLSearchParams({
            projectId: viewer.projectId ?? 'none',
            ...(viewer.workspaceId === null ? {} : { workspaceId: viewer.workspaceId }),
        })
        return `${path}?${search}`
    }
}

const installationSections: Record<string, readonly SectionDefinition[]> = {
    'settings-general': [
        {
            anchor: 'trash-settings',
            title: m.trash_settings_title,
            keywords: m.search_aliases_section_trash,
        },
        {
            anchor: 'media-settings',
            title: m.media_settings_title,
            keywords: m.search_aliases_section_media_storage,
        },
        {
            anchor: 'labs-settings',
            title: m.labs_settings_title,
            keywords: m.search_aliases_section_labs,
        },
        {
            anchor: 'error-reporting',
            title: m.error_reporting_title,
            keywords: m.error_reporting_dsn,
        },
        {
            anchor: 'usage-telemetry',
            title: m.usage_telemetry_title,
            keywords: m.usage_telemetry_title,
        },
        {
            anchor: 'release-title',
            title: m.release_title,
            keywords: m.search_aliases_section_release,
        },
    ],
    'settings-security': [
        {
            anchor: 'instance-security',
            title: m.security_policy_title,
            keywords: m.search_aliases_section_security_policy,
        },
        { anchor: 'sso-title', title: m.sso_title, keywords: m.search_aliases_section_sso },
    ],
    'settings-email': [
        { anchor: 'smtp-title', title: m.smtp_title, keywords: m.search_aliases_section_smtp },
    ],
    'settings-backups': [
        {
            anchor: 'backups-schedule',
            title: m.backups_schedule_title,
            keywords: m.search_aliases_installation_backups_description,
        },
        {
            anchor: 'backups-bucket',
            title: m.backups_bucket_title,
            keywords: m.search_aliases_installation_backups_description,
        },
    ],
    'settings-assistant': [
        {
            anchor: 'assistant-settings-title',
            title: m.assistant_settings_title,
            keywords: m.search_aliases_section_assistant,
        },
        {
            anchor: 'transcription-settings-title',
            title: m.transcription_settings_title,
            keywords: m.search_aliases_section_transcription,
        },
        {
            anchor: 'web-search-settings-title',
            title: m.web_search_settings_title,
            keywords: m.search_aliases_section_web_search,
            visible: viewer =>
                viewer.enabledLabsFeatures?.includes('assistant-web-search') === true,
        },
        {
            anchor: 'assistant-memory-settings-title',
            title: m.memory_settings_title,
            keywords: m.search_aliases_section_installation_memory,
        },
    ],
}

const imageSection = (kind: 'project' | 'workspace'): SectionDefinition => ({
    anchor: `${kind}-image-title`,
    title: m.identity_image,
    keywords: m.search_aliases_section_image,
})

const lifecycleSection = (
    kind: 'project' | 'workspace',
    visible: (viewer: SettingsViewer) => boolean
): SectionDefinition => ({
    anchor: viewer =>
        `lifecycle-${kind}-${kind === 'project' ? viewer.projectId : viewer.workspaceId}`,
    title: m.lifecycle_title,
    keywords: m.search_aliases_section_lifecycle,
    visible,
})

/** Ordered as the sidebar orders them, so equal matches keep a familiar order. */
const pages: readonly PageDefinition[] = [
    {
        id: 'projects',
        area: 'work',
        icon: Widget2Icon,
        title: m.nav_projects,
        keywords: m.search_projects,
        path: viewer =>
            `/dashboard?${new URLSearchParams({
                projectId: 'none',
                ...(viewer.workspaceId === null ? {} : { workspaceId: viewer.workspaceId }),
            })}`,
        visible: always,
    },
    {
        id: 'overview',
        area: 'work',
        icon: Widget2Icon,
        title: m.nav_overview,
        keywords: m.home_attention_title,
        path: projectPath('overview'),
        visible: hasProject,
    },
    {
        id: 'planning',
        area: 'work',
        icon: CalendarMinimalisticIcon,
        title: m.planning_title,
        // Both views answer: the calendar and the list, which people may still call the queue.
        keywords: () => `${m.search_aliases_overview()} ${m.search_aliases_queue()}`,
        path: projectPath('calendar'),
        visible: hasProject,
    },
    {
        id: 'performance',
        area: 'work',
        icon: ChartIcon,
        title: m.nav_performance,
        keywords: m.search_aliases_performance,
        path: projectPath('performance'),
        visible: hasProject,
    },
    {
        id: 'channels',
        area: 'work',
        icon: LinkIcon,
        title: m.nav_channels,
        keywords: m.search_aliases_channels,
        path: projectPath('channels'),
        visible: hasProject,
    },
    {
        id: 'media',
        area: 'work',
        icon: GalleryIcon,
        title: m.nav_media,
        keywords: m.search_aliases_media,
        path: projectPath('media'),
        visible: hasProject,
    },
    {
        id: 'tags',
        area: 'project',
        icon: TagIcon,
        title: m.taxonomy_tags,
        keywords: m.search_aliases_tags,
        path: projectPath('tags'),
        visible: hasProject,
    },
    {
        id: 'project-bots',
        area: 'project',
        icon: GlobalIcon,
        title: m.project_bots_tab,
        keywords: m.source_repository_note,
        path: projectPath('bots'),
        visible: hasProject,
        sections: [
            {
                anchor: 'project-sources',
                title: m.source_tab,
                keywords: m.source_repository_note,
            },
            {
                anchor: 'project-guidelines',
                title: m.guideline_title,
                keywords: m.search_aliases_section_guidelines,
            },
        ],
    },
    {
        id: 'project-methods',
        area: 'project',
        icon: Book2Icon,
        title: m.method_library_title,
        keywords: m.search_aliases_section_guidelines,
        path: projectPath('methods'),
        visible: hasProject,
    },
    {
        id: 'links-page',
        area: 'project',
        icon: LinkMinimalisticIcon,
        title: m.links_page_title,
        keywords: m.links_page_description,
        path: projectPath('links-page'),
        visible: hasProject,
    },
    {
        id: 'project-people',
        area: 'project',
        icon: UsersGroupTwoRoundedIcon,
        title: m.nav_access,
        keywords: m.search_aliases_instance_access,
        path: projectPath('access'),
        visible: hasProject,
    },
    {
        id: 'project-settings',
        area: 'project',
        icon: SettingsMinimalisticIcon,
        title: m.nav_project_configuration,
        keywords: m.search_aliases_project_settings,
        path: projectPath('settings'),
        visible: hasProject,
        sections: [
            imageSection('project'),
            {
                anchor: 'project-timezone-title',
                title: m.project_timezone_title,
                keywords: m.search_aliases_section_time_zone,
            },
            {
                anchor: 'project-video-retention',
                title: m.project_video_retention_title,
                keywords: m.search_aliases_section_video_retention,
            },
            {
                anchor: 'project-webhooks',
                title: m.webhooks_title,
                keywords: m.search_aliases_section_webhooks,
                visible: viewer => viewer.projectRole === 'owner',
            },
            {
                anchor: 'project-policy-title',
                title: m.project_policy_title,
                keywords: m.search_aliases_section_project_policy,
            },
            lifecycleSection(
                'project',
                viewer => viewer.projectRole === 'owner' || managesWorkspace(viewer)
            ),
        ],
    },
    {
        id: 'preferences',
        area: 'personal',
        icon: SettingsIcon,
        title: m.nav_preferences_general,
        keywords: m.search_aliases_preferences,
        path: globalPath('/dashboard/preferences'),
        visible: always,
        sections: [
            {
                anchor: 'preferences-display',
                title: m.preferences_display_title,
                keywords: m.search_aliases_section_display,
            },
            {
                anchor: 'preferences-device',
                title: m.preferences_install_title,
                keywords: m.preferences_install_description,
                visible: installOffered,
            },
        ],
    },
    {
        id: 'account',
        area: 'personal',
        icon: UserIcon,
        title: m.nav_preferences_account,
        keywords: m.search_aliases_account,
        path: globalPath('/dashboard/preferences/account'),
        visible: always,
        sections: [
            {
                anchor: 'account-profile',
                title: m.account_profile,
                keywords: m.search_aliases_section_profile,
            },
            {
                anchor: 'account-security',
                title: m.account_security,
                keywords: m.search_aliases_section_account_security,
            },
        ],
    },
    {
        id: 'api-keys',
        area: 'personal',
        icon: KeyMinimalisticIcon,
        title: m.nav_preferences_api_keys,
        keywords: () => `${m.search_aliases_api_keys()} ${m.search_aliases_connect_agent()}`,
        path: globalPath('/dashboard/preferences/api-keys'),
        visible: always,
    },
    {
        id: 'assistant-memory',
        area: 'personal',
        icon: NotebookBookmarkIcon,
        title: m.nav_preferences_assistant_memory,
        keywords: m.search_aliases_assistant_memory,
        path: globalPath('/dashboard/preferences/assistant-memory'),
        visible: always,
        sections: [
            {
                anchor: 'assistant-memory-switch',
                title: m.memory_settings_title,
                keywords: m.search_aliases_section_personal_memory,
            },
        ],
    },
    {
        id: 'assistant-permissions',
        area: 'personal',
        icon: ShieldCheckIcon,
        title: m.nav_preferences_assistant_permissions,
        keywords: m.search_aliases_assistant_permissions,
        path: globalPath('/dashboard/preferences/assistant-permissions'),
        visible: always,
    },
    {
        id: 'notifications',
        area: 'personal',
        icon: BellIcon,
        title: m.notifications_title,
        keywords: () =>
            `${m.personal_notifications_events_title()} ${m.personal_notifications_channels_title()}`,
        path: globalPath('/dashboard/preferences/notifications'),
        visible: always,
        sections: [
            {
                anchor: 'personal-notifications-events',
                title: m.personal_notifications_events_title,
                keywords: m.personal_notifications_event_approval,
            },
            {
                anchor: 'personal-notifications-channels',
                title: m.personal_notifications_channels_title,
                keywords: m.personal_notifications_channel_ntfy_label,
            },
        ],
    },
    {
        id: 'archives',
        area: 'resources',
        icon: ArchiveIcon,
        title: m.lifecycle_archives,
        keywords: m.search_aliases_archives,
        path: globalPath('/dashboard/settings/archives'),
        visible: always,
    },
    {
        id: 'help',
        area: 'resources',
        icon: BookIcon,
        title: m.help_title,
        keywords: m.search_aliases_help,
        path: globalPath('/dashboard/settings/help'),
        visible: always,
        sections: [
            {
                anchor: 'help-learn',
                title: m.help_learn_title,
                keywords: m.search_aliases_section_help_learn,
            },
            {
                anchor: 'help-community',
                title: m.help_community_title,
                keywords: m.search_aliases_section_help_community,
            },
        ],
    },
    {
        id: 'workspace-people',
        area: 'workspace',
        icon: UsersGroupTwoRoundedIcon,
        title: m.nav_workspace_administration,
        keywords: m.search_aliases_workspace,
        path: globalPath('/dashboard/settings/workspace/people'),
        visible: managesWorkspace,
    },
    {
        id: 'workspace-settings',
        area: 'workspace',
        icon: SettingsMinimalisticIcon,
        title: m.nav_workspace_settings,
        keywords: m.search_aliases_workspace_settings,
        path: globalPath('/dashboard/settings/workspace/settings'),
        visible: managesWorkspace,
        sections: [imageSection('workspace'), lifecycleSection('workspace', managesWorkspace)],
    },
    ...installationSettings.map((page): PageDefinition => ({
        id: page.section,
        area: 'installation',
        icon: page.icon,
        title: page.title,
        keywords: page.keywords,
        path: globalPath(page.path),
        visible: isAdmin,
        sections: installationSections[page.section] ?? [],
    })),
    {
        id: 'installation-access',
        area: 'installation',
        icon: UserPlusRoundedIcon,
        title: m.nav_instance_access,
        keywords: m.search_aliases_instance_access,
        path: globalPath('/dashboard/settings/access'),
        visible: isAdmin,
        sections: [
            {
                anchor: 'installation-members',
                title: m.access_members_title,
                keywords: m.search_aliases_section_installation_members,
            },
        ],
    },
    {
        id: 'provider-applications',
        area: 'installation',
        icon: Widget5Icon,
        title: m.nav_instance_provider_apps,
        keywords: m.search_aliases_provider_apps,
        path: globalPath('/dashboard/settings/provider-applications'),
        visible: isAdmin,
    },
    {
        id: 'diagnostics',
        area: 'installation',
        icon: HeartPulseIcon,
        title: m.nav_instance_diagnostics,
        keywords: m.search_aliases_diagnostics,
        path: globalPath('/dashboard/settings/diagnostics'),
        visible: isAdmin,
        sections: [
            {
                anchor: 'diagnostics-checks',
                title: m.diagnostics_checks_title,
                keywords: m.search_aliases_section_diagnostics_checks,
            },
            {
                anchor: 'diagnostics-problems',
                title: m.diagnostics_problems_title,
                keywords: m.search_aliases_section_diagnostics_problems,
            },
            {
                anchor: 'diagnostics-report',
                title: m.diagnostics_report_title,
                keywords: m.search_aliases_section_diagnostics_report,
            },
        ],
    },
]

function areaLabel(area: Area): string | null {
    switch (area) {
        case 'personal':
            return m.nav_personal_settings()
        case 'project':
            return m.nav_project()
        case 'workspace':
            return m.nav_workspace()
        case 'installation':
            return m.nav_installation()
        case 'resources':
            return m.nav_resources()
        case 'work':
            return null
    }
}

function hrefFor(page: PageDefinition, viewer: SettingsViewer, anchor?: string) {
    const path = page.path(viewer)
    return anchor === undefined ? path : `${path}#${anchor}`
}

/** Pages the viewer can open, in sidebar order; settings only when asked. */
export function listSettingsPages(
    viewer: SettingsViewer,
    { settingsOnly = false }: { readonly settingsOnly?: boolean } = {}
): SettingsSearchResult[] {
    return pages
        .filter(page => page.visible(viewer) && (!settingsOnly || page.area !== 'work'))
        .map(page => toPageResult(page, viewer))
}

function toPageResult(page: PageDefinition, viewer: SettingsViewer): SettingsSearchResult {
    return {
        id: `page:${page.id}`,
        kind: 'page',
        settings: page.area !== 'work',
        icon: page.icon,
        title: page.title(),
        context: areaLabel(page.area),
        href: hrefFor(page, viewer),
    }
}

/**
 * Finds pages and their sections for a query. A section matches on its own title and
 * synonyms, or on its page title combined with them ("email smtp").
 */
export function searchSettings(
    viewer: SettingsViewer,
    query: string,
    { settingsOnly = false }: { readonly settingsOnly?: boolean } = {}
): SettingsSearchResult[] {
    const needle = searchWords(query)
    if (needle.length === 0) return []
    const matches: { result: SettingsSearchResult; score: number; order: number }[] = []
    let order = 0
    for (const page of pages) {
        if (!page.visible(viewer) || (settingsOnly && page.area === 'work')) continue
        const pageTitle = page.title()
        const pageScore = rankSearchMatch(needle, pageTitle, page.keywords())
        if (pageScore !== null)
            matches.push({ result: toPageResult(page, viewer), score: pageScore, order: order++ })
        for (const section of page.sections ?? []) {
            if (section.visible && !section.visible(viewer)) continue
            const title = section.title()
            const score = rankSearchMatch(needle, title, `${section.keywords()} ${pageTitle}`)
            if (score === null) continue
            const anchor =
                typeof section.anchor === 'string' ? section.anchor : section.anchor(viewer)
            const area = areaLabel(page.area)
            matches.push({
                result: {
                    id: `section:${page.id}#${anchor}`,
                    kind: 'section',
                    settings: true,
                    icon: page.icon,
                    title,
                    context: area === null ? pageTitle : `${area}, ${pageTitle}`,
                    href: hrefFor(page, viewer, anchor),
                },
                // A page outranks its own sections at an equal score.
                score: score + 0.5,
                order: order++,
            })
        }
    }
    return matches
        .toSorted((left, right) => left.score - right.score || left.order - right.order)
        .map(match => match.result)
}
