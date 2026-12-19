import { lazy, Suspense } from 'react'

import {
    ChartFrame,
    ChartTable,
    PerformancePanel,
} from '@/components/performance/performance-panel'
import { formatNumber } from '@/lib/format'
import type { WeeklyCadence } from '@/lib/performance-dashboard'
import * as m from '@/paraglide/messages.js'

const CadenceBars = lazy(() =>
    import('./performance-charts').then(module => ({ default: module.CadenceBars }))
)
const CadenceLine = lazy(() =>
    import('./performance-charts').then(module => ({ default: module.CadenceLine }))
)

/**
 * Does more publishing track with better results, or with more noise?
 *
 * Two aligned strips over one week axis, never a dual axis and never a scatter: with a
 * dozen weeks a scatter reads as noise, and a shared axis invites a causal reading the data
 * cannot support. A week under three measured publications is a gap in the lower strip, so a
 * quiet week cannot fake a spike.
 */
export function CadencePanel({
    weeks,
    labels,
    locale,
}: {
    readonly weeks: readonly WeeklyCadence[]
    readonly labels: ReadonlyMap<string, string>
    readonly locale: string
}) {
    const drawn = weeks.filter(week => week.published > 0 || week.medianInteractions !== null)
    if (drawn.length === 0) {
        return (
            <PerformancePanel title={m.performance_cadence_title()}>
                <p className="text-xs text-muted-foreground">{m.delivery_empty()}</p>
            </PerformancePanel>
        )
    }
    const scored = drawn.filter(week => week.medianInteractions !== null)
    return (
        <PerformancePanel
            title={m.performance_cadence_title()}
            actions={
                <ChartTable
                    label={m.performance_show_table()}
                    columns={[
                        m.performance_week(),
                        m.delivery_published(),
                        m.performance_median_interactions(),
                    ]}
                    rows={drawn.map(week => [
                        labels.get(week.start) ?? week.start,
                        formatNumber(week.published, locale),
                        week.medianInteractions === null
                            ? '—'
                            : formatNumber(week.medianInteractions, locale, {
                                  maximumFractionDigits: 0,
                              }),
                    ])}
                />
            }>
            <p className="text-xs text-muted-foreground">{m.performance_publications_per_week()}</p>
            <ChartFrame height={92} label={m.performance_publications_per_week()}>
                <div dir="ltr" className="min-w-0">
                    <Suspense
                        fallback={
                            <div className="rounded-sm bg-surface-inset" style={{ height: 92 }} />
                        }>
                        <CadenceBars
                            weeks={drawn.map(week => ({ key: week.start, value: week.published }))}
                            labels={labels}
                            ariaLabel={m.performance_publications_per_week()}
                        />
                    </Suspense>
                </div>
            </ChartFrame>
            <p className="mt-3 text-xs text-muted-foreground">
                {m.performance_median_interactions()}
            </p>
            {scored.length === 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">
                    {m.performance_no_scored_week()}
                </p>
            ) : (
                <ChartFrame height={104} label={m.performance_median_interactions()}>
                    <div dir="ltr" className="min-w-0">
                        <Suspense
                            fallback={
                                <div
                                    className="rounded-sm bg-surface-inset"
                                    style={{ height: 104 }}
                                />
                            }>
                            <CadenceLine
                                weeks={drawn.map(week => ({
                                    key: week.start,
                                    value: week.medianInteractions,
                                }))}
                                labels={labels}
                                ariaLabel={m.performance_median_interactions()}
                            />
                        </Suspense>
                    </div>
                </ChartFrame>
            )}
        </PerformancePanel>
    )
}
