import { Database } from 'bun:sqlite'
import { createHmac, timingSafeEqual } from 'node:crypto'

export const DEFAULT_RELAY_EVENTS = [
    'publication.due',
    'publication.failed',
    'publication.published',
    'publication.needs_review',
] as const

export const DEFAULT_REPLAY_WINDOW_SECONDS = 300
export const DEFAULT_MAX_ATTEMPTS = 3
export const DEFAULT_BACKOFF_MS = 250
export const DEFAULT_TIMEOUT_MS = 2500
export const DEFAULT_MAX_BODY_BYTES = 64 * 1024

export type RelayEventStatus = 'received' | 'delivered' | 'failed'

export interface RelayEventRecord {
    readonly instanceKey: string
    readonly eventId: string
    readonly eventType: string
    readonly status: RelayEventStatus
    readonly attempts: number
    readonly lastStatus: number | null
    readonly firstSeenAt: number
    readonly updatedAt: number
}

export interface EventStore {
    get(instanceKey: string, eventId: string): RelayEventRecord | null
    claim(
        instanceKey: string,
        eventId: string,
        eventType: string,
        nowMs: number
    ): 'claimed' | 'duplicate'
    markDelivered(
        instanceKey: string,
        eventId: string,
        attempts: number,
        status: number,
        nowMs: number
    ): void
    markFailed(
        instanceKey: string,
        eventId: string,
        attempts: number,
        status: number | null,
        nowMs: number
    ): void
    close(): void
}

export class SqliteEventStore implements EventStore {
    readonly #db: Database

