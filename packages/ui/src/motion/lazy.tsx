import { LazyMotion, type FeatureBundle } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'

import { motionFeaturesReady, prefetchMotionFeatures } from './prefetch'

// The documented LazyMotion async pattern: the features live in a wrapper
// module that is only dynamically imported, so domMax splits into its own
// chunk and loads after first paint. Components use `m` from the light
// 'motion/react-m' entry (re-exported from index.ts), never the full `motion`
// component, which would pin the whole library into the importing chunk.
// The loader derives from the one shared prefetch promise: LazyMotion's
// effect subscribes to it before any surface's useMotionFeaturesReady
// effect (child effects run first), so registration lands before the gate
// opens.
const loadFeatures = (): Promise<FeatureBundle> => motionFeaturesReady() as Promise<FeatureBundle>

/**
 * Whether the async domMax features have loaded. Surfaces gate their first
 * flight on this so a cold chunk never leaves a half-animated element behind.
 */
export function useMotionFeaturesReady(): boolean {
    const [ready, setReady] = useState(false)
    useEffect(() => {
        let live = true
        void motionFeaturesReady().then(() => {
            if (live) setReady(true)
        })
        return () => {
            live = false
        }
    }, [])
    return ready
}

/**
 * Provides the asynchronously loaded domMax features to every `m` component
 * below it. Wrap each Motion surface once, high enough that shared-element
 * handoffs stay inside one provider.
 */
export function MotionLazy({ children }: { readonly children: ReactNode }) {
    return <LazyMotion features={loadFeatures}>{children}</LazyMotion>
}

export { prefetchMotionFeatures }
