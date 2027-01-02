import { cn } from '@postdot/ui/lib/utils'
import { Link } from '@tanstack/react-router'
import { useLayoutEffect, useRef } from 'react'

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
    const strip = useRef<HTMLElement>(null)
    useLayoutEffect(() => {
        const nav = strip.current!
        const selected = nav.querySelector<HTMLElement>('[aria-current="page"]')
        const fade = () => {
            const bounds = nav.getBoundingClientRect()
            const tabs = Array.from(nav.children, item => item.getBoundingClientRect())
            const left = tabs.some(tab => tab.left < bounds.left - 1)
            const right = tabs.some(tab => tab.right > bounds.right + 1)
            nav.style.maskImage =
                left || right
                    ? `linear-gradient(to right, ${left ? 'transparent, black 1.5rem' : 'black'}, ${right ? 'black calc(100% - 1.5rem), transparent' : 'black'})`
                    : ''
        }
        const reveal = () => {
            if (selected) {
                const bounds = nav.getBoundingClientRect()
                const tab = selected.getBoundingClientRect()
                nav.scrollBy({ left: tab.left - bounds.left + (tab.width - bounds.width) / 2 })
            }
            fade()
        }
        reveal()
        const observer = new ResizeObserver(reveal)
        observer.observe(nav)
        nav.addEventListener('scroll', fade, { passive: true })
        return () => {
            observer.disconnect()
            nav.removeEventListener('scroll', fade)
        }
    }, [active])
    return (
        <nav
            ref={strip}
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
