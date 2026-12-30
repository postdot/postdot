import { rankSearchMatch, searchWords } from '@postdot/core/settings-search'
import type { Href } from 'expo-router'

import type { IconName } from '../components/Icon'
import { studioKey, type StudioMessageKey } from './studio-messages'

/**
 * The places of the app, for its search: every page, and the settings inside. The names and the
 * synonyms are Studio's, and `settings-search.test.ts` fails when Studio has one the phone lacks.
 */

export interface PlaceViewer {
    readonly isAdministrator: boolean
    /** The server keeps sources for the project in front. */
    readonly hasSources: boolean
}

/** What can be changed in the results themselves. */
export type PlaceControl = 'appearance' | 'language'

type Area = 'work' | 'personal' | 'project' | 'workspace' | 'installation'

interface Section {
    readonly title: StudioMessageKey
    readonly keywords?: StudioMessageKey
    /** In place of the one of its page. */
    readonly icon?: IconName
    /** Its own page, when it has one. */
    readonly path?: string
    readonly control?: PlaceControl
}

interface PlacePage {
    readonly icon: IconName
    readonly area: Area
    readonly path: string
    readonly title: StudioMessageKey
    readonly keywords?: readonly StudioMessageKey[]
    readonly sections?: readonly Section[]
    /** Only where the server knows them. */
    readonly sources?: true
}

export interface PlaceResult {
    readonly id: string
    readonly icon: IconName
    readonly title: string
    readonly context: string | null
    readonly href: Href
    readonly setting: boolean
    readonly control: PlaceControl | null
}

const areas: Record<Exclude<Area, 'work'>, StudioMessageKey> = {
    personal: studioKey('nav_personal_settings'),
    project: studioKey('nav_project'),
    workspace: studioKey('nav_workspace'),
    installation: studioKey('nav_installation'),
}

const lifecycle: Section = {
    title: studioKey('lifecycle_title'),
    keywords: studioKey('search_aliases_section_lifecycle'),
}
const image: Section = {
    title: studioKey('identity_image'),
    keywords: studioKey('search_aliases_section_image'),
}

