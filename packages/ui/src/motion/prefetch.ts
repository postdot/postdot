// Kept free of any 'motion/react' import: a surface can warm the async
// feature chunk without pulling the Motion runtime into its own bundle.
// One shared promise chain for every consumer: LazyMotion registration and
// the useMotionFeaturesReady gate subscribe to this same promise, so in
// effect order (LazyMotion first, as the child) the features register
// before the gate opens — never a tick apart on separate import chains.
let featuresPromise: Promise<unknown> | null = null

export function motionFeaturesReady(): Promise<unknown> {
    featuresPromise ??= import('./features').then(module => module.default)
    return featuresPromise
}

/** Warms the async feature chunk so a surface's first gesture never waits on it. */
export function prefetchMotionFeatures(): void {
    void motionFeaturesReady()
}
