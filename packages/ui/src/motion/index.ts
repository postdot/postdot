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
