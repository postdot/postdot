import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createProgram } from './program'

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

const webhook = {
    id: 'wh-1',
    projectId: 'proj-1',
    url: 'https://hooks.example.test/postdot',
    events: ['publication.due'],
    state: 'active',
    pausedReason: null,
    cursorSequence: 0,
    secretVersion: 1,
    previousSecretExpiresAt: null,
    createdByActorId: 'actor',
    updatedByActorId: 'actor',
    createdAt: 1_800_000_000_000,
    updatedAt: 1_800_000_000_000,
}
const delivery = {
    id: 'del-1',
    projectId: 'proj-1',
    subscriptionId: 'wh-1',
    eventId: 'evt-1',
    eventSequence: null,
    eventType: 'webhook.test',
    attemptNumber: 1,
    status: 'delivered',
    responseStatus: 204,
    durationMs: 12,
    responseExcerpt: null,
    nextAttemptAt: null,
    createdAt: 1_800_000_000_000,
}
const sso = {
    enabled: true,
    issuerUrl: 'https://id.example.test',
    clientId: 'postdot',
    buttonLabel: 'Pocket ID',
    allowAutoCreate: false,
    hasClientSecret: true,
    callbackUrl: 'https://postdot.example.test/api/auth/callback/postdot-oidc',
    source: 'database',
}

test('webhook and single sign-on commands call their routes with the API key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-webhooks-'))
    const secretFile = join(dir, 'client-secret')
    writeFileSync(secretFile, 'oidc-client-secret\n')
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_key'
    const calls: Array<{ readonly call: string; readonly body?: unknown }> = []
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
            const url = new URL(request.url)
            expect(request.headers.get('authorization')).toBe('Bearer postdot_pat_key')
            const call = `${request.method} ${url.pathname}`
            const body = request.method === 'GET' ? undefined : await request.json().catch(() => {})
            calls.push({ call, ...(body === undefined ? {} : { body }) })
            const base = '/api/projects/proj-1/webhooks'
            if (call === `POST ${base}`) return jsonResponse({ webhook, secret: 'whsec_x' }, 201)
            if (call === `POST ${base}/wh-1/pause`)
                return jsonResponse({ webhook: { ...webhook, state: 'paused' } })
            if (call === `POST ${base}/wh-1/test`) return jsonResponse({ delivery })
            if (call === `POST ${base}/wh-1/deliveries/del-1/redeliver`)
                return jsonResponse({ delivery })
            if (call === 'GET /api/settings/single-sign-on') return jsonResponse(sso)
            if (call === 'PUT /api/settings/single-sign-on') return jsonResponse(sso)
            return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
        },
    })
    try {
        const run = (args: string[]) =>
            createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                [
                    '--config-dir',
                    join(dir, 'config'),
                    '--base-url',
                    server.url.origin,
                    '--json',
                    ...args,
                ],
                { from: 'user' }
            )
        const quiet = process.stdout.write
        process.stdout.write = (() => true) as typeof process.stdout.write
        try {
            await run([
                'webhooks',
                'create',
                '--project',
                'proj-1',
                '--url',
                webhook.url,
                '--events',
                'publication.due, publication.published',
            ])
            await run(['webhooks', 'pause', '--project', 'proj-1', '--webhook', 'wh-1'])
            await run(['webhooks', 'test', '--project', 'proj-1', '--webhook', 'wh-1'])
            await run([
                'webhooks',
                'redeliver',
                '--project',
                'proj-1',
                '--webhook',
                'wh-1',
                '--delivery',
                'del-1',
            ])
            await run([
                'settings',
                'single-sign-on',
                'set',
                '--label',
                'Company login',
                '--client-secret-file',
                secretFile,
                '--auto-create',
            ])
        } finally {
            process.stdout.write = quiet
        }

        expect(calls[0]).toEqual({
            call: 'POST /api/projects/proj-1/webhooks',
            body: { url: webhook.url, events: ['publication.due', 'publication.published'] },
        })
        expect(calls.map(entry => entry.call)).toContain(
            'POST /api/projects/proj-1/webhooks/wh-1/deliveries/del-1/redeliver'
        )
        // Omitted options keep the stored values; only the given ones change.
        expect(calls.at(-1)).toEqual({
            call: 'PUT /api/settings/single-sign-on',
            body: {
                enabled: true,
                issuerUrl: sso.issuerUrl,
                clientId: sso.clientId,
                buttonLabel: 'Company login',
                allowAutoCreate: true,
                clientSecret: 'oidc-client-secret',
            },
        })
    } finally {
        server.stop(true)
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})
