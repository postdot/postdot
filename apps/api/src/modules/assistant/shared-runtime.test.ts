import { expect, it } from 'bun:test'

import {
    createAccessStore,
    createAssistantMemoryStore,
    createProjectGuidelineStore,
    createSharedAssistantApprovalStore,
    createSharedAssistantConversationStore,
    createSharedAssistantTurnStore,
    createSharedProjectMemoryStore,
    type SharedAssistantPrincipal,
} from '@postdot/db'
import { createInstallationLabsSettingsStore } from '@postdot/db'
import { openTestDatabase, seedWorkspaceMember } from '@postdot/db/testing'

import { createProjectGuidelineService, GuidelineError } from '../projects/guidelines'
import type { AssistantActiveConfig } from './settings'
import type { SharedModelRequest } from './shared-context'
import { createSharedAssistantRuntime, type SharedModelReply } from './shared-runtime'

const owner = { userId: 'owner' }
const editor = { userId: 'editor' }
const sharedLabs = 'shared-assistant-conversations'
const personalOwnerMarker = 'PERSONAL-OWNER-TONE-MARKER'
const personalEditorMarker = 'PERSONAL-EDITOR-EMOJI-MARKER'
const foreignConversationMarker = 'OTHER-CONVERSATION-MARKER'
const privateTranscriptMarker = 'PRIVATE-TRANSCRIPT-MARKER'

const activeSettings: AssistantActiveConfig = {
    defaultConnectionId: 'connection',
    defaultModel: 'model',
    connections: [
        {
            id: 'connection',
            provider: 'openai-compatible',
            label: 'Fixture',
            baseUrl: 'http://127.0.0.1:1/v1',
            models: [{ id: 'model' }],
            contextWindow: 32_000,
        },
    ],
    limits: { maxRunning: 4, maxTurns: 12, answerTimeoutSeconds: 120, retentionDays: 90 },
}

