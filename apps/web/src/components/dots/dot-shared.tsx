import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Link } from '@tanstack/react-router'

import { EmptyState } from '@/components/empty-state'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { newBotLabel, type Dot } from '@/lib/dots'
import * as m from '@/paraglide/messages.js'

/** The projects the dot takes care of, among those the person can open. */
export function useDotProjects(dot: Dot | undefined) {
    const { projects } = useDashboardGlobal()
    if (dot === undefined) return []
    return dot.projects === 'all'
        ? projects
        : projects.filter(project => dot.projects.includes(project.id))
}

/** The dot was removed, belongs to somebody else, or could not be read. */
export function DotMissing({
    failed,
    onRetry,
}: {
    readonly failed: boolean
    readonly onRetry: () => void
}) {
    return (
        <div className="flex h-full items-center justify-center">
            <EmptyState
                titleLevel={1}
                title={failed ? m.common_error_title() : m.dot_missing_title()}
                action={
                    failed ? (
                        <Button onClick={onRetry}>{m.common_retry()}</Button>
                    ) : (
                        <Link to="/dashboard/bots/new" className={buttonVariants()}>
                            {newBotLabel()}
                        </Link>
                    )
                }
            />
        </div>
    )
}
