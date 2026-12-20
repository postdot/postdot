import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { completionCandidates } from './completion'
import { createProgram } from './program'

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

const automationShape = {
    id: 'auto-1',
    projectId: 'proj-1',
    ownerUserId: 'user-1',
    name: 'Comment watcher',
    instructions: 'Draft a reply to new comments.',
    triggerKind: 'event',
    eventKind: 'comment_received',
    schedule: null,
    allowedActions: ['draft', 'reply_comments'],
    channelIds: null,
    maxActionsPerRun: 10,
    perRunTokenCap: 5000,
    model: null,
    status: 'active',
    pausedReason: null,
    consecutiveFailures: 0,
    nextRunAt: null,
    lastRunAt: null,
    createdAt: 1_800_000_000_000,
    updatedAt: 1_800_000_000_000,
}

const runShape = {
    id: 'run-1',
    automationId: 'auto-1',
    projectId: 'proj-1',
    triggeredBy: 'manual',
    triggeredByUserId: 'user-1',
    scheduledFor: null,
    eventKind: null,
    eventKey: null,
    status: 'completed',
    summary: 'Drafted one reply.',
    actionsTaken: ['draft'],
    inputTokens: 10,
    outputTokens: 20,
    totalTokens: 30,
    errorMessage: null,
    startedAt: 1_800_000_000_000,
    finishedAt: 1_800_000_010_000,
}

async function withAutomationServer<T>(
    fn: (run: (args: string[]) => Promise<string>) => Promise<T>,
    calls: { method: string; path: string; search: string; body: unknown }[]
) {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-automations-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_automation_key'
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
            const url = new URL(request.url)
            const body =
                request.method === 'GET' || request.method === 'DELETE'
                    ? null
                    : await request.json().catch(() => null)
            calls.push({ method: request.method, path: url.pathname, search: url.search, body })
            const base = '/api/projects/proj-1/automations'
            if (url.pathname === base && request.method === 'GET')
                return jsonResponse({ automations: [automationShape], canManage: true })
            if (url.pathname === base && request.method === 'POST')
                return jsonResponse({ ...automationShape, ...(body as object) }, 201)
            if (url.pathname === `${base}/auto-1` && request.method === 'GET')
                return jsonResponse(automationShape)
            if (url.pathname === `${base}/auto-1` && request.method === 'PATCH')
                return jsonResponse({ ...automationShape, ...(body as object) })
            if (url.pathname === `${base}/auto-1` && request.method === 'DELETE')
                return jsonResponse({ deleted: true })
            if (url.pathname === `${base}/auto-1/run` && request.method === 'POST')
                return jsonResponse(runShape)
            if (url.pathname === `${base}/auto-1/runs` && request.method === 'GET')
                return jsonResponse({ runs: [runShape] })
            return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
        },
    })
    const write = process.stdout.write.bind(process.stdout)
    let buffer = ''
    process.stdout.write = ((chunk: string | Uint8Array) => {
        buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
        return true
    }) as typeof process.stdout.write
    try {
        const run = async (args: string[]) => {
            buffer = ''
            await createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                ['--config-dir', dir, '--base-url', server.url.origin, ...args],
                { from: 'user' }
            )
            return buffer
        }
        return await fn(run)
    } finally {
        process.stdout.write = write
        server.stop(true)
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
}

test('automations commands complete and list reads the project automations', async () => {
    const program = createProgram({ jsonErrors: true })
    expect(completionCandidates(program, ['postdot', 'automations', ''], 2)).toEqual([
        'create',
        'delete',
        'get',
        'help',
        'list',
        'run',
        'runs',
        'update',
    ])
    const calls: { method: string; path: string; search: string; body: unknown }[] = []
    await withAutomationServer(async run => {
        const output = await run(['automations', 'list', '--project', 'proj-1'])
        expect(output).toContain('Comment watcher')
        expect(output).toContain('event (comment_received)')
        expect(calls.at(-1)).toMatchObject({
            method: 'GET',
            path: '/api/projects/proj-1/automations',
        })
    }, calls)
})

