import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { addProfile, saveCredential } from './configuration'
import { createProgram } from './program'

const settings = { automatic: true, hour: 4, timeZone: 'Europe/Paris', keepCount: 7 }
const made = {
    name: 'postdot-2026-12-25-0412.tar',
    size: 12_300_000,
    createdAt: Date.UTC(2026, 11, 25, 3, 12),
    onServer: true,
    inBucket: true,
    contents: { origin: 'manual', madeBy: 'Ada', postdotVersion: '0.13.0' },
}
const state = { available: true, settings, activity: null, failure: null, backups: [made] }

async function run(
    args: readonly string[],
    respond: (url: string, init?: RequestInit) => Response
) {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-backup-cli-'))
    const profile = { name: 'backups', origin: 'https://postdot.example', project: 'project' }
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_backups')
    const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (request: string | URL | Request, init?: RequestInit) =>
                respond(String(request), init),
            { preconnect: fetch.preconnect }
        )
    )
    try {
        await createProgram().parseAsync(
            ['--config-dir', directory, '--profile', profile.name, ...args],
            { from: 'user' }
        )
        return write.mock.calls.map(call => String(call[0])).join('')
    } finally {
        fetcher.mockRestore()
        write.mockRestore()
        rmSync(directory, { recursive: true, force: true })
    }
}

test('backups list shows where each backup is and why the last one failed', async () => {
    const printed = await run(['backups', 'list'], url => {
        expect(url).toBe('https://postdot.example/api/settings/backups')
        return Response.json({
            ...state,
            failure: { at: 1, code: 'disk_full', neededBytes: 1, freeBytes: 0 },
        })
    })
    expect(printed).toContain('postdot-2026-12-25-0412.tar')
    expect(printed).toContain('12.3 MB')
    expect(printed).toContain('server+bucket')
    expect(printed).toContain('disk_full')
})

test('backups schedule changes only what it is given', async () => {
    let sent: unknown
    await run(['backups', 'schedule', '--keep', '30'], (_url, init) => {
        if (init?.method !== 'PUT') return Response.json(state)
        sent = JSON.parse(String(init.body))
        return Response.json(sent)
    })
    expect(sent).toEqual({ ...settings, keepCount: 30 })
})

test('backups delete names the file in the address', async () => {
    const printed = await run(['backups', 'delete', made.name, '--confirm'], (url, init) => {
        expect(init?.method).toBe('DELETE')
        expect(url).toBe(`https://postdot.example/api/settings/backups/${made.name}`)
        return new Response(null, { status: 204 })
    })
    expect(printed).toContain('deleted')
})
