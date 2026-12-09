import { expect, it } from 'bun:test'

import { createAccessStore } from './access-store'
import { createInstallationLabsSettingsStore } from './installation-labs-settings-store'
import { createManualStore } from './manual-store'
import { createSharedAssistantConversationStore } from './shared-assistant-conversation-store'
import { createSharedProjectMemoryStore } from './shared-assistant-memory-store'
import { createSharedAssistantTurnStore } from './shared-assistant-turn-store'
import { openTestDatabase, seedWorkspaceMember } from './testing'

const owner = { userId: 'owner' }
const editor = { userId: 'editor' }
const viewer = { userId: 'viewer' }
const sharedLabs = 'shared-assistant-conversations'

async function openFixture() {
    const opened = await openTestDatabase()
    const { database } = opened
    const { sql } = database
    let time = 100
    const now = () => time
    await sql
        .statement('insert into "user" (id, name, email) values (?1, ?1, ?2)')
        .run(owner.userId, 'owner@postdot.test')
    const access = createAccessStore(database, { now })
    await access.claimFirstAccount(owner)
    const workspace = (await access.getDefaultWorkspace())!
    const manual = createManualStore(database, { now })
    const project = await manual.createProject({
        name: 'Launch',
        subjectId: owner.userId,
        displayName: 'Owner',
        workspaceId: workspace.id,
    })
    await access.ensureProjectOwnerMembership({ projectId: project.project.id, ...owner })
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
        projectId: project.project.id,
        userId: editor.userId,
        role: 'editor',
    })
    await addUser(viewer.userId)
    await access.grantProjectUserAccess({
        projectId: project.project.id,
        userId: viewer.userId,
        role: 'viewer',
    })
    const labs = createInstallationLabsSettingsStore(database, { now })
    await labs.write([{ id: sharedLabs, enabled: true }])
    const conversations = createSharedAssistantConversationStore(database)
    const turns = createSharedAssistantTurnStore(database, { now })
    const conversationId = (await conversations.create(
        owner,
        {
            title: 'Launch',
            connectionId: 'connection',
            model: 'model',
            reasoningLevel: null,
            scope: { kind: 'project', projectId: project.project.id },
        },
        now()
    ))!
    const memory = createSharedProjectMemoryStore(database, { now })
    return {
        database,
        sql,
        access,
        projectId: project.project.id,
        conversations,
        turns,
        conversationId,
        memory,
        advance: (elapsed: number) => {
            time += elapsed
        },
        /** Accepts one message and answers it, so the next turn sees a committed transcript. */
        async post(actor: { userId: string }, sendId: string, content: string) {
            const admitted = await turns.admit(actor, conversationId, sendId, content)
            if (admitted.kind !== 'accepted') throw new Error(`admit ${admitted.kind}`)
            const claimed = (await turns.claimNext(conversationId))!
            expect(await turns.complete(claimed.run, 'Acknowledged.')).toBe(true)
            return admitted.id
        },
        /** Records one model-grounded rule, as the shared runtime does after the tool call. */
        record(
            messageId: string,
            authorId: string,
            topic: string,
            statement: string,
            channelIds?: readonly string[]
        ) {
            return memory.recordRule({
                conversationId,
                messageId,
                authorId,
                projectId: project.project.id,
                topic,
                statement,
                ...(channelIds === undefined ? {} : { channelIds }),
            })
        },
        close: () => opened.close(),
    }
}

it('records a rule from the author message with its provenance and replaces a repeat', async () => {
    const fixture = await openFixture()
    try {
        const { memory, post, projectId } = fixture
        const messageId = await post(owner, 'send-1', 'Always keep posts under 200 characters.')
        const first = await fixture.record(
            messageId,
            owner.userId,
            'length',
            'Keep posts under 200 characters.'
        )
        expect(first.kind).toBe('stored')
        if (first.kind !== 'stored') return
        expect(first.entry).toMatchObject({
            projectId,
            topic: 'length',
            source: 'assistant',
            sourceConversationId: fixture.conversationId,
            sourceRef: fixture.conversationId,
            basisMessageId: messageId,
            createdBy: owner.userId,
            updatedBy: owner.userId,
            revision: 1,
        })
        expect(first.entry.statement).toContain('200 characters')
        expect(first.entry.basis).toContain('Always keep posts under 200 characters.')

        // The same rule stated again replaces its entry instead of adding a near duplicate.
        const repeatId = await post(
            owner,
            'send-2',
            'Always keep posts under 200 characters please.'
        )
        const repeat = await fixture.record(
            repeatId,
            owner.userId,
            'length',
            'Keep posts under 200 characters.'
        )
        expect(repeat.kind).toBe('stored')
        if (repeat.kind !== 'stored') return
        expect(repeat.replaced).toBe(first.entry.id)
        expect((await memory.list(projectId)).length).toBe(1)
    } finally {
        await fixture.close()
    }
})