    constructor(path: string) {
        this.#db = new Database(path, { create: true })
        this.#db.exec(`
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS relay_events (
                instance_key TEXT NOT NULL,
                event_id TEXT NOT NULL,
                event_type TEXT NOT NULL,
                status TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                last_status INTEGER,
                first_seen_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (instance_key, event_id)
            );
        `)
    }

    get(instanceKey: string, eventId: string): RelayEventRecord | null {
        const row = this.#db
            .query<
                {
                    instance_key: string
                    event_id: string
                    event_type: string
                    status: RelayEventStatus
                    attempts: number
                    last_status: number | null
                    first_seen_at: number
                    updated_at: number
                },
                [string, string]
            >(
                `SELECT instance_key, event_id, event_type, status, attempts, last_status,
                        first_seen_at, updated_at
                 FROM relay_events
                 WHERE instance_key = ?1 AND event_id = ?2`
            )
            .get(instanceKey, eventId)
        if (row === null) return null
        return {
            instanceKey: row.instance_key,
            eventId: row.event_id,
            eventType: row.event_type,
            status: row.status,
            attempts: row.attempts,
            lastStatus: row.last_status,
            firstSeenAt: row.first_seen_at,
            updatedAt: row.updated_at,
        }
    }

    claim(
        instanceKey: string,
        eventId: string,
        eventType: string,
        nowMs: number
    ): 'claimed' | 'duplicate' {
        const inserted = this.#db
            .query<unknown, [string, string, string, number, number]>(
                `INSERT OR IGNORE INTO relay_events (
                    instance_key, event_id, event_type, status, attempts, last_status,
                    first_seen_at, updated_at
                ) VALUES (?1, ?2, ?3, 'received', 0, NULL, ?4, ?5)`
            )
            .run(instanceKey, eventId, eventType, nowMs, nowMs)
        if (inserted.changes > 0) return 'claimed'

        // Allow a Postdot retry or manual redelivery to re-attempt a previously failed delivery.
        const reclaimed = this.#db
            .query<unknown, [number, string, string]>(
                `UPDATE relay_events
                 SET status = 'received', updated_at = ?1
                 WHERE instance_key = ?2 AND event_id = ?3 AND status = 'failed'`
            )
            .run(nowMs, instanceKey, eventId)
        return reclaimed.changes > 0 ? 'claimed' : 'duplicate'
    }

    markDelivered(
        instanceKey: string,
        eventId: string,
        attempts: number,
        status: number,
        nowMs: number
    ): void {
        this.#db
            .query<unknown, [number, number, number, string, string]>(
                `UPDATE relay_events
                 SET status = 'delivered', attempts = ?1, last_status = ?2, updated_at = ?3
                 WHERE instance_key = ?4 AND event_id = ?5`
            )
            .run(attempts, status, nowMs, instanceKey, eventId)
    }

    markFailed(
        instanceKey: string,
        eventId: string,
        attempts: number,
        status: number | null,
        nowMs: number
    ): void {
        this.#db
            .query<unknown, [number, number | null, number, string, string]>(
                `UPDATE relay_events
                 SET status = 'failed', attempts = ?1, last_status = ?2, updated_at = ?3
                 WHERE instance_key = ?4 AND event_id = ?5`
            )
            .run(attempts, status, nowMs, instanceKey, eventId)
    }

    close(): void {
        this.#db.close()
    }
}

export interface RelayLogEntry {
    readonly level: 'info' | 'warn' | 'error'
    readonly event: string
    readonly eventId?: string
    readonly eventType?: string
    readonly projectId?: string
    readonly publicationId?: string
    readonly attempt?: number
    readonly status?: number | null
    readonly reason?: string
}

export interface RoutinePayload {
    readonly source: 'postdot'
    readonly eventId: string
    readonly eventType: string
    readonly createdAt: string
    readonly projectId: string
    readonly publicationId: string
    readonly postId: string | null
    readonly channelId: string | null
    readonly state: string | null
    readonly deliveryMode: string | null
    readonly scheduledAt: string | null
    readonly studioUrl: string | null
}

export interface RelayConfig {
    readonly webhookSecret: string
    readonly previousWebhookSecret?: string
    readonly routineUrl: string
    readonly routineToken: string
    readonly allowedEvents?: readonly string[]
    readonly instanceKey?: string
    readonly webhookPath?: string
    readonly replayWindowSeconds?: number
    readonly maxAttempts?: number
    readonly backoffMs?: number
    readonly timeoutMs?: number
    readonly maxBodyBytes?: number
}

export interface RelayDependencies {
    readonly store: EventStore
    readonly fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
    readonly now?: () => number
    readonly sleep?: (ms: number) => Promise<void>
    readonly log?: (entry: RelayLogEntry) => void
}

export interface SignatureCheckResult {
    readonly ok: boolean
    readonly reason?:
        | 'missing_headers'
        | 'invalid_timestamp'
        | 'timestamp_out_of_window'
        | 'invalid_signature'
}

export function signPostdotWebhook(rawBody: string, timestamp: string, secret: string): string {
    return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`
}

export function verifyPostdotSignature(input: {
    readonly rawBody: string
    readonly timestampHeader: string | null
    readonly signatureHeader: string | null
    readonly secrets: readonly string[]
    readonly nowMs: number
    readonly replayWindowSeconds: number
}): SignatureCheckResult {
    const timestamp = input.timestampHeader?.trim() ?? ''
    const signature = input.signatureHeader?.trim() ?? ''
    if (timestamp.length === 0 || signature.length === 0) {
        return { ok: false, reason: 'missing_headers' }
    }
    if (!/^\d+$/.test(timestamp)) {
        return { ok: false, reason: 'invalid_timestamp' }
    }
    const timestampSeconds = Number(timestamp)
    if (!Number.isSafeInteger(timestampSeconds)) {
        return { ok: false, reason: 'invalid_timestamp' }
    }
    const nowSeconds = input.nowMs / 1000
    if (Math.abs(nowSeconds - timestampSeconds) > input.replayWindowSeconds) {
        return { ok: false, reason: 'timestamp_out_of_window' }
    }

    const providedBuffer = Buffer.from(signature, 'utf8')
    for (const secret of input.secrets) {
        if (secret.length === 0) continue
        const expected = signPostdotWebhook(input.rawBody, timestamp, secret)
        const expectedBuffer = Buffer.from(expected, 'utf8')
        if (
            providedBuffer.length === expectedBuffer.length &&
            timingSafeEqual(providedBuffer, expectedBuffer)
        ) {
            return { ok: true }
        }
    }
    return { ok: false, reason: 'invalid_signature' }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readRequiredString(record: Record<string, unknown>, key: string): string | null {
    const value = record[key]
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

function readOptionalString(record: Record<string, unknown>, key: string): string | null {
    const value = record[key]
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

interface ParsedPostdotEvent {
    readonly id: string
    readonly type: string
    readonly createdAt: string
    readonly projectId: string
    readonly data: Record<string, unknown>
    readonly studioUrl: string | null
}

function parsePostdotEvent(rawBody: string): ParsedPostdotEvent | null {
    let parsed: unknown
    try {
        parsed = JSON.parse(rawBody)
    } catch {
        return null
    }
    if (!isRecord(parsed)) return null
    const id = readRequiredString(parsed, 'id')
    const type = readRequiredString(parsed, 'type')
    const createdAt = readRequiredString(parsed, 'createdAt')
    const projectId = readRequiredString(parsed, 'projectId')
    if (id === null || type === null || createdAt === null || projectId === null) return null
    if (!isRecord(parsed.data)) return null
    const links = isRecord(parsed.links) ? parsed.links : {}
    return {
        id,
        type,
        createdAt,
        projectId,
        data: parsed.data,
        studioUrl: readOptionalString(links, 'studio'),
    }
}

/**
 * Builds the outgoing Grok Bot routine payload strictly from allow-listed
 * identifiers and delivery metadata. Post text, titles, comments and media
 * are never forwarded.
 */
export function buildRoutinePayload(event: ParsedPostdotEvent): RoutinePayload | null {
    const publicationId = readRequiredString(event.data, 'publicationId')
    if (publicationId === null) return null
    return {
        source: 'postdot',
        eventId: event.id,
        eventType: event.type,
        createdAt: event.createdAt,
        projectId: event.projectId,
        publicationId,
        postId: readOptionalString(event.data, 'postId'),
        channelId: readOptionalString(event.data, 'channelId'),
        state: readOptionalString(event.data, 'state'),
        deliveryMode: readOptionalString(event.data, 'deliveryMode'),
        scheduledAt: readOptionalString(event.data, 'scheduledAt'),
        studioUrl: event.studioUrl,
    }
}

function isRetryableStatus(status: number): boolean {
    if (status === 401 || status === 403 || status === 400 || status === 404 || status === 410) {
        return false
    }
    return (
        status === 408 ||
        status === 409 ||
        status === 423 ||
        status === 425 ||
        status === 429 ||
        status >= 500
    )
}

function defaultLog(entry: RelayLogEntry): void {
    const line = JSON.stringify(entry)
    if (entry.level === 'error') {
        console.error(line)
    } else if (entry.level === 'warn') {
        console.warn(line)
    } else {
        console.log(line)
    }
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8' },
    })
}

export function createRelayHandler(config: RelayConfig, deps: RelayDependencies) {
    const allowedEvents = new Set<string>(config.allowedEvents ?? DEFAULT_RELAY_EVENTS)
    const secrets = [config.webhookSecret, config.previousWebhookSecret ?? ''].filter(
        secret => secret.length > 0
    )
    const instanceKey = config.instanceKey?.trim() || 'default'
    const webhookPath = config.webhookPath ?? '/webhook'
    const replayWindowSeconds = config.replayWindowSeconds ?? DEFAULT_REPLAY_WINDOW_SECONDS
    const maxAttempts = Math.max(1, config.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)
    const backoffMs = Math.max(0, config.backoffMs ?? DEFAULT_BACKOFF_MS)
    const timeoutMs = Math.max(100, config.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const maxBodyBytes = config.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES
    const fetchImpl = deps.fetchImpl ?? ((input: string, init?: RequestInit) => fetch(input, init))
    const now = deps.now ?? (() => Date.now())
    const sleep = deps.sleep ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)))
    const log = deps.log ?? defaultLog

