import { Database } from 'bun:sqlite'

import { validateUsagePulse } from '../../packages/core/src/usage-telemetry.ts'
import { createIngestStore, pruneEveryMs, type IngestStore } from './store.ts'

export const maxPulseBodyBytes = 16 * 1024

const weekPattern = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

/**
 * The reference ingest handler (SPEC-024). It never reads the request address
 * or forwarding headers, and logs only the week and the outcome, so the
 * source address cannot reach storage or logs through this service. The
 * deployment notes in README.md keep it out of reverse-proxy access logs too.
 */
export function createIngestHandler(store: IngestStore, now: () => number = Date.now) {
    return async (request: Request): Promise<Response> => {
        const url = new URL(request.url)

        if (url.pathname === '/healthz') {
            return request.method === 'GET'
                ? json({ ok: true })
                : json({ error: 'method_not_allowed' }, 405)
        }

        if (url.pathname === '/report') {
            if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405)
            const week = url.searchParams.get('week') ?? ''
            if (!weekPattern.test(week)) return json({ error: 'invalid_week' }, 400)
            return json(store.report(week))
        }

        if (url.pathname !== '/pulse') return json({ error: 'not_found' }, 404)
        if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

        const declared = Number(request.headers.get('content-length') ?? '0')
        if (declared > maxPulseBodyBytes) return json({ error: 'payload_too_large' }, 413)
        const text = await request.text()
        if (new TextEncoder().encode(text).byteLength > maxPulseBodyBytes) {
            return json({ error: 'payload_too_large' }, 413)
        }

        let parsed: unknown
        try {
            parsed = JSON.parse(text) as unknown
        } catch {
            return json({ error: 'invalid_json' }, 400)
        }

        let pulse
        try {
            pulse = validateUsagePulse(parsed)
        } catch {
            // Invalid bodies store nothing (SPEC-024).
            return json({ error: 'invalid_pulse' }, 400)
        }

        const { deduplicated } = store.record(pulse, now())
        console.info(`[usage-ingest] week=${pulse.week} deduplicated=${deduplicated}`)
        return json({ accepted: true, deduplicated })
    }
}

export function startIngestServer(options: {
    readonly store: IngestStore
    readonly port?: number
    readonly now?: () => number
}) {
    const server = Bun.serve({
        port: options.port ?? 8787,
        fetch: createIngestHandler(options.store, options.now),
    })
    const timer = setInterval(() => {
        try {
            options.store.prune(Date.now())
        } catch (error) {
            console.error('[usage-ingest] prune failed', error)
        }
    }, pruneEveryMs)
    timer.unref()
    return {
        server,
        stop() {
            clearInterval(timer)
            return server.stop(true)
        },
    }
}

if (import.meta.main) {
    const port = Number(Bun.env.PORT ?? '8787')
    const database = new Database(Bun.env.USAGE_INGEST_DB ?? 'usage-ingest.sqlite', {
        create: true,
    })
    const store = createIngestStore(database)
    store.prune(Date.now())
    const { server } = startIngestServer({ store, port })
    console.info(`[usage-ingest] listening on port ${server.port}`)
}
