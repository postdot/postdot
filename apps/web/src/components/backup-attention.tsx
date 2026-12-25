import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { Link } from '@tanstack/react-router'

import { StatusText } from '@/components/status-text'
import { useBackups } from '@/lib/backups'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { formatViewerDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** Whether an administrator has failing backups to look at. */
export function useFailingBackups() {
    const { isInstanceAdmin } = useDashboardGlobal()
    const { data } = useBackups(isInstanceAdmin)
    return data !== undefined && data.failure !== null ? data : null
}

/** The line of an overview that says nothing is saved any more. */
export function BackupAttentionRow({
    className,
    state,
}: {
    readonly className?: string
    readonly state: NonNullable<ReturnType<typeof useFailingBackups>>
}) {
    const { locale } = useLanguage()
    return (
        <Link className={className} to="/dashboard/settings/backups">
            <span className="min-w-0 flex-1">
                <StatusText tone="critical">{m.home_backups_failing()}</StatusText>
                <span className="block text-xs text-muted-foreground">
                    {state.lastBackupAt === null
                        ? m.backups_failure_never()
                        : m.backups_failure_since({
                              date: formatViewerDateTime(state.lastBackupAt, locale),
                          })}
                </span>
            </span>
            <AltArrowRightIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
            />
        </Link>
    )
}
