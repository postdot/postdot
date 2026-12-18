import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { addProfile, saveCredential } from './configuration'
import { createProgram } from './program'

const events = [
    {
        id: 'event-1',
        projectId: 'project',
        actorId: 'user-1',
        action: 'publication.published',
        entityType: 'publication',
        entityId: 'publication-1',
        metadataJson: null,
        createdAt: Date.UTC(2026, 0, 2, 3, 4, 5),
    },
]

async function withProfile(run: (command: (args: string[]) => Promise<void>) => Promise<void>) {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-project-audit-cli-'))
    const profile = { name: 'audit', origin: 'https://postdot.example', project: 'project' }
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_audit')
    try {
        await run(async args => {
            await createProgram().parseAsync(
                ['--config-dir', directory, '--profile', profile.name, ...args],
                { from: 'user' }
            )
        })
    } finally {
        rmSync(directory, { recursive: true, force: true })
    }
}

/** Records the request URL and answers with one audit event. */
function serveAudit() {
    const requests: string[] = []
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (request: string | URL | Request) => {
                requests.push(request instanceof Request ? request.url : String(request))
                return Response.json({ events })
            },
            { preconnect: fetch.preconnect }
        )
    )
    return { requests, fetcher }
}

test('projects audit asks for a bounded page and prints one line per event', async () => {
    await withProfile(async run => {
        const { requests, fetcher } = serveAudit()
        const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
        try {
            await run(['projects', 'audit', '--limit', '5'])
            expect(requests).toHaveLength(1)
            const url = new URL(requests[0]!)
            expect(url.pathname).toBe('/api/projects/project/audit-events')
            expect(url.searchParams.get('limit')).toBe('5')
            const printed = write.mock.calls.map(call => String(call[0])).join('')
            expect(printed).toContain('publication.published')
            expect(printed).toContain('publication-1')
            expect(printed).toContain(new Date(events[0]!.createdAt).toISOString())
        } finally {
            fetcher.mockRestore()
            write.mockRestore()
        }
    })
})

test('projects audit refuses a limit above the server maximum before calling', async () => {
    await withProfile(async run => {
        const { fetcher } = serveAudit()
        try {
            expect(run(['projects', 'audit', '--limit', '101'])).rejects.toThrow(
                /--limit must be between 1 and 100/
            )
            expect(fetcher).not.toHaveBeenCalled()
        } finally {
            fetcher.mockRestore()
        }
    })
})