it('records one rule per collaborator, in their own language, and refuses other sources', async () => {
    const fixture = await openFixture()
    try {
        const { conversationId, memory, post, projectId } = fixture
        const ownerMessage = await post(
            owner,
            'send-1',
            'Never use exclamation marks in our posts.'
        )
        const editorMessage = await post(
            editor,
            'send-2',
            'pour ce projet on vouvoie, c’est du travail académique, vérifie toujours les faits avant de publier'
        )

        expect(
            (
                await fixture.record(
                    ownerMessage,
                    owner.userId,
                    'tone',
                    'Never use exclamation marks.'
                )
            ).kind
        ).toBe('stored')
        const french = await fixture.record(
            editorMessage,
            editor.userId,
            'tone',
            'Pour ce projet, on vouvoie ; toujours vérifier les faits avant de publier.'
        )
        expect(french.kind).toBe('stored')
        if (french.kind === 'stored') expect(french.entry.statement).toContain('vouvoie')
        const entries = await memory.list(projectId)
        expect(entries.map(entry => entry.createdBy).sort()).toEqual([editor.userId, owner.userId])

        // A stored message id that is not a user message writes nothing at all.
        const assistant = await fixture.sql
            .statement<{ id: string }, [string, number]>(
                `select id from assistant_shared_messages
                 where conversation_id = ?1 and position = ?2 and role = 'assistant'`
            )
            .get(conversationId, 1)
        expect(
            await fixture.record(
                assistant!.id,
                owner.userId,
                'tone',
                'Never use exclamation marks.'
            )
        ).toEqual({ kind: 'refused', reason: 'not_the_author' })

        // Another speaker's message, or a message from another conversation, is not a source.
        expect(
            await fixture.record(
                ownerMessage,
                editor.userId,
                'tone',
                'Never use exclamation marks.'
            )
        ).toEqual({ kind: 'refused', reason: 'not_the_author' })
        expect(
            await fixture.record(
                'a-message-from-another-conversation',
                owner.userId,
                'tone',
                'Never use exclamation marks.'
            )
        ).toEqual({ kind: 'refused', reason: 'not_the_author' })
        expect((await memory.list(projectId)).length).toBe(2)
    } finally {
        await fixture.close()
    }
})

it('applies the project-editor rule: editors write, viewers do not', async () => {
    const fixture = await openFixture()
    try {
        const { memory, projectId } = fixture
        expect(await memory.canEditProject(owner.userId, projectId)).toBe(true)
        expect(await memory.canEditProject(editor.userId, projectId)).toBe(true)
        expect(await memory.canEditProject(viewer.userId, projectId)).toBe(false)
        expect(await memory.canEditProject('a stranger', projectId)).toBe(false)
    } finally {
        await fixture.close()
    }
})

it('refuses credential statements and keeps guidelines full', async () => {
    const fixture = await openFixture()
    try {
        const { memory, post, projectId } = fixture
        const credential = await post(owner, 'send-1', 'Always use these tokens for publishing.')
        expect(
            await fixture.record(
                credential,
                owner.userId,
                'format',
                'Always use postdot_pat_ABCDEFGH12345678 tokens.'
            )
        ).toEqual({ kind: 'refused', reason: 'invalid_statement' })
        expect(
            await fixture.record(credential, owner.userId, 'workflow', 'Always file tickets first.')
        ).toEqual({ kind: 'refused', reason: 'invalid_topic' })
        expect(await memory.list(projectId)).toEqual([])

        await fixture.database.sql
            .statement(
                `insert into installation_guideline_limits (id, max_entries, max_characters)
                 values ('default', 5, 400)
                 on conflict (id) do update set max_entries = 5, max_characters = 400`
            )
            .run()
        const rules = [
            'Keep posts under 200 characters.',
            'Never use exclamation marks.',
            'Write posts in French.',
            'Avoid the word customer.',
            'Use the word subscriber instead of client.',
        ] as const
        const topics = ['length', 'tone', 'language', 'vocabulary', 'vocabulary'] as const
        for (const [index, rule] of rules.entries()) {
            const id = await post(owner, `full-${index}`, rule)
            expect((await fixture.record(id, owner.userId, topics[index]!, rule)).kind).toBe(
                'stored'
            )
        }
        const overflow = await post(owner, 'overflow', 'Always end every post with a question.')
        expect(
            await fixture.record(
                overflow,
                owner.userId,
                'format',
                'End every post with a question.'
            )
        ).toEqual({
            kind: 'refused',
            reason: 'guidelines_full',
        })
    } finally {
        await fixture.close()
    }
})

