import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { addProfile, saveCredential } from './configuration'
import { createProgram } from './program'

async function run(args: string[], response: () => Response) {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-recurrence-cli-'))
    const profile = { name: 'recurrence', origin: 'https://postdot.example', project: 'project' }
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_recurrence')
    const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
    const requests: { url: string; method: string; body: unknown }[] = []
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (request: string | URL | Request, init?: RequestInit) => {
                requests.push({
                    url: String(request),
                    method: init?.method ?? 'GET',
                    body: init?.body === undefined ? null : JSON.parse(String(init.body)),
                })
                return response()
            },
            { preconnect: fetch.preconnect }
        )
    )
    try {
        await createProgram().parseAsync(
            ['--config-dir', directory, '--profile', profile.name, ...args],
            { from: 'user' }
        )
        return {
            requests,
            output: write.mock.calls.map(call => String(call[0])).join(''),
        }
    } finally {
        fetcher.mockRestore()
        write.mockRestore()
        rmSync(directory, { recursive: true, force: true })
    }
}

test('publications recurrence set enables repetition with confirmation', async () => {
    const { requests, output } = await run(
        [
            'publications',
            'recurrence',
            'set',
            '--publication',
            'publication-1',
            '--every-days',
            '30',
            '--max-runs',
            '5',
            '--confirm',
        ],
        () =>
            Response.json({
                publication: {
                    id: 'publication-1',
                    recurrence: {
                        cadence: { kind: 'interval', intervalDays: 30 },
                        maxRuns: 5,
                        endsAt: null,
                        paused: false,
                        variants: [],
                        rotation: 'ordered',
                        runCount: 0,
                        active: true,
                    },
                },
            })
    )
    expect(requests).toEqual([
        {
            url: 'https://postdot.example/api/projects/project/publications/publication-1/recurrence',
            method: 'PUT',
            body: { enabled: true, intervalDays: 30, maxRuns: 5, endsAt: null },
        },
    ])
    expect(output).toContain('repeats every 30 days, up to 5 total runs.')
})

test('publications recurrence set disables repetition', async () => {
    const { requests, output } = await run(
        [
            'publications',
            'recurrence',
            'set',
            '--publication',
            'publication-1',
            '--disable',
            '--confirm',
        ],
        () => Response.json({ publication: { id: 'publication-1', recurrence: null } })
    )
    expect(requests).toEqual([
        {
            url: 'https://postdot.example/api/projects/project/publications/publication-1/recurrence',
            method: 'PUT',
            body: { enabled: false },
        },
    ])
    expect(output).toContain('Automatic repetition disabled for publication publication-1.')
})

test('publications recurrence set requires confirmation and a mode', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-recurrence-cli-'))
    const profile = { name: 'recurrence', origin: 'https://postdot.example', project: 'project' }
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_recurrence')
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
                    'publications',
                    'recurrence',
                    'set',
                    '--publication',
                    'publication-1',
                    '--every-days',
                    '30',
                ],
                { from: 'user' }
            )
        ).rejects.toThrow('Pass --confirm')
        await expect(
            createProgram().parseAsync(
                [
                    '--config-dir',
                    directory,
                    '--profile',
                    profile.name,
                    'publications',
                    'recurrence',
                    'set',
                    '--publication',
                    'publication-1',
                    '--confirm',
                ],
                { from: 'user' }
            )
        ).rejects.toThrow('--every-days')
        expect(fetcher).not.toHaveBeenCalled()
    } finally {
        fetcher.mockRestore()
        rmSync(directory, { recursive: true, force: true })
    }
})

test('publications recurrence set pauses without resending the cadence', async () => {
    const { requests, output } = await run(
        [
            'publications',
            'recurrence',
            'set',
            '--publication',
            'publication-1',
            '--pause',
            '--confirm',
        ],
        () =>
            Response.json({
                publication: {
                    id: 'publication-1',
                    recurrence: {
                        cadence: { kind: 'interval', intervalDays: 30 },
                        maxRuns: null,
                        endsAt: null,
                        paused: true,
                        variants: [],
                        rotation: 'ordered',
                        runCount: 0,
                        active: true,
                    },
                },
            })
    )
    expect(requests).toEqual([
        {
            url: 'https://postdot.example/api/projects/project/publications/publication-1/recurrence',
            method: 'PUT',
            body: { enabled: true, paused: true },
        },
    ])
    expect(output).toContain('It is paused.')
})

test('publications recurrence set enables a weekly cadence with variants', async () => {
    const { requests, output } = await run(
        [
            'publications',
            'recurrence',
            'set',
            '--publication',
            'publication-1',
            '--weekday',
            'mon',
            '--time',
            '09:00',
            '--variant',
            'First version',
            '--variant',
            'Second version',
            '--rotation',
            'shuffle',
            '--confirm',
        ],
        () =>
            Response.json({
                publication: {
                    id: 'publication-1',
                    recurrence: {
                        cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
                        maxRuns: null,
                        endsAt: null,
                        paused: false,
                        variants: ['First version', 'Second version'],
                        rotation: 'shuffle',
                        runCount: 0,
                        active: true,
                    },
                },
            })
    )
    expect(requests).toEqual([
        {
            url: 'https://postdot.example/api/projects/project/publications/publication-1/recurrence',
            method: 'PUT',
            body: {
                enabled: true,
                cadenceKind: 'weekday',
                weekday: 1,
                time: '09:00',
                maxRuns: null,
                endsAt: null,
                variants: ['First version', 'Second version'],
                rotation: 'shuffle',
            },
        },
    ])
    expect(output).toContain('repeats weekly on weekday 1 at 09:00 without a maximum.')
})
