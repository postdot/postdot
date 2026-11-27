import { describe, expect, test } from 'bun:test'

import { AssistantToolError, assistantTools, type AssistantApi } from './assistant-tools'

const now = Date.UTC(2026, 10, 20, 12, 0)
const project = { id: 'p1', name: 'Launch', timeZone: 'Europe/Paris' }

type Handler = (body: unknown) => { status: number; body: unknown }

function fakeApi(routes: Record<string, Handler>) {
    const calls: { method: string; path: string; body: unknown }[] = []
    const api: AssistantApi = {
        now: () => now,
        async call(method, path, body) {
            calls.push({ method, path, body })
            const key = `${method} ${path.split('?')[0]}`
            const handler = routes[key]
            if (handler === undefined)
                return { status: 404, body: { error: { message: `no ${key}` } } }
            return handler(body)
        },
    }
    return { api, calls }
}

const tool = (name: string) => assistantTools.find(candidate => candidate.name === name)!
const projects = () => ({ status: 200, body: { projects: [project] } })

describe('assistant tools', () => {
    test('only actions that change delivery ask for approval', () => {
        expect(assistantTools.filter(item => item.approval).map(item => item.name)).toEqual([
            'schedule_publications',
            'cancel_publications',
            'mark_published',
            'retry_failed',
            'delete_draft',
        ])
    })

    test('finds a project by name and lists publications in its time zone', async () => {
        const { api, calls } = fakeApi({
            'GET /api/projects': projects,
            'GET /api/projects/p1/publications': () => ({
                status: 200,
                body: {
                    publications: [
                        {
                            id: 'pub1',
                            state: 'scheduled',
                            scheduledAt: Date.UTC(2026, 10, 25, 9, 0),
                            postTitle: 'Release notes',
                            channelName: 'Newsletter',
                            deliveryMode: 'manual',
                        },
                    ],
                },
            }),
        })
        const text = await tool('list_publications').run({ project: 'launch' }, api)
        expect(text).toContain(
            'pub1 | Release notes | Newsletter, by hand | scheduled | 2026-11-25 10:00'
        )
        expect(text).toContain('Europe/Paris')
        expect(calls[1]!.path).toContain('sort=scheduled_asc')
    })

    test('names the projects when one is not found', async () => {
        const { api } = fakeApi({ 'GET /api/projects': projects })
        await expect(tool('list_channels').run({ project: 'Other' }, api)).rejects.toThrow(
            'No project Other. Projects: Launch.'
        )
    })

    test('schedules a draft through its revision and moves a scheduled one', async () => {
        const { api, calls } = fakeApi({
            'GET /api/projects': projects,
            'GET /api/projects/p1/publications': () => ({
                status: 200,
                body: {
                    publications: [
                        { id: 'draft1', state: 'draft' },
                        { id: 'sched1', state: 'scheduled' },
                    ],
                },
            }),
            'PATCH /api/projects/p1/publications/schedule': () => ({ status: 200, body: {} }),
            'GET /api/projects/p1/publications/draft1/editor': () => ({
                status: 200,
                body: { editor: { draft: { revision: 3 } } },
            }),
            'POST /api/projects/p1/publications/draft1/draft/promote': () => ({
                status: 200,
                body: {},
            }),
        })
        const text = await tool('schedule_publications').run(
            { project: 'Launch', publications: ['draft1', 'sched1'], time: '2026-11-25 10:00' },
            api
        )
        const at = Date.UTC(2026, 10, 25, 9, 0)
        expect(calls.find(call => call.method === 'PATCH')?.body).toEqual({
            publicationIds: ['sched1'],
            scheduledAt: at,
        })
        expect(calls.find(call => call.path.endsWith('/promote'))?.body).toEqual({
            expectedRevision: 3,
            scheduledAt: at,
        })
        expect(text).toContain('Scheduled for 2026-11-25 10:00 (Europe/Paris): 2.')
    })

    test('asks before going past a channel limit, and passes it only when agreed', async () => {
        let attempts = 0
        const { api, calls } = fakeApi({
            'GET /api/projects': projects,
            'GET /api/projects/p1/publications': () => ({
                status: 200,
                body: { publications: [{ id: 's1', state: 'scheduled' }] },
            }),
            'PATCH /api/projects/p1/publications/schedule': body => {
                attempts++
                return (body as { cadenceConfirmation?: string }).cadenceConfirmation ===
                    'c'.repeat(64)
                    ? { status: 200, body: {} }
                    : {
                          status: 409,
                          body: {
                              error: {
                                  code: 'cadence',
                                  message: 'Newsletter allows 1 post a day',
                                  confirmation: 'c'.repeat(64),
                              },
                          },
                      }
            },
        })
        const input = { project: 'p1', publications: ['s1'], time: '2026-11-25 10:00' }
        await expect(tool('schedule_publications').run(input, api)).rejects.toThrow(
            'Newsletter allows 1 post a day. Ask the person'
        )
        await tool('schedule_publications').run({ ...input, exceedCadence: true }, api)
        expect(attempts).toBe(3)
        expect(calls.at(-1)?.body).toMatchObject({ cadenceConfirmation: 'c'.repeat(64) })
    })

    test('refuses unreadable and past times with an example', async () => {
        const { api } = fakeApi({ 'GET /api/projects': projects })
        const run = (time: string) =>
            tool('schedule_publications').run({ project: 'p1', publications: ['x'], time }, api)
        await expect(run('next Tuesday')).rejects.toThrow(
            'Write the time as YYYY-MM-DD HH:MM in Europe/Paris, such as 2026-11-21 13:00.'
        )
        await expect(run('2026-11-01 10:00')).rejects.toBeInstanceOf(AssistantToolError)
    })

    test('creates drafts on channels named by the model', async () => {
        const { api, calls } = fakeApi({
            'GET /api/projects': projects,
            'GET /api/projects/p1/channels': () => ({
                status: 200,
                body: {
                    channels: [
                        {
                            id: 'c1',
                            name: 'Newsletter',
                            profileId: 'manual-message',
                            execution: { kind: 'manual' },
                            state: 'active',
                        },
                        {
                            id: 'c2',
                            name: 'Mastodon',
                            profileId: 'mastodon',
                            execution: { kind: 'automatic' },
                            state: 'active',
                        },
                    ],
                },
            }),
            'POST /api/projects/p1/posts': () => ({
                status: 201,
                body: { publications: [{ id: 'n1', channelId: 'c2' }] },
            }),
        })
        const text = await tool('create_draft').run(
            { project: 'p1', text: 'Version 0.2 is out', channels: ['mastodon'] },
            api
        )
        expect(calls.at(-1)?.body).toMatchObject({
            publications: [{ channelId: 'c2', deliveryMode: 'automatic' }],
        })
        expect(text).toBe(
            'Draft created. Publications:\n- n1 on Mastodon | /dashboard/projects/p1/publications/n1'
        )
    })
})
