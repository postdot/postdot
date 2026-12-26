import { isBrowserReturn } from '../lib/browser-sign-in'

/** The page that opened the browser reads its answer. The router would leave that page for it. */
export function redirectSystemPath({
    path,
    initial,
}: {
    readonly path: string
    readonly initial: boolean
}): string | null {
    if (!isBrowserReturn(path)) return path
    // The phone closed the app meanwhile, and the secret went with it: signing in starts again.
    return initial ? '/' : null
}