async function openFixture() {
    const opened = await openTestDatabase()
    const { database } = opened
    const { sql } = database
    let time = 1_000
    let created = 0
    const now = () => time
    await sql
        .statement('insert into "user" (id, name, email) values (?1, ?1, ?2)')
        .run(owner.userId, 'owner@postdot.test')
    const access = createAccessStore(database, { now })
    await access.claimFirstAccount(owner)
    const workspace = (await access.getDefaultWorkspace())!
    const insertProject = sql.statement(
        `insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
         values (?1, ?2, 'UTC', ?3, 100, 100)`
    )
    await insertProject.run('project-a', 'Launch', workspace.id)
    await insertProject.run('project-b', 'Docs', workspace.id)
    await insertProject.run('project-c', 'Elsewhere', workspace.id)
    for (const projectId of ['project-a', 'project-b', 'project-c'])
        await access.ensureProjectOwnerMembership({ projectId, ...owner })
    async function addUser(userId: string) {
        await sql
            .statement('insert into "user" (id, name, email) values (?1, ?1, ?2)')
            .run(userId, `${userId}@postdot.test`)
        await sql
            .statement(
                `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
                 values (?1, ?1, 'member', 'enabled', 1, 1)`
            )
            .run(userId)
        await seedWorkspaceMember(database, workspace.id, userId)
    }
    await addUser(editor.userId)
    await access.grantProjectUserAccess({
        projectId: 'project-a',
        userId: editor.userId,
        role: 'editor',
    })
    const labs = createInstallationLabsSettingsStore(database, { now })
    await labs.write([{ id: sharedLabs, enabled: true }])
    const conversations = createSharedAssistantConversationStore(database)
    const turns = createSharedAssistantTurnStore(database, { now })
    const memory = createSharedProjectMemoryStore(database, { now })
    const approvals = createSharedAssistantApprovalStore(database, {
        now,
        labsEnabled: () => labs.isEnabled(sharedLabs),
    })
    const memoryStore = createAssistantMemoryStore(database)
    const guidelines = createProjectGuidelineService({
        store: createProjectGuidelineStore(database),
        access,
        context: memoryStore,
        active: async () => true,
    })

    async function conversation(scope: Parameters<typeof conversations.create>[1]['scope']) {
        created += 1
        return (await conversations.create(
            owner,
            {
                title: `Launch ${created}`,
                connectionId: 'connection',
                model: 'model',
                reasoningLevel: null,
                scope,
            },
            now()
        ))!
    }

    /** Distinct personal state for both authors, so leakage would be visible in the request. */
    async function seedPersonalState() {
        for (const [userId, marker] of [
            [owner.userId, personalOwnerMarker],
            [editor.userId, personalEditorMarker],
        ] as const) {
            await sql
                .statement(
                    `insert into assistant_memories
                    (id, user_id, project_id, topic, statement, source, revision, created_at, updated_at)
                 values (?1, ?2, 'project-a', 'tone', ?3, 'studio', 1, 100, 100)`
                )
                .run(`memory-${userId}`, userId, marker)
            await sql
                .statement(
                    `insert into assistant_memory_settings (user_id, enabled, updated_at)
                     values (?1, 1, 100)`
                )
                .run(userId)
            await sql
                .statement(
                    `insert into assistant_conversations
                    (user_id, id, title, model, created_at, updated_at, last_message_at)
                 values (?1, ?2, ?3, 'model', 100, 100, 100)`
                )
                .run(userId, `private-${userId}`, privateTranscriptMarker)
        }
    }

    const requests: SharedModelRequest[] = []
    const executed: {
        readonly name: string
        readonly arguments: Readonly<Record<string, unknown>>
    }[] = []
    /** A runtime instance; two of them model a restart of the leader. */
    function runtime(
        options: {
            replies?: SharedModelReply[]
            settings?: AssistantActiveConfig | undefined
            execute?: (call: {
                readonly name: string
                readonly arguments: Readonly<Record<string, unknown>>
            }) => Promise<{ readonly text: string; readonly details?: unknown }>
        } = {}
    ) {
        const queue = [...(options.replies ?? [])]
        return createSharedAssistantRuntime({
            turns,
            memory,
            approvals,
            settings: {
                current: () => ('settings' in options ? options.settings : activeSettings),
            },
            model: {
                async complete(request) {
                    requests.push(request)
                    return queue.shift() ?? { text: 'Here is the answer.' }
                },
            },
            conversation: async (author: SharedAssistantPrincipal, id: string) => {
                const live = await conversations.read({ userId: author.userId }, id)
                if (live === null) return null
                return {
                    id: live.id,
                    title: live.title,
                    connectionId: live.connectionId,
                    model: live.model,
                    scope: live.scope,
                    scopeHistory: live.scopeHistory.map(entry => entry.scope),
                    editableProjects: live.editableProjects,
                }
            },
            projects: async ids => {
                const names = new Map([
                    ['project-a', 'Launch'],
                    ['project-b', 'Docs'],
                    ['project-c', 'Elsewhere'],
                ])
                return ids.flatMap(id => {
                    const name = names.get(id)
                    return name === undefined ? [] : [{ id, name }]
                })
            },
            channels: async () => [],
            targetRevision: async () => null,
            execute: async call => {
                executed.push(call)
                return options.execute === undefined
                    ? { text: `${call.name} returned nothing.` }
                    : await options.execute(call)
            },
            now,
        })
    }

    return {
        database,
        sql,
        access,
        conversations,
        turns,
        memory,
        approvals,
        guidelines,
        conversation,
        seedPersonalState,
        requests,
        executed,
        runtime,
        advance: (elapsed: number) => {
            time += elapsed
        },
        close: () => opened.close(),
    }
}

type Fixture = Awaited<ReturnType<typeof openFixture>>

async function admit(
    fixture: Fixture,
    conversationId: string,
    actor: { userId: string },
    content: string
) {
    const result = await fixture.turns.admit(
        actor,
        conversationId,
        `${actor.userId}-${content.slice(0, 12)}`,
        content
    )
    if (result.kind !== 'accepted') throw new Error(`admit ${result.kind}`)
    return result
}

