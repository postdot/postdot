import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'

import {
    createIngestHandler,
    isPulseWeekInWindow,
    maxPulseBodyBytes,
    startIngestServer,
} from './server.ts'
import { createIngestStore, rawRetentionMs } from './store.ts'

const now = Date.parse('2026-12-10T12:00:00.000Z')

function pulseBody(overrides: Record<string, unknown> = {}) {
    return {
        schemaVersion: 1,
        week: '2026-W50',
        nonce: '123e4567-e89b-12d3-a456-426614174000',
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

function createHarness() {
    const database = new Database(':memory:')
    const store = createIngestStore(database)
    const handler = createIngestHandler(store, () => now)
    return { database, store, handler }
}

function post(
    handler: ReturnType<typeof createIngestHandler>,
    body: unknown,
    headers: Record<string, string> = {}
) {
    return handler(
        new Request('http://ingest.test/pulse', {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...headers },
            body: typeof body === 'string' ? body : JSON.stringify(body),
        })
    )
}

function storedPulseCount(database: Database): number {
    return (database.query('SELECT count(*) AS n FROM pulses').get() as { n: number }).n
}

describe('usage ingest handler', () => {
    it('accepts a valid pulse and stores no connection address', async () => {
        const { database, handler } = createHarness()
        const response = await post(handler, pulseBody(), {
            'x-forwarded-for': '203.0.113.7',
            'x-real-ip': '203.0.113.7',
        })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ accepted: true, deduplicated: false })
        expect(storedPulseCount(database)).toBe(1)

        const dump = JSON.stringify([
            database.query('SELECT * FROM pulses').all(),
            database.query('SELECT * FROM weekly_totals').all(),
        ])
        expect(dump).not.toContain('203.0.113.7')
        database.close()
    })

    it('rejects invalid bodies and stores nothing', async () => {
        const { database, handler } = createHarness()
        expect((await post(handler, 'not json')).status).toBe(400)
        expect((await post(handler, { ...pulseBody(), ip: '203.0.113.7' })).status).toBe(400)
        expect((await post(handler, pulseBody({ counts: { projects: 3 } }))).status).toBe(400)
        expect(storedPulseCount(database)).toBe(0)
        database.close()
    })

    it('rejects oversized bodies', async () => {
        const { database, handler } = createHarness()
        const response = await post(handler, 'x'.repeat(maxPulseBodyBytes + 1))
        expect(response.status).toBe(413)
        expect(storedPulseCount(database)).toBe(0)
        database.close()
    })

    it('deduplicates a repeated nonce inside the rolling window', async () => {
        const { store, handler } = createHarness()
        expect(await (await post(handler, pulseBody())).json()).toMatchObject({
            deduplicated: false,
        })
        expect(await (await post(handler, pulseBody())).json()).toMatchObject({
            deduplicated: true,
        })
        const report = store.report('2026-W50') as { groups: Array<{ installations: unknown }> }
        expect(report.groups).toHaveLength(1)
        // One installation is a small cell, so the count stays suppressed.
        expect(report.groups[0]?.installations).toBeNull()
    })

    it('reports a group once enough installations share it', async () => {
        const { store, handler } = createHarness()
        for (let index = 0; index < 5; index += 1) {
            const nonce = `123e4567-e89b-12d3-a456-42661417400${index}`
            const response = await post(handler, pulseBody({ nonce }))
            expect(response.status).toBe(200)
        }
        const report = store.report('2026-W50') as {
            groups: Array<{
                installations: number | null
                suppressed: boolean
                features: Record<string, number>
                counts: { projects: Record<string, number> }
            }>
        }
        expect(report.groups).toHaveLength(1)
        expect(report.groups[0]?.installations).toBe(5)
        expect(report.groups[0]?.suppressed).toBe(false)
        expect(report.groups[0]?.features).toMatchObject({ email: 5, assistant: 5 })
        expect(report.groups[0]?.counts.projects).toEqual({ '1-5': 5 })
    })

    it('prunes raw pulses after 14 days and keeps the weekly totals', async () => {
        const { database, store } = createHarness()
        store.record(
            {
                schemaVersion: 1,
                week: '2026-W48',
                nonce: '123e4567-e89b-12d3-a456-426614174000',
                versionFamily: '0.5',
                os: 'linux',
                databaseKind: 'sqlite',
                deploymentKind: 'docker',
                features: { email: false, sso: false, assistant: false },
                labsEnabled: '0',
                counts: {
                    projects: '0',
                    members: '0',
                    publicationsPerWeek: '0',
                    platformKinds: '0',
                },
            },
            now - rawRetentionMs - 1
        )
        expect(storedPulseCount(database)).toBe(1)
        store.prune(now)
        expect(storedPulseCount(database)).toBe(0)
        const totals = store.report('2026-W48') as { groups: unknown[] }
        expect(totals.groups).toHaveLength(1)
        database.close()
    })

    it('accepts only pulses near the current week', async () => {
        expect(isPulseWeekInWindow('2026-W50', now)).toBe(true)
        expect(isPulseWeekInWindow('2026-W48', now)).toBe(true)
        expect(isPulseWeekInWindow('2026-W51', now)).toBe(true)
        expect(isPulseWeekInWindow('2026-W47', now)).toBe(false)
        expect(isPulseWeekInWindow('2026-W52', now)).toBe(false)

        const { database, handler } = createHarness()
        const stale = await post(handler, pulseBody({ week: '2026-W40' }))
        expect(stale.status).toBe(400)
        expect(await stale.clone().json()).toEqual({ error: 'stale_week' })
        const future = await post(handler, pulseBody({ week: '2027-W10' }))
        expect(future.status).toBe(400)
        expect(storedPulseCount(database)).toBe(0)
        const late = await post(handler, pulseBody({ week: '2026-W48' }))
        expect(late.status).toBe(200)
        expect(storedPulseCount(database)).toBe(1)
        database.close()
    })

    it('keeps reports behind the configured token', async () => {
        const database = new Database(':memory:')
        const store = createIngestStore(database)
        const handler = createIngestHandler(store, () => now, { reportToken: 'report-secret' })
        const url = 'http://ingest.test/report?week=2026-W50'
        expect((await handler(new Request(url))).status).toBe(401)
        expect(
            (await handler(new Request(url, { headers: { authorization: 'Bearer wrong-token' } })))
                .status
        ).toBe(401)
        const allowed = await handler(
            new Request(url, { headers: { authorization: 'Bearer report-secret' } })
        )
        expect(allowed.status).toBe(200)
        database.close()
    })

    it('rejects oversized bodies at the serving socket', async () => {
        const database = new Database(':memory:')
        const store = createIngestStore(database)
        const { server, stop } = startIngestServer({ store, port: 0, now: () => now })
        try {
            const response = await fetch(`http://127.0.0.1:${server.port}/pulse`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: 'x'.repeat(maxPulseBodyBytes + 1),
            })
            expect(response.status).toBe(413)
            expect(storedPulseCount(database)).toBe(0)
        } finally {
            await stop()
            database.close()
        }
    })

    it('answers health and rejects bad report weeks', async () => {
        const { database, handler } = createHarness()
        const health = await handler(new Request('http://ingest.test/healthz'))
        expect(health.status).toBe(200)
        expect(await health.json()).toEqual({ ok: true })
        const badWeek = await handler(new Request('http://ingest.test/report?week=next-week'))
        expect(badWeek.status).toBe(400)
        const wrongMethod = await handler(new Request('http://ingest.test/pulse'))
        expect(wrongMethod.status).toBe(405)
        database.close()
    })
})
