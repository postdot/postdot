import { totalOfDay, viewPublicationDays, weekdayStyle, type PublicationDay } from '@postdot/core'
import { cn } from '@postdot/ui/lib/utils'
import { useId, useState } from 'react'

import { createDateTimeFormatter, formatNumber } from '@/lib/format'
import * as m from '@/paraglide/messages.js'
import type { Locale } from '@/paraglide/runtime.js'

const parts = [
    ['published', 'bg-state-published', () => m.delivery_published()],
    ['failed', 'bg-state-failed', () => m.delivery_failed()],
    ['ambiguous', 'bg-state-draft', () => m.delivery_ambiguous()],
] as const

/** The publications of a period, one column a day; a day says its own when it is pointed at. */
export function PublicationDaysChart({
    days: all,
    locale,
}: {
    readonly days: readonly PublicationDay[]
    readonly locale: Locale
}) {
    const id = useId()
    const [chosen, setChosen] = useState<number | null>(null)
    const view = viewPublicationDays(all)
    if (view === null) return null
    const { days, named, marks, busiest, most, active } = view
    const dayFormat = (options: Intl.DateTimeFormatOptions) => {
        const format = createDateTimeFormatter(locale, { ...options, timeZone: 'UTC' })
        return (date: string) => format.format(Date.parse(date))
    }
    const whole = dayFormat({ weekday: 'long', day: 'numeric', month: 'long' })
    const weekday = dayFormat({
        weekday: weekdayStyle(days, dayFormat({ weekday: 'short' })),
    })
    const dayOfMonth = dayFormat({ day: 'numeric' })
    const firstMark = dayFormat({ day: 'numeric', month: 'short' })
    const used = parts.filter(([part]) => days.some(day => day[part] > 0))
    const numbersOf = (day: PublicationDay) =>
        parts
            .filter(([part]) => day[part] > 0 || (part === 'published' && totalOfDay(day) === 0))
            .map(([part, , label]) => `${label()} ${formatNumber(day[part], locale)}`)
            .join(', ')
    const about = chosen === null ? undefined : days[chosen]
    const move = (to: number) => {
        const next = Math.min(days.length - 1, Math.max(0, to))
        setChosen(next)
        document.getElementById(`${id}-${next}`)?.focus()
    }
    return (
        <figure className="mt-1">
            <figcaption className="min-h-5 text-[13px] text-muted-foreground" aria-live="polite">
                {about !== undefined ? (
                    <>
                        <span className="me-2 font-medium text-foreground">
                            {whole(about.date)}
                        </span>
                        {numbersOf(about)}
                    </>
                ) : active === 1 ? (
                    m.chart_one_day_message({ day: whole(days[busiest]!.date) })
                ) : named ? (
                    m.chart_days_message({ count: active, day: whole(view.since) })
                ) : (
                    m.chart_most_message({
                        count: formatNumber(most, locale),
                        day: whole(days[busiest]!.date),
                    })
                )}
            </figcaption>
            <div
                role="group"
                aria-label={m.delivery_daily()}
                className={cn('mt-3 flex', named ? 'gap-2 page-sm:gap-4' : 'gap-0.5')}
                onPointerLeave={event => event.pointerType === 'mouse' && setChosen(null)}
                onBlur={event =>
                    event.currentTarget.contains(event.relatedTarget) || setChosen(null)
                }
                onKeyDown={event => {
                    const forward = getComputedStyle(event.currentTarget).direction === 'rtl'
                    const step = { ArrowLeft: forward ? 1 : -1, ArrowRight: forward ? -1 : 1 }[
                        event.key
                    ]
                    if (step === undefined) return
                    event.preventDefault()
                    move((chosen ?? busiest) + step)
                }}>
                {days.map((day, index) => {
                    const total = totalOfDay(day)
                    return (
                        <button
                            key={day.date}
                            id={`${id}-${index}`}
                            type="button"
                            tabIndex={index === (chosen ?? busiest) ? 0 : -1}
                            aria-label={`${whole(day.date)}, ${numbersOf(day)}`}
                            className="group/day flex min-w-0 flex-1 flex-col items-stretch rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onPointerEnter={event =>
                                event.pointerType === 'mouse' && setChosen(index)
                            }
                            onFocus={() => setChosen(index)}
                            onClick={() => setChosen(index)}>
                            <span
                                aria-hidden="true"
                                className={cn(
                                    'flex h-[5.5rem] flex-col justify-end transition-opacity duration-(--duration-fast) motion-reduce:transition-none',
                                    chosen !== null && chosen !== index && 'opacity-40'
                                )}>
                                {total > 0 && (named || index === busiest) ? (
                                    <span className="flex h-5 justify-center text-[13px] leading-5 whitespace-nowrap tabular-nums">
                                        {formatNumber(total, locale)}
                                    </span>
                                ) : null}
                                {total === 0 ? (
                                    <span
                                        className={cn(
                                            'h-0.5 bg-border',
                                            named && 'mx-auto w-full max-w-10'
                                        )}
                                    />
                                ) : (
                                    <span
                                        className={cn(
                                            'flex flex-col justify-end gap-px overflow-hidden rounded-t-[2px]',
                                            named && 'mx-auto w-full max-w-10'
                                        )}
                                        style={{ height: `${Math.max(4, (total / most) * 66)}px` }}>
                                        {[...parts]
                                            .reverse()
                                            .map(([part, color]) =>
                                                day[part] === 0 ? null : (
                                                    <span
                                                        key={part}
                                                        className={cn('min-h-0.5', color)}
                                                        style={{ flexGrow: day[part] }}
                                                    />
                                                )
                                            )}
                                    </span>
                                )}
                            </span>
                            {named ? (
                                <span
                                    aria-hidden="true"
                                    className="mt-1.5 text-center text-xs leading-4 text-muted-foreground">
                                    <span className="block">{weekday(day.date)}</span>
                                    {dayOfMonth(day.date)}
                                </span>
                            ) : null}
                        </button>
                    )
                })}
            </div>
            {named ? null : (
                <div
                    aria-hidden="true"
                    className="mt-1.5 flex justify-between text-xs text-muted-foreground">
                    {marks.map((mark, index) => (
                        <span key={mark}>
                            {index === 0
                                ? firstMark(days[mark]!.date)
                                : dayOfMonth(days[mark]!.date)}
                        </span>
                    ))}
                </div>
            )}
            {used.length < 2 ? null : (
                <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {used.map(([part, color, label]) => (
                        <li key={part} className="flex items-center gap-1.5">
                            <span
                                aria-hidden="true"
                                className={cn('size-2.5 rounded-[2px]', color)}
                            />
                            {label()}
                        </li>
                    ))}
                </ul>
            )}
        </figure>
    )
}
