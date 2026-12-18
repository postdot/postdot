import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { addProfile, saveCredential } from './configuration'
import { createProgram } from './program'

const csv = 'text,channels,scheduled_at,title\r\nFirst post,Bluesky,,\r\n'

async function withProfile(
    run: (context: { directory: string; run: (args: string[]) => Promise<void> }) => Promise<void>
) {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-import-template-cli-'))
    const profile = { name: 'template', origin: 'https://postdot.example', project: 'project' }
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_template')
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

/** Serves the template with the headers the route sets, and records the request URL. */
function serveTemplate() {
    const requests: string[] = []
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (request: string | URL | Request) => {
                requests.push(request instanceof Request ? request.url : String(request))
                return new Response(csv, {
                    headers: {
                        'content-type': 'text/csv; charset=utf-8',
                        'content-disposition': 'attachment; filename="postdot-import-template.csv"',
                        'cache-control': 'no-store',
                    },
                })
            },
            { preconnect: fetch.preconnect }
        )
    )
    return { requests, fetcher }
}

test('posts import-template prints the template and asks the project route', async () => {
    await withProfile(async ({ run }) => {
        const { requests, fetcher } = serveTemplate()
        const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
        try {
            await run(['posts', 'import-template'])
            expect(requests).toHaveLength(1)
            expect(new URL(requests[0]!).pathname).toBe(
                '/api/projects/project/posts/import/template.csv'
            )
            expect(write.mock.calls.map(call => String(call[0])).join('')).toBe(csv)
        } finally {
            fetcher.mockRestore()
            write.mockRestore()
        }
    })
})

test('posts import-template --output writes the file and names it', async () => {
    await withProfile(async ({ directory, run }) => {
        const { fetcher } = serveTemplate()
        const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
        const target = join(directory, 'posts.csv')
        try {
            await run(['posts', 'import-template', '--output', target])
            expect(readFileSync(target, 'utf8')).toBe(csv)
            expect(write.mock.calls.map(call => String(call[0])).join('')).toContain(
                `Template written to ${target} (${Buffer.byteLength(csv, 'utf8')} bytes).`
            )
        } finally {
            fetcher.mockRestore()
            write.mockRestore()
        }
    })
})
