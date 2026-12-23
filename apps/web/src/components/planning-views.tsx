import { cn } from '@postdot/ui/lib/utils'
import { CalendarMinimalisticIcon } from '@solar-icons/react/linear/calendar-minimalistic'
import { ListIcon } from '@solar-icons/react/linear/list'
import { Link } from '@tanstack/react-router'
import { useEffect } from 'react'

import { ProjectZone } from '@/components/project-zone'
import { useProjectDashboard } from '@/lib/dashboard-context'
import * as m from '@/paraglide/messages.js'

export type PlanningView = 'calendar' | 'list'

const STORAGE_KEY = 'postdot-planning-view'

/** The view the person left the plan in, so the sidebar entry comes back to it. */
export function readPlanningView(): PlanningView {
    try {
        const stored = localStorage.getItem(STORAGE_KEY)
        if (stored === 'calendar' || stored === 'list') return stored
    } catch {
        // Without storage the default is good enough.
    }
    // A month does not fit a phone; the list does.
    return window.matchMedia('(max-width: 640px)').matches ? 'list' : 'calendar'
}

const VIEWS = [
    ['calendar', 'calendar', CalendarMinimalisticIcon, () => m.planning_calendar_label()],
    ['list', 'queue', ListIcon, () => m.planning_list_label()],
] as const

/** One plan, two ways to read it. */
export function PlanningViews({ view }: { readonly view: PlanningView }) {
    const { project } = useProjectDashboard()

    useEffect(() => {
        try {
            localStorage.setItem(STORAGE_KEY, view)
        } catch {
            // The next visit opens the default view.
        }
    }, [view])

    return (
        <>
            <nav
                aria-label={m.planning_title()}
                className="inline-flex rounded-md bg-surface-inset p-0.5"
                data-planning-views="true">
                {VIEWS.map(([name, path, Icon, label]) => (
                    <Link
                        key={name}
                        aria-current={name === view ? 'page' : undefined}
                        className={cn(
                            'inline-flex h-8 items-center gap-2 rounded-[3px] px-3 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10 [&_svg]:size-4',
                            name === view && 'bg-surface-raised text-foreground shadow-sm'
                        )}
                        params={{ projectId: project.id }}
                        to={`/dashboard/projects/$projectId/${path}`}>
                        <Icon aria-hidden="true" />
                        {label()}
                    </Link>
                ))}
            </nav>
            <ProjectZone timeZone={project.timeZone} />
        </>
    )
}
