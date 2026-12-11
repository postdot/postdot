import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { isoWeekOf, validateUsagePulse, type UsagePulse } from '@postdot/core'

import { handleFetch, handleScheduled, maxPulseBodyBytes, type Env } from './index.ts'
import { recordPulse, runRetention } from './store.ts'

// A thin D1 adapter over a real SQLite database: the Worker SQL runs
// unmodified, so a schema or query mistake fails here instead of in D1.
class FakeStatement {
    constructor(
        private readonly statement: ReturnType<Database['query']>,
        private readonly values: readonly (string | number)[] = []
    ) {}

    bind(...values: (string | number)[]): FakeStatement {
        return new FakeStatement(this.statement, values)
    }

    async run(): Promise<{ meta: { changes: number } }> {
        const result = this.statement.run(...this.values)
        return { meta: { changes: result.changes } }
    }

    async all<T>(): Promise<{ results: T[] }> {
        return { results: this.statement.all(...this.values) as T[] }
    }
}

class FakeDatabase {
    constructor(private readonly database: Database) {}

    prepare(query: string): FakeStatement {
        return new FakeStatement(this.database.query(query))
    }
}

const dayMs = 24 * 60 * 60 * 1000

function weekOffsetDays(days: number): string {
    return isoWeekOf(new Date(Date.now() + days * dayMs))
}

function nonce(index: number): string {
    return `123e4567-e89b-42d3-a456-${String(index).padStart(12, '0')}`
}

function pulseBody(overrides: Record<string, unknown> = {}) {
    return {
        schemaVersion: 1,
        week: weekOffsetDays(0),
        nonce: nonce(0),
        versionFamily: '0.5',
        os: 'linux',
        databaseKind: 'sqlite',
        deploymentKind: 'docker',
        features: { email: true, sso: false, assistant: true },
        labsEnabled: '1-5',
        counts: {
            projects: '1-5',
            members: '6-20',
            publicationsPerWeek: '0',
            platformKinds: '1-5',
        },
        ...overrides,
    }
}

function validPulse(overrides: Record<string, unknown> = {}): UsagePulse {
    return validateUsagePulse(pulseBody(overrides))
}

function createHarness(envExtra: Partial<Env> = {}) {
    const database = new Database(':memory:')
    database.exec(readFileSync(join(import.meta.dir, '../migrations/0001_pulses.sql'), 'utf8'))
    const env: Env = {
        DB: new FakeDatabase(database) as unknown as D1Database,
        ...envExtra,
    }
    return { database, env }
}

function post(env: Env, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return handleFetch(
        new Request('https://telemetry.test/v1/pulse', {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...headers },
            body: typeof body === 'string' ? body : JSON.stringify(body),
        }),
        env
    )
}

function storedRows(database: Database): Record<string, unknown>[] {
    return database.query('SELECT * FROM pulses ORDER BY nonce, week').all() as Record<
        string,
        unknown
    >[]
}

function statsRequest(env: Env, path: string, headers: Record<string, string> = {}) {
    return handleFetch(new Request(`https://telemetry.test${path}`, { headers }), env)
}

const access = { 'cf-access-jwt-assertion': 'test-assertion' }