    async function forwardToRoutine(payload: RoutinePayload): Promise<{
        readonly ok: boolean
        readonly attempts: number
        readonly status: number | null
        readonly reason?: string
    }> {
        let lastStatus: number | null = null
        let lastReason = 'upstream_error'

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            const controller = new AbortController()
            const timer = setTimeout(() => controller.abort(), timeoutMs)
            try {
                const response = await fetchImpl(config.routineUrl, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        authorization: `Bearer ${config.routineToken}`,
                        'idempotency-key': payload.eventId,
                        'x-postdot-event-id': payload.eventId,
                        'x-postdot-event-type': payload.eventType,
                    },
                    body: JSON.stringify(payload),
                    signal: controller.signal,
                })
                clearTimeout(timer)
                lastStatus = response.status

                if (response.status >= 200 && response.status < 300) {
                    log({
                        level: 'info',
                        event: 'relay.delivered',
                        eventId: payload.eventId,
                        eventType: payload.eventType,
                        projectId: payload.projectId,
                        publicationId: payload.publicationId,
                        attempt,
                        status: response.status,
                    })
                    return { ok: true, attempts: attempt, status: response.status }
                }

                if (response.status === 401 || response.status === 403) {
                    lastReason = 'routine_auth_rejected'
                    log({
                        level: 'error',
                        event: 'relay.auth_rejected',
                        eventId: payload.eventId,
                        eventType: payload.eventType,
                        projectId: payload.projectId,
                        publicationId: payload.publicationId,
                        attempt,
                        status: response.status,
                        reason: lastReason,
                    })
                    return {
                        ok: false,
                        attempts: attempt,
                        status: response.status,
                        reason: lastReason,
                    }
                }

                lastReason = isRetryableStatus(response.status)
                    ? 'routine_retryable_status'
                    : 'routine_rejected'
                log({
                    level: 'warn',
                    event: 'relay.upstream_status',
                    eventId: payload.eventId,
                    eventType: payload.eventType,
                    projectId: payload.projectId,
                    publicationId: payload.publicationId,
                    attempt,
                    status: response.status,
                    reason: lastReason,
                })

