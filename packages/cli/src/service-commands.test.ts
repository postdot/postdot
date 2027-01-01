import { expect, test, spyOn } from 'bun:test'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { mockCliApi } from './mock-cli-api'
import { createProgram } from './program'

test.each(['github', 'notion', 'google-drive'])(
    '%s authorization uses a personal session and sends no saved key or cookie to output',
    async provider => {
        const route = provider === 'github' ? 'github/device' : provider + '/authorize'
        const authorizationUrl = 'https://mcp.notion.com/authorize'
        const directory = mkdtempSync(join(tmpdir(), 'postdot-services-'))
        const file = join(directory, 'session')
        const cookie = 'session=' + crypto.randomUUID()
        const previous = process.env.POSTDOT_API_KEY
        const write = spyOn(process.stdout, 'write')
        const key = crypto.randomUUID()
        let printed = ''
        let entered = false
        using api = mockCliApi({
            async fetch(request) {
                const body = (await request.json()) as {
                    connectionId?: string
                    shareWithProject?: boolean
                }
                entered =
                    new URL(request.url).pathname === '/api/projects/garden/services/' + route &&
                    request.headers.get('cookie') === cookie &&
                    !request.headers.has('authorization') &&
                    request.redirect === 'error' &&
                    body.connectionId === 'existing' &&
                    body.shareWithProject === true
                if (provider !== 'github')
                    return Response.json({ authorizationUrl, expiresAt: 1000 })
                return Response.json({
                    flowId: 'flow',
                    userCode: 'TEST-CODE',
                    verificationUri: 'https://github.com/login/device',
                    expiresAt: 1000,
                    nextPollAt: 100,
                })
            },
        })
        try {
            process.env.POSTDOT_API_KEY = key
            writeFileSync(file, cookie, { mode: 0o600 })
            write.mockImplementation((chunk: string | Uint8Array) => {
                printed += String(chunk)
                return true
            })
            await createProgram({ jsonErrors: true }).parseAsync(
                [
                    '--config-dir',
                    directory,
                    '--base-url',
                    api.origin,
                    provider,
                    'connect',
                    '--project',
                    'garden',
                    '--session-file',
                    file,
                    '--connection',
                    'existing',
                    '--share-with-project',
                ],
                { from: 'user' }
            )
            expect(entered).toBe(true)
            expect(printed.includes(cookie) || printed.includes(key)).toBe(false)
            expect(printed.includes(provider === 'github' ? 'TEST-CODE' : authorizationUrl)).toBe(
                true
            )
        } finally {
            write.mockRestore()
            if (previous === undefined) delete process.env.POSTDOT_API_KEY
            else process.env.POSTDOT_API_KEY = previous
            rmSync(directory, { recursive: true, force: true })
        }
    }
)
