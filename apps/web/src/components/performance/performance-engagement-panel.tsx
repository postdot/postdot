import { lazy, Suspense } from 'react'

import {
    ChartFrame,
    ChartReadout,
    ChartTable,
    LegendMark,
    PerformancePanel,
} from '@/components/performance/performance-panel'
import { formatNumber } from '@/lib/format'
import { civilDayLabel, drawnWeekSpan, type WeeklyEngagement } from '@/lib/performance-dashboard'
import * as m from '@/paraglide/messages.js'

const EngagementByChannel = lazy(() =>
    import('./performance-charts').then(module => ({ default: module.EngagementByChannel }))
)

export interface EngagementChannel {
    readonly channelId: string
    readonly name: string
    readonly color: string
}

/**
 * How much response came back, and from where.
 *
 * Weekly, not daily: engagement is a snapshot of the last collection, so a daily series is
 * mostly its own sampling noise while a week survives one refresh. Every week the period
 * touches keeps its axis slot, measured zero or not: a week with no reading draws no bar
 * and its table cells stay a dash, while a measured zero draws a zero entry, so the total
 * below always equals the sum of the measured columns.
 */
export function EngagementPanel({
    weeks,
    channels,
    labels,
    locale,
    reverse = false,
}: {
    readonly weeks: readonly WeeklyEngagement[]
    readonly channels: readonly EngagementChannel[]
    readonly labels: ReadonlyMap<string, string>
    readonly locale: string
    readonly reverse?: boolean
}) {
    const measured = weeks.filter(week => week.total !== null)
    const total = measured.reduce((sum, week) => sum + (week.total ?? 0), 0)
    const points = measured.flatMap(week =>
        channels
            .filter(channel => week.perChannel.has(channel.channelId))
            .map(channel => ({
                week: week.start,
                channelId: channel.channelId,
                value: week.perChannel.get(channel.channelId) ?? 0,
            }))
    )
    const span = drawnWeekSpan(weeks)

    // The covered span, never two week starts: with one drawn week those starts coincide
    // and the caption would repeat a single date.
    let coverageLabel: string = m.performance_collection_note()
    if (span !== null && span.from === span.to) {
        coverageLabel = `${m.performance_week()} ${civilDayLabel(span.from, locale)}`
    } else if (span !== null && span.count === 1) {
        coverageLabel = `${m.performance_week()} ${civilDayLabel(span.from, locale)} – ${civilDayLabel(span.to, locale)}`
    } else if (span !== null) {
        coverageLabel = m.performance_complete_weeks({
            from: civilDayLabel(span.from, locale),
            to: civilDayLabel(span.to, locale),
        })
    }

    if (measured.length === 0 || points.length === 0) {
        return (
            <PerformancePanel
                title={m.performance_engagement_over_time()}
                qualifier={m.performance_not_collected()}>
                <p className="text-xs text-muted-foreground">{m.performance_collection_note()}</p>
            </PerformancePanel>
        )
    }

    return (
        <PerformancePanel
            title={m.performance_engagement_over_time()}
            qualifier={m.performance_interactions_in_view({ count: formatNumber(total, locale) })}
            actions={
                <ChartTable
                    label={m.performance_show_table()}
                    columns={[m.performance_week(), ...channels.map(channel => channel.name)]}
                    rows={weeks.map(week => [
                        labels.get(week.start) ?? week.start,
                        ...channels.map(channel =>
                            week.perChannel.has(channel.channelId)
                                ? formatNumber(week.perChannel.get(channel.channelId) ?? 0, locale)
                                : '—'
                        ),
                    ])}
                />
            }>
            <ChartFrame height={168} label={m.performance_engagement_over_time()}>
                <div dir="ltr" className="min-w-0">
                    <Suspense
                        fallback={
                            <div className="rounded-sm bg-surface-inset" style={{ height: 168 }} />
                        }>
                        <EngagementByChannel
                            weeks={weeks.map(week => week.start)}
                            points={points}
                            labels={labels}
                            domain={channels.map(channel => channel.channelId)}
                            range={channels.map(channel => channel.color)}
                            ariaLabel={m.performance_engagement_over_time()}
                            ariaDescription={m.performance_collection_note()}
                            reverse={reverse}
                        />
                    </Suspense>
                </div>
            </ChartFrame>
            <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {channels.map(channel => (
                    <li key={channel.channelId} className="inline-flex items-center gap-1.5">
                        <LegendMark color={channel.color} shape="square" />
                        {channel.name}
                    </li>
                ))}
            </ul>
            <ChartReadout>{coverageLabel}</ChartReadout>
        </PerformancePanel>
    )
}
