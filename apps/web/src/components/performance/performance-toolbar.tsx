import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'

import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { performancePeriods } from '@/lib/performance-dashboard'
import * as m from '@/paraglide/messages.js'

/**
 * The one control row of the Performance page: the period, then the comparison toggle.
 *
 * The period is a period, not a filter: it never appears as a removable condition, and it
 * lives beside the title where the old page's tabs used to be. The comparison is a pressed
 * state with no label change, so turning it off removes the dashed line, every delta and the
 * subtitle together instead of leaving orphan numbers behind.
 */
export function ProjectPerformanceToolbar({
    days,
    compare,
    onDaysChange,
    onCompareChange,
}: {
    readonly days: number
    readonly compare: boolean
    readonly onDaysChange: (next: 7 | 30 | 90) => void
    readonly onCompareChange: (next: boolean) => void
}) {
    const { locale } = useLanguage()
    return (
        <div className="flex flex-wrap items-center gap-1">
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={
                        <Button
                            size="sm"
                            variant="ghost"
                            aria-label={m.delivery_period_days({
                                days: formatNumber(days, locale),
                            })}
                        />
                    }>
                    {m.delivery_period_days({ days: formatNumber(days, locale) })}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    {performancePeriods.map(period => (
                        <DropdownMenuItem
                            key={period}
                            onClick={() => onDaysChange(period)}
                            data-selected={period === days}>
                            {m.delivery_period_days({ days: formatNumber(period, locale) })}
                        </DropdownMenuItem>
                    ))}
                </DropdownMenuContent>
            </DropdownMenu>
            <Button
                size="sm"
                variant={compare ? 'secondary' : 'ghost'}
                aria-pressed={compare}
                onClick={() => onCompareChange(!compare)}>
                {m.performance_compare()}
            </Button>
        </div>
    )
}
