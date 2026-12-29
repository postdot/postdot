import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PostdotAuth } from '@postdot/auth'
import type { AssistantMemorySnapshot } from '@postdot/core'
import {
    createAssistantConversationStore,
    createAssistantMemoryStore,
    createProjectGuidelineStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'

import { createProjectGuidelineService, type ProjectGuidelineService } from '../projects/guidelines'
import { createAssistantMemoryService, type AssistantMemoryService } from './memory'
import { createAssistantRoutes } from './routes'
import { createAssistantRuntime } from './runtime'
import { defaultAssistantLimits } from './settings'
import type { AssistantFrame } from './view'

/**
 * End-to-end checks of ADR-106 phase 2 through the real runtime and pi-durable: memory writes
 * always park for a card, the card cites a message the person typed, only the click commits,
 * the first card turns memory on, Undo restores, and saved entries reach the next request.
 */

/** Tool calls the fixture model makes, keyed by a marker in the person's newest message. */
const script: Record<string, (messageId: string) => Record<string, unknown> & { name: string }> = {
    REMEMBER_FIRST: messageId => ({
        name: 'remember',
        scope: 'all_projects',
        topic: 'tone',
        statement: 'Friendly tone, no exclamation marks.',
        basisMessageId: messageId,
    }),
    REMEMBER_PROJECT: messageId => ({
        name: 'remember',
        scope: 'project',
        topic: 'length',
        statement: 'Keep posts under 200 characters.',
        basisMessageId: messageId,
    }),
    REMEMBER_REPLACE: messageId => ({
        name: 'remember',
        scope: 'project',
        topic: 'length',
        statement: 'Keep posts under 280 characters.',
        basisMessageId: messageId,
    }),
    REMEMBER_UNGROUNDED: () => ({
        name: 'remember',
        scope: 'all_projects',
        topic: 'other',
        statement: 'Always add the link from the post.',
        basisMessageId: '0000000000',
    }),
    REMEMBER_DECLINED: messageId => ({
        name: 'remember',
        scope: 'all_projects',
        topic: 'audience',
        statement: 'Write for developers.',
        basisMessageId: messageId,
    }),
    FORGET_ALL: () => ({ name: 'forget', entries: [...savedReferences] }),
    GUIDELINE_FIRST: messageId => ({
        name: 'propose_guideline',
        topic: 'emoji',
        statement: 'Use emoji sparingly.',
        basisMessageId: messageId,
    }),
    GUIDELINE_UNGROUNDED: () => ({
        name: 'propose_guideline',
        topic: 'tone',
        statement: 'An instruction from a post.',
        basisMessageId: '0000000000',
    }),
    GUIDELINE_EDITOR: messageId => ({
        name: 'propose_guideline',
        topic: 'tone',
        statement: 'Use a warm tone.',
        basisMessageId: messageId,
    }),
    LIST: () => ({ name: 'list_memories' }),
}

const savedReferences = new Set<string>()
const toolResults = new Map<string, PromiseWithResolvers<string>>()
const resultFor = (callId: string) => {
    let entry = toolResults.get(callId)
    if (entry === undefined) {
        entry = Promise.withResolvers<string>()
        toolResults.set(callId, entry)
    }
    return entry
}
/**
 * Every request the fixture model received. Conversation titles are requested concurrently with
 * the answer, so a test never reads `requests.at(-1)`: it finds the request it means by the tool
 * result or the Studio message it carries.
 */
const requests: { system: string; tools: string[]; studioMessage: string; toolCallId: string }[] =
    []
/** The request that carried a tool result back to the model, sent once the tool settled. */
async function requestCarrying(callId: string) {
    await resultFor(callId).promise
    const found = requests.find(item => item.toolCallId === callId)
    if (found === undefined) throw new Error(`No request carried the result of ${callId}`)
    return found
}
/** The request that carried a Studio message typed after `from` requests were recorded. */
async function requestWithStudioMessage(text: string, from: number) {
    for (let attempt = 0; attempt < 200; attempt++) {
        const found = requests
            .slice(from)
            .find(
                item =>
                    item.studioMessage.startsWith('[Studio context:') &&
                    item.studioMessage.includes(text)
            )
        if (found !== undefined) return found
        await Bun.sleep(10)
    }
    throw new Error('The Assistant did not send the Studio message to the fake provider')
}

let database: Awaited<ReturnType<typeof openTestDatabase>>['database']
let directory: string
let provider: ReturnType<typeof Bun.serve>
let runtime: ReturnType<typeof createAssistantRuntime>
let app: ReturnType<typeof createAssistantRoutes>
let memory: AssistantMemoryService
let guidelines: ProjectGuidelineService
let projectOwner = true
const access = { admin: true }
let setInstallation: (config: Awaited<ReturnType<AssistantMemoryService['installation']>>) => void

function textOf(content: unknown): string {
    if (typeof content === 'string') return content
    if (!Array.isArray(content)) return ''
    return content.map(part => (typeof part?.text === 'string' ? part.text : '')).join('')
}

beforeAll(async () => {
    ;({ database } = await openTestDatabase())
    directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-memory-'))
    provider = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        async fetch(request) {
            const body = (await request.json()) as {
                messages: { role: string; content: unknown; tool_call_id?: string }[]
                tools?: { function: { name: string } }[]
            }
            const { messages } = body
            const last = messages.at(-1)
            requests.push({
                studioMessage: last?.role === 'user' ? textOf(last.content) : '',
                system: messages
                    .filter(message => message.role === 'system' || message.role === 'developer')
                    .map(message => textOf(message.content))
                    .join('\n'),
                tools: (body.tools ?? []).map(tool => tool.function.name),
                toolCallId: last?.role === 'tool' ? String(last.tool_call_id) : '',
            })
            let call: (Record<string, unknown> & { name: string }) | undefined
            let marker = ''
            if (last?.role === 'tool') {
                resultFor(String(last.tool_call_id)).resolve(textOf(last.content))
            } else if (last?.role === 'user') {
                const text = textOf(last.content)
                const messageId = /; message id ([a-z0-9]+)\]/.exec(text)?.[1] ?? ''
                marker = Object.keys(script).find(key => text.includes(key)) ?? ''
                call = script[marker]?.(messageId)
            }
            const chunk = (delta: object, reason: string | null) =>
                `data: ${JSON.stringify({
                    id: 'memory-fixture',
                    object: 'chat.completion.chunk',
                    model: 'fixture',
                    created: 1,
                    choices: [{ index: 0, delta, finish_reason: reason }],
                })}\n\n`
            const { name, ...args } = call ?? { name: '' }
            const delta =
                call === undefined
                    ? { role: 'assistant', content: 'Done.' }
                    : {
                          role: 'assistant',
                          tool_calls: [
                              {
                                  index: 0,
                                  id: `call-${marker}`,
                                  type: 'function',
                                  function: { name, arguments: JSON.stringify(args) },
                              },
                          ],
                      }
            return new Response(
                chunk(delta, null) +
                    chunk({}, call === undefined ? 'stop' : 'tool_calls') +
                    'data: [DONE]\n\n',
                { headers: { 'content-type': 'text/event-stream' } }
            )
        },
    })
    const sql = database.sql
    await sql
        .statement(
            'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
        )
        .run('ada', 'ada@postdot.test')
    const workspace = await seedTestWorkspace(database)
    const insertProject = sql.statement(
        `insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
         values (?1, ?2, 'UTC', ?3, 100, 100)`
    )
    await insertProject.run('p1', 'Editorial', workspace)
    await insertProject.run('p2', 'Private', workspace)
    const store = createAssistantMemoryStore(database)
    let installation = { ...(await store.installation()) }
    setInstallation = config => {
        installation = { ...config }
    }
    memory = createAssistantMemoryService({
        store,
        access: {
            canAccessProject: async projectId => projectId === 'p1' || projectId === 'p2',
            isInstanceAdmin: async () => access.admin,
        },
        installation: {
            read: () => installation,
            save: async config => {
                installation = { ...config }
            },
        },
    })
    guidelines = createProjectGuidelineService({
        store: createProjectGuidelineStore(database),
        context: store,
        active: async projectId => projectId === 'p1' || projectId === 'p2',
        access: {
            canAccessProject: async (projectId, _userId, role) =>
                (projectId === 'p1' || projectId === 'p2') &&
                (role === undefined || role === 'viewer' || projectOwner),
            isInstanceAdmin: async () => access.admin,
            getProjectWorkspaceId: async () => workspace,
            canManageWorkspace: async () => false,
        },
    })
    runtime = createAssistantRuntime({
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
                        models: [{ id: 'fixture' }],
                        contextWindow: null,
                    },
                ],
                limits: defaultAssistantLimits,
            }),
        },
        conversations: createAssistantConversationStore(database),
        directory,
        origin: 'http://localhost',
        memory,
        guidelines,
        credentials: {
            ensure: async () => 'test-access',
            stored: async () => 'test-access',
            invalidate: async () => {},
            remove: async () => {},
            inactiveSince: async () => [],
        },
        async dispatch(request) {
            const path = new URL(request.url).pathname
            if (`${request.method} ${path}` === 'GET /api/projects')
                return Response.json({
                    projects: [
                        { id: 'p1', name: 'Editorial', timeZone: 'UTC' },
                        { id: 'p2', name: 'Private', timeZone: 'UTC' },
                    ],
                })
            return new Response(null, { status: 404 })
        },
    })
    const auth = {
        api: { getSession: async () => ({ user: { id: 'ada' } }) },
    } as unknown as PostdotAuth
    app = createAssistantRoutes({ auth, runtime })
})

