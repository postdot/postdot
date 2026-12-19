import { cn } from '@postdot/ui/lib/utils'

import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export interface KpiCell {
    readonly key: 'published' | 'interactions' | 'replies' | 'reach' | 'attention'
    readonly label: string
    /** `null` when nothing was measured: the strip draws a dash and the reason, never a zero. */
    readonly value: number | null
    /** A relative change, or `null` when there is nothing honest to compare. */
    readonly delta: number | null
    readonly detail: string
    readonly tone?: 'quiet' | 'attention'
}

/**
 * The answer before the charts: one thin band of large numerals on hairline dividers.
 *
 * A boxed card per number is the shape this replaces. The dividers alone separate the cells,
 * so the eye reads five values as one sentence rather than five widgets, and nothing here
 * needs a border, a radius or a surface of its own.
 */
export function KpiStrip({ cells }: { readonly cells: readonly KpiCell[] }) {
    const { locale } = useLanguage()
    return (
        <dl
            className={cn(
                'grid min-w-0 grid-cols-2 border-y border-border page-lg:grid-cols-5',
                '[&>div]:min-w-0 [&>div]:border-border [&>div]:px-4 [&>div]:py-3.5',
                '[&>div:nth-child(odd)]:border-s-0 [&>div]:border-s',
                '[&>div:nth-child(n+3)]:border-t',
                'page-lg:[&>div]:border-s page-lg:[&>div]:border-t-0 page-lg:[&>div:first-child]:border-s-0'
            )}>
            {cells.map(cell => (
                <div key={cell.key} data-kpi={cell.key}>
                    <dt className="text-xs text-muted-foreground">{cell.label}</dt>
                    <dd
                        className={cn(
                            'mt-1 text-2xl leading-tight font-semibold tabular-nums',
                            cell.value === null && 'text-muted-foreground'
                        )}>
                        {cell.value === null ? '—' : formatNumber(cell.value, locale)}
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
            ))}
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
    replies: () => m.performance_replies(),
    reach: () => m.performance_reach(),
    attention: () => m.nav_needs_attention(),
}
