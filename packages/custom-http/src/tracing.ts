import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'

const tracer = trace.getTracer('postdot-http-client')

/**
 * Runs an outgoing HTTP call inside an OpenTelemetry client span. Without a registered
 * tracer provider (export off) the API's no-op tracer makes this a near-free call.
 *
 * Safe by default: only the method and host (`server.address`) are recorded — never the
 * path (which may carry a webhook secret, bot token, or custom HTTP path secret), query
 * string, headers, body, or credentials. No `traceparent` header is sent, so platforms
 * and webhook receivers never see Postdot's trace identifiers.
 */
export function withHttpClientSpan<T extends { readonly status: number }>(
    method: string,
    url: URL,
    run: () => Promise<T>,
    options?: { readonly safePath?: string }
): Promise<T> {
    return tracer.startActiveSpan(
        `${method} ${url.hostname}`,
        {
            kind: SpanKind.CLIENT,
            attributes: {
                'http.request.method': method,
                'server.address': url.hostname,
                ...(options?.safePath === undefined ? {} : { 'url.path': options.safePath }),
            },
        },
        async span => {
            try {
                const response = await run()
                span.setAttribute('http.response.status_code', response.status)
                if (response.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR })
                return response
            } catch (error) {
                // Transport errors can echo credential-bearing URLs.
                span.recordException({ name: 'OutboundRequestError' })
                span.setStatus({ code: SpanStatusCode.ERROR })
                throw error
            } finally {
                span.end()
            }
        }
    )
}

type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/** Wraps a fetch-compatible function so each call gets a client span. */
export function tracedFetcher(fetcher: Fetcher): Fetcher {
    return (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input.toString())
        const method = (
            init?.method ?? (input instanceof Request ? input.method : 'GET')
        ).toUpperCase()
        return withHttpClientSpan(method, url, () => fetcher(input, init))
    }
}
