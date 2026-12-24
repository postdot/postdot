import type { AssistantUsage } from '@postdot/core/assistant-conversation'
import {
    Popover,
    PopoverContent,
    PopoverTitle,
    PopoverTrigger,
} from '@postdot/ui/components/popover'
import { cn } from '@postdot/ui/lib/utils'

import { formatProjectDateTime, getBrowserTimeZone } from '@/lib/date-time'
import { createNumberFormatter } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const RING_RADIUS = 7.5
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

export interface ContextUsageMetrics {
    readonly ratio: number | null
    readonly percent: number | null
    readonly tone: 'normal' | 'attention' | 'critical'
}

export function computeContextUsageMetrics(usage: AssistantUsage): ContextUsageMetrics {
    const { contextTokens, contextWindow } = usage
    if (contextWindow === null || contextWindow <= 0 || contextTokens === null) {
        return { ratio: null, percent: null, tone: 'normal' }
    }
    const clamped = Math.max(0, Math.min(1, contextTokens / contextWindow))
    const percent = Math.round(clamped * 100)
    const tone = percent >= 90 ? 'critical' : percent >= 75 ? 'attention' : 'normal'
    return { ratio: clamped, percent, tone }
}

function toneStrokeClass(tone: ContextUsageMetrics['tone']): string {
    if (tone === 'critical') return 'text-destructive'
    if (tone === 'attention') return 'text-state-attention'
    return 'text-primary'
}

function toneFillClass(tone: ContextUsageMetrics['tone']): string {
    if (tone === 'critical') return 'bg-destructive'
    if (tone === 'attention') return 'bg-state-attention'
    return 'bg-primary'
}

/**
 * Compact circular context-usage ring in the Assistant composer toolbar.
 * Hovering or clicking opens a popover with input, output and total tokens,
 * context percentage, and last summarization time.
 */
export function AssistantContextWidget({ usage }: { readonly usage: AssistantUsage }) {
    const { locale } = useLanguage()
    const formatNumber = createNumberFormatter(locale)
    const metrics = computeContextUsageMetrics(usage)
    const { contextTokens, contextWindow, compactedAt } = usage

    const strokeOffset =
        metrics.ratio === null
            ? RING_CIRCUMFERENCE
            : RING_CIRCUMFERENCE * (1 - Math.max(metrics.ratio, metrics.ratio > 0 ? 0.03 : 0))

    const percentLabel =
        metrics.percent === null
            ? undefined
            : m.assistant_usage_context_percent({ percent: formatNumber.format(metrics.percent) })

    return (
        <Popover>
            <PopoverTrigger
                openOnHover
                delay={180}
                closeDelay={150}
                render={
                    <button
                        type="button"
                        data-assistant-context-widget="true"
                        aria-label={m.assistant_usage_title()}
                        aria-description={percentLabel}
                        className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-[background-color,color] outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:bg-surface-hover aria-expanded:text-foreground"
                    />
                }>
                <svg
                    aria-hidden="true"
                    viewBox="0 0 20 20"
                    className="size-[18px] -rotate-90 overflow-visible">
                    <circle
                        cx="10"
                        cy="10"
                        r={RING_RADIUS}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        className="opacity-20"
                    />
                    {metrics.ratio !== null ? (
                        <circle
                            cx="10"
                            cy="10"
                            r={RING_RADIUS}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeDasharray={RING_CIRCUMFERENCE}
                            strokeDashoffset={strokeOffset}
                            className={cn(
                                'transition-[stroke-dashoffset,color]',
                                toneStrokeClass(metrics.tone)
                            )}
                        />
                    ) : (
                        <circle cx="10" cy="10" r="2" fill="currentColor" className="opacity-55" />
                    )}
                </svg>
            </PopoverTrigger>
            <PopoverContent
                side="top"
                align="end"
                className="w-72 max-w-[calc(100vw-1.5rem)] rounded-lg p-3.5">
                <div className="flex items-baseline justify-between gap-2">
                    <PopoverTitle className="text-xs font-medium text-muted-foreground">
                        {metrics.percent !== null
                            ? m.assistant_usage_context()
                            : m.assistant_usage_title()}
                    </PopoverTitle>
                    {metrics.percent !== null ? (
                        <span
                            className={cn(
                                'text-sm font-semibold tabular-nums',
                                metrics.tone === 'normal'
                                    ? 'text-foreground'
                                    : toneStrokeClass(metrics.tone)
                            )}>
                            {`${formatNumber.format(metrics.percent)}%`}
                        </span>
                    ) : null}
                </div>

                {metrics.ratio !== null && contextTokens !== null && contextWindow !== null ? (
                    <div className="mt-2">
                        <div
                            role="progressbar"
                            aria-label={m.assistant_usage_context()}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={metrics.percent ?? 0}
                            aria-valuetext={m.assistant_usage_context_fill({
                                used: formatNumber.format(contextTokens),
                                limit: formatNumber.format(contextWindow),
                            })}
                            className="h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
                            <div
                                className={cn(
                                    'h-full rounded-full transition-[width]',
                                    toneFillClass(metrics.tone)
                                )}
                                style={{
                                    width: `${Math.max(metrics.ratio * 100, metrics.ratio > 0 ? 2 : 0)}%`,
                                }}
                            />
                        </div>
                        <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                            {m.assistant_usage_context_fill({
                                used: formatNumber.format(contextTokens),
                                limit: formatNumber.format(contextWindow),
                            })}
                        </p>
                    </div>
                ) : null}

                <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 rounded-[8px] bg-surface-inset/70 px-2.5 py-2 text-xs tabular-nums">
                    <dt className="text-muted-foreground">{m.assistant_usage_input()}</dt>
                    <dd className="text-foreground">{formatNumber.format(usage.input)}</dd>
                    <dt className="text-muted-foreground">{m.assistant_usage_output()}</dt>
                    <dd className="text-foreground">{formatNumber.format(usage.output)}</dd>
                    <dt className="font-medium text-foreground">{m.assistant_usage_total()}</dt>
                    <dd className="font-medium text-foreground">
                        {formatNumber.format(usage.total)}
                    </dd>
                </dl>

                {compactedAt === null ? null : (
                    <p className="mt-2.5 text-xs text-muted-foreground">
                        {m.assistant_usage_compacted({
                            time: formatProjectDateTime(compactedAt, getBrowserTimeZone(), locale),
                        })}
                    </p>
                )}
            </PopoverContent>
        </Popover>
    )
}
