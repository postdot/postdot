export {
    AnimatePresence,
    MotionConfig,
    animate,
    useDragControls,
    useIsPresent,
    useMotionValue,
    useMotionValueEvent,
    useReducedMotion,
    useTransform,
} from 'motion/react'
export type { MotionValue, PanInfo, Transition } from 'motion/react'
import * as m from 'motion/react-m'

// The light `m` entry: components render as plain elements until the async
// domMax features arrive, and never pin the full library into this chunk.
export { m }
export { MotionLazy, prefetchMotionFeatures, useMotionFeaturesReady } from './lazy'
export { useExitWatchdog } from './exit-watchdog'
export { SPRINGS, useMotionPrefs, type SpringName } from './springs'

/**
 * The surface props of an element while its exit animation plays. The moment
 * an AnimatePresence exit starts, the leaving element takes these props (via
 * useIsPresent): aria-hidden for role queries and inert for focus and
 * pointers, so the control settling into the leaving element's place is
 * clickable as soon as it is visible instead of blocked by the exiting
 * ghost, and a remove followed quickly by a re-add never shows two elements
 * to a locator. Present elements get nothing and keep their natural surface.
 * The M6 channel chip set this rule; every animated exit follows it.
 *
 * Read presence with useIsPresent, never the subscribing usePresence: the
 * subscribing hook registers with AnimatePresence and holds the exiting tree
 * mounted until its safeToRemove runs, so a read-only consumer that never
 * calls safeToRemove pins the leaving element in the DOM after its exit
 * animation has finished.
 */
export function exitSurfaceProps(isPresent: boolean): {
    'aria-hidden'?: true
    inert?: boolean
} {
    return isPresent ? {} : { 'aria-hidden': true, inert: true }
}
