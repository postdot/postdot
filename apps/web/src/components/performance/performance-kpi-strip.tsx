import { cn } from '@postdot/ui/lib/utils'

import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export interface KpiCell {
    readonly key: 'published' | 'interactions' | 'replies' | 'reach' | 'attention'
    readonly label: string
    /** `null` when nothing was measured: the strip leaves the figure out, never a zero. */
    readonly value: number | null
    /** A relative change, or `null` when there is nothing honest to compare. */
    readonly delta: number | null
    readonly detail: string
    readonly tone?: 'quiet' | 'attention'
}

/**
 * The answer before the charts: one band of large numerals, read as one sentence.
 *
 * A figure nobody measured is left out instead of drawn as a dash: the panels below say what is
 * collected and how, and an empty cell only makes the others harder to find.
 */
export function KpiStrip({ cells }: { readonly cells: readonly KpiCell[] }) {
    const { locale } = useLanguage()
    return (
        <dl className="grid min-w-0 grid-cols-2 gap-x-6 gap-y-5 rounded-lg bg-surface-raised px-5 py-4 page-lg:auto-cols-fr page-lg:grid-flow-col page-lg:grid-cols-none">
            {cells.map(cell =>
                cell.value === null ? null : (
                    <div key={cell.key} data-kpi={cell.key}>
                        <dt className="text-xs text-muted-foreground">{cell.label}</dt>
                        <dd className="mt-1 text-2xl leading-tight font-semibold tabular-nums">
                            {formatNumber(cell.value, locale)}
                        </dd>
                        <dd
                            className={cn(
                                'mt-1 flex min-w-0 items-baseline gap-1 text-xs',
                                cell.tone === 'attention'
                                    ? 'text-state-failed'
                                    : 'text-muted-foreground'
                            )}>
                            {cell.delta === null ? null : (
                                <span aria-hidden="true" className="shrink-0">
                                    {cell.delta > 0 ? '↑' : '↓'}
                                </span>
                            )}
                            <span className="min-w-0">{cell.detail}</span>
                        </dd>
                    </div>
                )
            )}
        </dl>
    )
}

/** A signed percentage in the locale's own digits, with the sign in text, not only colour. */
export function formatDelta(value: number, locale: string): string {
    return formatNumber(value, locale, {
        style: 'percent',
        maximumFractionDigits: 0,
        signDisplay: 'always',
    })
}

export const kpiLabels = {
    published: () => m.delivery_published(),
    interactions: () => m.performance_interactions(),
    replies: () => m.inbox_unreplied_tab(),
    reach: () => m.performance_reach(),
    attention: () => m.nav_needs_attention(),
}
