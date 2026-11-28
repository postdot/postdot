import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createProgram } from './program'

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

const checksPayload = {
    checkedAt: Date.UTC(2026, 10, 19, 14, 30, 0),
    checks: [
        { id: 'database', status: 'ok', summary: 'SQLite answered in 1 ms.' },
        {
            id: 'email',
            status: 'skipped',
            summary: 'E-mail delivery is not configured or is disabled.',
        },
    ],
}

const problemsPayload = {
    items: [
        {
            id: 'prb_1',
            occurredAt: Date.UTC(2026, 10, 19, 14, 25, 0),
            source: 'webhook',
            code: 'webhook_paused',
            message: 'A webhook was paused after 3 days of delivery failures.',
            projectId: 'proj-1',
            subjectType: 'webhook',
            subjectId: 'wh-1',
        },
    ],
    nextCursor: 'prb_cur:1795098300000:prb_1',
}

const sampleReport = `Postdot Diagnostics Report
==========================
Generated at: 2026-11-19T14:30:00.000Z
Version: 0.10.0
`

test('diagnostics CLI commands call the API endpoints and support stdout, file output, and JSON mode', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-diagnostics-'))
    const reportFile = join(dir, 'diag-report.txt')
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin_key'

    const calls: string[] = []
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch(request) {
            const url = new URL(request.url)
            expect(request.headers.get('authorization')).toBe('Bearer postdot_pat_admin_key')
            calls.push(`${request.method} ${url.pathname}${url.search}`)
            if (request.method === 'POST' && url.pathname === '/api/diagnostics/checks') {
                return jsonResponse(checksPayload)
            }
            if (request.method === 'GET' && url.pathname === '/api/diagnostics/problems') {
                return jsonResponse(problemsPayload)
            }
            if (request.method === 'GET' && url.pathname === '/api/diagnostics/report') {
                return new Response(sampleReport, {
                    status: 200,
                    headers: {
                        'content-type': 'text/plain; charset=utf-8',
                        'content-disposition':
                            'attachment; filename="postdot-diagnostics-2026-11-19.txt"',
                    },
                })
            }
            return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
        },
    })

    try {
        const runCapture = async (args: string[]) => {
            let captured = ''
            const originalWrite = process.stdout.write
            process.stdout.write = ((chunk: string | Uint8Array) => {
                captured += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
                return true
            }) as typeof process.stdout.write
            try {
                await createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                    ['--config-dir', join(dir, 'config'), '--base-url', server.url.origin, ...args],
                    { from: 'user' }
                )
            } finally {
                process.stdout.write = originalWrite
            }
            return captured
        }

        const checksHuman = await runCapture(['diagnostics', 'checks'])
        expect(checksHuman).toContain('[ok] database: SQLite answered in 1 ms.')

        const checksJson = await runCapture(['--json', 'diagnostics', 'checks'])
        expect(JSON.parse(checksJson)).toEqual(checksPayload)

        const problemsHuman = await runCapture([
            'diagnostics',
            'problems',
            '--limit',
            '25',
            '--before',
            'prb_cur:1:a',
        ])
        expect(problemsHuman).toContain('[webhook] webhook_paused')
        expect(problemsHuman).toContain('Next cursor: prb_cur:1795098300000:prb_1')

        const reportStdout = await runCapture(['diagnostics', 'report'])
        expect(reportStdout).toBe(sampleReport)

        const reportSaved = await runCapture(['diagnostics', 'report', '--output', reportFile])
        expect(reportSaved).toContain(reportFile)
        expect(readFileSync(reportFile, 'utf8')).toBe(sampleReport)

        expect(calls).toEqual([
            'POST /api/diagnostics/checks',
            'POST /api/diagnostics/checks',
            'GET /api/diagnostics/problems?limit=25&before=prb_cur%3A1%3Aa',
            'GET /api/diagnostics/report',
            'GET /api/diagnostics/report',
        ])
    } finally {
        server.stop(true)
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})