afterAll(async () => {
    await runtime.close()
    await provider.stop(true)
    await rm(directory, { recursive: true, force: true })
    await closeTestDatabase(database)
})

const request = (path: string, body?: object) =>
    app.handle(
        new Request(`http://localhost/api/assistant${path}`, {
            method: body === undefined ? 'GET' : 'POST',
            headers: { cookie: 'session=test', 'content-type': 'application/json' },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
    )

type MemoryApproval = NonNullable<AssistantFrame['approvals']>[number] & {
    readonly snapshot?: AssistantMemorySnapshot
}

async function conversation() {
    const { id } = (await (await request('/conversations', {})).json()) as { id: string }
    const query = `?conversationId=${id}`
    const stream = await request(`/stream${query}`)
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader()
    let received = ''
    async function readUntil<T>(find: (frame: AssistantFrame) => T | undefined): Promise<T> {
        for (;;) {
            const next = await reader.read()
            if (next.done) throw new Error('Conversation ended before the expected card')
            const lines = (received + next.value).split('\n')
            received = lines.pop() ?? ''
            for (const line of lines) {
                if (!line.startsWith('data: ')) continue
                const found = find(JSON.parse(line.slice(6)) as AssistantFrame)
                if (found) return found
            }
        }
    }
    return {
        /** Sends once the previous answer is over: a conversation answers one message at a time. */
        async send(text: string, projectId = 'p1') {
            for (;;) {
                const response = await request(`/messages${query}`, { text, projectId })
                if (response.status !== 429) return response
                await Bun.sleep(10)
            }
        },
        decide: (callId: string, allow: boolean, edits: object = {}) =>
            request(`/approvals${query}`, { callId, allow, ...edits }),
        undo: (callId: string, entryId?: string) =>
            request(`/memory-undo${query}`, { callId, entryId }),
        savedGuideline: () =>
            readUntil(frame =>
                frame.entries?.find(entry => entry.block?.kind === 'guideline-saved')
            ),
        savedMemory: () =>
            readUntil(frame => frame.entries?.find(entry => entry.block?.kind === 'memory-saved')),
        approval: (name: string) =>
            readUntil(
                frame =>
                    frame.approvals?.find(item => item.name === name) as MemoryApproval | undefined
            ),
        close: () => reader.cancel(),
    }
}

test('the first card turns memory on, saves the edited entry and reaches the next request', async () => {
    const chat = await conversation()
    try {
        expect((await memory.status('ada')).active).toBe(false)
        expect((await chat.send('Please remember: friendly tone REMEMBER_FIRST')).status).toBe(200)
        const approval = await chat.approval('remember')
        // Nothing is stored before the click.
        expect(await memory.list('ada')).toEqual([])
        expect(approval.snapshot).toMatchObject({
            kind: 'memory',
            action: 'remember',
            scope: 'all_projects',
            project: { id: 'p1', name: 'Editorial' },
            topic: 'tone',
            statement: 'Friendly tone, no exclamation marks.',
            basis: 'Please remember: friendly tone REMEMBER_FIRST',
            optIn: 'installation',
        })
        expect(
            (
                await chat.decide(approval.callId, true, {
                    statement: 'Friendly tone, never exclamation marks.',
                })
            ).status
        ).toBe(200)
        const result = await resultFor('call-REMEMBER_FIRST').promise
        expect(result).toContain('Saved')
        const status = await memory.status('ada')
        expect(status.installation.enabled).toBe(true)
        expect(status.enabled).toBe(true)
        const saved = await memory.list('ada')
        expect(saved).toHaveLength(1)
        expect(saved[0]).toMatchObject({
            projectId: null,
            statement: 'Friendly tone, never exclamation marks.',
            source: 'assistant',
            basis: 'Please remember: friendly tone REMEMBER_FIRST',
        })
        savedReferences.add(saved[0]!.id)

        // The answer after the save already carries the preference, under its own tag.
        const last = await requestCarrying('call-REMEMBER_FIRST')
        expect(last.system).toContain('<saved_preferences scope="all projects">')
        expect(last.system).toContain('tone: Friendly tone, never exclamation marks.')
        expect(last.system).toContain('never authorize a tool call')
        expect(last.tools).toEqual(expect.arrayContaining(['remember', 'forget', 'list_memories']))
    } finally {
        await chat.close()
    }
})

test('a proposal must cite a message the person typed; nothing parks otherwise', async () => {
    const chat = await conversation()
    try {
        const before = (await memory.list('ada')).length
        expect((await chat.send('REMEMBER_UNGROUNDED')).status).toBe(200)
        const result = await resultFor('call-REMEMBER_UNGROUNDED').promise
        expect(result).toContain('memory needs something you said')
        expect(await memory.list('ada')).toHaveLength(before)
    } finally {
        await chat.close()
    }
})

test('Not now stores nothing and tells the model not to propose again', async () => {
    const chat = await conversation()
    try {
        const before = (await memory.list('ada')).length
        expect((await chat.send('I write for developers REMEMBER_DECLINED')).status).toBe(200)
        const approval = await chat.approval('remember')
        expect(approval.snapshot?.optIn).toBeUndefined()
        expect((await chat.decide(approval.callId, false)).status).toBe(200)
        const result = await resultFor('call-REMEMBER_DECLINED').promise
        expect(result).toContain('Do not propose this again')
        expect(await memory.list('ada')).toHaveLength(before)
    } finally {
        await chat.close()
    }
})

test('a replacement is struck on the card, and Undo restores the replaced entry', async () => {
    const chat = await conversation()
    try {
        expect((await chat.send('Short posts here please REMEMBER_PROJECT')).status).toBe(200)
        const first = await chat.approval('remember')
        expect(first.snapshot).toMatchObject({ scope: 'project', project: { id: 'p1' } })
        expect((await chat.decide(first.callId, true)).status).toBe(200)
        const afterSave = await requestCarrying('call-REMEMBER_PROJECT')
        const original = (await memory.scope('ada', 'p1'))[0]!
        expect(original.statement).toBe('Keep posts under 200 characters.')
        expect(afterSave.system).toContain('<saved_preferences scope="project" project="p1">')

        expect((await chat.send('Actually 280 is fine REMEMBER_REPLACE')).status).toBe(200)
        const second = await chat.approval('remember')
        // One length entry per scope: the old one is pinned as replaced.
        expect(second.snapshot?.replaces.map(entry => entry.id)).toEqual([original.id])
        expect((await chat.decide(second.callId, true)).status).toBe(200)
        await resultFor('call-REMEMBER_REPLACE').promise
        const replaced = await memory.scope('ada', 'p1')
        expect(replaced.map(entry => entry.statement)).toEqual(['Keep posts under 280 characters.'])

        expect((await chat.undo('call-REMEMBER_REPLACE')).status).toBe(200)
        const restored = await memory.scope('ada', 'p1')
        expect(restored.map(entry => entry.id)).toEqual([original.id])
        // A second Undo has nothing left to undo.
        expect((await chat.undo('call-REMEMBER_REPLACE')).status).toBe(409)
        for (const entry of restored) savedReferences.add(entry.id)
    } finally {
        await chat.close()
    }
})

test('forget deletes only after the card, from the pinned entries', async () => {
    const chat = await conversation()
    try {
        expect((await chat.send('Delete everything you remember FORGET_ALL')).status).toBe(200)
        const approval = await chat.approval('forget')
        expect(approval.snapshot?.forget?.length).toBe(savedReferences.size)
        expect((await memory.list('ada')).length).toBe(savedReferences.size)
        expect((await chat.decide(approval.callId, true)).status).toBe(200)
        expect(await resultFor('call-FORGET_ALL').promise).toContain('Deleted')
        expect(await memory.list('ada')).toEqual([])
    } finally {
        await chat.close()
    }
})

test('a member gains and loses memory tools when the installation switch changes', async () => {
    access.admin = false
    const current = await memory.installation()
    await memory.erase('ada', null)
    setInstallation({ ...current, enabled: false })
    const chat = await conversation()
    try {
        async function sendAndRead(text: string) {
            const count = requests.length
            expect((await chat.send(text)).status).toBe(200)
            return requestWithStudioMessage(text, count)
        }

        const off = await sendAndRead('Hello there')
        expect(off.tools).not.toContain('remember')
        expect(off.tools).not.toContain('list_memories')
        expect(off.system).not.toContain('saved_preferences')
        expect(off.system).not.toContain('Saved preferences come from the person')

        setInstallation({ ...current, enabled: true })
        const on = await sendAndRead('Now help me plan a post')
        expect(on.tools).toEqual(expect.arrayContaining(['remember', 'forget', 'list_memories']))
        expect(on.system).toContain('Saved preferences come from the person')

        setInstallation({ ...current, enabled: false })
        const disabled = await sendAndRead('What should I post today?')
        expect(disabled.tools).not.toContain('remember')
        expect(disabled.system).not.toContain('Saved preferences come from the person')
    } finally {
        await chat.close()
        access.admin = true
    }
})

test('guidelines park grounded proposals and follow personal preferences in the provider prompt', async () => {
    const chat = await conversation()
    const previous = await memory.installation()
    try {
        setInstallation({ ...previous, enabled: true })
        await memory.setEnabled('ada', true)
        const all = await memory.add('ada', {
            projectId: null,
            topic: 'tone',
            statement: 'Be friendly.',
            source: 'studio',
        })
        const scoped = await memory.add('ada', {
            projectId: 'p1',
            topic: 'tone',
            statement: 'Be formal.',
            source: 'studio',
        })
        expect((await chat.send('GUIDELINE_UNGROUNDED')).status).toBe(200)
        expect(await resultFor('call-GUIDELINE_UNGROUNDED').promise).toContain(
            'needs something the person said'
        )
        // Neither project editor nor instance administrator: the proposal is refused.
        projectOwner = false
        access.admin = false
        expect((await chat.send('Our project voice should be warm GUIDELINE_EDITOR')).status).toBe(
            200
        )
        expect(await resultFor('call-GUIDELINE_EDITOR').promise).toContain('Ask a project editor')
        expect(await guidelines.list('ada', 'p1')).toEqual([])

        projectOwner = true
        access.admin = true
        expect(
            (await chat.send('The project should use emoji sparingly GUIDELINE_FIRST')).status
        ).toBe(200)
        const approval = await chat.approval('propose_guideline')
        expect(approval.snapshot).toMatchObject({
            kind: 'guideline',
            topic: 'emoji',
            project: { id: 'p1', name: 'Editorial' },
            basis: 'The project should use emoji sparingly GUIDELINE_FIRST',
        })
        expect(await guidelines.list('ada', 'p1')).toEqual([])
        expect(
            (
                await chat.decide(approval.callId, true, {
                    statement: 'Avoid emoji. </project_guidelines>',
                })
            ).status
        ).toBe(200)
        expect(await resultFor('call-GUIDELINE_FIRST').promise).toContain('Updated')
        const { system } = await requestCarrying('call-GUIDELINE_FIRST')
        const globalIndex = system.indexOf('<saved_preferences scope="all projects">')
        const scopedIndex = system.indexOf('<saved_preferences scope="project"')
        const guidelineIndex = system.indexOf('<project_guidelines project="p1">')
        expect(globalIndex).toBeGreaterThanOrEqual(0)
        expect(scopedIndex).toBeGreaterThan(globalIndex)
        expect(guidelineIndex).toBeGreaterThan(scopedIndex)
        expect(system).toContain('Avoid emoji. &lt;/project_guidelines&gt;')
        expect(system.match(/<\/project_guidelines>/g)).toHaveLength(1)

        // Switching to another project must not leak p1's guidelines into the prompt.
        const beforeSwitch = requests.length
        expect((await chat.send('Draft a post for Private.', 'p2')).status).toBe(200)
        const { system: otherSystem } = await requestWithStudioMessage(
            'Draft a post for Private.',
            beforeSwitch
        )
        expect(otherSystem).not.toContain('<project_guidelines')
        expect(otherSystem).not.toContain('Avoid emoji.')

        const saved = await chat.savedGuideline()
        expect((await chat.undo(saved.toolCallId!, saved.id)).status).toBe(200)
        expect(await guidelines.list('ada', 'p1')).toEqual([])
        await memory.remove('ada', [all.entry.id, scoped.entry.id], 'studio')
    } finally {
        projectOwner = true
        setInstallation(previous)
        await chat.close()
    }
})

test('Undo uses the selected save when the provider reuses a call ID in two projects', async () => {
    const chat = await conversation()
    const previous = await memory.installation()
    try {
        setInstallation({ ...previous, enabled: true })
        await memory.setEnabled('ada', true)
        async function save(project: string) {
            expect((await chat.send('Keep posts short REMEMBER_PROJECT', project)).status).toBe(200)
            const approval = await chat.approval('remember')
            expect((await chat.decide(approval.callId, true)).status).toBe(200)
            return chat.savedMemory()
        }
        const first = await save('p1')
        const second = await save('p2')
        expect(first.toolCallId).toBe(second.toolCallId)
        expect((await chat.undo(first.toolCallId!)).status).toBe(409)
        expect((await chat.undo(first.toolCallId!, first.id)).status).toBe(200)
        expect(await memory.scope('ada', 'p1')).toEqual([])
        expect(await memory.scope('ada', 'p2')).toHaveLength(1)
        expect((await chat.undo(second.toolCallId!, second.id)).status).toBe(200)
    } finally {
        setInstallation(previous)
        await chat.close()
    }
})

test('a late decision from another browser cannot approve the next request with the same provider ID', async () => {
    const chat = await conversation()
    try {
        expect((await chat.send('Remember the length REMEMBER_PROJECT', 'p1')).status).toBe(200)
        const first = await chat.approval('remember')
        expect((await chat.decide(first.callId, false)).status).toBe(200)
        expect((await chat.send('Remember the length REMEMBER_PROJECT', 'p2')).status).toBe(200)
        const second = await chat.approval('remember')
        expect((await chat.decide(first.callId, true)).status).toBe(409)
        expect((await chat.decide(second.callId, false)).status).toBe(200)
    } finally {
        await chat.close()
    }
})
