export {
    AnimatePresence,
    MotionConfig,
    animate,
    useDragControls,
    useMotionValue,
    useMotionValueEvent,
    usePresence,
    useReducedMotion,
    useTransform,
} from 'motion/react'
export type { MotionValue, PanInfo, Transition } from 'motion/react'
import * as m from 'motion/react-m'

// The light `m` entry: components render as plain elements until the async
// domMax features arrive, and never pin the full library into this chunk.
export { m }
export { MotionLazy, prefetchMotionFeatures, useMotionFeaturesReady } from './lazy'
export { SPRINGS, useMotionPrefs, type SpringName } from './springs'

/**
 * The surface props of an element while its exit animation plays. The moment
 * an AnimatePresence exit starts, the leaving element takes these props (via
 * usePresence): aria-hidden for role queries and inert for focus and
 * pointers, so the control settling into the leaving element's place is
 * clickable as soon as it is visible instead of blocked by the exiting
 * ghost, and a remove followed quickly by a re-add never shows two elements
 * to a locator. Present elements get nothing and keep their natural surface.
 * The M6 channel chip set this rule; every animated exit follows it.
 */
export function exitSurfaceProps(isPresent: boolean): {
    'aria-hidden'?: true
    inert?: boolean
} {
    return isPresent ? {} : { 'aria-hidden': true, inert: true }
}
