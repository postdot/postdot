/** The arithmetic of the Performance page that Studio and the phone share. */

export interface KpiComparison {
    readonly current: number
    readonly previous: number
    readonly comparable: boolean
}

/** A relative change, or `null` when there is nothing honest to compare against. */
export function delta({ current, previous, comparable }: KpiComparison): number | null {
    if (!comparable) return null
    if (previous <= 0) return null
    return (current - previous) / previous
}

/**
 * The comparison stands only when the earlier window holds readings collected *inside* it.
 * A window of snapshots taken today about last month is a different measurement, not a
 * smaller one, so that case reads "no earlier data" instead of an invented percentage.
 */
export function engagementComparisonIsHonest(
    previous: { readonly lastCollectedAt: number | null },
    previousWindow: { readonly from: number; readonly to: number }
): boolean {
    if (previous.lastCollectedAt === null) return false
    return previous.lastCollectedAt <= previousWindow.to
}

export interface HeatCell {
    readonly weekday: number
    readonly hour: number
    readonly score: number | null
    readonly sample: number
    readonly bucket: string
}

export interface HeatGrid {
    readonly columns: readonly number[]
    readonly cells: readonly HeatCell[]
}

const heatBuckets = ['b1', 'b2', 'b3', 'b4', 'b5'] as const
export const heatBucketIds = [...heatBuckets, 'none'] as const

export function heatBucket(score: number | null): string {
    if (score === null) return 'none'
    if (score < 0.8) return 'b1'
    if (score < 1) return 'b2'
    if (score < 1.2) return 'b3'
    if (score < 1.5) return 'b4'
    return 'b5'
}

/**
 * The matrix as a grid. Unscored cells are kept so the surface reads "we do not know" in
 * place of a weekday and hour, never as an average.
 */
export function heatGrid(
    matrix: {
        readonly bucketHours: number
        readonly cells: readonly {
            readonly weekday: number
            readonly hour: number
            readonly score: number
            readonly sampleSize: number
        }[]
    } | null
): HeatGrid {
    if (matrix === null) return { columns: [], cells: [] }
    const columns: number[] = []
    for (let hour = 0; hour < 24; hour += matrix.bucketHours) columns.push(hour)
    const scored = new Map(
        matrix.cells.map(cell => [`${cell.weekday}:${cell.hour}`, cell] as const)
    )
    const cells: HeatCell[] = []
    for (let weekday = 0; weekday < 7; weekday += 1) {
        for (const hour of columns) {
            const cell = scored.get(`${weekday}:${hour}`)
            cells.push({
                weekday,
                hour,
                score: cell?.score ?? null,
                sample: cell?.sampleSize ?? 0,
                bucket: heatBucket(cell?.score ?? null),
            })
        }
    }
    return { columns, cells }
}