                if (!isRetryableStatus(response.status) || attempt >= maxAttempts) {
                    return {
                        ok: false,
                        attempts: attempt,
                        status: response.status,
                        reason: lastReason,
                    }
                }
            } catch (error) {
                clearTimeout(timer)
                lastStatus = null
                lastReason =
                    error instanceof Error && error.name === 'AbortError'
                        ? 'routine_timeout'
                        : 'routine_network_error'
                log({
                    level: 'warn',
                    event: 'relay.upstream_error',
                    eventId: payload.eventId,
                    eventType: payload.eventType,
                    projectId: payload.projectId,
                    publicationId: payload.publicationId,
                    attempt,
                    status: null,
                    reason: lastReason,
                })
                if (attempt >= maxAttempts) {
                    return { ok: false, attempts: attempt, status: null, reason: lastReason }
                }
            }

            const delay = backoffMs * 2 ** (attempt - 1)
            if (delay > 0) await sleep(delay)
        }

        return { ok: false, attempts: maxAttempts, status: lastStatus, reason: lastReason }
    }

    return async function handleRequest(request: Request): Promise<Response> {
        const url = new URL(request.url)

        if (url.pathname === '/health') {
            if (request.method !== 'GET') {
                return jsonResponse(405, { ok: false, error: 'method_not_allowed' })
            }
            return jsonResponse(200, { ok: true })
        }

        if (url.pathname !== webhookPath) {
            return jsonResponse(404, { ok: false, error: 'not_found' })
        }

        if (request.method !== 'POST') {
            return jsonResponse(405, { ok: false, error: 'method_not_allowed' })
        }

        const rawBytes = new Uint8Array(await request.arrayBuffer())
        if (rawBytes.byteLength > maxBodyBytes) {
            log({ level: 'warn', event: 'relay.body_too_large', reason: 'payload_too_large' })
            return jsonResponse(413, { ok: false, error: 'payload_too_large' })
        }
        const rawBody = new TextDecoder().decode(rawBytes)

        const check = verifyPostdotSignature({
            rawBody,
            timestampHeader: request.headers.get('x-postdot-timestamp'),
            signatureHeader: request.headers.get('x-postdot-signature'),
            secrets,
            nowMs: now(),
            replayWindowSeconds,
        })
        if (!check.ok) {
            log({ level: 'warn', event: 'relay.signature_rejected', reason: check.reason })
            return jsonResponse(401, { ok: false, error: check.reason ?? 'invalid_signature' })
        }

        const event = parsePostdotEvent(rawBody)
        if (event === null) {
            log({ level: 'warn', event: 'relay.invalid_body', reason: 'invalid_event_json' })
            return jsonResponse(400, { ok: false, error: 'invalid_event_json' })
        }

        if (event.type === 'webhook.test') {
            log({
                level: 'info',
                event: 'relay.test_received',
                eventId: event.id,
                eventType: event.type,
                projectId: event.projectId,
            })
            return jsonResponse(200, { ok: true, status: 'test_received', eventId: event.id })
        }

        if (!allowedEvents.has(event.type)) {
            log({
                level: 'info',
                event: 'relay.event_ignored',
                eventId: event.id,
                eventType: event.type,
                projectId: event.projectId,
            })
            return jsonResponse(200, { ok: true, status: 'ignored', eventId: event.id })
        }

        const payload = buildRoutinePayload(event)
        if (payload === null) {
            log({
                level: 'warn',
                event: 'relay.missing_publication_id',
                eventId: event.id,
                eventType: event.type,
                projectId: event.projectId,
                reason: 'missing_publication_id',
            })
            return jsonResponse(400, { ok: false, error: 'missing_publication_id' })
        }

        const claimed = deps.store.claim(instanceKey, event.id, event.type, now())
        if (claimed === 'duplicate') {
            log({
                level: 'info',
                event: 'relay.duplicate_ignored',
                eventId: event.id,
                eventType: event.type,
                projectId: event.projectId,
                publicationId: payload.publicationId,
            })
            return jsonResponse(200, { ok: true, status: 'duplicate', eventId: event.id })
        }

        const delivery = await forwardToRoutine(payload)
        if (delivery.ok) {
            deps.store.markDelivered(
                instanceKey,
                event.id,
                delivery.attempts,
                delivery.status ?? 200,
                now()
            )
            return jsonResponse(200, {
                ok: true,
                status: 'forwarded',
                eventId: event.id,
                attempts: delivery.attempts,
            })
        }

        deps.store.markFailed(instanceKey, event.id, delivery.attempts, delivery.status, now())
        const responseStatus = delivery.status === 429 || delivery.status === 503 ? 503 : 502
        return jsonResponse(responseStatus, {
            ok: false,
            error: delivery.reason ?? 'routine_delivery_failed',
            eventId: event.id,
            attempts: delivery.attempts,
        })
    }
}
