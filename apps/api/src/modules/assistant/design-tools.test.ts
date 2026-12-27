import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PostdotAuth } from '@postdot/auth'
import { createAssistantConversationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import {
    assistantAllTools,
    AssistantToolError,
    captureApprovalSnapshot,
    type AssistantApi,
} from './assistant-tools'
import { classifyAutomationTool, createAutomationPolicyGuard } from './automation-policy-guard'
import type { DesignResult } from './design-tools'
import { createAssistantRoutes } from './routes'
import { createAssistantRuntime } from './runtime'
import { defaultAssistantLimits } from './settings'
import { limitHistoryImages } from './user-content'

const project = { id: 'p1', name: 'Launch', timeZone: 'Europe/Paris' }
const poster = { id: 'd1', name: 'Tide poster', revision: 4, updatedAt: 40, isTemplate: false }
const frame = { id: 'd2', name: 'Frame', revision: 1, updatedAt: 10, isTemplate: true }
const document = {
    page: { width: 1080, height: 1080, color: '#ffffff' },
    layers: [
        { id: 'a', kind: 'text', text: 'Low tide', x: 0, y: 12.3456, opacity: 1, background: null },
        { id: 'b', kind: 'vector', svg: `<svg>${'x'.repeat(5000)}</svg>`, rotation: 0 },
    ],
}

function fakeApi(designs = [poster, frame]) {
    const calls: { method: string; path: string; body: unknown }[] = []
    const root = '/api/projects/p1/image-designs'
    const answers: Record<string, unknown> = {
        'GET /api/projects': { projects: [project] },
        [`GET ${root}`]: { designs },
        [`GET ${root}/d1`]: { design: poster, document: JSON.stringify(document) },
        [`POST ${root}/compose`]: { design: { ...poster, id: 'd3' }, layers: [], page: {} },
        [`POST ${root}/d1/changes`]: {
            design: poster,
            page: { width: 1080, height: 450 },
            layers: [
                { id: 'a', kind: 'text', x: 1, y: 0, width: 300, height: 90 },
                { id: 'b', kind: 'shape', x: 200, y: 50, width: 200, height: 200 },
                { id: 'c', kind: 'text', x: 0, y: 400, width: 300, height: 90 },
            ],
        },
        [`POST ${root}/d1/undo`]: poster,
        [`POST ${root}/d1/export`]: { asset: { id: 'm9', originalFilename: 'Tide poster.png' } },
        [`GET ${root}/d1/picture`]: { image: { data: 'UE5H', mimeType: 'image/webp' } },
    }
    const api: AssistantApi = {
        now: () => 0,
        async call(method, path, body) {
            calls.push({ method, path, body })
            const answer = answers[`${method} ${path.split('?')[0]}`]
            return answer === undefined
                ? { status: 404, body: { error: { message: 'missing' } } }
                : { status: 200, body: answer }
        },
    }
    return { api, calls }
}

const run = async (name: string, input: Record<string, unknown>, api: AssistantApi) =>
    (await assistantAllTools
        .find(tool => tool.name === name)!
        .run({ project: 'Launch', ...input }, api)) as DesignResult

test('a design is read without its drawings and what it leaves at rest', async () => {
    const { api } = fakeApi()
    expect((await run('read_designs', {}, api)).text).toContain('- Frame (id d2, template)')
    const { text } = await run('read_designs', { design: 'tide poster' }, api)
    expect(text).toContain('{"id":"a","kind":"text","text":"Low tide","x":0,"y":12.35}')
    expect(text).toContain('"svg":"(5011 characters)"')
    expect(text.length).toBeLessThan(500)
})

test('editing begins, changes and brings back a design, and shows it', async () => {
    const { api, calls } = fakeApi()
    const changes = [{ do: 'set', id: 'a', layer: { text: 'High tide' } }]
    const made = await run('edit_design', { name: 'New', from: 'Frame', changes }, api)
    expect(calls.at(-1)?.body).toEqual({ name: 'New', from: 'd2', changes })
    expect(made.block).toMatchObject({ kind: 'image-design', projectId: 'p1', designId: 'd3' })

    // Some models write the list as text, and numbers too.
    const loose = [
        {
            do: 'set',
            id: 'a',
            layer: {
                text: '14',
                weight: 'bold',
                x: '20',
                y: 0,
                background: '',
                width: 0,
                opacity: '0',
            },
        },
    ]
    const { text } = await run(
        'edit_design',
        { design: 'd1', changes: loose.map(item => JSON.stringify(item)) },
        api
    )
    expect(calls.at(-1)?.body).toEqual({
        changes: [{ do: 'set', id: 'a', layer: { text: '14', weight: 700, x: 20, y: 0 } }],
        revision: 4,
    })
    expect(text).toContain('Check: text a is under b.')
    expect(text).not.toContain('text c is')
    expect(text).toContain('Check: text c goes past the page.')
    expect(text).not.toContain('text a goes')
    const undone = await run('edit_design', { design: 'd1', undo: true }, api)
    expect(calls.at(-1)).toMatchObject({ path: expect.stringContaining('/undo') })
    expect(undone.block).toMatchObject({ designId: 'd1' })

    for (const wrong of [{ design: 'd1' }, { undo: true }, { design: 'Nothing', changes }])
        await expect(run('edit_design', wrong, api)).rejects.toBeInstanceOf(AssistantToolError)
})

test('an exported design gives the media to post', async () => {
    const { api } = fakeApi()
    expect((await run('export_design', { design: 'd1' }, api)).text).toContain('media id m9')
})

test('an approved change stops when the design changed since', async () => {
    const changes = [{ do: 'set', id: 'a', layer: { text: 'High tide' } }]
    const input = { project: 'Launch', design: 'Tide poster', changes }
    const snapshot = await captureApprovalSnapshot('edit_design', input, fakeApi().api)
    expect(snapshot).toMatchObject({
        targets: [{ id: 'd1', title: 'Tide poster' }],
        summaryLines: ['High tide'],
    })
    const edit = assistantAllTools.find(({ name }) => name === 'edit_design')!
    const { api, calls } = fakeApi([{ ...poster, revision: 5, updatedAt: 50 }, frame])
    await expect(edit.run(input, api, snapshot)).rejects.toThrow('changed after approval')
    expect(calls.some(({ method }) => method === 'POST')).toBe(false)
})

test('an automation that may draft makes designs, whatever its channels', async () => {
    expect(classifyAutomationTool('see_design')).toBe('read-only')
    const guard = (allowedActions: readonly ('draft' | 'schedule')[]) =>
        createAutomationPolicyGuard({
            automationId: 'a1',
            projectId: 'p1',
            readAutomation: async () => ({
                status: 'active',
                allowedActions,
                channelIds: ['c1'],
                maxActionsPerRun: 5,
            }),
        })
    const call = { id: '1', name: 'edit_design', arguments: { project: 'p1' } }
    expect(await guard(['draft']).check(call)).toMatchObject({ kind: 'allow' })
    expect(await guard(['schedule']).check(call)).toMatchObject({ kind: 'block' })
})

test('pictures shown by tools leave with the message they answered', () => {
    const shown = { role: 'toolResult', content: [{ type: 'text' }, { type: 'image' }] }
    const said = { role: 'user', content: 'Again' }
    const kept = limitHistoryImages([said, shown, said, shown, said, shown])
    expect(kept.map(({ content }) => content.length)).toEqual([5, 1, 5, 2, 5, 2])
})

for (const images of [true, false])
    test(`a model that ${images ? 'reads' : 'does not read'} pictures ${images ? 'sees' : 'is not offered to see'} a design`, async () => {
        const { database } = await openTestDatabase()
        const directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-designs-'))
        const answered = Promise.withResolvers<{ offered: string[]; last: string }>()
        const provider = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            async fetch(request) {
                // The conversation gets its title from a request of its own, without tools.
                const { messages, tools } = (await request.json()) as {
                    messages: { role: string }[]
                    tools?: { function: { name: string } }[]
                }
                const offered = (tools ?? []).map(tool => tool.function.name)
                const looks = offered.includes('see_design') && messages.at(-1)?.role === 'user'
                const looked = messages.some(({ role }) => role === 'tool')
                const call = looks && !looked
                if (!call && offered.length > 0)
                    answered.resolve({ offered, last: JSON.stringify(messages.slice(-2)) })
                const chunk = (delta: object, reason: string | null) =>
                    `data: ${JSON.stringify({
                        id: 'designs',
                        object: 'chat.completion.chunk',
                        model: 'fixture',
                        created: 1,
                        choices: [{ index: 0, delta, finish_reason: reason }],
                    })}\n\n`
                const delta = call
                    ? {
                          role: 'assistant',
                          tool_calls: [
                              {
                                  index: 0,
                                  id: 'call-1',
                                  type: 'function',
                                  function: {
                                      name: 'see_design',
                                      arguments: '{"project":"p1","design":"d1"}',
                                  },
                              },
                          ],
                      }
                    : { role: 'assistant', content: 'Done.' }
                return new Response(
                    `${chunk(delta, null)}${chunk({}, call ? 'tool_calls' : 'stop')}data: [DONE]\n\n`,
                    { headers: { 'content-type': 'text/event-stream' } }
                )
            },
        })
        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    defaultConnectionId: 'local',
                    defaultModel: 'fixture',
                    connections: [
                        {
                            id: 'local',
                            provider: 'openai-compatible',
                            label: 'Fixture',
                            baseUrl: `${provider.url}v1`,
                            models: [{ id: 'fixture', images }],
                            contextWindow: null,
                        },
                    ],
                    limits: defaultAssistantLimits,
                }),
            },
            conversations: createAssistantConversationStore(database),
            directory,
            origin: 'http://localhost',
            credentials: {
                ensure: async () => 'test-access',
                stored: async () => 'test-access',
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
            async dispatch(request) {
                const { pathname } = new URL(request.url)
                if (pathname.endsWith('/picture'))
                    return new Response('PNG', { headers: { 'content-type': 'image/webp' } })
                const answer = await fakeApi().api.call('GET', pathname)
                return Response.json(answer.body, { status: answer.status })
            },
        })
        try {
            await database.sql
                .statement(
                    'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
                )
                .run('ada', 'ada@postdot.test')
            const auth = {
                api: { getSession: async () => ({ user: { id: 'ada' } }) },
            } as unknown as PostdotAuth
            const app = createAssistantRoutes({ auth, runtime })
            const post = (path: string, body: object) =>
                app.handle(
                    new Request(`http://localhost/api/assistant${path}`, {
                        method: 'POST',
                        headers: { cookie: 'session=test', 'content-type': 'application/json' },
                        body: JSON.stringify(body),
                    })
                )
            const { id } = (await (await post('/conversations', {})).json()) as { id: string }
            const sent = await post(`/messages?conversationId=${id}`, { text: 'Look at it' })
            expect(sent.status).toBe(200)
            const { offered, last } = await answered.promise
            expect(offered).toContain('edit_design')
            expect(offered.includes('see_design')).toBe(images)
            expect(last.includes(`data:image/webp;base64,${btoa('PNG')}`)).toBe(images)
        } finally {
            await runtime.close()
            await provider.stop(true)
            await rm(directory, { recursive: true, force: true })
            await closeTestDatabase(database)
        }
    })

test('a drawing is taken apart although a model put its fields one level too deep', async () => {
    const { api, calls } = fakeApi()
    const svg = '<svg viewBox="0 0 9 9"><path d="M0 0h9v9z"/></svg>'
    const changes = [
        { do: 'page', layer: { width: 1080, color: '#fdf3e3' } },
        { do: 'add', layer: { kind: 'vector', x: 20, split: true, vector: { svg } } },
    ]
    await run('edit_design', { name: 'Fox', changes }, api)
    expect(calls.at(-1)?.body).toEqual({
        name: 'Fox',
        changes: [
            { do: 'page', width: 1080, color: '#fdf3e3' },
            { do: 'add', split: true, layer: { kind: 'vector', x: 20, svg } },
        ],
    })
})
