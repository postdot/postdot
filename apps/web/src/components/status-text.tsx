import { cn } from '@postdot/ui/lib/utils'
import { useEffect, useRef, useState, type ReactNode } from 'react'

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
    attention: 'bg-state-attention/8',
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
    // A tone change pulses once so the new state reads as a change, not as a
    // word that was always in this colour. The first mount never pulses.
    const previousToneRef = useRef(tone)
    const [pulseTone, setPulseTone] = useState<StatusTone | null>(null)
    useEffect(() => {
        if (previousToneRef.current === tone) return
        previousToneRef.current = tone
        setPulseTone(tone)
    }, [tone])

    return (
        <span
            key={pulseTone ?? 'idle'}
            onAnimationEnd={event => {
                if (event.target === event.currentTarget) setPulseTone(null)
            }}
            data-status-tone={tone}
            data-status-variant={variant === 'chip' ? 'chip' : undefined}
            className={cn(
                'inline-flex shrink-0 items-center text-xs font-medium whitespace-nowrap',
                toneClass[tone],
                variant === 'chip' && ['rounded-full px-2 py-0.5 leading-4', chipClass[tone]],
                pulseTone !== null && 'postdot-status-pulse',
                className
            )}>
            {children}
        </span>
    )
}
