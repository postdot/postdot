import { describe, expect, test } from 'bun:test'

import { readAssistantBlock } from '@postdot/core'

import {
    AssistantToolError,
    assistantDisplayTools,
    assistantTools,
    type AssistantApi,
} from './assistant-tools'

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
    test('creating drafts is automatic and changes to existing posts and delivery require approval', () => {
        expect(assistantTools.filter(item => item.approval).map(item => item.name)).toEqual([
            'attach_media',
            'schedule_publications',
            'cancel_publications',
            'mark_published',
            'retry_failed',
            'delete_draft',
        ])
    })

    test('rejects invalid action ids and unsafe published URLs before mutation', async () => {
        const { api, calls } = fakeApi({ 'GET /api/projects': projects })
        await expect(
            tool('delete_draft').run({ project: 'p1', publication: '..' }, api)
        ).rejects.toThrow('publication id')
        await expect(
            tool('mark_published').run(
                { project: 'p1', publication: 'n1', url: 'data:text/html,test' },
                api
            )
        ).rejects.toThrow('HTTP or HTTPS')
        expect(calls.every(call => call.method === 'GET')).toBe(true)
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

    test('resolves media references and attaches them to drafts', async () => {
        const asset = (id: string, state = 'ready') => ({
            status: 200,
            body: {
                asset: {
                    id,
                    originalFilename: `${id}.jpg`,
                    defaultAccessibilityText: id === 'm1' ? 'A crowded venue' : null,
                    state,
                },
                representations: [],
            },
        })
        let saved: unknown
        const { api, calls } = fakeApi({
            'GET /api/projects': projects,
            'GET /api/projects/p1/media/m1': () => asset('m1'),
            'GET /api/projects/p1/media/m2': () => asset('m2'),
            'GET /api/projects/p1/media/m3': () => asset('m3', 'inspecting'),
            'GET /api/projects/p1/channels': () => ({
                status: 200,
                body: {
                    channels: [
                        { id: 'c1', name: 'Blog', state: 'active', execution: { kind: 'manual' } },
                    ],
                },
            }),
            'POST /api/projects/p1/posts': body => {
                saved = body
                return { status: 201, body: { publications: [{ id: 'pub1', channelId: 'c1' }] } }
            },
            'GET /api/projects/p1/posts/post1': () => ({
                status: 200,
                body: {
                    post: {
                        id: 'post1',
                        sourceRevision: 3,
                        sourceContent: { media: [{ assetId: 'm1' }] },
                    },
                },
            }),
            'PATCH /api/projects/p1/posts/post1': body => {
                saved = body
                return { status: 200, body: {} }
            },
        })
        const token = '@[m1.jpg](media:p1:m1)'
        const read = await tool('read_reference').run({ token }, api)
        expect(read).toContain('m1.jpg (id m1, described as "A crowded venue")')
        expect(read).toContain('/dashboard/projects/p1/media?assetId=m1')

        const created = await tool('create_draft').run(
            { project: 'p1', text: 'Venue', channels: ['Blog'], media: [token, 'm2'] },
            api
        )
        expect(created).toContain('Media attached: m1.jpg, m2.jpg.')
        expect(saved).toMatchObject({
            sourceContent: {
                media: [{ assetId: 'm1', accessibilityText: 'A crowded venue' }, { assetId: 'm2' }],
            },
        })

        await tool('attach_media').run({ project: 'p1', post: 'post1', media: ['m1', 'm2'] }, api)
        expect(saved).toEqual({
            expectedSourceRevision: 3,
            sourceContent: { media: [{ assetId: 'm1' }, { assetId: 'm2' }] },
        })
        expect(
            await tool('attach_media').run({ project: 'p1', post: 'post1', media: ['m1'] }, api)
        ).toBe('These media are already attached to the post.')
        await expect(
            tool('create_draft').run(
                { project: 'p1', text: 'x', channels: ['Blog'], media: ['m3'] },
                api
            )
        ).rejects.toThrow('m3.jpg is not ready to attach (inspecting).')
        await expect(
            tool('attach_media').run(
                { project: 'p1', post: 'post1', media: ['@[other.jpg](media:p2:m9)'] },
                api
            )
        ).rejects.toThrow('other.jpg belongs to another project')
        await expect(
            tool('attach_media').run({ project: 'p1', post: 'post1', media: ['m404'] }, api)
        ).rejects.toThrow('No media m404 in Launch.')
        await expect(
            tool('attach_media').run({ project: 'p1', post: 'post1', media: ['   '] }, api)
        ).rejects.toThrow('Media ids must be non-empty.')
        expect(calls.filter(call => call.method === 'PATCH')).toHaveLength(1)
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

describe('approval hardening', () => {
    test('read_reference resolves projects by exact id, never by name', async () => {
        const { api, calls } = fakeApi({ 'GET /api/projects': projects })
        for (const token of ['@[x](post:Launch:post1)', '@[x](project:launch:launch)']) {
            await expect(tool('read_reference').run({ token }, api)).rejects.toThrow(
                'The referenced project is unavailable.'
            )
        }
        await expect(tool('read_reference').run({ token: 'Launch' }, api)).rejects.toThrow(
            'complete reference token'
        )
        expect(calls.every(call => call.path === '/api/projects')).toBe(true)
    })

    test.each([
        ['javascript:alert(1)'],
        ['JaVaScRiPt:alert(1)'],
        ['//evil.example/post'],
        ['ftp://example.com/post'],
        ['https://user:pass@example.com/post'],
        ['https://example.com/\u0000post'],
        ['https://example.com/post\nSet-Cookie: x'],
        ['https:///nohost'],
        ['example.com/post'],
    ])('mark_published rejects %s before any write', async url => {
        const { api, calls } = fakeApi({ 'GET /api/projects': projects })
        await expect(
            tool('mark_published').run({ project: 'p1', publication: 'n1', url }, api)
        ).rejects.toThrow('HTTP or HTTPS')
        expect(calls.every(call => call.method === 'GET')).toBe(true)
    })

    test('mark_published sends the canonical URL', async () => {
        let sent: unknown
        const { api } = fakeApi({
            'GET /api/projects': projects,
            'POST /api/projects/p1/publications/n1/publish': body => {
                sent = body
                return { status: 200, body: {} }
            },
        })
        await tool('mark_published').run(
            { project: 'p1', publication: 'n1', url: ' HTTPS://Example.com/a b ' },
            api
        )
        expect(sent).toEqual({ externalUrl: 'https://example.com/a%20b' })
    })

    test('display tool schemas reject extra properties', () => {
        for (const display of assistantDisplayTools)
            expect(display.parameters.additionalProperties).toBe(false)
    })
})

describe('assistant display tools', () => {
    const editor = () => ({ status: 200, body: { editor: { publication: { postId: 'post1' } } } })
    const performancePath = 'GET /api/projects/p1/analytics/provider/bluesky'
    const editorPath = 'GET /api/projects/p1/publications/pub1/editor'
    const listPath = 'GET /api/projects/p1/publications'
    const displayTool = (name: string) => assistantDisplayTools.find(item => item.name === name)!
    const periodStart = Date.UTC(2026, 9, 24, 22)
    const observations = [
        {
            id: 'new',
            provider: 'bluesky',
            metricName: 'likeCount',
            postdotEntityId: 'pub1',
            fetchedAt: periodStart,
            availability: 'measured',
        },
        {
            id: 'old',
            provider: 'bluesky',
            metricName: 'likeCount',
            postdotEntityId: 'pub1',
            fetchedAt: periodStart - 1,
            availability: 'measured',
        },
    ]
    const routes = {
        'GET /api/projects': projects,
        [editorPath]: editor,
        [listPath]: () => ({
            status: 200,
            body: { publications: [{ id: 'pub1' }], nextCursor: 'next' },
        }),
        'GET /api/projects/p1/channels': () => ({
            status: 200,
            body: { channels: [{ id: 'c1', name: 'Newsletter' }] },
        }),
        [performancePath]: () => ({ status: 200, body: { observations } }),
    }
    const cases = [
        [
            'show_post_preview',
            { publication: 'pub1' },
            editorPath,
            { kind: 'post-preview', postId: 'post1', publicationId: 'pub1' },
        ],
        [
            'show_publications',
            { channel: 'Newsletter', state: 'scheduled' },
            listPath,
            {
                kind: 'publication-list',
                channelId: 'c1',
                state: 'scheduled',
                publicationIds: ['pub1'],
                more: true,
            },
        ],
        [
            'show_calendar',
            { date: '2026-10-25', view: 'week' },
            listPath,
            {
                kind: 'calendar-extract',
                date: '2026-10-19',
                from: Date.UTC(2026, 9, 18, 22),
                to: Date.UTC(2026, 9, 25, 23),
                publicationIds: ['pub1'],
            },
        ],
        [
            'show_performance',
            { publication: 'pub1', provider: 'bluesky', metric: 'likeCount', from: '2026-10-25' },
            performancePath,
            { kind: 'performance-chart', from: periodStart, observationIds: ['new'] },
        ],
    ] as const

    for (const [name, input, path, block] of cases) {
        test(`${name} validates the authorized selection`, async () => {
            const { api, calls } = fakeApi(routes)
            const result = await displayTool(name).run({ project: 'Launch', ...input }, api)
            expect(readAssistantBlock(result.block)).toMatchObject({ projectId: 'p1', ...block })
            expect(
                readAssistantBlock({ ...result.block, projectId: '../different' })
            ).toBeUndefined()
            expect(result.text).toStartWith('Studio shows')
            expect(calls.every(call => call.method === 'GET')).toBe(true)
        })
        test(`${name} propagates access errors from the public API`, async () => {
            const { api } = fakeApi({
                ...routes,
                [path]: () => ({ status: 403, body: { error: { message: 'No access' } } }),
            })
            await expect(
                displayTool(name).run({ project: 'Launch', ...input }, api)
            ).rejects.toThrow('No access')
        })
    }

    test('choices validate plain labels and need no project or API call', async () => {
        const { api, calls } = fakeApi({})
        const choices = displayTool('show_choices')
        expect(
            await choices.run({ question: 'Which channel?', options: ['Newsletter', 'Blog'] }, api)
        ).toMatchObject({
            block: { kind: 'choices', question: 'Which channel?', options: ['Newsletter', 'Blog'] },
        })
        await expect(
            choices.run(
                { question: 'Which channel?', options: ['Newsletter', ' Newsletter '] },
                api
            )
        ).rejects.toThrow()
        await expect(
            choices.run({ question: 'Which channel?', options: ['Newsletter'] }, api)
        ).rejects.toThrow()
        expect(calls).toEqual([])
    })
})
