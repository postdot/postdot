import { readFileSync } from 'node:fs'

/**
 * Loaded before the API of the browser tests. Bluesky has one public address, which no setting of
 * Postdot changes, so the tests move it to their own receiver here rather than in the product.
 * The address is written out: importing it would load the module before it can be changed.
 */
const address = 'https://public.api.bsky.app'
const port = Bun.env.POSTDOT_E2E_RECEIVER_PORT
if (Bun.env.NODE_ENV === 'test' && port !== undefined) {
    Bun.plugin({
        name: 'bluesky-on-the-receiver',
        setup(build) {
            build.onLoad({ filter: /packages\/bluesky\/src\/analytics\.ts$/ }, ({ path }) => ({
                loader: 'ts',
                contents: readFileSync(path, 'utf8').replaceAll(
                    address,
                    `http://127.0.0.1:${port}`
                ),
            }))
        },
    })
    // A test must never reach the real network: without the change, the server does not start.
    const { BLUESKY_PUBLIC_API_ORIGIN } = await import('../packages/bluesky/src/analytics')
    if (!BLUESKY_PUBLIC_API_ORIGIN.startsWith('http://127.0.0.1:'))
        throw new Error('The public address of Bluesky was not moved to the receiver')
}
