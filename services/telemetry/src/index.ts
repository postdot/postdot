import { isoWeekOf, validateUsagePulse } from '../../../packages/core/src/usage-telemetry.ts'
import { prunePulses, recordPulse, weeklyStats, type WeekStats } from './store.ts'

export interface Env {
    readonly DB: D1Database
    readonly PULSE_RATE_LIMIT?: RateLimit
}

/** Largest accepted pulse body: a valid pulse is a few hundred bytes. */
export const maxPulseBodyBytes = 4 * 1024

const weekPattern = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return Response.json(body, {
        status,
        headers: { 'cache-control': 'no-store', ...headers },
    })
}

function weekIndex(week: string): number {
    const match = /^(\d{4})-W(\d{2})$/.exec(week)
    if (match === null) return Number.NaN
    return Number(match[1]) * 54 + Number(match[2])
}

/**
 * A pulse belongs to the current week or the two before it (late retries),
 * plus one week of clock skew ahead. Older or further-future weeks are
 * rejected so a stale or forged flood cannot rewrite old totals.
 */
export function isPulseWeekInWindow(week: string, now: number): boolean {
    const diff = weekIndex(week) - weekIndex(isoWeekOf(new Date(now)))
    return diff >= -2 && diff <= 1
}

async function handlePulse(request: Request, env: Env): Promise<Response> {
    const contentType = (request.headers.get('content-type') ?? '')
        .split(';')[0]
        ?.trim()
        .toLowerCase()
    if (contentType !== 'application/json') {
        return json({ error: 'unsupported_media_type' }, 415)
    }
    const declared = Number(request.headers.get('content-length') ?? '0')
    if (declared > maxPulseBodyBytes) return json({ error: 'payload_too_large' }, 413)

    // Per-edge abuse brake from the rate limiting binding. The key is a
    // constant on purpose: keying by a client address would store or log
    // exactly what this receiver must never keep.
    if (env.PULSE_RATE_LIMIT !== undefined) {
        const outcome = await env.PULSE_RATE_LIMIT.limit({ key: 'pulse' })
        if (!outcome.success) {
            return json({ error: 'rate_limited' }, 429, { 'retry-after': '60' })
        }
    }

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
        // The same validator the sender runs, imported from @postdot/core
        // source so the receiver can never drift from the sender schema.
        // It rejects unknown fields, so no extra data can be stored.
        pulse = validateUsagePulse(parsed)
    } catch {
        return json({ error: 'invalid_pulse' }, 400)
    }
    if (!isPulseWeekInWindow(pulse.week, Date.now())) {
        return json({ error: 'stale_week' }, 400)
    }
    const deduplicated = await recordPulse(env.DB, pulse, Date.now())
    return json({ accepted: true, deduplicated })
}

function tallyText(record: Readonly<Record<string, number>> | undefined): string {
    if (record === undefined) return ''
    return Object.entries(record)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, count]) => `${key}: ${count}`)
        .join(', ')
}

function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
}

function statsHtml(stats: readonly WeekStats[]): string {
    const sections = stats
        .map(week =>
            [
                `<h2>${escapeHtml(week.week)}</h2>`,
                '<table>',
                '<thead><tr><th>Version family</th><th>OS</th><th>Database</th><th>Deployment</th><th>Installations</th><th>Email</th><th>SSO</th><th>Assistant</th><th>Labs enabled</th><th>Projects</th><th>Members</th><th>Publications</th><th>Platform kinds</th></tr></thead>',
                '<tbody>',
                ...week.groups.map(group =>
                    group.suppressed
                        ? `<tr><td>${escapeHtml(group.versionFamily)}</td><td>${escapeHtml(group.os)}</td><td>${escapeHtml(group.databaseKind)}</td><td>${escapeHtml(group.deploymentKind)}</td><td>suppressed</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>`
                        : `<tr><td>${escapeHtml(group.versionFamily)}</td><td>${escapeHtml(group.os)}</td><td>${escapeHtml(group.databaseKind)}</td><td>${escapeHtml(group.deploymentKind)}</td><td>${group.installations}</td><td>${group.features?.email ?? 0}</td><td>${group.features?.sso ?? 0}</td><td>${group.features?.assistant ?? 0}</td><td>${escapeHtml(tallyText(group.labsEnabled))}</td><td>${escapeHtml(tallyText(group.counts?.projects))}</td><td>${escapeHtml(tallyText(group.counts?.members))}</td><td>${escapeHtml(tallyText(group.counts?.publicationsPerWeek))}</td><td>${escapeHtml(tallyText(group.counts?.platformKinds))}</td></tr>`
                ),
                '</tbody>',
                '</table>',
            ].join('\n')
        )
        .join('\n')
    return [
        '<!doctype html>',
        '<html lang="en">',
        '<head><meta charset="utf-8"><title>Postdot telemetry stats</title>',
        '<style>body{font-family:system-ui,sans-serif;margin:2rem}table{border-collapse:collapse}th,td{border:1px solid #999;padding:.3rem .6rem;text-align:left}</style></head>',
        '<body>',
        '<h1>Postdot telemetry stats</h1>',
        '<p>Weekly installation counts by release family, system, database and deployment kind. Groups with fewer than 5 installations are suppressed.</p>',
        sections,
        '</body>',
        '</html>',
    ].join('\n')
}

async function handleStats(request: Request, env: Env, url: URL): Promise<Response> {
    // Presence check only, as defense in depth: Cloudflare Access in front
    // of /stats* authenticates the person and sets this header. Without an
    // Access policy the header proves nothing, so deployment must put the
    // policy in place first (see README.md). The value is never read,
    // stored or logged beyond this check.
    const assertion = request.headers.get('cf-access-jwt-assertion')
    if (assertion === null || assertion.trim() === '') {
        return json({ error: 'unauthorized' }, 401)
    }
    const week = url.searchParams.get('week') ?? undefined
    if (week !== undefined && !weekPattern.test(week)) {
        return json({ error: 'invalid_week' }, 400)
    }
    const stats = await weeklyStats(env.DB, week)
    const format = url.searchParams.get('format')
    const wantsHtml =
        format === 'html' ||
        (format === null && (request.headers.get('accept') ?? '').includes('text/html'))
    if (wantsHtml) {
        return new Response(statsHtml(stats), {
            headers: {
                'content-type': 'text/html; charset=utf-8',
                'cache-control': 'no-store',
            },
        })
    }
    return json({ weeks: stats })
}

/**
 * The telemetry receiver (SPEC-024). It never reads the client address, user
 * agent or forwarding headers into storage or logs, and stores only
 * validated bucketed fields, so nothing about the connection can persist.
 * Counts are unauthenticated and best-effort: anyone who can reach
 * POST /v1/pulse can submit a forged pulse, so totals are a rough signal.
 */
export async function handleFetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    try {
        if (url.pathname === '/healthz') {
            return request.method === 'GET'
                ? json({ ok: true })
                : json({ error: 'method_not_allowed' }, 405)
        }
        if (url.pathname === '/v1/pulse') {
            if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
            return await handlePulse(request, env)
        }
        if (url.pathname === '/stats') {
            if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405)
            return await handleStats(request, env, url)
        }
        return json({ error: 'not_found' }, 404)
    } catch {
        return json({ error: 'internal_error' }, 500)
    }
}

/** Daily cron: deletes raw pulses past the retention window. */
export async function handleScheduled(env: Env): Promise<void> {
    await prunePulses(env.DB, Date.now())
}

export default {
    fetch: handleFetch,
    scheduled: (_controller: ScheduledController, env: Env) => handleScheduled(env),
}
