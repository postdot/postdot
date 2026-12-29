import { spyOn } from 'bun:test'

// Observe the CLI's outgoing requests. A loopback listener can also receive other clients' probes.
export function mockCliApi(api: { fetch(request: Request): Response | Promise<Response> }) {
    const origin = 'https://postdot.example'
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (input: string | URL | Request, init?: RequestInit) => {
                const request =
                    input instanceof Request
                        ? new Request(input, init)
                        : new Request(String(input), init)
                if (new URL(request.url).origin !== origin) throw new Error('Unexpected API origin')
                return api.fetch(request)
            },
            { preconnect: fetch.preconnect }
        )
    )
    return {
        origin,
        [Symbol.dispose]() {
            fetcher.mockRestore()
        },
    }
}
