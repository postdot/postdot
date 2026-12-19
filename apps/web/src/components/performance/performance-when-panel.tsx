import { lazy, Suspense, useState } from 'react'

import { ChoiceMenu } from '@/components/filter-controls'
import {
    ChartFrame,
    ChartReadout,
    PerformancePanel,
} from '@/components/performance/performance-panel'
import { formatNumber } from '@/lib/format'
import { heatGrid } from '@/lib/performance-dashboard'
import * as m from '@/paraglide/messages.js'

const BestTimeHeatmap = lazy(() =>
    import('./performance-charts').then(module => ({ default: module.BestTimeHeatmap }))
)

export interface BestTimeChannelOption {
    readonly channelId: string
    readonly name: string
    readonly measuredPublications: number
}

export interface BestTimeMatrix {
    readonly timeZone: string
    readonly status: 'ok' | 'insufficient'
    readonly bucketHours: number
    readonly sampleSize: number
    readonly cells: readonly {
        readonly weekday: number
        readonly hour: number
        readonly score: number
        readonly sampleSize: number
    }[]
    readonly bestSlots: readonly {
        readonly weekday: number
        readonly hour: number
        readonly score: number
        readonly sampleSize: number
    }[]
}

const minimumMeasuredPosts = 20

/** Monday first, in the reader's own language: the order an Arabic week also starts on. */
function weekdayNames(locale: string): string[] {
    const formatter = new Intl.DateTimeFormat(locale, { weekday: 'short' })
    // 2024-01-01 was a Monday; seven days from there name the week in order.
    return Array.from({ length: 7 }, (_, index) =>
        formatter.format(new Date(Date.UTC(2024, 0, 1 + index)))
    )
}

function slotTime(locale: string, hour: number): string {
    return new Intl.DateTimeFormat(locale, {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone: 'UTC',
    }).format(new Date(Date.UTC(2024, 0, 1, hour)))
}

/**
 * When it lands: one channel's weekday by band of the day, in the project time zone.
 *
 * The score is a ratio against the channel's own median, so it only exists where enough
 * posts were measured. Everything else stays visibly unscored rather than reading average,
 * and a channel below the sample gate shows the count and the way out instead of a grid.
 */
export function WhenPanel({
    channels,
    selectedChannelId,
    matrix,
    onSelectChannel,
    locale,
}: {
    readonly channels: readonly BestTimeChannelOption[]
    readonly selectedChannelId: string | null
    readonly matrix: BestTimeMatrix | null
    readonly onSelectChannel: (channelId: string) => void
    readonly locale: string
}) {
    const [focused, setFocused] = useState<string | null>(null)
    const weekdays = weekdayNames(locale)
    const grid = heatGrid(matrix)
    const bands = grid.columns.map(hour => slotTime(locale, hour))
    const cells = grid.cells.map(cell => ({
        key: `${cell.weekday}:${cell.hour}`,
        weekday: weekdays[cell.weekday] ?? '',
        hour: slotTime(locale, cell.hour),
        bucket: cell.bucket,
    }))
    const scored = matrix?.cells ?? []
    const activeKey = focused
    const activeCell =
        activeKey === null
            ? undefined
            : grid.cells.find(entry => `${entry.weekday}:${entry.hour}` === activeKey)

    if (channels.length === 0) {
        return (
            <PerformancePanel title={m.performance_when_it_lands_heading()}>
                <p className="text-xs text-muted-foreground">{m.performance_cannot_report()}</p>
            </PerformancePanel>
        )
    }

    return (
        <PerformancePanel
            title={m.performance_when_it_lands_heading()}
            actions={
                <ChoiceMenu
                    heading={m.delivery_destination()}
                    icon={null}
                    value={selectedChannelId ?? channels[0]!.channelId}
                    options={channels.map(channel => ({
                        value: channel.channelId,
                        label: channel.name,
                    }))}
                    onChange={onSelectChannel}
                />
            }
            className="h-full">
            {matrix === null || matrix.status === 'insufficient' ? (
                <div className="flex flex-col gap-1 py-6">
                    <p className="text-sm">
                        {m.performance_best_time_empty({
                            count: formatNumber(matrix?.sampleSize ?? 0, locale),
                            minimum: formatNumber(minimumMeasuredPosts, locale),
                        })}
                    </p>
                    <p className="text-xs text-muted-foreground">
                        {m.performance_collection_note()}
                    </p>
                </div>
            ) : (
                <>
                    <ChartFrame height={210} label={m.performance_when_it_lands_heading()}>
                        <div dir="ltr" className="min-w-0">
                            <Suspense
                                fallback={
                                    <div
                                        className="rounded-sm bg-surface-inset"
                                        style={{ height: 210 }}
                                    />
                                }>
                                <BestTimeHeatmap
                                    cells={cells}
                                    hours={bands}
                                    weekdays={weekdays}
                                    ariaLabel={m.performance_when_it_lands_heading()}
                                    ariaDescription={m.performance_best_time_scope()}
                                    onFocusCell={setFocused}
                                />
                            </Suspense>
                        </div>
                    </ChartFrame>
                    <ChartReadout>
                        {activeCell === undefined
                            ? m.performance_best_time_note({
                                  count: formatNumber(matrix.sampleSize, locale),
                                  hours: formatNumber(matrix.bucketHours, locale),
                              })
                            : activeCell.score === null
                              ? m.performance_unscored_label({
                                    weekday: weekdays[activeCell.weekday] ?? '',
                                    time: slotTime(locale, activeCell.hour),
                                })
                              : m.performance_heat_note({
                                    weekday: weekdays[activeCell.weekday] ?? '',
                                    time: slotTime(locale, activeCell.hour),
                                    score: formatNumber(activeCell.score, locale, {
                                        maximumFractionDigits: 1,
                                    }),
                                    count: formatNumber(activeCell.sample, locale),
                                })}
                    </ChartReadout>
                    <ol className="mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground">
                        {scored.slice(0, 3).map(cell => (
                            <li key={`${cell.weekday}:${cell.hour}`} className="tabular-nums">
                                {m.performance_heat_note({
                                    weekday: weekdays[cell.weekday] ?? '',
                                    time: slotTime(locale, cell.hour),
                                    score: formatNumber(cell.score, locale, {
                                        maximumFractionDigits: 1,
                                    }),
                                    count: formatNumber(cell.sampleSize, locale),
                                })}
                            </li>
                        ))}
                    </ol>
                    <p className="mt-1 text-xs text-muted-foreground">
                        {m.performance_best_time_scope()}
                    </p>
                </>
            )}
        </PerformancePanel>
    )
}
