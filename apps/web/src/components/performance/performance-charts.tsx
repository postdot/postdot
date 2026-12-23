/**
 * Every chart on the Performance surface, in one module that the route loads only when a
 * chart is about to paint. Studio already pays this way for the publication history chart;
 * the charts here are the largest dependency the page has, so they must never reach the
 * entry bundle.
 *
 * Paint comes from CSS custom properties, so a light/dark switch or a locale change repaints
 * without rebuilding a definition. Time axes keep one physical orientation in every locale:
 * a mirrored time axis inverts how a trend reads, and the RTL comparison that decided this is
 * recorded in the pull request.
 */
import { areaY, barX, barY, cell, defineChart, lineY, ruleY, stack, text } from '@tanstack/charts'
import { Chart } from '@tanstack/charts/react'
import { scaleBand } from '@tanstack/charts/scales/band'
import { scaleLinear } from '@tanstack/charts/scales/linear'
import { scalePoint } from '@tanstack/charts/scales/point'

import { formatMessageNumber } from '@/lib/message-number'

const published = 'var(--chart-delivery-published)'
/** The previous period in the neutral series token: never the current series' hue. */
const previousPeriod = 'var(--chart-series-6)'
const failed = 'var(--chart-delivery-failed)'
const unconfirmed = 'var(--chart-delivery-unconfirmed)'

/** Axis figures in the digits the rest of the page uses. */
const axisNumber = (value: unknown) => formatMessageNumber(Number(value))

const margin = { left: 38, right: 14, top: 12, bottom: 26 }

export interface TrendPoint {
    readonly date: string
    readonly published: number
    readonly previous: number | null
}

export function DeliveryTrend({
    points,
    labels,
    ariaLabel,
    ariaDescription,
    showPrevious,
    showXLabels = true,
    onFocusDay,
    reverse = false,
}: {
    readonly points: readonly TrendPoint[]
    readonly labels: ReadonlyMap<string, string>
    readonly ariaLabel: string
    readonly ariaDescription: string
    readonly showPrevious: boolean
    /** False when the strip directly beneath carries the shared day axis. */
    readonly showXLabels?: boolean
    readonly onFocusDay?: (date: string | null) => void
    /**
     * Draws the axis newest-first. Off by default in every locale: a mirrored time axis
     * inverts how a trend reads. It stays available so the RTL comparison can be reproduced.
     */
    readonly reverse?: boolean
}) {
    // The library derives a point scale from the data it is given, so mirroring the axis
    // means handing it the days in the other order rather than reversing the scale.
    const ordered = reverse ? [...points].reverse() : points
    const current = ordered.map(point => ({ date: point.date, value: point.published }))
    // A missing previous day breaks the line: filtering it out would join the days either
    // side into a segment nobody measured, and substituting zero would invent one.
    const previousSegments: { date: string; value: number }[][] = []
    let segment: { date: string; value: number }[] = []
    for (const point of ordered) {
        if (point.previous === null) {
            if (segment.length > 0) previousSegments.push(segment)
            segment = []
        } else {
            segment.push({ date: point.date, value: point.previous })
        }
    }
    if (segment.length > 0) previousSegments.push(segment)
    const domain = ordered.map(point => point.date)
    const definition = defineChart({
        marks: [
            areaY(current, {
                x: 'date',
                y: 'value',
                key: row => row.date,
                fill: published,
                fillOpacity: 0.1,
            }),
            ...(showPrevious
                ? previousSegments.map(part =>
                      lineY(part, {
                          x: 'date',
                          y: 'value',
                          key: row => row.date,
                          stroke: previousPeriod,
                          strokeWidth: 1.75,
                          strokeDasharray: '4 4',
                          // A lone measured day has no segment to stroke; its point is the mark.
                          points: part.length === 1,
                      })
                  )
                : []),
            lineY(current, {
                x: 'date',
                y: 'value',
                key: row => row.date,
                stroke: published,
                strokeWidth: 2,
            }),
        ],
        scales: {
            x: {
                scale: () => scalePoint<string>().domain(domain).padding(0.04),
                axis: showXLabels
                    ? {
                          ticks: {
                              count: 6,
                              format: value => labels.get(String(value)) ?? '',
                          },
                      }
                    : { ticks: { size: 0 }, tickLabels: false },
            },
            y: {
                scale: scaleLinear,
                nice: true,
                grid: true,
                axis: { ticks: { count: 4, format: axisNumber } },
            },
        },
        margin,
        theme: { grid: 'var(--border)', muted: 'var(--muted-foreground)' },
        keyboard: true,
    })
    return (
        <Chart
            definition={definition}
            height={172}
            ariaLabel={ariaLabel}
            ariaDescription={ariaDescription}
            initialWidth={640}
            onFocusChange={point => {
                const datum = point?.datum as { date?: string } | undefined
                onFocusDay?.(datum?.date ?? null)
            }}
        />
    )
}