it('captures two authors’ requests with no personal settings, memory or private transcript', async () => {
    const fixture = await openFixture()
    try {
        const conversationId = await fixture.conversation({
            kind: 'project',
            projectId: 'project-a',
        })
        await fixture.seedPersonalState()
        const runtime = fixture.runtime()

        await admit(fixture, conversationId, owner, 'Draft the launch post.')
        expect(await runtime.run(conversationId)).toMatchObject({ kind: 'completed' })
        await admit(fixture, conversationId, editor, 'Add a line about pricing.')
        expect(await runtime.run(conversationId)).toMatchObject({ kind: 'completed' })

        expect(fixture.requests).toHaveLength(2)
        const captured = JSON.stringify(fixture.requests)
        for (const marker of [
            personalOwnerMarker,
            personalEditorMarker,
            foreignConversationMarker,
            privateTranscriptMarker,
            'saved_preferences',
            '[Studio context:',
            'assistant_memories',
        ])
            expect(captured).not.toContain(marker)

        // What it does carry: both authors by escaped name and id, and the shared transcript.
        const second = fixture.requests[1]!
        expect(second.sources).toEqual([
            'core_instructions',
            'conversation_scope',
            'shared_transcript',
            'project_guidelines',
        ])
        expect(second.messages[0]?.content).toContain('(id owner) wrote:')
        expect(second.messages.at(-1)?.content).toContain('(id editor) wrote:')
        expect(
            second.messages.some(message => message.content.includes('Draft the launch post.'))
        ).toBe(true)
    } finally {
        await fixture.close()
    }
})

it('never carries another conversation’s transcript or summary', async () => {
    const fixture = await openFixture()
    try {
        const first = await fixture.conversation({ kind: 'project', projectId: 'project-a' })
        const second = await fixture.conversation({ kind: 'project', projectId: 'project-a' })
        const runtime = fixture.runtime()

        await admit(fixture, first, owner, foreignConversationMarker)
        expect(await runtime.run(first)).toMatchObject({ kind: 'completed' })
        await admit(fixture, second, owner, 'Only this conversation matters.')
        expect(await runtime.run(second)).toMatchObject({ kind: 'completed' })

        const secondRequest = fixture.requests.at(-1)!
        expect(JSON.stringify(secondRequest)).not.toContain(foreignConversationMarker)
        expect(secondRequest.messages.map(message => message.content).join('\n')).toContain(
            'Only this conversation matters.'
        )
    } finally {
        await fixture.close()
    }
})

it('fails cleanly without a provider request when the configured model is disabled', async () => {
    const fixture = await openFixture()
    try {
        const conversationId = await fixture.conversation({
            kind: 'project',
            projectId: 'project-a',
        })
        const runtime = fixture.runtime({
            settings: { ...activeSettings, connections: [] },
        })
        await admit(fixture, conversationId, owner, 'Draft the launch post.')
        expect(await runtime.run(conversationId)).toEqual({
            kind: 'model_unavailable',
            conversationId,
        })
        expect(fixture.requests).toHaveLength(0)
        const status = await fixture.sql
            .statement<{ status: string }, [string]>(
                'select status from assistant_shared_turns where conversation_id = ?'
            )
            .get(conversationId)
        expect(status?.status).toBe('failed')
    } finally {
        await fixture.close()
    }
})

it('refuses a tool call for a project or channel outside the conversation', async () => {
    const fixture = await openFixture()
    try {
        const conversationId = await fixture.conversation({
            kind: 'project',
            projectId: 'project-a',
        })
        const runtime = fixture.runtime({
            replies: [
                {
                    text: '',
                    toolCalls: [
                        {
                            callId: 'call-1',
                            name: 'create_draft',
                            arguments: { project: 'Elsewhere', title: 'Post' },
                        },
                        {
                            callId: 'call-2',
                            name: 'schedule_publications',
                            arguments: { project: 'Launch', channels: ['channel-b'] },
                        },
                    ],
                },
                { text: 'I could not do that here.' },
            ],
        })
        await admit(fixture, conversationId, owner, 'Post to the other project.')
        expect(await runtime.run(conversationId)).toMatchObject({ kind: 'completed' })

        const followUp = fixture.requests[1]!
        const refusal = followUp.messages.map(message => message.content).join('\n')
        expect(refusal).toContain('not part of this conversation')
        expect(refusal).toContain('channel-wide change is not available')
        expect(await fixture.approvals.pending(conversationId, 1)).toEqual([])
    } finally {
        await fixture.close()
    }
})

