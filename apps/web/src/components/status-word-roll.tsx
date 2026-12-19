import { cn } from '@postdot/ui/lib/utils'
import { AnimatePresence, m, MotionLazy, useMotionPrefs } from '@postdot/ui/motion'

import { statusWordRollMotion, type StatusTone } from './status-text'

// The tone and chip classes mirror StatusText so the rolling slot looks
// identical to the plain mark it replaces. They are repeated here rather than
// exported because this module loads lazy: the static mark must not depend on
// it.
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

/**
 * M3: the status word in its own slot, rolling when the state changes. The old
 * word slides up and out while the new word rises into the same slot from
 * below; the slot keeps the word's own width, and the row's state column
 * absorbs the change, so nothing else reflows. No scale. Reduced motion: an
 * instant swap, the colour ease alone.
 *
 * Loaded lazy by PublicationStatus (Suspense falls back to the plain
 * StatusText), so the Motion runtime and AnimatePresence stay out of every
 * static closure that renders a status mark; until the chunk arrives the word
 * simply swaps without the roll.
 */
export function StatusWordRoll({
    word,
    tone,
    variant = 'text',
    className,
}: {
    readonly word: string
    readonly tone: StatusTone
    readonly variant?: 'text' | 'chip'
    readonly className?: string
}) {
    const { reduce } = useMotionPrefs()
    const roll = statusWordRollMotion(reduce)
    return (
        <MotionLazy>
            <span
                data-status-tone={tone}
                data-status-variant={variant === 'chip' ? 'chip' : undefined}
                className={cn(
                    'relative inline-flex shrink-0 items-center overflow-hidden text-xs font-medium whitespace-nowrap',
                    toneClass[tone],
                    variant === 'chip' && ['rounded-full px-2 py-0.5 leading-4', chipClass[tone]],
                    className
                )}>
                <AnimatePresence initial={false} mode="popLayout">
                    <m.span
                        key={word}
                        initial={roll.initial}
                        animate={roll.animate}
                        exit={roll.exit}
                        transition={roll.transition}
                        style={{ display: 'inline-block', whiteSpace: 'nowrap' }}>
                        {word}
                    </m.span>
                </AnimatePresence>
            </span>
        </MotionLazy>
    )
}
