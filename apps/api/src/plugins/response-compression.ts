import { Elysia } from 'elysia'

/** Below this a compressed answer saves nothing: it still travels in one packet. */
const minimumBytes = 1_400

/**
 * Compresses JSON answers for a client that accepts it. A list of posts or a month of analytics
 * shrinks eight to fifty times, and a self-hosted installation often has no proxy to do it.
 * Files, event streams and mounted handlers answer with their own `Response` and pass untouched.
 */
export function createResponseCompression() {
    return new Elysia({ name: 'postdot-response-compression' }).mapResponse(
        'global',
        ({ request, responseValue, set }) => {
            if (!isJsonValue(responseValue)) return
            if (
                !/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/i.test(
                    request.headers.get('accept-encoding') ?? ''
                )
            )
                return
            const body = JSON.stringify(responseValue)
            if (body.length < minimumBytes) return
            set.headers['content-type'] = 'application/json'
            set.headers['content-encoding'] = 'gzip'
            const vary = set.headers.vary
            set.headers.vary = vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding'
            return new Response(Bun.gzipSync(body, { level: 4 }))
        }
    )
}

function isJsonValue(value: unknown): value is object {
    if (typeof value !== 'object' || value === null) return false
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === Array.prototype || prototype === null
}
