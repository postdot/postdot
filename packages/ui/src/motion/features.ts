// Only ever dynamically imported (see lazy.tsx), so the domMax feature bundle
// (animations, gestures, drag, layout/layoutId) splits into its own async
// chunk instead of pinning the whole library into every bundle that renders a
// motion component. domAnimation would not be enough for the Studio surfaces:
// drag and layout animations live in domMax only.
export { domMax as default } from 'motion/react'
