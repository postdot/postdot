import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createProgram } from './program'

test('media download streams verified bytes and preserves an existing destination', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-cli-download-'))
    const destination = join(directory, 'preview.png')
    const bytes = new Uint8Array([137, 80, 78, 71, 0, 255])
    const originalKey = process.env.POSTDOT_API_KEY
    const stdout = process.stdout.write
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch(request) {
            const url = new URL(request.url)
            expect(url.pathname).toBe('/api/projects/project/media/asset/content')
            expect(url.searchParams.get('variant')).toBe('preview')
            expect(request.headers.get('authorization')).toBe('Bearer postdot_test_api_key')
            return new Response(bytes, { headers: { 'content-type': 'image/png' } })
        },
    })
    process.env.POSTDOT_API_KEY = 'postdot_test_api_key'
    process.stdout.write = (() => true) as typeof stdout
    const run = () =>
        createProgram({ jsonErrors: true }).parseAsync(
            [
                '--base-url',
                server.url.origin,
                '--config-dir',
                directory,
                '--json',
                'media',
                'download',
                '--project',
                'project',
                '--asset',
                'asset',
                '--variant',
                'preview',
                '--output',
                destination,
            ],
            { from: 'user' }
        )
    try {
        await run()
        expect(readFileSync(destination)).toEqual(Buffer.from(bytes))
        await expect(run()).rejects.toThrow('new file')
        expect(readFileSync(destination)).toEqual(Buffer.from(bytes))
    } finally {
        process.stdout.write = stdout
        if (originalKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = originalKey
        await server.stop(true)
        rmSync(directory, { recursive: true, force: true })
    }
})
