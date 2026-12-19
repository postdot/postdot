import { useMemo, useSyncExternalStore } from 'react'

/**
 * Spring configs for the Studio motion surfaces, tuned once here so reviews
 * can quote them exactly. Ratio = damping / (2 * sqrt(stiffness * mass)):
 *
 * - crisp 500/40/1 -> 0.89, near no overshoot, settles in 200-300ms. Drag
 *   releases, snap-backs, reflows. Crisp, not floaty.
 * - glide 400/34/1 -> 0.85, about 1% overshoot. Viewer paging travel.
 * - sheet 380/40/1 -> 1.03, above critical damping, no wobble. Side sheet travel.
 */
export const SPRINGS = {
    crisp: { type: 'spring', stiffness: 500, damping: 40, mass: 1 },
    glide: { type: 'spring', stiffness: 400, damping: 34, mass: 1 },
    sheet: { type: 'spring', stiffness: 380, damping: 40, mass: 1 },
} as const

export type SpringName = keyof typeof SPRINGS

const reducedMotionQuery = '(prefers-reduced-motion: reduce)'

function subscribeReducedMotion(onChange: () => void): () => void {
    if (typeof window === 'undefined') return () => {}
    const media = window.matchMedia(reducedMotionQuery)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
}

function reducedMotionSnapshot(): boolean {
    return typeof window !== 'undefined' && window.matchMedia(reducedMotionQuery).matches
}

function reducedMotionServerSnapshot(): boolean {
    return false
}

/**
 * Whether the visitor asked the operating system for reduced motion. Read
 * straight from the media query instead of through Motion's hook so this
 * module stays free of any 'motion/react' import: a surface that only needs
 * the spring configs or the reduced-motion preference must not pull the
 * runtime into its own bundle.
 */
export function useReducedMotionPref(): boolean {
    return useSyncExternalStore(
        subscribeReducedMotion,
        reducedMotionSnapshot,
        reducedMotionServerSnapshot
    )
}

/**
 * Reduced motion collapses every spring to an instant step; opacity fades
 * keep a short tween so state changes stay perceivable.
 */
export function useMotionPrefs() {
    const reduced = useReducedMotionPref()
    return useMemo(() => {
        const reduce = reduced ?? false
        const spring = (name: SpringName) =>
            reduce ? ({ duration: 0.01 } as const) : SPRINGS[name]
        const tween = (duration: number) => (reduce ? 0.01 : duration)
        return { reduce, spring, tween }
    }, [reduced])
}