it('writes nothing a second time after an editor has edited the entry a message produced', async () => {
    const fixture = await openFixture()
    try {
        const { memory, post, projectId, sql } = fixture
        const messageId = await post(owner, 'send-1', 'Use the word subscriber instead of client.')
        const first = await fixture.record(
            messageId,
            owner.userId,
            'vocabulary',
            'Use the word subscriber instead of client.'
        )
        expect(first.kind).toBe('stored')
        if (first.kind !== 'stored') return

        // An editor rewords the stored rule in the ordinary guidelines editor.
        await sql
            .statement(
                `update project_guidelines set statement = ?, revision = revision + 1 where id = ?`
            )
            .run('Never publish before a second edit.', first.entry.id)

        // A repeated tool call for the same message returns the stored entry unchanged.
        const again = await fixture.record(
            messageId,
            owner.userId,
            'vocabulary',
            'Use the word subscriber instead of client.'
        )
        expect(again.kind).toBe('stored')
        if (again.kind !== 'stored') return
        expect(again.duplicate).toBe(true)
        expect(again.entry.id).toBe(first.entry.id)
        const kept = await memory.list(projectId)
        expect(kept).toHaveLength(1)
        expect(kept[0]?.statement).toBe('Never publish before a second edit.')
    } finally {
        await fixture.close()
    }
})

it('stores a rule longer than a personal memory, up to the guideline limit', async () => {
    const fixture = await openFixture()
    try {
        const { post } = fixture
        // 270 characters: too long for a personal memory, well inside a project guideline.
        const messageId = await post(
            owner,
            'send-1',
            'Always use the word subscriber instead of client, customer or buyer in every launch post, pricing note, changelog entry and onboarding email we publish, and keep that same wording in the documentation site, the release notes and the summaries we send after each release.'
        )
        const stored = await fixture.record(
            messageId,
            owner.userId,
            'vocabulary',
            'Use the word subscriber instead of client, customer or buyer in every launch post, pricing note, changelog entry and onboarding email we publish, and keep that same wording in the documentation site, the release notes and the summaries we send after each release.'
        )
        expect(stored.kind).toBe('stored')
        if (stored.kind !== 'stored') return
        expect([...stored.entry.statement].length).toBeGreaterThan(200)
    } finally {
        await fixture.close()
    }
})

it('links an entry to its conversation while it exists and keeps the rule when it is deleted', async () => {
    const fixture = await openFixture()
    try {
        const { conversationId, conversations, memory, post, projectId } = fixture
        const messageId = await post(owner, 'send-1', 'Avoid the word customer, use subscriber.')
        const stored = await fixture.record(
            messageId,
            owner.userId,
            'vocabulary',
            'Avoid the word customer; use subscriber.'
        )
        expect(stored.kind).toBe('stored')
        if (stored.kind !== 'stored') return
        expect((await memory.listed(projectId))[0]?.provenance).toMatchObject({
            conversationId,
            sourceMessageId: messageId,
            authorId: owner.userId,
            source: 'assistant',
        })

        expect(
            await conversations.update(owner, conversationId, 1, { state: 'archived' }, 110)
        ).toBe(true)
        expect(
            await conversations.remove(owner, conversationId, {
                conversationId,
                revision: 2,
            })
        ).toBe(true)
        const retained = await memory.list(projectId)
        expect(retained).toHaveLength(1)
        expect(retained[0]?.sourceConversationId).toBeNull()
        expect(retained[0]?.basisMessageId).toBe(messageId)
    } finally {
        await fixture.close()
    }
})