test('automations create sends an event trigger with its grant and per-run cap', async () => {
    const calls: { method: string; path: string; search: string; body: unknown }[] = []
    await withAutomationServer(async run => {
        await run([
            'automations',
            'create',
            '--project',
            'proj-1',
            '--name',
            'Comment watcher',
            '--instructions',
            'Draft a reply to new comments.',
            '--trigger',
            'event',
            '--event-kind',
            'comment_received',
            '--allowed-actions',
            'draft,reply_comments',
            '--per-run-cap',
            '5000',
            '--max-actions',
            '10',
        ])
        expect(calls).toHaveLength(1)
        expect(calls[0]?.body).toMatchObject({
            triggerKind: 'event',
            eventKind: 'comment_received',
            allowedActions: ['draft', 'reply_comments'],
            perRunTokenCap: 5000,
            maxActionsPerRun: 10,
        })
        expect(calls[0]?.body).not.toHaveProperty('schedule')
    }, calls)
})

test('automations create sends a weekly schedule on named weekdays', async () => {
    const calls: { method: string; path: string; search: string; body: unknown }[] = []
    await withAutomationServer(async run => {
        await run([
            'automations',
            'create',
            '--project',
            'proj-1',
            '--name',
            'Morning digest',
            '--instructions',
            'Summarize the inbox.',
            '--trigger',
            'schedule',
            '--days-of-week',
            'mon,wed',
            '--hour',
            '9',
            '--minute',
            '30',
            '--time-zone',
            'Europe/Paris',
        ])
        expect(calls[0]?.body).toMatchObject({
            triggerKind: 'schedule',
            schedule: { daysOfWeek: [1, 3], hour: 9, minute: 30, timeZone: 'Europe/Paris' },
        })
    }, calls)
})

test('automations create refuses an event trigger without --event-kind before any request', async () => {
    const calls: { method: string; path: string; search: string; body: unknown }[] = []
    await withAutomationServer(async run => {
        await expect(
            run([
                'automations',
                'create',
                '--project',
                'proj-1',
                '--name',
                'Broken',
                '--instructions',
                'Do things.',
                '--trigger',
                'event',
            ])
        ).rejects.toThrow(/event-kind/)
        expect(calls).toHaveLength(0)
    }, calls)
})

test('automations update sends pause and trigger changes, and refuses an empty update', async () => {
    const calls: { method: string; path: string; search: string; body: unknown }[] = []
    await withAutomationServer(async run => {
        await run([
            'automations',
            'update',
            '--project',
            'proj-1',
            '--automation',
            'auto-1',
            '--pause',
        ])
        expect(calls.at(-1)?.body).toMatchObject({ status: 'paused' })
        await run([
            'automations',
            'update',
            '--project',
            'proj-1',
            '--automation',
            'auto-1',
            '--trigger',
            'manual',
            '--no-channels',
            '--per-run-cap',
            'none',
        ])
        expect(calls.at(-1)?.body).toMatchObject({
            triggerKind: 'manual',
            channelIds: null,
            perRunTokenCap: null,
        })
        const before = calls.length
        await expect(
            run(['automations', 'update', '--project', 'proj-1', '--automation', 'auto-1'])
        ).rejects.toThrow(/at least one flag/)
        expect(calls).toHaveLength(before)
    }, calls)
})

test('automations delete and run demand --confirm; runs passes the limit', async () => {
    const calls: { method: string; path: string; search: string; body: unknown }[] = []
    await withAutomationServer(async run => {
        await expect(
            run(['automations', 'delete', '--project', 'proj-1', '--automation', 'auto-1'])
        ).rejects.toThrow(/confirm/i)
        await expect(
            run(['automations', 'run', '--project', 'proj-1', '--automation', 'auto-1'])
        ).rejects.toThrow(/confirm/i)
        expect(calls).toHaveLength(0)

        const runOut = await run([
            'automations',
            'run',
            '--project',
            'proj-1',
            '--automation',
            'auto-1',
            '--confirm',
        ])
        expect(runOut).toContain('completed')
        expect(calls.at(-1)).toMatchObject({
            method: 'POST',
            path: '/api/projects/proj-1/automations/auto-1/run',
        })

        const runsOut = await run([
            'automations',
            'runs',
            '--project',
            'proj-1',
            '--automation',
            'auto-1',
            '--limit',
            '5',
        ])
        expect(runsOut).toContain('Drafted one reply.')
        expect(calls.at(-1)?.search).toContain('limit=5')

        await run([
            'automations',
            'delete',
            '--project',
            'proj-1',
            '--automation',
            'auto-1',
            '--confirm',
        ])
        expect(calls.at(-1)).toMatchObject({
            method: 'DELETE',
            path: '/api/projects/proj-1/automations/auto-1',
        })
    }, calls)
})
