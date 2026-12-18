import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

/**
 * A dynamic import that failed. `React.lazy` keeps the rejection for the lifetime of the
 * module, so remounting the same lazy component can never succeed: only a fresh document
 * load can resolve the chunk URL again. The wrapper also keeps the classification exact:
 * matching browser error strings misses a stale chunk served as an HTML page and catches
 * ordinary application errors that happen to read alike.
 */
export class LazyChunkLoadError extends Error {
    constructor(cause: unknown) {
        super('A Studio pane could not be loaded.', { cause })
        this.name = 'LazyChunkLoadError'
    }
}

/** `React.lazy` for a Studio pane, tagging every failed import as a stale chunk. */
export function lazyPane<Props extends object>(
    loader: () => Promise<ComponentType<Props>>
): LazyExoticComponent<ComponentType<Props>> {
    return lazy(async () => {
        try {
            return { default: await loader() }
        } catch (error) {
            throw new LazyChunkLoadError(error)
        }
    })
}
