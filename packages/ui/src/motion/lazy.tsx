import { LazyMotion } from 'motion/react'
import type { ReactNode } from 'react'

// The documented LazyMotion async pattern: the features live in a wrapper
// module that is only dynamically imported, so domMax splits into its own
// chunk and loads after first paint. Components use `m` from the light
// 'motion/react-m' entry (re-exported from index.ts), never the full `motion`
// component, which would pin the whole library into the importing chunk.
const loadFeatures = () => import('./features').then(module => module.default)

/** Warms the async feature chunk so a surface's first gesture never waits on it. */
export function prefetchMotionFeatures(): void {
    void import('./features')
}

/**
 * Provides the asynchronously loaded domMax features to every `m` component
 * below it. Wrap each Motion surface once, high enough that shared-element
 * handoffs stay inside one provider.
 */
export function MotionLazy({ children }: { readonly children: ReactNode }) {
    return <LazyMotion features={loadFeatures}>{children}</LazyMotion>
}