it('filters a mixed read result before the model sees it', async () => {
    const fixture = await openFixture()
    try {
        const conversationId = await fixture.conversation({
            kind: 'project',
            projectId: 'project-a',
        })
        const runtime = fixture.runtime({
            replies: [
                {
                    text: '',
                    toolCalls: [
                        {
                            callId: 'call-1',
                            name: 'list_publications',
                            arguments: { project: 'Launch' },
                        },
                    ],
                },
                { text: 'Only the launch publications are here.' },
            ],
            execute: async () => ({
                text: 'publications',
                details: {
                    publications: [
                        { id: 'inside-post', projectId: 'project-a', channelName: 'Bluesky' },
                        { id: 'foreign-post', projectId: 'project-c', channelName: 'Mastodon' },
                    ],
                },
            }),
        })
        await admit(fixture, conversationId, owner, 'Which publications are waiting?')
        expect(await runtime.run(conversationId)).toMatchObject({ kind: 'completed' })

        expect(fixture.executed.map(call => call.name)).toEqual(['list_publications'])
        const followUp = fixture.requests[1]!.messages.map(message => message.content).join('\n')
        expect(followUp).toContain('inside-post')
        expect(followUp).not.toContain('foreign-post')
    } finally {
        await fixture.close()
    }
})

it('withholds a tool result that is itself foreign or carries no structure to check', async () => {
    const fixture = await openFixture()
    try {
        const conversationId = await fixture.conversation({
            kind: 'project',
            projectId: 'project-a',
        })
        const runtime = fixture.runtime({
            replies: [
                {
                    text: '',
                    toolCalls: [
                        {
                            callId: 'call-1',
                            name: 'read_publication',
                            arguments: { project: 'Launch', publication: 'post-9' },
                        },
                        { callId: 'call-2', name: 'list_projects', arguments: {} },
                    ],
                },
                { text: 'Neither result belongs here.' },
            ],
            execute: async call =>
                call.name === 'read_publication'
                    ? {
                          text: 'post-9 of Elsewhere',
                          details: { id: 'post-9', projectId: 'project-c', title: 'Elsewhere' },
                      }
                    : { text: 'Launch (project-a)' },
        })
        await admit(fixture, conversationId, owner, 'What is waiting in the other project?')
        expect(await runtime.run(conversationId)).toMatchObject({ kind: 'completed' })

        const followUp = fixture.requests[1]!.messages.map(message => message.content).join('\n')
        // The foreign root object is refused rather than passed through, and the plain-text
        // result is refused because nothing about it can be checked against the audience.
        expect(followUp).toContain('outside this conversation')
        expect(followUp).toContain('not structured data')
        expect(followUp).not.toContain('post-9')
        expect(followUp).not.toContain('Elsewhere')
    } finally {
        await fixture.close()
    }
})

it('refuses an effect in a project its author only reads, and parks nothing', async () => {
    const fixture = await openFixture()
    try {
        // The same person edits project-a and only reads project-b, in one conversation.
        await fixture.access.grantProjectUserAccess({
            projectId: 'project-b',
            userId: editor.userId,
            role: 'viewer',
        })
        const conversationId = await fixture.conversation({
            kind: 'cross_project',
            projectIds: ['project-a', 'project-b'],
        })
        const runtime = fixture.runtime({
            replies: [
                {
                    text: '',
                    toolCalls: [
                        {
                            callId: 'call-1',
                            name: 'cancel_post',
                            arguments: { project: 'Docs', post: 'post-2' },
                        },
                    ],
                },
                { text: 'I can change the launch project only.' },
            ],
        })
        await admit(fixture, conversationId, editor, 'Cancel the docs post.')
        expect(await runtime.run(conversationId)).toMatchObject({ kind: 'completed' })

        // Nothing is parked, so no card can ever be approved for that project.
        expect(await fixture.approvals.pending(conversationId, 1)).toEqual([])
        expect(fixture.executed).toEqual([])
        const followUp = fixture.requests[1]!.messages.map(message => message.content).join('\n')
        expect(followUp).toContain('you can read that project but not change it')
    } finally {
        await fixture.close()
    }
})