const pages: readonly PlacePage[] = [
    {
        icon: 'layers',
        area: 'work',
        path: '/projects',
        title: studioKey('nav_projects'),
        keywords: [studioKey('search_projects')],
    },
    {
        icon: 'home',
        area: 'work',
        path: '/(tabs)',
        title: studioKey('nav_home'),
        keywords: [studioKey('nav_overview'), studioKey('home_attention_title')],
    },
    {
        icon: 'calendar',
        area: 'work',
        path: '/planning',
        title: studioKey('planning_title'),
        keywords: [studioKey('search_aliases_overview'), studioKey('search_aliases_queue')],
    },
    { icon: 'inbox', area: 'work', path: '/inbox', title: studioKey('inbox_title') },
    { icon: 'lightbulb', area: 'work', path: '/ideas', title: studioKey('ideas_title') },
    {
        icon: 'check',
        area: 'work',
        path: '/approvals',
        title: studioKey('approval_requests_title'),
    },
    {
        icon: 'chart',
        area: 'work',
        path: '/performance',
        title: studioKey('nav_performance'),
        keywords: [studioKey('search_aliases_performance')],
    },
    {
        icon: 'workflow',
        area: 'work',
        path: '/automations',
        title: studioKey('automations_title'),
    },
    {
        icon: 'plug',
        area: 'work',
        path: '/channels',
        title: studioKey('nav_channels'),
        keywords: [studioKey('search_aliases_channels')],
    },
    {
        icon: 'gallery',
        area: 'work',
        path: '/media',
        title: studioKey('nav_media'),
        keywords: [studioKey('search_aliases_media')],
    },
    {
        icon: 'tag',
        area: 'project',
        path: '/tags',
        title: studioKey('taxonomy_tags'),
        keywords: [studioKey('search_aliases_tags')],
    },
    {
        icon: 'book',
        area: 'project',
        path: '/project-sources',
        title: studioKey('source_tab'),
        keywords: [studioKey('source_repository_note')],
        sources: true,
    },
    {
        icon: 'link',
        area: 'project',
        path: '/links-page',
        title: studioKey('links_page_title'),
        keywords: [studioKey('links_page_description')],
    },
    {
        icon: 'user',
        area: 'project',
        path: '/people',
        title: studioKey('nav_access'),
        keywords: [studioKey('search_aliases_instance_access')],
    },
    {
        icon: 'upload',
        area: 'project',
        path: '/import-posts',
        title: studioKey('csv_import_open'),
    },
    {
        icon: 'clock',
        area: 'project',
        path: '/activity',
        title: studioKey('activity_feed_title'),
    },
    {
        icon: 'trash',
        area: 'project',
        path: '/trash',
        title: studioKey('trash_settings_title'),
        keywords: [studioKey('search_aliases_section_trash')],
    },
    {
        icon: 'settings',
        area: 'project',
        path: '/project-settings',
        title: studioKey('nav_project_configuration'),
        keywords: [studioKey('search_aliases_project_settings')],
        sections: [
            image,
            {
                title: studioKey('project_timezone_title'),
                keywords: studioKey('search_aliases_section_time_zone'),
            },
            {
                title: studioKey('guideline_title'),
                keywords: studioKey('search_aliases_section_guidelines'),
            },
            {
                title: studioKey('project_video_retention_title'),
                keywords: studioKey('search_aliases_section_video_retention'),
            },
            {
                title: studioKey('webhooks_title'),
                keywords: studioKey('search_aliases_section_webhooks'),
            },
            {
                title: studioKey('project_policy_title'),
                keywords: studioKey('search_aliases_section_project_policy'),
            },
            { title: studioKey('feeds_title') },
            { title: studioKey('share_links_title') },
            lifecycle,
        ],
    },
    {
        icon: 'settings',
        area: 'personal',
        path: '/settings',
        title: studioKey('search_scope_settings'),
        keywords: [studioKey('search_aliases_preferences')],
        sections: [
            {
                title: studioKey('preferences_theme'),
                icon: 'moon',
                keywords: studioKey('search_aliases_section_display'),
                control: 'appearance',
            },
            {
                title: studioKey('preferences_language'),
                icon: 'globe',
                control: 'language',
            },
            {
                title: studioKey('account_security'),
                keywords: studioKey('search_aliases_section_account_security'),
            },
            { title: studioKey('composer_assist_settings_title') },
            {
                title: studioKey('help_title'),
                keywords: studioKey('search_aliases_help'),
            },
        ],
    },
    {
        icon: 'key',
        area: 'personal',
        path: '/api-keys',
        title: studioKey('nav_preferences_api_keys'),
        keywords: [studioKey('search_aliases_api_keys'), studioKey('search_aliases_connect_agent')],
    },
    {
        icon: 'bot',
        area: 'personal',
        path: '/assistant/memory',
        title: studioKey('nav_preferences_assistant_memory'),
        keywords: [studioKey('search_aliases_assistant_memory')],
        sections: [
            {
                title: studioKey('memory_settings_title'),
                keywords: studioKey('search_aliases_section_personal_memory'),
            },
        ],
    },
    {
        icon: 'shield',
        area: 'personal',
        path: '/assistant/permissions',
        title: studioKey('nav_preferences_assistant_permissions'),
        keywords: [studioKey('search_aliases_assistant_permissions')],
    },
    {
        icon: 'bell',
        area: 'personal',
        path: '/notification-settings',
        title: studioKey('notifications_title'),
        sections: [
            {
                title: studioKey('personal_notifications_events_title'),
                keywords: studioKey('personal_notifications_event_approval'),
            },
            {
                title: studioKey('personal_notifications_channels_title'),
                keywords: studioKey('personal_notifications_channel_ntfy_label'),
            },
        ],
    },
    {
        icon: 'folder',
        area: 'personal',
        path: '/projects',
        title: studioKey('lifecycle_archives'),
        keywords: [studioKey('search_aliases_archives')],
    },
    {
        icon: 'buildings',
        area: 'workspace',
        path: '/workspace',
        title: studioKey('nav_workspace_settings'),
        keywords: [
            studioKey('search_aliases_workspace_settings'),
            studioKey('search_aliases_workspace'),
        ],
        sections: [image, { title: studioKey('clients_title') }, lifecycle],
    },
    {
        icon: 'settings',
        area: 'installation',
        path: '/installation',
        title: studioKey('installation_general_title'),
        keywords: [studioKey('search_aliases_installation_general')],
        sections: [
            {
                title: studioKey('trash_settings_title'),
                keywords: studioKey('search_aliases_section_trash'),
            },
            {
                title: studioKey('media_settings_title'),
                keywords: studioKey('search_aliases_section_media_storage'),
            },
            {
                title: studioKey('labs_settings_title'),
                keywords: studioKey('search_aliases_section_labs'),
            },
            { title: studioKey('gif_settings_title') },
            { title: studioKey('usage_telemetry_title') },
            {
                title: studioKey('error_reporting_title'),
                keywords: studioKey('error_reporting_dsn'),
            },
            {
                title: studioKey('release_title'),
                keywords: studioKey('search_aliases_section_release'),
            },
        ],
    },
    {
        icon: 'shield',
        area: 'installation',
        path: '/installation-sign-in',
        title: studioKey('installation_security_title'),
        keywords: [studioKey('search_aliases_installation_security')],
        sections: [
            {
                title: studioKey('security_policy_title'),
                keywords: studioKey('search_aliases_section_security_policy'),
            },
            {
                title: studioKey('sso_title'),
                keywords: studioKey('search_aliases_section_sso'),
            },
        ],
    },
    {
        icon: 'inbox',
        area: 'installation',
        path: '/installation-email',
        title: studioKey('installation_email_title'),
        keywords: [
            studioKey('search_aliases_installation_email'),
            studioKey('search_aliases_section_smtp'),
        ],
    },
    {
        icon: 'folder',
        area: 'installation',
        path: '/installation-backups',
        title: studioKey('installation_backups_title'),
        keywords: [studioKey('search_aliases_installation_backups_description')],
        sections: [
            { title: studioKey('backups_schedule_title') },
            { title: studioKey('backups_bucket_title') },
        ],
    },
    {
        icon: 'bot',
        area: 'installation',
        path: '/assistant/settings',
        title: studioKey('assistant_settings_title'),
        keywords: [
            studioKey('search_aliases_installation_assistant'),
            studioKey('search_aliases_section_assistant'),
        ],
        sections: [
            {
                title: studioKey('transcription_settings_title'),
                keywords: studioKey('search_aliases_section_transcription'),
                path: '/assistant/transcription',
            },
            {
                title: studioKey('web_search_settings_title'),
                keywords: studioKey('search_aliases_section_web_search'),
                path: '/assistant/web-search',
            },
            {
                title: studioKey('memory_settings_title'),
                keywords: studioKey('search_aliases_section_installation_memory'),
                path: '/assistant/memory-settings',
            },
        ],
    },
    {
        icon: 'user',
        area: 'installation',
        path: '/installation-people',
        title: studioKey('access_instance_title'),
        keywords: [
            studioKey('search_aliases_instance_access'),
            studioKey('search_aliases_section_installation_members'),
        ],
    },
    {
        icon: 'plug',
        area: 'installation',
        path: '/installation-applications',
        title: studioKey('nav_instance_provider_apps'),
        keywords: [studioKey('search_aliases_provider_apps')],
    },
    {
        icon: 'bug',
        area: 'installation',
        path: '/diagnostics',
        title: studioKey('diagnostics_title'),
        keywords: [studioKey('search_aliases_diagnostics')],
        sections: [
            {
                title: studioKey('diagnostics_checks_title'),
                keywords: studioKey('search_aliases_section_diagnostics_checks'),
            },
            {
                title: studioKey('diagnostics_problems_title'),
                keywords: studioKey('search_aliases_section_diagnostics_problems'),
            },
            {
                title: studioKey('diagnostics_report_title'),
                keywords: studioKey('search_aliases_section_diagnostics_report'),
            },
        ],
    },
]