describe('telemetry pulse receiver', () => {
    it('stores a valid pulse with only the validated fields', async () => {
        const { database, env } = createHarness()
        const response = await post(env, pulseBody())
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ accepted: true, deduplicated: false })
        const rows = storedRows(database)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            week: weekOffsetDays(0),
            nonce: nonce(0),
            version_family: '0.5',
            os: 'linux',
            database_kind: 'sqlite',
            deployment_kind: 'docker',
            feature_email: 1,
            feature_sso: 0,
            feature_assistant: 1,
            labs_enabled: '1-5',
            count_projects: '1-5',
        })
        // Received time is kept at day granularity only.
        expect(rows[0]?.received_day).toBe(Math.floor(Date.now() / dayMs))
        database.close()
    })

    it('never stores a client address or user agent', async () => {
        const { database, env } = createHarness()
        const response = await post(env, pulseBody(), {
            'cf-connecting-ip': '203.0.113.7',
            'x-forwarded-for': '203.0.113.7',
            'user-agent': 'ProbeAgent/1.0',
        })
        expect(response.status).toBe(200)
        const dump = JSON.stringify(storedRows(database))
        expect(dump).not.toContain('203.0.113.7')
        expect(dump).not.toContain('ProbeAgent')
        const columns = (
            database.query('PRAGMA table_info(pulses)').all() as Array<{ name: string }>
        ).map(column => column.name)
        expect(columns.join(' ')).not.toMatch(/ip|user_agent|header|address/)
        database.close()
    })

    it('deduplicates a repeated nonce and week, and only that pair', async () => {
        const { database, env } = createHarness()
        expect(await (await post(env, pulseBody())).json()).toMatchObject({
            deduplicated: false,
        })
        expect(await (await post(env, pulseBody())).json()).toMatchObject({
            deduplicated: true,
        })
        expect(storedRows(database)).toHaveLength(1)
        // The same nonce in the previous week is a different pulse: the
        // dedupe key is the nonce and week pair the sender retries with.
        const lastWeek = await post(env, pulseBody({ week: weekOffsetDays(-7) }))
        expect(await lastWeek.json()).toMatchObject({ deduplicated: false })
        expect(storedRows(database)).toHaveLength(2)
        database.close()
    })

    it('rejects invalid, oversized and stale pulses and stores nothing', async () => {
        const { database, env } = createHarness()
        expect((await post(env, 'not json')).status).toBe(400)
        expect((await post(env, { ...pulseBody(), ip: '203.0.113.7' })).status).toBe(400)
        expect((await post(env, pulseBody({ counts: { projects: 3 } }))).status).toBe(400)
        expect((await post(env, pulseBody({ week: weekOffsetDays(-21) }))).status).toBe(400)
        expect((await post(env, pulseBody({ week: weekOffsetDays(14) }))).status).toBe(400)
        // 2025 has 52 ISO weeks, so W53 does not exist in it.
        expect((await post(env, pulseBody({ week: '2025-W53' }))).status).toBe(400)
        expect((await post(env, pulseBody({ nonce: 'a'.repeat(1000) }))).status).toBe(400)
        expect((await post(env, 'x'.repeat(maxPulseBodyBytes + 1))).status).toBe(413)
        const wrongType = await post(env, pulseBody(), { 'content-type': 'text/plain' })
        expect(wrongType.status).toBe(415)
        expect(storedRows(database)).toHaveLength(0)
        database.close()
    })

    it('answers rate limited pulses with 429 and stores nothing', async () => {
        const limited = {
            limit: async () => ({ success: false }),
        } as unknown as RateLimit
        const { database, env } = createHarness({ PULSE_RATE_LIMIT: limited })
        const response = await post(env, pulseBody())
        expect(response.status).toBe(429)
        expect(storedRows(database)).toHaveLength(0)
        database.close()
    })

    it('aggregates weekly stats and suppresses small groups', async () => {
        const { database, env } = createHarness()
        const now = Date.now()
        for (let index = 0; index < 5; index += 1) {
            const deduplicated = await recordPulse(env.DB, validPulse({ nonce: nonce(index) }), now)
            expect(deduplicated).toBe(false)
        }
        for (let index = 10; index < 12; index += 1) {
            await recordPulse(
                env.DB,
                validPulse({
                    nonce: nonce(index),
                    os: 'darwin',
                    databaseKind: 'postgres',
                    deploymentKind: 'other',
                }),
                now
            )
        }

        const denied = await statsRequest(env, `/stats?week=${weekOffsetDays(0)}`)
        expect(denied.status).toBe(401)

        const response = await statsRequest(env, `/stats?week=${weekOffsetDays(0)}`, access)
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            weeks: Array<{
                week: string
                groups: Array<{
                    os: string
                    installations: number | null
                    suppressed: boolean
                    features?: Record<string, number>
                    labsEnabled?: Record<string, number>
                    counts?: { projects: Record<string, number> }
                }>
            }>
        }
        expect(body.weeks).toHaveLength(1)
        expect(body.weeks[0]?.week).toBe(weekOffsetDays(0))
        const linux = body.weeks[0]?.groups.find(group => group.os === 'linux')
        const darwin = body.weeks[0]?.groups.find(group => group.os === 'darwin')
        expect(linux?.installations).toBe(5)
        expect(linux?.suppressed).toBe(false)
        expect(linux?.features).toMatchObject({ email: 5, assistant: 5 })
        expect(linux?.labsEnabled).toEqual({ '1-5': 5 })
        expect(linux?.counts?.projects).toEqual({ '1-5': 5 })
        expect(darwin?.installations).toBeNull()
        expect(darwin?.suppressed).toBe(true)
        expect(darwin?.features).toBeUndefined()
        database.close()
    })

    it('serves a minimal HTML table for stats', async () => {
        const { database, env } = createHarness()
        await post(env, pulseBody())
        const response = await statsRequest(env, '/stats', {
            ...access,
            accept: 'text/html',
        })
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toContain('text/html')
        const html = await response.text()
        expect(html).toContain('<table>')
        expect(html).toContain(weekOffsetDays(0))
        expect(html).toContain('suppressed')
        database.close()
    })

    it('rolls aged weeks into weekly totals and prunes totals after twelve months', async () => {
        const { database, env } = createHarness()
        const now = Date.now()
        const oldWeek = weekOffsetDays(-98)
        for (let index = 0; index < 5; index += 1) {
            await recordPulse(
                env.DB,
                validPulse({ nonce: nonce(30 + index), week: oldWeek }),
                now - 98 * dayMs
            )
        }
        await recordPulse(env.DB, validPulse({ nonce: nonce(40) }), now)
        expect(storedRows(database)).toHaveLength(6)

        await runRetention(env.DB, now)
        expect(storedRows(database).map(row => row.nonce)).toEqual([nonce(40)])
        const totals = database
            .query('SELECT installations FROM weekly_totals WHERE week = ?')
            .all(oldWeek) as Array<{ installations: number }>
        expect(totals).toEqual([{ installations: 5 }])

        // The stats read serves the rolled-up week from the totals table.
        const stats = (await (
            await statsRequest(env, `/stats?week=${oldWeek}`, access)
        ).json()) as {
            weeks: Array<{ groups: Array<{ installations: number | null }> }>
        }
        expect(stats.weeks[0]?.groups[0]?.installations).toBe(5)

        // Twelve months on, the totals are pruned too.
        await runRetention(env.DB, now + 400 * dayMs)
        const remaining = database
            .query('SELECT count(*) AS n FROM weekly_totals WHERE week = ?')
            .get(oldWeek) as { n: number }
        expect(remaining.n).toBe(0)
        database.close()
    })

    it('keeps the scheduled handler on the retention path', async () => {
        const { database, env } = createHarness()
        const now = Date.now()
        await recordPulse(
            env.DB,
            validPulse({ nonce: nonce(50), week: weekOffsetDays(-98) }),
            now - 98 * dayMs
        )
        await handleScheduled(env)
        expect(storedRows(database)).toHaveLength(0)
        database.close()
    })

    it('answers storage failures distinctly from invalid input', async () => {
        const failing = {
            prepare() {
                throw new Error('d1 unavailable')
            },
        } as unknown as D1Database
        const { database, env } = createHarness({ DB: failing })
        const response = await post(env, pulseBody())
        expect(response.status).toBe(500)
        expect(await response.json()).toEqual({ error: 'storage_failed' })
        database.close()
    })

    it('answers health, rejects wrong methods and unknown routes', async () => {
        const { database, env } = createHarness()
        const health = await statsRequest(env, '/healthz')
        expect(health.status).toBe(200)
        expect(await health.json()).toEqual({ ok: true })
        expect((await statsRequest(env, '/v1/pulse')).status).toBe(405)
        expect((await statsRequest(env, '/missing')).status).toBe(404)
        expect((await statsRequest(env, '/stats?week=next-week', access)).status).toBe(400)
        database.close()
    })
})