it('resumes a parked approval across a restart and admits it once', async () => {
    const fixture = await openFixture()
    try {
        const conversationId = await fixture.conversation({
            kind: 'project',
            projectId: 'project-a',
        })
        const leader = fixture.runtime({
            replies: [
                {
                    text: '',
                    toolCalls: [
                        {
                            callId: 'call-1',
                            name: 'cancel_post',
                            arguments: { project: 'Launch', post: 'post-1' },
                        },
                    ],
                },
            ],
        })
        await admit(fixture, conversationId, owner, 'Schedule the launch post.')
        expect(await leader.run(conversationId)).toEqual({
            kind: 'awaiting_approval',
            conversationId,
            position: 1,
            callId: 'call-1',
        })
        expect((await fixture.approvals.pending(conversationId, 1)).length).toBe(1)

        // A second leader instance takes over after the lease lapses.
        fixture.advance(31_000)
        const successor = fixture.runtime()
        expect(await successor.decide(owner, conversationId, 1, 'call-1', true)).toMatchObject({
            kind: 'decided',
            allow: true,
        })
        expect(
            await successor.executeApproved({ conversationId, position: 1, callId: 'call-1' })
        ).toMatchObject({ kind: 'admitted', tool: 'cancel_post' })
        expect(
            await successor.executeApproved({ conversationId, position: 1, callId: 'call-1' })
        ).toEqual({ kind: 'gone' })
    } finally {
        await fixture.close()
    }
})

it('admits an approved effect at once, without waiting for the turn lease', async () => {
    const fixture = await openFixture()
    try {
        const conversationId = await fixture.conversation({
            kind: 'project',
            projectId: 'project-a',
        })
        const runtime = fixture.runtime({
            replies: [
                {
                    text: '',
                    toolCalls: [
                        {
                            callId: 'call-1',
                            name: 'cancel_post',
                            arguments: { project: 'Launch', post: 'post-1' },
                        },
                    ],
                },
            ],
        })
        await admit(fixture, conversationId, owner, 'Cancel the launch post.')
        expect(await runtime.run(conversationId)).toMatchObject({ kind: 'awaiting_approval' })

        // The clock never moves. Parking gave the lease back, so the author's own decision can
        // run the effect now instead of waiting out a lease nobody holds.
        expect(await runtime.decide(owner, conversationId, 1, 'call-1', true)).toMatchObject({
            kind: 'decided',
            allow: true,
        })
        expect(
            await runtime.executeApproved({ conversationId, position: 1, callId: 'call-1' })
        ).toMatchObject({ kind: 'admitted', tool: 'cancel_post' })
        expect(
            await runtime.executeApproved({ conversationId, position: 1, callId: 'call-1' })
        ).toEqual({ kind: 'gone' })
    } finally {
        await fixture.close()
    }
})

it('extends project guidelines from a collaborator message and lets a manager revert the entry', async () => {
    const fixture = await openFixture()
    try {
        const conversationId = await fixture.conversation({
            kind: 'project',
            projectId: 'project-a',
        })
        const runtime = fixture.runtime()
        await admit(fixture, conversationId, editor, 'Always keep posts under 200 characters.')
        expect(await runtime.run(conversationId)).toMatchObject({ kind: 'completed' })

        const stored = await fixture.memory.list('project-a')
        expect(stored).toHaveLength(1)
        expect(stored[0]).toMatchObject({
            createdBy: editor.userId,
            sourceConversationId: conversationId,
            topic: 'length',
        })

        // A message never widens its own request; the rule lands for the next turn.
        expect(fixture.requests[0]!.system).not.toContain('Always keep posts under 200 characters')
        await admit(fixture, conversationId, owner, 'Apply our project rules to this draft.')
        expect(await runtime.run(conversationId)).toMatchObject({ kind: 'completed' })
        expect(fixture.requests.at(-1)!.system).toContain('Always keep posts under 200 characters')

        // Only a project manager edits or deletes any entry, including another person's.
        const entry = stored[0]!
        await expect(
            fixture.guidelines.remove(editor.userId, 'project-a', entry.id, 'studio')
        ).rejects.toBeInstanceOf(GuidelineError)

        const reverted = await fixture.guidelines.save(
            owner.userId,
            'project-a',
            { statement: 'Keep posts under 400 characters.', source: 'studio' },
            { id: entry.id, revision: entry.revision }
        )
        expect(reverted.entry.statement).toBe('Keep posts under 400 characters.')
        expect(reverted.entry.updatedBy).toBe(owner.userId)
        expect(reverted.entry.createdBy).toBe(editor.userId)

        await fixture.guidelines.remove(owner.userId, 'project-a', entry.id, 'studio')
        expect(await fixture.memory.list('project-a')).toEqual([])
    } finally {
        await fixture.close()
    }
})
