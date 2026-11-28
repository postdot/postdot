import { tracedFetcher } from '@postdot/custom-http'

const tracedGlobalFetch = tracedFetcher((input, init) => fetch(input, init))

/** Preserve provider request deadlines while honoring the enclosing effect's cancellation. */
export function effectFetcher(
    signal?: AbortSignal,
    // Calls through the network-controlled requester are traced there; plain fetch here.
    fetcher: (
        input: string | URL | Request,
        init?: RequestInit
    ) => Promise<Response> = tracedGlobalFetch,
    assertActive?: () => Promise<void>
): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
    return async (input, init) => {
        await assertActive?.()
        signal?.throwIfAborted()
        const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
        return fetcher(input, {
            ...init,
            signal:
                signal && requestSignal
                    ? AbortSignal.any([signal, requestSignal])
                    : (signal ?? requestSignal),
        })
    }
}
