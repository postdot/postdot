import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createProgram } from './program'

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

const checklistPayload = {
    publicUrl: { value: 'https://postdot.example/postdot', problem: null },
    providers: [
        {
            providerId: 'linkedin',
            credential: 'application',
            state: 'needs_review',
            callbackUrl: 'https://postdot.example/postdot/api/oauth/linkedin/callback',
            scopes: ['openid', 'w_member_social'],
            review: 'required',
            guide: 'linkedin',
            application: { id: 'app-1', name: 'LinkedIn production', hasClientSecret: true },
            connectedChannelCount: 0,
        },
        {
            providerId: 'reddit',
            credential: 'token',
            state: 'ready',
            callbackUrl: null,
            scopes: ['identity', 'submit'],
            review: 'none',
            guide: 'reddit',
            application: null,
            connectedChannelCount: 2,
        },
    ],
}

test('providers setup prints the callback, scopes and state from the checklist API', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-provider-setup-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin_key'
    const calls: string[] = []
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch(request) {
            const url = new URL(request.url)
            calls.push(`${request.method} ${url.pathname}`)
            if (request.method === 'GET' && url.pathname === '/api/settings/provider-setup') {
                return jsonResponse(checklistPayload)
            }
            if (
                request.method === 'POST' &&
                url.pathname === '/api/settings/provider-setup/linkedin/test'
            ) {
                return jsonResponse({
                    providerId: 'linkedin',
                    step: 'wrong_secret',
                    checked: 'credentials',
                    detail: 'Client authentication failed',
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

        const all = await runCapture(['providers', 'setup'])
        expect(all).toContain('Public address: https://postdot.example/postdot')
        expect(all).toContain('linkedin: needs_review')
        expect(all).toContain(
            'callback: https://postdot.example/postdot/api/oauth/linkedin/callback'
        )
        expect(all).toContain('scopes: openid, w_member_social')
        // A platform the platform flow owns has no installation callback.
        expect(all).toContain('reddit: ready')
        expect(all).toContain('callback: none; the platform issues the token')
        expect(all).toContain('connected channels: 2')

        const one = await runCapture(['--json', 'providers', 'setup', 'reddit'])
        expect(JSON.parse(one)).toEqual({
            publicUrl: checklistPayload.publicUrl,
            provider: checklistPayload.providers[1],
        })

        // An unknown platform names the ones the API answered with, so a typed
        // name is never silently ignored.
        expect(
            await runCapture(['providers', 'setup', 'myspace']).then(
                () => 'resolved',
                (error: Error) => error.message
            )
        ).toBe('No platform named myspace. Known platforms: linkedin, reddit.')
        // A named failing step is the answer, so the command reports it and exits 0.
        const tested = await runCapture(['providers', 'test', 'linkedin'])
        expect(tested).toContain('linkedin: wrong_secret')
        expect(tested).toContain('checked: credentials')
        expect(tested).toContain('detail: Client authentication failed')

        const testedJson = await runCapture(['--json', 'providers', 'test', 'linkedin'])
        expect(JSON.parse(testedJson)).toEqual({
            providerId: 'linkedin',
            step: 'wrong_secret',
            checked: 'credentials',
            detail: 'Client authentication failed',
        })

        expect(calls).toEqual([
            'GET /api/settings/provider-setup',
            'GET /api/settings/provider-setup',
            'GET /api/settings/provider-setup',
            'POST /api/settings/provider-setup/linkedin/test',
            'POST /api/settings/provider-setup/linkedin/test',
        ])
    } finally {
        void server.stop(true)
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})
