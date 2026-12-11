import { isoWeekOf, validateUsagePulse } from '@postdot/core'

import { recordPulse, runRetention, weeklyStats, type WeekStats } from './store.ts'

export interface Env {
    readonly DB: D1Database
    readonly PULSE_RATE_LIMIT?: RateLimit
    /** Cloudflare Access team subdomain: certs and issuer are derived from it. */
    readonly CF_ACCESS_TEAM_DOMAIN?: string
    /** Expected Access application audience tag. */
    readonly CF_ACCESS_AUD?: string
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

function isLeapYear(year: number): boolean {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/** ISO years have 53 weeks when January 1 is a Thursday, or a Wednesday in a leap year. */
export function weeksInIsoYear(year: number): number {
    const januaryFirstWeekday = new Date(Date.UTC(year, 0, 1)).getUTCDay()
    const wednesday = 3
    const thursday = 4
    return januaryFirstWeekday === thursday ||
        (januaryFirstWeekday === wednesday && isLeapYear(year))
        ? 53
        : 52
}

/** Epoch day of the Monday of the given ISO week, or NaN when the week does not exist. */
export function weekMondayDay(week: string): number {
    const match = /^(\d{4})-W(\d{2})$/.exec(week)
    if (match === null) return Number.NaN
    const year = Number(match[1])
    const weekNumber = Number(match[2])
    if (weekNumber < 1 || weekNumber > weeksInIsoYear(year)) return Number.NaN
    const januaryFourth = Math.floor(Date.UTC(year, 0, 4) / 86_400_000)
    const weekday = (new Date(januaryFourth * 86_400_000).getUTCDay() + 6) % 7
    const firstMonday = januaryFourth - weekday
    return firstMonday + (weekNumber - 1) * 7
}

/**
 * A pulse belongs to the current week or the two before it (late retries),
 * plus one week of clock skew ahead. Older or further-future weeks are
 * rejected so a stale or forged flood cannot rewrite old totals. Week
 * distance is measured between Mondays, so 53-week years and year
 * boundaries come out right.
 */
export function isPulseWeekInWindow(week: string, now: number): boolean {
    const diffWeeks = (weekMondayDay(week) - weekMondayDay(isoWeekOf(new Date(now)))) / 7
    return diffWeeks >= -2 && diffWeeks <= 1
}

/**
 * Reads the request body as a stream and stops as soon as the cap is
 * crossed, instead of buffering an unbounded body first. Returns null
 * when the body is too large.
 */
async function readBodyLimited(request: Request): Promise<string | null> {
    const body = request.body
    if (body === null) {
        const text = await request.text()
        return new TextEncoder().encode(text).byteLength <= maxPulseBodyBytes ? text : null
    }
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > maxPulseBodyBytes) {
            await reader.cancel()
            return null
        }
        chunks.push(value)
    }
    const joined = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        joined.set(chunk, offset)
        offset += chunk.byteLength
    }
    return new TextDecoder().decode(joined)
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

    const text = await readBodyLimited(request)
    if (text === null) {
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
        // The same validator the sender runs, from the @postdot/core package
        // entry, so the receiver can never drift from the sender schema.
        // It rejects unknown fields, so no extra data can be stored.
        pulse = validateUsagePulse(parsed)
    } catch {
        return json({ error: 'invalid_pulse' }, 400)
    }
    if (Number.isNaN(weekMondayDay(pulse.week))) {
        return json({ error: 'invalid_pulse' }, 400)
    }
    if (!isPulseWeekInWindow(pulse.week, Date.now())) {
        return json({ error: 'stale_week' }, 400)
    }
    let deduplicated: boolean
    try {
        deduplicated = await recordPulse(env.DB, pulse, Date.now())
    } catch {
        return json({ error: 'storage_failed' }, 500)
    }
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

interface AccessJwk {
    readonly kty?: string
    readonly n?: string
    readonly e?: string
    readonly kid?: string
}

interface JwksCache {
    readonly fetchedAt: number
    readonly keys: ReadonlyMap<string, AccessJwk>
}

const jwksCache = new Map<string, JwksCache>()
const jwksCacheMs = 60 * 60 * 1000

function base64UrlDecode(segment: string): Uint8Array {
    const padded = segment
        .replaceAll('-', '+')
        .replaceAll('_', '/')
        .padEnd(Math.ceil(segment.length / 4) * 4, '=')
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
}