export interface FailurePoint {
    readonly date: string
    readonly failed: number
    readonly ambiguous: number
}

export function FailureStrip({
    points,
    labels,
    ariaLabel,
    onFocusDay,
    reverse = false,
}: {
    readonly points: readonly FailurePoint[]
    readonly labels: ReadonlyMap<string, string>
    readonly ariaLabel: string
    readonly onFocusDay?: (date: string | null) => void
    readonly reverse?: boolean
}) {
    const rows = points.flatMap(point => [
        { date: point.date, series: 'failed', value: point.failed },
        { date: point.date, series: 'unconfirmed', value: point.ambiguous },
    ])
    const definition = defineChart({
        marks: [
            barY(rows, {
                x: 'date',
                y: 'value',
                z: 'series',
                key: row => `${row.date}:${row.series}`,
                fill: (row: { series: string }) => (row.series === 'failed' ? failed : unconfirmed),
                layout: stack({ order: ['failed', 'unconfirmed'] }),
                radius: 1,
            }),
            ruleY([0]),
        ],
        scales: {
            x: {
                scale: () => {
                    const scale = scaleBand<string>().padding(0.18)
                    return reverse ? scale.domain(points.map(point => point.date).reverse()) : scale
                },
                axis: {
                    ticks: {
                        count: 6,
                        format: value => labels.get(String(value)) ?? '',
                    },
                },
            },
            y: {
                scale: scaleLinear,
                nice: true,
                axis: { ticks: { count: 2, format: axisNumber } },
            },
        },
        margin: { ...margin, top: 4 },
        theme: { grid: 'var(--border)', muted: 'var(--muted-foreground)' },
        keyboard: true,
    })
    return (
        <Chart
            definition={definition}
            height={64}
            ariaLabel={ariaLabel}
            initialWidth={640}
            onFocusChange={point => {
                const datum = point?.datum as { date?: string } | undefined
                onFocusDay?.(datum?.date ?? null)
            }}
        />
    )
}

export interface ChannelWeekPoint {
    readonly week: string
    readonly channelId: string
    readonly value: number
}

export function EngagementByChannel({
    points,
    labels,
    domain,
    range,
    ariaLabel,
    ariaDescription,
    weeks,
    reverse = false,
}: {
    readonly points: readonly ChannelWeekPoint[]
    readonly labels: ReadonlyMap<string, string>
    readonly domain: readonly string[]
    readonly range: readonly string[]
    readonly ariaLabel: string
    readonly ariaDescription: string
    /** Every week slot, including weeks with no measured point, in axis order. */
    readonly weeks?: readonly string[]
    readonly reverse?: boolean
}) {
    const definition = defineChart({
        marks: [
            barY(points, {
                x: 'week',
                y: 'value',
                z: 'channelId',
                color: 'channelId',
                key: row => `${row.week}:${row.channelId}`,
                layout: stack({ order: [...domain] }),
                // A period holding one drawn week must not stretch it across the plot.
                maxThickness: 72,
                radius: 1,
            }),
            ruleY([0]),
        ],
        scales: {
            x: {
                scale: () => {
                    const scale = scaleBand<string>().padding(0.28)
                    const domainWeeks =
                        weeks === undefined
                            ? [...new Set(points.map(point => point.week))]
                            : [...weeks]
                    return scale.domain(reverse ? domainWeeks.reverse() : domainWeeks)
                },
                axis: {
                    ticks: { count: 6, format: value => labels.get(String(value)) ?? '' },
                },
            },
            y: {
                scale: scaleLinear,
                nice: true,
                grid: true,
                axis: { ticks: { count: 3, format: axisNumber } },
            },
        },
        color: { domain: [...domain], range: [...range] },
        margin,
        theme: { grid: 'var(--border)', muted: 'var(--muted-foreground)' },
        keyboard: true,
    })
    return (
        <Chart
            definition={definition}
            height={168}
            ariaLabel={ariaLabel}
            ariaDescription={ariaDescription}
            initialWidth={640}
        />
    )
}