/** Every message the list names, to compare it with Studio's. */
export const placeKeys: ReadonlySet<StudioMessageKey> = new Set(
    pages.flatMap(({ title, keywords = [], sections = [] }) => [
        title,
        ...keywords,
        ...sections.flatMap(section => [
            section.title,
            ...(section.keywords === undefined ? [] : [section.keywords]),
        ]),
    ])
)

type Words = (key: StudioMessageKey) => string

/**
 * The places a query names. `words` is the language of the app; `english` answers too, since many
 * say "dark" or "light" whatever they read. Without a query, every page.
 */
export function findPlaces(
    viewer: PlaceViewer,
    query: string,
    words: Words,
    english: Words
): readonly PlaceResult[] {
    const needle = searchWords(query)
    const all = needle.length === 0
    const found: { readonly result: PlaceResult; readonly score: number }[] = []
    const rank = (title: StudioMessageKey, keywords: readonly StudioMessageKey[]) => {
        const synonyms = [...keywords, title].flatMap(key => [words(key), english(key)]).join(' ')
        const scores = [words(title), english(title)]
            .map(name => rankSearchMatch(needle, name, synonyms))
            .filter(score => score !== null)
        return scores.length === 0 ? null : Math.min(...scores)
    }
    for (const page of pages) {
        if (page.area === 'installation' && !viewer.isAdministrator) continue
        if (page.sources === true && !viewer.hasSources) continue
        const area = page.area === 'work' ? null : words(areas[page.area])
        const base = { icon: page.icon, setting: page.area !== 'work' }
        const score = all ? 0 : rank(page.title, page.keywords ?? [])
        if (score !== null)
            found.push({
                score,
                result: {
                    ...base,
                    id: `${page.path} ${page.title}`,
                    title: words(page.title),
                    context: area,
                    href: page.path as Href,
                    control: null,
                },
            })
        if (all) continue
        for (const section of page.sections ?? []) {
            const own = section.keywords === undefined ? [] : [section.keywords]
            const sectionScore = rank(section.title, [...own, page.title])
            if (sectionScore === null) continue
            found.push({
                // A page comes before its own sections, except a setting that changes right here.
                score: sectionScore + (section.control === undefined ? 0.5 : -0.5),
                result: {
                    ...base,
                    icon: section.icon ?? page.icon,
                    id: `${page.path} ${section.title}`,
                    title: words(section.title),
                    context: [area, words(page.title)].filter(name => name !== null).join(', '),
                    href: (section.path ?? `${page.path}?section=${section.title}`) as Href,
                    control: section.control ?? null,
                },
            })
        }
    }
    return [...found].sort((left, right) => left.score - right.score).map(({ result }) => result)
}