async function loadJwks(certsUrl: string, force: boolean): Promise<ReadonlyMap<string, AccessJwk>> {
    const cached = jwksCache.get(certsUrl)
    if (!force && cached !== undefined && Date.now() - cached.fetchedAt < jwksCacheMs) {
        return cached.keys
    }
    const response = await fetch(certsUrl)
    if (!response.ok) throw new Error('access certs unavailable')
    const body = (await response.json()) as { keys?: AccessJwk[] }
    const keys = new Map<string, AccessJwk>()
    for (const key of body.keys ?? []) {
        if (typeof key.kid === 'string') keys.set(key.kid, key)
    }
    jwksCache.set(certsUrl, { fetchedAt: Date.now(), keys })
    return keys
}

/**
 * Verifies a Cf-Access-Jwt-Assertion RS256 token against the team JWKS:
 * signature, issuer, audience and expiry. The assertion value itself is
 * never stored or logged.
 */
export async function verifyAccessAssertion(
    token: string,
    teamDomain: string,
    expectedAud: string,
    nowSeconds: number
): Promise<boolean> {
    try {
        const parts = token.split('.')
        if (parts.length !== 3) return false
        const [headerSegment, payloadSegment, signatureSegment] = parts as [string, string, string]
        const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(headerSegment))) as {
            alg?: unknown
            kid?: unknown
        }
        if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false
        const certsUrl = `https://${teamDomain}.cloudflareaccess.com/cdn-cgi/access/certs`
        let keys = await loadJwks(certsUrl, false)
        let jwk = keys.get(header.kid)
        if (jwk === undefined) {
            keys = await loadJwks(certsUrl, true)
            jwk = keys.get(header.kid)
        }
        if (
            jwk === undefined ||
            jwk.kty === undefined ||
            jwk.n === undefined ||
            jwk.e === undefined
        )
            return false
        const key = await crypto.subtle.importKey(
            'jwk',
            { kty: jwk.kty, n: jwk.n, e: jwk.e },
            { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
            false,
            ['verify']
        )
        const signingInput = new TextEncoder().encode(`${headerSegment}.${payloadSegment}`)
        const signature = base64UrlDecode(signatureSegment)
        const valid = await crypto.subtle.verify(
            'RSASSA-PKCS1-v1_5',
            key,
            signature.buffer.slice(
                signature.byteOffset,
                signature.byteOffset + signature.byteLength
            ) as ArrayBuffer,
            signingInput.buffer.slice(
                signingInput.byteOffset,
                signingInput.byteOffset + signingInput.byteLength
            ) as ArrayBuffer
        )
        if (!valid) return false
        const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadSegment))) as {
            iss?: unknown
            aud?: unknown
            exp?: unknown
            nbf?: unknown
        }
        if (claims.iss !== `https://${teamDomain}.cloudflareaccess.com`) return false
        const audienceOk =
            claims.aud === expectedAud ||
            (Array.isArray(claims.aud) && claims.aud.includes(expectedAud))
        if (!audienceOk) return false
        if (typeof claims.exp !== 'number' || claims.exp <= nowSeconds) return false
        if (typeof claims.nbf === 'number' && claims.nbf > nowSeconds) return false
        return true
    } catch {
        return false
    }
}

async function handleStats(request: Request, env: Env, url: URL): Promise<Response> {
    // Cloudflare Access in front of /stats* authenticates the person and
    // sets Cf-Access-Jwt-Assertion; the Worker verifies it here (signature
    // via the team JWKS, issuer, audience, expiry). Without the team
    // domain and audience vars the read fails closed with 503, so a deploy
    // that forgets them never serves stats publicly.
    const teamDomain = env.CF_ACCESS_TEAM_DOMAIN?.trim() ?? ''
    const expectedAud = env.CF_ACCESS_AUD?.trim() ?? ''
    if (teamDomain === '' || expectedAud === '') {
        return json({ error: 'access_not_configured' }, 503)
    }
    const assertion = request.headers.get('cf-access-jwt-assertion')?.trim() ?? ''
    const verified =
        assertion !== '' &&
        (await verifyAccessAssertion(
            assertion,
            teamDomain,
            expectedAud,
            Math.floor(Date.now() / 1000)
        ))
    if (!verified) {
        return json({ error: 'unauthorized' }, 401)
    }
    const week = url.searchParams.get('week') ?? undefined
    if (week !== undefined && !weekPattern.test(week)) {
        return json({ error: 'invalid_week' }, 400)
    }
    let stats: readonly WeekStats[]
    try {
        stats = await weeklyStats(env.DB, week)
    } catch {
        return json({ error: 'storage_failed' }, 500)
    }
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

/** Daily cron: rolls aged weeks into weekly totals and prunes (SPEC-024). */
export async function handleScheduled(env: Env): Promise<void> {
    await runRetention(env.DB, Date.now())
}

export default {
    fetch: handleFetch,
    scheduled: (_controller: ScheduledController, env: Env) => handleScheduled(env),
}