export interface ChannelBarRow {
    readonly id: string
    /** The name as it fits the reserved label column. */
    readonly label: string
    readonly value: number
}

/**
 * Publications per channel: one series, therefore one colour, because length is the
 * encoding and the channel name is written beside each row. The name column is reserved up
 * front from the same character budget that shortened the labels, so a long handle is
 * shortened on purpose rather than clipped by the plot edge.
 */
export function ChannelBars({
    rows,
    labelCharacters,
    ariaLabel,
    onFocusChannel,
}: {
    readonly rows: readonly ChannelBarRow[]
    readonly labelCharacters: number
    readonly ariaLabel: string
    readonly onFocusChannel?: (id: string | null) => void
}) {
    const definition = defineChart({
        marks: [
            barX(rows, {
                x: 'value',
                y: 'label',
                key: row => row.id,
                fill: published,
                radius: 1,
            }),
            text(rows, {
                x: 'value',
                y: 'label',
                text: row => axisNumber(row.value),
                key: row => `${row.id}:value`,
                dx: 6,
                anchor: 'start',
                fill: 'var(--muted-foreground)',
                fontSize: 11,
            }),
        ],
        scales: {
            x: {
                scale: scaleLinear,
                nice: true,
                grid: true,
                axis: { ticks: { count: 3, format: axisNumber } },
            },
            y: {
                scale: () => scaleBand<string>().padding(0.32),
                axis: { ticks: { size: 0 } },
            },
        },
        margin: {
            left: Math.round(labelCharacters * 6.2) + 10,
            right: 30,
            top: 8,
            bottom: 20,
        },
        theme: { grid: 'var(--border)', muted: 'var(--muted-foreground)' },
        keyboard: true,
    })
    return (
        <Chart
            definition={definition}
            height={Math.max(120, rows.length * 30)}
            ariaLabel={ariaLabel}
            initialWidth={420}
            onFocusChange={point => {
                const datum = point?.datum as { id?: string } | undefined
                onFocusChannel?.(datum?.id ?? null)
            }}
        />
    )
}

export interface HeatCellDatum {
    readonly key: string
    readonly weekday: string
    readonly hour: string
    readonly bucket: string
}

const heatDomain = ['b1', 'b2', 'b3', 'b4', 'b5', 'none'] as const
const heatRange = [
    'var(--heat-1)',
    'var(--heat-2)',
    'var(--heat-3)',
    'var(--heat-4)',
    'var(--heat-5)',
    'var(--surface-inset)',
] as const

export function BestTimeHeatmap({
    cells,
    hours,
    weekdays,
    ariaLabel,
    ariaDescription,
    onFocusCell,
}: {
    readonly cells: readonly HeatCellDatum[]
    readonly hours: readonly string[]
    readonly weekdays: readonly string[]
    readonly ariaLabel: string
    readonly ariaDescription: string
    readonly onFocusCell?: (key: string | null) => void
}) {
    const definition = defineChart({
        marks: [
            cell(cells, {
                x: 'hour',
                y: 'weekday',
                key: row => row.key,
                color: 'bucket',
                inset: 1,
            }),
        ],
        scales: {
            x: {
                scale: () => scaleBand<string>().domain(hours).padding(0.06),
                axis: { ticks: { count: 8, format: value => String(value) } },
            },
            y: {
                scale: () => scaleBand<string>().domain(weekdays).padding(0.06),
                axis: { ticks: { size: 0 } },
            },
        },
        color: { domain: [...heatDomain], range: [...heatRange] },
        margin: { left: 44, right: 10, top: 8, bottom: 24 },
        keyboard: true,
    })
    return (
        <Chart
            definition={definition}
            height={210}
            ariaLabel={ariaLabel}
            ariaDescription={ariaDescription}
            initialWidth={640}
            onFocusChange={point => {
                const datum = point?.datum as { key?: string } | undefined
                onFocusCell?.(datum?.key ?? null)
            }}
        />
    )
}

export interface WeekBar {
    readonly key: string
    readonly value: number
}

