import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { addProfile, saveCredential } from './configuration'
import { createProgram } from './program'

const csv = 'id,channel,status,scheduled_at,published_at,title,body,tags,platform_url\r\n'

async function withProfile(
    run: (context: { directory: string; run: (args: string[]) => Promise<void> }) => Promise<void>
) {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-publication-export-csv-cli-'))
    const profile = { name: 'export', origin: 'https://postdot.example', project: 'project' }
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_export')
    try {
        await run({
            directory,
            run: async args => {
                await createProgram().parseAsync(
                    ['--config-dir', directory, '--profile', profile.name, ...args],
                    { from: 'user' }
                )
            },
        })
    } finally {
        rmSync(directory, { recursive: true, force: true })
    }
}

/** Serves the export with the headers the route sets, and records the request URL. */
function serveCsv(response: () => Response = () => csvResponse()) {
    const requests: string[] = []
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (request: string | URL | Request) => {
                requests.push(String(request))
                return response()
            },
            { preconnect: fetch.preconnect }
        )
    )
    return { requests, fetcher }
}

function csvResponse() {
    return new Response(csv, {
        headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': 'attachment; filename="postdot-publications.csv"',
            'cache-control': 'no-store',
        },
    })
}

test.each(['published', 'planned'])(
    'publications export-csv writes %s rows to stdout',
    async status => {
        await withProfile(async ({ run }) => {
            const { requests, fetcher } = serveCsv()
            const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
            try {
                await run([
                    'publications',
                    'export-csv',
                    '--status',
                    status,
                    '--channel',
                    'channel-1',
                    '--from',
                    '2026-01-01',
                    '--to',
                    '2026-02-01T00:00:00Z',
                    '--limit',
                    '250',
                ])
                expect(requests).toHaveLength(1)
                const url = new URL(requests[0]!)
                expect(url.pathname).toBe('/api/projects/project/publications/export.csv')
                expect(Object.fromEntries(url.searchParams)).toEqual({
                    status,
                    channelId: 'channel-1',
                    from: '2026-01-01',
                    to: '2026-02-01T00:00:00Z',
                    limit: '250',
                })
                expect(write.mock.calls.map(call => String(call[0])).join('')).toBe(csv)
            } finally {
                fetcher.mockRestore()
                write.mockRestore()
            }
        })
    }
)

test('publications export-csv --output writes the file and names the filename', async () => {
    await withProfile(async ({ directory, run }) => {
        const { fetcher } = serveCsv()
        const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
        const target = join(directory, 'publications.csv')
        try {
            await run(['publications', 'export-csv', '--output', target])
            expect(readFileSync(target, 'utf8')).toBe(csv)
            expect(write.mock.calls.map(call => String(call[0])).join('')).toContain(
                `Publications exported to ${target} (${Buffer.byteLength(csv, 'utf8')} bytes).`
            )
        } finally {
            fetcher.mockRestore()
            write.mockRestore()
        }
    })
})

test('publications export-csv --json returns the document and its filename', async () => {
    await withProfile(async ({ run }) => {
        const { fetcher } = serveCsv()
        const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
        try {
            await run(['publications', 'export-csv', '--json'])
            expect(JSON.parse(write.mock.calls.map(call => String(call[0])).join(''))).toEqual({
                filename: 'postdot-publications.csv',
                csv,
            })
        } finally {
            fetcher.mockRestore()
            write.mockRestore()
        }
    })
})

test('publications export-csv refuses a limit above the server maximum', async () => {
    await withProfile(async ({ run }) => {
        const { fetcher } = serveCsv()
        try {
            await expect(run(['publications', 'export-csv', '--limit', '5001'])).rejects.toThrow(
                /--limit must be between 1 and 5000/
            )
            expect(fetcher).not.toHaveBeenCalled()
        } finally {
            fetcher.mockRestore()
        }
    })
})

test('publications export-csv reports a refused export', async () => {
    await withProfile(async ({ run }) => {
        const { fetcher } = serveCsv(
            () =>
                new Response(
                    JSON.stringify({
                        error: { code: 'not_found', message: 'Project not found' },
                    }),
                    { status: 404, headers: { 'content-type': 'application/json' } }
                )
        )
        try {
            await expect(run(['publications', 'export-csv'])).rejects.toThrow(/Project not found/)
        } finally {
            fetcher.mockRestore()
        }
    })
})

test('analytics export-csv forwards the selection and writes the file', async () => {
    await withProfile(async ({ directory, run }) => {
        const { requests, fetcher } = serveCsv()
        const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
        const target = join(directory, 'performance.csv')
        try {
            await run([
                'analytics',
                'export-csv',
                '--channel',
                'channel-1',
                '--from',
                '1000',
                '--tag',
                'news',
                'sea',
                '--output',
                target,
            ])
            const url = new URL(requests[0]!)
            expect(url.pathname).toBe('/api/projects/project/analytics/export.csv')
            expect(url.searchParams.get('channelId')).toBe('channel-1')
            expect(url.searchParams.get('from')).toBe('1000')
            expect(url.searchParams.getAll('tagIds')).toEqual(['news', 'sea'])
            expect(readFileSync(target, 'utf8')).toBe(csv)
        } finally {
            fetcher.mockRestore()
            write.mockRestore()
        }
    })
})
