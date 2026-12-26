import { cn } from '@postdot/ui/lib/utils'
import {
    AnimatePresence,
    exitSurfaceProps,
    m,
    MotionLazy,
    useIsPresent,
    useMotionFeaturesReady,
    useMotionPrefs,
} from '@postdot/ui/motion'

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
    attention: 'rounded-[4px] bg-highlight font-semibold text-highlight-foreground',
    critical: 'bg-state-failed/8',
    neutral: 'bg-surface-control',
    progress: 'bg-state-queued/8',
}

/**
 * One word in the roll slot. While its exit plays the word leaves every
 * query and interaction surface (the M6 chip rule), so a role query or a
 * pointer never meets the word that is sliding out. Presence is read with
 * useIsPresent: the subscribing usePresence would hold the exiting word
 * mounted after its slide-out finished.
 */
function RollWord({
    word,
    roll,
}: {
    readonly word: string
    readonly roll: ReturnType<typeof statusWordRollMotion>
}) {
    const isPresent = useIsPresent()
    return (
        <m.span
            {...exitSurfaceProps(isPresent)}
            initial={roll.initial}
            animate={roll.animate}
            exit={roll.exit}
            transition={roll.transition}
            style={{ display: 'inline-block', whiteSpace: 'nowrap' }}>
            {word}
        </m.span>
    )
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
 * simply swaps without the roll. No AnimatePresence is mounted until the async
 * domMax features signal ready (useMotionFeaturesReady, as in queue-agenda,
 * publication-target-list and media-viewer): a word mounted inside
 * AnimatePresence before the features register has no presence child to hold
 * its exit, so the swap would evict it in the same commit and strand the roll.
 * The cold path renders the same inline-block word in the same slot, so the
 * gate opening changes nothing on screen (AnimatePresence starts with
 * initial={false}).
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
    const featuresReady = useMotionFeaturesReady()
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
                {featuresReady ? (
                    <AnimatePresence initial={false} mode="popLayout">
                        <RollWord key={word} word={word} roll={roll} />
                    </AnimatePresence>
                ) : (
                    <span style={{ display: 'inline-block', whiteSpace: 'nowrap' }}>{word}</span>
                )}
            </span>
        </MotionLazy>
    )
}