export function CadenceBars({
    weeks,
    labels,
    ariaLabel,
}: {
    readonly weeks: readonly WeekBar[]
    readonly labels: ReadonlyMap<string, string>
    readonly ariaLabel: string
}) {
    const definition = defineChart({
        marks: [
            barY(weeks, {
                x: 'key',
                y: 'value',
                key: row => row.key,
                fill: published,
                // A period holding one drawn week must not stretch it across the plot.
                maxThickness: 64,
                radius: 1,
            }),
            ruleY([0]),
        ],
        scales: {
            x: {
                scale: () => scaleBand<string>().padding(0.3),
                axis: { ticks: { count: 6, format: value => labels.get(String(value)) ?? '' } },
            },
            y: {
                scale: scaleLinear,
                nice: true,
                grid: true,
                axis: { ticks: { count: 3, format: axisNumber } },
            },
        },
        margin,
        theme: { grid: 'var(--border)', muted: 'var(--muted-foreground)' },
        keyboard: true,
    })
    return <Chart definition={definition} height={92} ariaLabel={ariaLabel} initialWidth={640} />
}

export interface MedianPoint {
    readonly key: string
    readonly value: number | null
}

export function CadenceLine({
    weeks,
    labels,
    ariaLabel,
}: {
    readonly weeks: readonly MedianPoint[]
    readonly labels: ReadonlyMap<string, string>
    readonly ariaLabel: string
}) {
    // A week under the sample gate is a gap: it breaks the line into measured segments
    // instead of leaving the series, which would join the weeks either side into a
    // segment nobody measured, or reading as zero, which it is not.
    const segments: { key: string; value: number }[][] = []
    let segment: { key: string; value: number }[] = []
    for (const week of weeks) {
        if (week.value === null) {
            if (segment.length > 0) segments.push(segment)
            segment = []
        } else {
            segment.push({ key: week.key, value: week.value })
        }
    }
    if (segment.length > 0) segments.push(segment)
    const definition = defineChart({
        marks: segments.map(part =>
            lineY(part, {
                x: 'key',
                y: 'value',
                key: row => row.key,
                stroke: published,
                strokeWidth: 2,
                points: true,
            })
        ),
        scales: {
            x: {
                scale: () =>
                    scaleBand<string>()
                        .domain(weeks.map(week => week.key))
                        .padding(0.2),
                axis: { ticks: { count: 6, format: value => labels.get(String(value)) ?? '' } },
            },
            y: {
                scale: scaleLinear,
                nice: true,
                grid: true,
                axis: { ticks: { count: 3, format: axisNumber } },
            },
        },
        margin,
        theme: { grid: 'var(--border)', muted: 'var(--muted-foreground)' },
        keyboard: true,
    })
    return <Chart definition={definition} height={104} ariaLabel={ariaLabel} initialWidth={640} />
}

export interface ProjectWeekPoint {
    readonly week: string
    readonly projectId: string
    readonly value: number
}

/**
 * Publications per week, one line per project. Counts add, so a workspace may compare
 * projects on this axis; engagement is never aggregated the same way, because projects are
 * refreshed at different times.
 */
export interface ProjectTrendProps {
    readonly points: readonly ProjectWeekPoint[]
    readonly labels: ReadonlyMap<string, string>
    readonly domain: readonly string[]
    readonly range: readonly string[]
    readonly ariaLabel: string
    readonly ariaDescription: string
}

export function ProjectTrend({
    points,
    labels,
    domain,
    range,
    ariaLabel,
    ariaDescription,
}: ProjectTrendProps) {
    const definition = defineChart({
        marks: [
            lineY(points, {
                x: 'week',
                y: 'value',
                z: 'projectId',
                color: 'projectId',
                key: row => `${row.week}:${row.projectId}`,
                strokeWidth: 2,
            }),
        ],
        scales: {
            x: {
                scale: () => scaleBand<string>().padding(0.2),
                axis: { ticks: { count: 6, format: value => labels.get(String(value)) ?? '' } },
            },
            y: {
                scale: scaleLinear,
                nice: true,
                grid: true,
                axis: { ticks: { count: 4, format: axisNumber } },
            },
        },
        color: { domain: [...domain], range: [...range] },
        margin,
        theme: { grid: 'var(--border)', muted: 'var(--muted-foreground)' },
        keyboard: true,
    })
    return (
        <Chart
            definition={definition}
            height={180}
            ariaLabel={ariaLabel}
            ariaDescription={ariaDescription}
            initialWidth={720}
        />
    )
}
