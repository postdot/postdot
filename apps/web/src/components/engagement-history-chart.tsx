import { useId } from 'react'

import { EmptyState } from '@/components/empty-state'
import type { ProviderAnalyticsItem } from '@/lib/api'
import { engagementHistoryModel } from '@/lib/engagement-history'
import { formatDateTime, formatNumber } from '@/lib/format'
import * as m from '@/paraglide/messages.js'

export function EngagementHistoryChart({
    observations,
    metricLabel,
    timeZone,
    locale,
    scope = 'page',
}: {
    /** `block` drops "on this page" where the chart stands alone, as in an assistant answer. */
    readonly scope?: 'page' | 'block'
    readonly observations: readonly ProviderAnalyticsItem[]
    readonly metricLabel: string
    readonly timeZone: string
    readonly locale: string
}) {
    const id = useId()
    const model = engagementHistoryModel(observations)
    if (!model.compatible)
        return <EmptyState layout="compact" title={m.engagement_history_changed()} />
    if (!model.measured.length)
        return <EmptyState layout="compact" title={m.engagement_history_empty()} />
    const date = (at: number) => formatDateTime(at, timeZone, locale)
    const first = model.ascending[0]
    const last = model.ascending.at(-1)
    const maximum = Math.max(1, ...model.measured.map(item => item.value!))
    const x = (item: ProviderAnalyticsItem) =>
        first && last && last.fetchedAt !== first.fetchedAt
            ? 12 + ((item.fetchedAt - first.fetchedAt) / (last.fetchedAt - first.fetchedAt)) * 576
            : 300
    const y = (item: ProviderAnalyticsItem) => 148 - (item.value! / maximum) * 136
    return (
        <figure aria-labelledby={`${id}-chart-label`} data-history-chart className="min-w-0">
            <figcaption id={`${id}-chart-label`} className="mb-3 text-xs text-muted-foreground">
                {(scope === 'block' ? m.engagement_chart_readings : m.engagement_chart_scope)({
                    metric: metricLabel,
                    count: observations.length,
                })}
            </figcaption>
            {/* Time reads left to right in every catalog, so the axis column stays on the physical
                left of the plot and the labels hug it from there. */}
            <div dir="ltr" className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2">
                <div
                    aria-hidden="true"
                    className="flex flex-col justify-between py-2 text-right text-xs tabular-nums text-muted-foreground">
                    <span>{formatNumber(maximum, locale)}</span>
                    <span>0</span>
                </div>
                <svg
                    viewBox="0 0 600 160"
                    preserveAspectRatio="none"
                    role="img"
                    aria-labelledby={`${id}-chart-label`}
                    aria-describedby={`${id}-chart-values`}
                    className="h-44 w-full overflow-visible text-primary">
                    <line x1="12" x2="588" y1="148" y2="148" className="stroke-border" />
                    {model.segments.map((segment, index) => (
                        <polyline
                            key={index}
                            data-history-segment
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            vectorEffect="non-scaling-stroke"
                            points={segment.map(item => `${x(item)},${y(item)}`).join(' ')}
                        />
                    ))}
                    {model.measured.map(item => (
                        <circle
                            key={item.id}
                            data-history-point
                            cx={x(item)}
                            cy={y(item)}
                            r="3"
                            fill="currentColor">
                            <title>
                                {date(item.fetchedAt)}: {formatNumber(item.value!, locale)}
                            </title>
                        </circle>
                    ))}
                </svg>
            </div>
            <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span>{first ? date(first.fetchedAt) : ''}</span>
                <span>{last && last.id !== first?.id ? date(last.fetchedAt) : ''}</span>
            </div>
            <p id={`${id}-chart-values`} className="sr-only">
                {model.measured
                    .map(item => `${date(item.fetchedAt)}: ${formatNumber(item.value!, locale)}`)
                    .join('; ')}
            </p>
        </figure>
    )
}
