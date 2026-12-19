import { cn } from '@postdot/ui/lib/utils'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

/**
 * One surface on the Performance page: the heading, the one qualifier it needs, its actions,
 * and nothing else. No overline, no icon, no description paragraph (ADR-103 §2).
 */
export function PerformancePanel({
    actions,
    children,
    className,
    qualifier,
    title,
}: {
    readonly actions?: ReactNode
    readonly children: ReactNode
    readonly className?: string
    readonly qualifier?: ReactNode
    readonly title: string
}) {
    const headingId = useId()
    return (
        <section
            aria-labelledby={headingId}
            className={cn('min-w-0 rounded-sm border border-border bg-surface-raised', className)}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 pt-3.5">
                <h2 id={headingId} className="text-sm font-medium">
                    {title}
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                    {qualifier === undefined ? null : (
                        <p className="text-xs text-muted-foreground">{qualifier}</p>
                    )}
                    {actions}
                </div>
            </div>
            <div className="px-4 pt-3 pb-4">{children}</div>
        </section>
    )
}

/**
 * The exact numbers behind a chart, as a real table with row and column headers. A chart is
 * a reading aid; this is the record. It stays collapsed until asked, so the surface stays
 * quiet, but it is a visible, keyboard reachable control rather than hidden text.
 */
export function ChartTable({
    columns,
    label,
    rows,
    caption,
}: {
    readonly columns: readonly string[]
    readonly label: string
    readonly rows: readonly (readonly (string | number)[])[]
    readonly caption?: string
}) {
    const [open, setOpen] = useState(false)
    return (
        <div className="min-w-0">
            <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen(value => !value)}
                className="text-xs text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground">
                {label}
            </button>
            {open ? (
                <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-56 text-start text-xs">
                        {caption === undefined ? null : (
                            <caption className="pb-1 text-start text-xs text-muted-foreground">
                                {caption}
                            </caption>
                        )}
                        <thead>
                            <tr className="text-muted-foreground">
                                {columns.map((column, index) => (
                                    <th
                                        key={column}
                                        scope="col"
                                        className={cn(
                                            'pb-1 font-normal',
                                            index === 0 ? 'pe-2 text-start' : 'ps-2 text-end'
                                        )}>
                                        {column}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row, rowIndex) => (
                                <tr key={rowIndex} className="border-t border-border">
                                    {row.map((cell, cellIndex) => (
                                        <td
                                            key={cellIndex}
                                            className={cn(
                                                'py-1',
                                                cellIndex === 0
                                                    ? 'pe-2 text-start'
                                                    : 'ps-2 text-end tabular-nums'
                                            )}>
                                            {cell}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
        </div>
    )
}

/** The plot frame at its real height, so the panel does not jump when a chart arrives. */
export function ChartFrame({
    height,
    label,
    children,
}: {
    readonly height: number
    readonly label: string
    readonly children: ReactNode
}) {
    return (
        <div className="min-w-0" style={{ minHeight: height }} role="group" aria-label={label}>
            {children}
        </div>
    )
}

/** The shared readout under a plot: one line, announced politely, driven by focus or hover. */
export function ChartReadout({ children }: { readonly children: ReactNode }) {
    return (
        <p aria-live="polite" className="mt-1 min-h-5 text-xs text-muted-foreground tabular-nums">
            {children}
        </p>
    )
}

/** A legend mark: the colour and the word, so colour is never the only encoding. */
export function LegendMark({
    color,
    shape = 'line',
    dashed = false,
}: {
    readonly color: string
    readonly shape?: 'line' | 'square'
    /** Draws the dashed stroke the series itself uses, so the key matches the line. */
    readonly dashed?: boolean
}) {
    if (dashed) {
        return (
            <span
                aria-hidden="true"
                className="inline-block h-0 w-4 shrink-0 border-t-2 border-dashed"
                style={{ borderColor: color }}
            />
        )
    }
    return (
        <span
            aria-hidden="true"
            className={cn(
                'inline-block shrink-0',
                shape === 'line' ? 'h-0.5 w-4 rounded-full' : 'size-2 rounded-[1px]'
            )}
            style={{ background: color }}
        />
    )
}

/** Measures the plot's own width, so a label column can be reserved from the real space. */
export function useContainerWidth(initial = 640) {
    const ref = useRef<HTMLDivElement>(null)
    const [width, setWidth] = useState(initial)
    useEffect(() => {
        const element = ref.current
        if (element === null) return
        const observer = new ResizeObserver(entries => {
            const next = entries[0]?.contentRect.width
            if (next !== undefined && next > 0) setWidth(next)
        })
        observer.observe(element)
        return () => observer.disconnect()
    }, [])
    return { ref, width }
}
