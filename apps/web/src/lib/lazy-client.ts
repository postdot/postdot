/**
 * Build a browser-dependent value on first use.
 *
 * Modules shared by Studio and the bun suite must not read `window` while they are
 * imported: the suite runs without a DOM, so such a read fails for whichever test file
 * loads the module first and passes only when another file installed a fake before it
 * (issue #239). Clients that exist for the whole session still read the page origin
 * once, inside this factory, when something first uses them.
 */
export function lazyClient<T extends object>(create: () => T): T {
    let client: T | undefined
    const resolve = () => (client ??= create())
    return new Proxy({} as T, {
        get: (_target, property) => Reflect.get(resolve(), property),
        set: (_target, property, value) => Reflect.set(resolve(), property, value),
        has: (_target, property) => Reflect.has(resolve(), property),
    })
}
