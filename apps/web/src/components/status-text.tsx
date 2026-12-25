import { cn } from '@postdot/ui/lib/utils'
import { SPRINGS } from '@postdot/ui/motion/springs'
import type { ReactNode } from 'react'

export type StatusTone = 'positive' | 'attention' | 'critical' | 'neutral' | 'progress'

const toneClass: Record<StatusTone, string> = {
    positive: 'text-state-published',
    attention: 'text-state-attention',
    critical: 'text-state-failed',
    neutral: 'text-muted-foreground',
    progress: 'text-state-queued',
}

const chipClass: Record<StatusTone, string> = {
    positive: 'bg-state-published/8',
    attention: 'rounded-[4px] bg-highlight font-semibold text-highlight-foreground',
    critical: 'bg-state-failed/8',
    neutral: 'bg-surface-control',
    progress: 'bg-state-queued/8',
}

const dotClass: Record<StatusTone, string> = {
    positive: 'bg-state-published',
    attention: 'bg-state-attention',
    critical: 'bg-state-failed',
    neutral: 'bg-state-draft',
    progress: 'bg-state-queued',
}

/** The fill of a state marker drawn on a channel mark, where a word does not fit. */
export function statusDotClass(tone: StatusTone) {
    return dotClass[tone]
}

/**
 * The one status mark of Studio (ADR-103 §2): a short word in its state colour.
 * `chip` sets the same word on a faint tint of that colour, for a state that sits
 * beside other metadata on one line (a channel with its time). Lists, panels and
 * previews use it instead of composing their own badge.
 */
export function StatusText({
    children,
    className,
    tone,
    variant = 'text',
}: {
    readonly children: ReactNode
    readonly className?: string
    readonly tone: StatusTone
    readonly variant?: 'text' | 'chip'
}) {
    // The node stays mounted across tone changes so the shared
    // [data-status-tone] colour transition in globals.css can ease the word
    // into its new tone instead of snapping.
    return (
        <span
            data-status-tone={tone}
            data-status-variant={variant === 'chip' ? 'chip' : undefined}
            className={cn(
                'inline-flex shrink-0 items-center text-xs font-medium whitespace-nowrap',
                toneClass[tone],
                variant === 'chip' && ['rounded-full px-2 py-0.5 leading-4', chipClass[tone]],
                className
            )}>
            {children}
        </span>
    )
}

/**
 * The M3 word roll, as data so a test can pin the contract: the old word
 * leaves upward, the new word rises into the slot from below, spring crisp on
 * the travel with a short fade on the opacity, and no scale anywhere. Reduced
 * motion collapses every duration to an instant step and drops the travel.
 */
export function statusWordRollMotion(reduce: boolean) {
    return {
        initial: reduce ? false : { y: '100%', opacity: 0 },
        animate: { y: 0, opacity: 1 },
        exit: {
            y: reduce ? 0 : '-100%',
            opacity: 0,
            transition: { duration: reduce ? 0.01 : 0.15, ease: 'easeIn' as const },
        },
        transition: reduce ? { duration: 0.01 } : { ...SPRINGS.crisp, opacity: { duration: 0.18 } },
    }
}
