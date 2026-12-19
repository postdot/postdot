import { lazy, Suspense, useState } from 'react'

import {
    ChartFrame,
    ChartReadout,
    PerformancePanel,
    useContainerWidth,
} from '@/components/performance/performance-panel'
import { formatDate, formatNumber } from '@/lib/format'
import { fitLabel, labelCharactersFor, type ChannelPerformance } from '@/lib/performance-dashboard'
import * as m from '@/paraglide/messages.js'

const ChannelBars = lazy(() =>
    import('./performance-charts').then(module => ({ default: module.ChannelBars }))
)

/**
 * Where it went: publications per channel.
 *
 * One series, therefore one colour, because length is the encoding; channel identity comes
 * from the name written beside each row. The ranking keeps a physical left-to-right
 * orientation in every locale: mirroring it would put names and lengths on opposite sides
 * and push the label column out of the panel.
 *
 * The detail table stays visible here instead of sitting behind the table toggle the other
 * panels use: it is the only place where failures, ambiguous deliveries and the last
 * collection per channel appear, so hiding it would take data away rather than offer an
 * alternative to the chart.
 */
export function WherePanel({
    channels,
    locale,
    timeZone,
}: {
    readonly channels: readonly ChannelPerformance[]
    readonly locale: string
    readonly timeZone: string
}) {
    const [focused, setFocused] = useState<string | null>(null)
    const { ref, width } = useContainerWidth(420)
    const drawn = channels.filter(
        channel => channel.published > 0 || channel.failed > 0 || channel.ambiguous > 0
    )
    const labelCharacters = labelCharactersFor(width)
    const rows = drawn.map(channel => ({
        id: channel.channelId,
        label: fitLabel(channel.channelName, labelCharacters),
        value: channel.published,
    }))
    const active = focused === null ? undefined : drawn.find(row => row.channelId === focused)
    const reporting = channels.filter(channel => channel.reportsEngagement).length
    const chartHeight = Math.max(120, drawn.length * 30)

    if (drawn.length === 0) {
        return (
            <PerformancePanel title={m.performance_where_it_went_heading()}>
                <p className="text-xs text-muted-foreground">{m.delivery_empty()}</p>
            </PerformancePanel>
        )
    }

    return (
        <PerformancePanel
            title={m.performance_where_it_went_heading()}
            qualifier={
                reporting === 0
                    ? undefined
                    : m.performance_channels_label({
                          count: formatNumber(reporting, locale),
                          total: formatNumber(channels.length, locale),
                      })
            }
            className="h-full">
            <div ref={ref} className="min-w-0">
                <ChartFrame height={chartHeight} label={m.performance_where_it_went_heading()}>
                    <div dir="ltr" className="min-w-0">
                        <Suspense
                            fallback={
                                <div
                                    className="rounded-sm bg-surface-inset"
                                    style={{ height: chartHeight }}
                                />
                            }>
                            <ChannelBars
                                rows={rows}
                                labelCharacters={labelCharacters}
                                ariaLabel={m.performance_where_it_went_heading()}
                                onFocusChannel={setFocused}
                            />
                        </Suspense>
                    </div>
                </ChartFrame>
            </div>
            <ChartReadout>
                {active === undefined
                    ? ''
                    : `${active.channelName}: ${
                          active.interactions === null
                              ? active.reportsEngagement
                                  ? m.performance_not_collected()
                                  : m.performance_cannot_report()
                              : m.performance_interactions_in_view({
                                    count: formatNumber(active.interactions, locale),
                                })
                      }`}
            </ChartReadout>
            <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-0 text-start text-xs">
                    <thead>
                        <tr className="text-muted-foreground">
                            <th scope="col" className="pb-1 pe-2 text-start font-normal">
                                {m.delivery_destination()}
                            </th>
                            <th scope="col" className="pb-1 ps-2 text-end font-normal">
                                {m.delivery_published()}
                            </th>
                            <th
                                scope="col"
                                className="hidden pb-1 ps-2 text-end font-normal page-lg:table-cell">
                                {m.delivery_failed()}
                            </th>
                            <th
                                scope="col"
                                className="hidden pb-1 ps-2 text-end font-normal page-lg:table-cell">
                                {m.delivery_ambiguous()}
                            </th>
                            <th scope="col" className="pb-1 ps-2 text-end font-normal">
                                {m.performance_interactions()}
                            </th>
                            <th scope="col" className="pb-1 ps-2 text-end font-normal">
                                {m.performance_last_collected()}
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {drawn.map(channel => (
                            <tr key={channel.channelId} className="border-t border-border">
                                <th
                                    scope="row"
                                    className="max-w-32 py-1.5 pe-2 text-start font-normal break-words">
                                    {channel.channelName}
                                </th>
                                <td className="py-1.5 ps-2 text-end tabular-nums">
                                    {formatNumber(channel.published, locale)}
                                </td>
                                <td className="hidden py-1.5 ps-2 text-end tabular-nums page-lg:table-cell">
                                    {channel.failed === 0
                                        ? '—'
                                        : formatNumber(channel.failed, locale)}
                                </td>
                                <td className="hidden py-1.5 ps-2 text-end tabular-nums page-lg:table-cell">
                                    {channel.ambiguous === 0
                                        ? '—'
                                        : formatNumber(channel.ambiguous, locale)}
                                </td>
                                <td className="py-1.5 ps-2 text-end tabular-nums">
                                    {channel.interactions === null ? (
                                        <span className="text-muted-foreground">
                                            {channel.reportsEngagement
                                                ? m.performance_not_collected()
                                                : m.performance_cannot_report()}
                                        </span>
                                    ) : (
                                        formatNumber(channel.interactions, locale)
                                    )}
                                </td>
                                <td className="py-1.5 ps-2 text-end text-muted-foreground">
                                    {channel.lastCollectedAt === null
                                        ? '—'
                                        : formatDate(channel.lastCollectedAt, timeZone, locale)}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </PerformancePanel>
    )
}
