// Kept free of any 'motion/react' import: a surface can warm the async
// feature chunk without pulling the Motion runtime into its own bundle.
let featuresPromise: Promise<unknown> | null = null

export function motionFeaturesReady(): Promise<unknown> {
    featuresPromise ??= import('./features')
    return featuresPromise
}

/** Warms the async feature chunk so a surface's first gesture never waits on it. */
export function prefetchMotionFeatures(): void {
    void motionFeaturesReady()
}
