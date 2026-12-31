import { cn } from '@postdot/ui/lib/utils'
import { Link } from '@tanstack/react-router'

import { useProjectDashboard } from '@/lib/dashboard-context'
import * as m from '@/paraglide/messages.js'

const TABS = [
    ['settings', () => m.project_settings_general_tab()],
    ['bots', () => m.project_bots_tab()],
    ['access', () => m.nav_access()],
    ['tags', () => m.taxonomy_tags()],
    ['links-page', () => m.links_page_title()],
    ['activity', () => m.project_settings_activity_tab()],
] as const

export type ProjectSettingsTab = (typeof TABS)[number][0]

/** The pages that configure a project, reached from one sidebar entry. */
export function ProjectSettingsTabs({ active }: { readonly active: ProjectSettingsTab }) {
    const { project } = useProjectDashboard()
    return (
        <nav
            aria-label={m.nav_project_configuration()}
            className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none]"
            data-project-settings-tabs="true">
            {TABS.map(([path, label]) => (
                <Link
                    key={path}
                    aria-current={path === active ? 'page' : undefined}
                    className={cn(
                        'inline-flex h-8 shrink-0 items-center rounded-md px-3 text-sm font-medium text-muted-foreground outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10',
                        path === active && 'bg-surface-selected text-foreground'
                    )}
                    params={{ projectId: project.id }}
                    to={`/dashboard/projects/$projectId/${path}`}>
                    {label()}
                </Link>
            ))}
        </nav>
    )
}
