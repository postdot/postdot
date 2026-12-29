import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { addProfile, saveCredential } from './configuration'
import { createProgram } from './program'

async function runImport(args: string[], responseBody: unknown) {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-post-import-csv-cli-'))
    const profile = { name: 'import', origin: 'https://postdot.example', project: 'project' }
    const file = join(directory, 'posts.csv')
    writeFileSync(file, 'text,channels\nHello,Main channel\n')
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_import')
    const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
    const requests: { url: string; body: unknown }[] = []
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (request: string | URL | Request, init?: RequestInit) => {
                requests.push({ url: String(request), body: JSON.parse(String(init?.body)) })
                return Response.json(responseBody)
            },
            { preconnect: fetch.preconnect }
        )
    )
    try {
        await createProgram().parseAsync(
            [
                '--config-dir',
                directory,
                '--profile',
                profile.name,
                'posts',
                'import-csv',
                '--file',
                file,
                ...args,
            ],
            { from: 'user' }
        )
        return { requests, output: write.mock.calls.map(call => String(call[0])).join('') }
    } finally {
        fetcher.mockRestore()
        write.mockRestore()
        rmSync(directory, { recursive: true, force: true })
    }
}

test('posts import-csv --dry-run previews rows without confirmation', async () => {
    const { requests, output } = await runImport(['--dry-run', '--default-channel', 'main-1'], {
        dryRun: true,
        createdCount: 0,
        failedCount: 1,
        rows: [
            {
                rowNumber: 2,
                status: 'error',
                error: 'Unknown channel "Main channel".',
                resolvedChannels: [],
                scheduledAt: null,
                textPreview: 'Hello',
            },
        ],
    })
    expect(requests).toHaveLength(1)
    expect(requests[0]?.url).toBe('https://postdot.example/api/projects/project/posts/import-csv')
    expect(requests[0]?.body).toEqual({
        csv: 'text,channels\nHello,Main channel\n',
        dryRun: true,
        defaultChannelIds: ['main-1'],
    })
    expect(output).toContain('Nothing was created.')
    expect(output).toContain('Row 2: Unknown channel')
})

test('posts import-csv sends account mappings, a separate time column and the expected author', async () => {
    const { requests } = await runImport(
        [
            '--dry-run',
            '--map',
            'text=Message',
            '--time-column',
            'Clock',
            '--time-zone',
            'Europe/Paris',
            '--channel-map',
            'Main channel=one',
            '--channel-map',
            'Second=two',
            '--expected-user',
            'author',
        ],
        { rows: [], failedCount: 0 }
    )
    expect(requests[0]?.body).toMatchObject({
        timeZone: 'Europe/Paris',
        timeColumn: 'Clock',
        channelNameToId: { 'Main channel': 'one', Second: 'two' },
        expectedUserId: 'author',
    })
})

test('posts import-csv refuses to create without --confirm', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-post-import-csv-cli-'))
    const profile = { name: 'import', origin: 'https://postdot.example', project: 'project' }
    const file = join(directory, 'posts.csv')
    writeFileSync(file, 'text\nHello\n')
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_import')
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(async () => Response.json({}), { preconnect: fetch.preconnect })
    )
    try {
        await expect(
            createProgram().parseAsync(
                [
                    '--config-dir',
                    directory,
                    '--profile',
                    profile.name,
                    'posts',
                    'import-csv',
                    '--file',
                    file,
                ],
                { from: 'user' }
            )
        ).rejects.toThrow(/--confirm/)
        expect(fetcher).not.toHaveBeenCalled()
    } finally {
        fetcher.mockRestore()
        rmSync(directory, { recursive: true, force: true })
    }
})

test('posts import-csv --confirm reports the created count', async () => {
    const { requests, output } = await runImport(['--confirm'], {
        dryRun: false,
        createdCount: 1,
        failedCount: 0,
        rows: [
            {
                rowNumber: 2,
                status: 'created',
                resolvedChannels: [{ id: 'main-1', name: 'Main channel' }],
                scheduledAt: null,
                textPreview: 'Hello',
                postId: 'post-1',
            },
        ],
    })
    expect(requests[0]?.body).toMatchObject({ dryRun: false })
    expect(output).toContain('1 posts imported, 0 rows failed.')
})

test('posts import-csv sends --import-id and reports replayed rows', async () => {
    const { requests, output } = await runImport(['--confirm', '--import-id', 'import-42'], {
        dryRun: false,
        createdCount: 2,
        failedCount: 0,
        rows: [
            {
                rowNumber: 2,
                status: 'created',
                resolvedChannels: [{ id: 'main-1', name: 'Main channel' }],
                scheduledAt: null,
                textPreview: 'Hello',
                postId: 'post-1',
                replayed: true,
            },
            {
                rowNumber: 3,
                status: 'created',
                resolvedChannels: [{ id: 'main-1', name: 'Main channel' }],
                scheduledAt: null,
                textPreview: 'World',
                postId: 'post-2',
                replayed: true,
            },
        ],
    })
    expect(requests[0]?.body).toMatchObject({ dryRun: false, importId: 'import-42' })
    expect(output).toContain('2 posts imported, 0 rows failed.')
    expect(output).toContain('2 row(s) replayed')
})

test('posts import-csv without --import-id sends none and reports no replay', async () => {
    const { requests, output } = await runImport(['--confirm'], {
        dryRun: false,
        createdCount: 1,
        failedCount: 0,
        rows: [
            {
                rowNumber: 2,
                status: 'created',
                resolvedChannels: [{ id: 'main-1', name: 'Main channel' }],
                scheduledAt: null,
                textPreview: 'Hello',
                postId: 'post-1',
            },
        ],
    })
    expect(requests[0]?.body).not.toHaveProperty('importId')
    expect(output).not.toContain('replayed')
})
