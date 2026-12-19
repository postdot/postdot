import { lazy, Suspense, useState } from 'react'

import {
    ChartFrame,
    ChartReadout,
    ChartTable,
    LegendMark,
    PerformancePanel,
} from '@/components/performance/performance-panel'
import { formatDate, formatNumber } from '@/lib/format'
import { civilDayLabel, type CivilDay } from '@/lib/performance-dashboard'
import * as m from '@/paraglide/messages.js'

const DeliveryTrend = lazy(() =>
    import('./performance-charts').then(module => ({ default: module.DeliveryTrend }))
)
const FailureStrip = lazy(() =>
    import('./performance-charts').then(module => ({ default: module.FailureStrip }))
)

/**
 * Did we show up, and did it hold up, day by day.
 *
 * Delivery facts are recorded as they happen, so this panel compares freely. The previous
 * period is neutral grey and dashed against the current period's solid green, and each
 * legend key is drawn as its series is drawn. The failure strip shares the day axis, so
 * one readout explains both plots.
 */
export function ResultsPanel({
    days,
    previous,
    labels,
    compare,
    collectedAt,
    timeZone,
    locale,
    reverse = false,
}: {
    readonly days: readonly CivilDay[]
    readonly previous: readonly CivilDay[]
    readonly labels: ReadonlyMap<string, string>
    readonly compare: boolean
    readonly collectedAt: number | null
    readonly timeZone: string
    readonly locale: string
    readonly reverse?: boolean
}) {
    const [focused, setFocused] = useState<string | null>(null)
    const active = focused === null ? undefined : days.find(day => day.date === focused)
    const total = days.reduce((sum, day) => sum + day.published, 0)
    const hasFailures = days.some(day => day.failed > 0 || day.ambiguous > 0)
    const points = days.map((day, index) => ({
        date: day.date,
        published: day.published,
        previous: compare ? (previous[index]?.published ?? null) : null,
    }))
    // A previous period with no measured day has no series and no legend key: a key for a
    // line that is not drawn promises a comparison the plot does not make.
    const hasPrevious = points.some(point => point.previous !== null)

    return (
        <PerformancePanel
            title={m.performance_results_over_time()}
            qualifier={
                collectedAt === null
                    ? undefined
                    : m.performance_as_collected({
                          date: formatDate(collectedAt, timeZone, locale),
                      })
            }
            actions={
                <ChartTable
                    label={m.performance_show_table()}
                    columns={[
                        m.performance_day(),
                        m.delivery_published(),
                        m.delivery_failed(),
                        m.delivery_ambiguous(),
                    ]}
                    rows={days.map(day => [
                        civilDayLabel(day.date, locale),
                        formatNumber(day.published, locale),
                        formatNumber(day.failed, locale),
                        formatNumber(day.ambiguous, locale),
                    ])}
                />
            }>
            <ChartFrame height={hasFailures ? 236 : 172} label={m.performance_results_over_time()}>
                <div dir="ltr" className="min-w-0">
                    <Suspense
                        fallback={
                            <div className="rounded-sm bg-surface-inset" style={{ height: 172 }} />
                        }>
                        <DeliveryTrend
                            points={points}
                            labels={labels}
                            showPrevious={compare && hasPrevious}
                            reverse={reverse}
                            showXLabels={!hasFailures}
                            ariaLabel={m.performance_results_over_time()}
                            ariaDescription={m.performance_collection_note()}
                            onFocusDay={setFocused}
                        />
                    </Suspense>
                    {hasFailures ? (
                        <Suspense
                            fallback={
                                <div
                                    className="mt-1 rounded-sm bg-surface-inset"
                                    style={{ height: 64 }}
                                />
                            }>
                            <FailureStrip
                                points={days.map(day => ({
                                    date: day.date,
                                    failed: day.failed,
                                    ambiguous: day.ambiguous,
                                }))}
                                labels={labels}
                                ariaLabel={m.delivery_failed()}
                                onFocusDay={setFocused}
                            />
                        </Suspense>
                    ) : null}
                </div>
            </ChartFrame>
            <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <li className="inline-flex items-center gap-1.5">
                    <LegendMark color="var(--chart-delivery-published)" />
                    {m.delivery_published()}
                </li>
                {compare && hasPrevious ? (
                    <li className="inline-flex items-center gap-1.5">
                        <LegendMark color="var(--chart-series-6)" dashed />
                        {m.performance_previous_period()}
                    </li>
                ) : null}
                {hasFailures ? (
                    <>
                        <li className="inline-flex items-center gap-1.5">
                            <LegendMark color="var(--chart-delivery-failed)" shape="square" />
                            {m.delivery_failed()}
                        </li>
                        <li className="inline-flex items-center gap-1.5">
                            <LegendMark color="var(--chart-delivery-unconfirmed)" shape="square" />
                            {m.delivery_ambiguous()}
                        </li>
                    </>
                ) : null}
            </ul>
            <ChartReadout>
                {active === undefined
                    ? `${m.delivery_published()} ${formatNumber(total, locale)}`
                    : m.delivery_day_label({
                          date: civilDayLabel(active.date, locale),
                          published: formatNumber(active.published, locale),
                          failed: formatNumber(active.failed, locale),
                          ambiguous: formatNumber(active.ambiguous, locale),
                      })}
            </ChartReadout>
        </PerformancePanel>
    )
}
