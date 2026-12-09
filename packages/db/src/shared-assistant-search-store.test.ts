import { expect, it } from 'bun:test'

import { assistantPersonToken, createManualChannelProfile } from '@postdot/core'

import { createAccessStore, type AccessProjectRole } from './access-store'
import { createInstallationLabsSettingsStore } from './installation-labs-settings-store'
import { createManualStore } from './manual-store'
import { createSharedAssistantApprovalStore } from './shared-assistant-approval-store'
import {
    createSharedAssistantConversationStore,
    type SharedAssistantActor,
    type SharedAssistantScope,
} from './shared-assistant-conversation-store'
import { createSharedAssistantMentionStore } from './shared-assistant-mention-store'
import { createSharedAssistantSearchStore } from './shared-assistant-search-store'
import { createSharedAssistantTurnStore } from './shared-assistant-turn-store'
import { openTestDatabase, seedWorkspaceMember } from './testing'

const owner = { userId: 'owner' }
const writer = { userId: 'writer' }
const outsider = { userId: 'outsider' }
const sharedLabs = 'shared-assistant-conversations'
const selection = { connectionId: 'connection', model: 'model', reasoningLevel: null }

async function openFixtureDatabase() {
    const opened = await openTestDatabase()
    return { ...opened, [Symbol.asyncDispose]: () => opened.close() }
}

async function fixture(opened: Awaited<ReturnType<typeof openTestDatabase>>) {
    const { database } = opened
    const { sql } = database
    let clock = 10
    const now = () => clock
    await sql
        .statement('insert into "user" (id, name, email) values (?1, ?1, ?2)')
        .run(owner.userId, 'owner@postdot.test')
    const access = createAccessStore(database, { now: () => 1 })
    await access.claimFirstAccount(owner)
    const workspace = (await access.getDefaultWorkspace())!
    const manual = createManualStore(database, { now: () => 1 })
    async function project(name: string) {
        const created = await manual.createProject({
            name,
            subjectId: owner.userId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        await access.ensureProjectOwnerMembership({ projectId: created.project.id, ...owner })
        return created.project.id
    }
    const a = await project('Almanac')
    const b = await project('Beacon')
    async function addUser(userId: string, name = userId) {
        await sql
            .statement('insert into "user" (id, name, email) values (?1, ?2, ?3)')
            .run(userId, name, `${userId}@postdot.test`)
        await sql
            .statement(
                `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
                 values (?1, ?1, 'member', 'enabled', 1, 1)`
            )
            .run(userId)
        await seedWorkspaceMember(database, workspace.id, userId)
    }
    await addUser(writer.userId, 'Writer')
    await addUser(outsider.userId, 'Outsider')
    const grant = (projectId: string, userId: string, role: AccessProjectRole) =>
        access.grantProjectUserAccess({ projectId, userId, role })

    const labs = createInstallationLabsSettingsStore(database, { now })
    await labs.write([{ id: sharedLabs, enabled: true }])
    const conversations = createSharedAssistantConversationStore(database)
    const search = createSharedAssistantSearchStore(database)
    const mentions = createSharedAssistantMentionStore(database, { now, labs })
    const turns = createSharedAssistantTurnStore(database, { now, labs })
    const approvals = createSharedAssistantApprovalStore(database, {
        now,
        labsEnabled: () => labs.isEnabled(sharedLabs),
    })
    return {
        sql,
        access,
        workspace,
        manual,
        a,
        b,
        grant,
        addUser,
        conversations,
        search,
        mentions,
        turns,
        approvals,
        labs,
        toggle: (enabled: boolean) => labs.write([{ id: sharedLabs, enabled }]),
        advance: (to: number) => {
            clock = to
        },
        create: (
            scope: SharedAssistantScope,
            actor: SharedAssistantActor = owner,
            title = 'Launch plan'
        ) => conversations.create(actor, { title, ...selection, scope }, clock),
    }
}

it('leaves a recognizable credential out of the index while keeping the message', async () => {
    await using opened = await openFixtureDatabase()
    const { a, addUser, create, grant, search, sql, turns } = await fixture(opened)
    await addUser('reader')
    await grant(a, 'reader', 'viewer')
    await grant(a, writer.userId, 'editor')
    const shared = (await create({ kind: 'project', projectId: a }))!
    await turns.admit(owner, shared, 'secret', 'api_key: sk-live-abcdef0123456789')
    await turns.admit(writer, shared, 'plain', 'Almanac launch checklist')
    expect(
        await sql
            .statement<{ count: number }, []>(
                'select count(*) as count from assistant_shared_search_messages'
            )
            .get()
    ).toEqual({ count: 1 })
    expect((await search.search({ userId: 'reader' }, 'checklist')).map(hit => hit.id)).toEqual([
        shared,
    ])
    expect(await search.search({ userId: 'reader' }, 'sk-live')).toEqual([])
})

it('ranks a title first inside the viewer scope and hides a cross-project anchor', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, addUser, advance, create, grant, search, turns } = await fixture(opened)
    await addUser('reader')
    await grant(a, writer.userId, 'editor')
    await grant(b, writer.userId, 'editor')
    await grant(a, 'reader', 'viewer')

    const first = (await create({ kind: 'project', projectId: a }, owner, 'Quarterly numbers'))!
    expect(await turns.admit(writer, first, 'one', 'Almanac launch checklist')).toMatchObject({
        kind: 'accepted',
    })
    advance(20)
    const second = (await create({ kind: 'cross_project', projectIds: [a, b] }))!
    expect(await turns.admit(owner, second, 'two', 'Beacon checklist')).toMatchObject({
        kind: 'accepted',
    })

    const actor: SharedAssistantActor = { userId: 'reader' }
    const scoped = await search.search(actor, 'checklist')
    // The cross-project conversation needs both projects, so it never appears here.
    expect(scoped.map(hit => hit.id)).toEqual([first])
    expect(scoped[0]).toMatchObject({ scope: { kind: 'project', projectId: a } })
    expect(scoped[0]?.snippet).toContain('checklist')
    expect(scoped[0]?.messageId).toBeTruthy()

    // A grant added later makes the whole cross-project history readable, and never before.
    await grant(b, 'reader', 'viewer')
    const both = await search.search(actor, 'checklist')
    expect(both.map(hit => hit.id)).toEqual([second, first])

    // A title-only hit still carries the scope and no message anchor.
    const title = await search.search(actor, 'quarterly')
    expect(title.map(hit => hit.id)).toEqual([first])
    expect(title[0]).toMatchObject({ messageId: null, snippet: null })
})

it('applies the project and channel filters before ranking', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, addUser, create, grant, manual, search, turns } = await fixture(opened)
    await addUser('reader')
    await grant(a, 'reader', 'viewer')
    await grant(b, 'reader', 'viewer')
    const channel = (await manual.createChannel({
        projectId: a,
        subjectId: owner.userId,
        name: 'Updates',
        profile: createManualChannelProfile(),
    }))!

    const project = (await create({ kind: 'project', projectId: a }))!
    const channelled = (await create({ kind: 'channel', projectId: a, channelId: channel.id }))!
    await turns.admit(owner, project, 'a', 'Targeted words here')
    await turns.admit(owner, channelled, 'b', 'Targeted words here')

    const actor: SharedAssistantActor = { userId: 'reader' }
    expect(
        (await search.search(actor, 'targeted', { channelId: channel.id })).map(hit => hit.id)
    ).toEqual([channelled])
    expect((await search.search(actor, 'targeted', { projectId: b })).map(hit => hit.id)).toEqual(
        []
    )
    expect(
        (await search.search(actor, 'targeted', { projectId: a })).map(hit => hit.id).sort()
    ).toEqual([project, channelled].sort())
})

it('returns nothing to a scoped key, a key without read, or a viewer outside the audience', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, addUser, create, grant, search, turns } = await fixture(opened)
    await addUser('reader')
    await grant(a, 'reader', 'viewer')
    await grant(b, 'reader', 'viewer')
    const shared = (await create({ kind: 'cross_project', projectIds: [a, b] }))!
    await turns.admit(owner, shared, 'one', 'Cross project words')

    const bounded: SharedAssistantActor = {
        userId: 'reader',
        key: { projectIds: [a], actionAccess: 'all' },
    }
    expect(await search.search(bounded, 'cross')).toEqual([])
    expect((await search.search({ userId: 'reader' }, 'cross')).map(hit => hit.id)).toEqual([
        shared,
    ])
    expect(await search.search({ userId: outsider.userId }, 'cross')).toEqual([])
    const noRead: SharedAssistantActor = {
        userId: 'reader',
        key: { projectIds: null, actionAccess: ['conversation:write'] },
    }
    expect(await search.search(noRead, 'cross')).toEqual([])
})

it('lists only readable conversations and honours the archive filter', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, addUser, create, conversations, grant } = await fixture(opened)
    await addUser('reader')
    await grant(a, 'reader', 'viewer')
    const single = (await create({ kind: 'project', projectId: a }))!
    const spanning = (await create({ kind: 'cross_project', projectIds: [a, b] }))!

    const actor: SharedAssistantActor = { userId: 'reader' }
    expect((await conversations.list(actor))!.map(row => row.id)).toEqual([single])
    expect((await conversations.list(owner))!.map(row => row.id).sort()).toEqual(
        [single, spanning].sort()
    )
    expect((await conversations.list(owner, { projectId: b }))!.map(row => row.id)).toEqual([
        spanning,
    ])

    expect(await conversations.update(owner, single, 1, { state: 'archived' }, 30)).toBe(true)
    expect((await conversations.list(actor))!.map(row => row.id)).toEqual([])
    expect(
        (await conversations.list(actor, { includeArchived: true }))!.map(row => row.id)
    ).toEqual([single])
})

it('hides a cross-project conversation whose project rows are missing', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, addUser, conversations, create, grant, sql } = await fixture(opened)
    await addUser('reader')
    await grant(a, 'reader', 'viewer')
    const spanning = (await create({ kind: 'cross_project', projectIds: [a, b] }))!

    // A malformed scope row: it claims a project set the join table never recorded. Nothing
    // satisfies it, so it must never match on the strength of having no projects at all.
    await sql
        .statement('delete from assistant_shared_scope_projects where conversation_id = ?1')
        .run(spanning)

    expect(await conversations.read(owner, spanning)).toBeNull()
    expect(await conversations.list(owner)).toEqual([])
    expect(await conversations.list({ userId: 'reader' })).toEqual([])
})

it('orders conversations and search hits by last activity, with no pinned state', async () => {
    await using opened = await openFixtureDatabase()
    const { a, addUser, advance, conversations, create, grant, search, sql } = await fixture(opened)
    await addUser('reader')
    await grant(a, 'reader', 'viewer')
    const older = (await create({ kind: 'project', projectId: a }, owner, 'Older plan'))!
    advance(20)
    const newer = (await create({ kind: 'project', projectId: a }, owner, 'Later plan'))!

    // A leftover pinned flag in the participants table changes nothing: the field was
    // removed from the contract because no surface ever set it.
    await sql
        .statement(
            `insert into assistant_shared_participants (conversation_id, user_id, joined_at, pinned)
             values (?1, ?2, ?3, 1)`
        )
        .run(older, 'reader', 10)

    const actor: SharedAssistantActor = { userId: 'reader' }
    const listed = (await conversations.list(actor))!
    expect(listed.map(row => row.id)).toEqual([newer, older])
    expect(listed[0]).not.toHaveProperty('pinned')
    expect((await search.search(actor, 'plan')).map(hit => hit.id)).toEqual([newer, older])
})

it('removes the indexable text with the transcript', async () => {
    await using opened = await openFixtureDatabase()
    const { a, addUser, create, grant, search, sql, conversations, turns } = await fixture(opened)
    await addUser('reader')
    await grant(a, 'reader', 'viewer')
    const shared = (await create({ kind: 'project', projectId: a }))!
    await turns.admit(owner, shared, 'one', 'Erased phrase')
    const actor: SharedAssistantActor = { userId: 'reader' }
    expect((await search.search(actor, 'erased')).map(hit => hit.id)).toEqual([shared])

    expect(await conversations.update(owner, shared, 1, { state: 'archived' }, 40)).toBe(true)
    expect(await conversations.remove(owner, shared, { conversationId: shared, revision: 2 })).toBe(
        true
    )
    expect(
        await sql
            .statement<{ count: number }, []>(
                'select count(*) as count from assistant_shared_search_messages'
            )
            .get()
    ).toEqual({ count: 0 })
    expect(await search.search(actor, 'erased')).toEqual([])
})

it('never indexes a partial stream, only the committed answer', async () => {
    await using opened = await openFixtureDatabase()
    const { a, addUser, create, grant, search, turns } = await fixture(opened)
    await addUser('reader')
    await grant(a, 'reader', 'viewer')
    const shared = (await create({ kind: 'project', projectId: a }))!
    await turns.admit(owner, shared, 'one', 'Stream the answer')
    const claimed = (await turns.claimNext(shared))!
    const actor: SharedAssistantActor = { userId: 'reader' }

    // A streaming revision reaches the transcript so a reader can watch it, but never search.
    expect(await turns.savePartial(claimed.run, 'Draft words only')).toBe(true)
    expect(await search.search(actor, 'draft')).toEqual([])
    expect(await search.search(actor, 'words')).toEqual([])

    expect(await turns.complete(claimed.run, 'Committed words')).toBe(true)
    expect((await search.search(actor, 'committed')).map(hit => hit.id)).toEqual([shared])
    expect((await search.search(actor, 'words')).map(hit => hit.id)).toEqual([shared])
})

it('delivers one inbox notice per mentioned reader and nothing else', async () => {
    await using opened = await openFixtureDatabase()
    const { a, access, addUser, create, grant, mentions, turns } = await fixture(opened)
    await addUser('reader', 'Reader')
    await grant(a, 'reader', 'viewer')
    await grant(a, outsider.userId, 'viewer')
    const shared = (await create({ kind: 'project', projectId: a }))!

    const text = [
        'Ship it',
        assistantPersonToken({ id: 'reader', name: 'Reader' }),
        assistantPersonToken({ id: outsider.userId, name: 'Outsider' }),
        assistantPersonToken({ id: owner.userId, name: 'Owner' }),
        'and again',
        assistantPersonToken({ id: 'reader', name: 'Reader' }),
    ].join(' ')
    await turns.admit(owner, shared, 'one', text)

    const reader: SharedAssistantActor = { userId: 'reader' }
    const inbox = (await mentions.inbox(reader))!
    expect(inbox).toHaveLength(1)
    expect(inbox[0]).toMatchObject({ conversationId: shared, conversationTitle: 'Launch plan' })
    expect(inbox[0]?.messageId).toBeTruthy()
    expect(await mentions.unread(reader)).toBe(1)

    // The sender never notifies themselves, and a repeated mention is still one notice.
    expect(await mentions.inbox(owner)).toEqual([])
    expect(await mentions.unread(owner)).toBe(0)
    expect(await mentions.inbox({ userId: outsider.userId })).toHaveLength(1)

    expect(await mentions.markRead(reader, { conversationId: shared, position: 1 })).toBe(1)
    expect(await mentions.unread(reader)).toBe(0)
    // Revoking the last grant clears the notice from the reader's view without a write.
    expect(await access.removeProjectUserAccess(a, 'reader')).toBe(true)
    expect(await mentions.inbox(reader)).toEqual([])
    expect(await mentions.unread(reader)).toBe(0)
})

it('records no mention for a person who cannot read the conversation', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, create, grant, mentions, turns } = await fixture(opened)
    await grant(a, writer.userId, 'editor')
    await grant(b, writer.userId, 'editor')
    const shared = (await create({ kind: 'cross_project', projectIds: [a, b] }))!
    await turns.admit(
        writer,
        shared,
        'one',
        `Hello ${assistantPersonToken({ id: writer.userId, name: 'Writer' })} and ${assistantPersonToken({ id: outsider.userId, name: 'Outsider' })}`
    )
    expect(await mentions.inbox({ userId: outsider.userId })).toEqual([])
    expect(
        (await mentions.candidates({ userId: writer.userId }, shared))!
            .map(person => person.id)
            .sort()
    ).toEqual([owner.userId, writer.userId].sort())
})

it('hides the inbox and its badge while shared conversations are disabled', async () => {
    await using opened = await openFixtureDatabase()
    const { a, addUser, create, grant, mentions, toggle, turns } = await fixture(opened)
    await addUser('reader', 'Reader')
    await grant(a, 'reader', 'viewer')
    const shared = (await create({ kind: 'project', projectId: a }))!
    await turns.admit(
        owner,
        shared,
        'one',
        `Note ${assistantPersonToken({ id: 'reader', name: 'Reader' })}`
    )
    const reader: SharedAssistantActor = { userId: 'reader' }
    expect(await mentions.unread(reader)).toBe(1)
    await toggle(false)
    expect(await mentions.inbox(reader)).toBeNull()
    expect(await mentions.unread(reader)).toBeNull()
    expect(await mentions.markRead(reader)).toBeNull()
})

it('never claims a parked turn into the model path', async () => {
    await using opened = await openFixtureDatabase()
    const { a, addUser, advance, approvals, create, grant, turns } = await fixture(opened)
    await addUser('reader')
    await grant(a, 'reader', 'viewer')
    await grant(a, writer.userId, 'editor')
    const shared = (await create({ kind: 'project', projectId: a }))!
    expect(await turns.admit(writer, shared, 'one', 'Rename the channel')).toMatchObject({
        kind: 'accepted',
    })
    const claimed = (await turns.claimNext(shared))!
    expect(claimed.run.position).toBe(1)
    expect(
        await approvals.request(claimed.run, {
            callId: 'call-1',
            tool: 'rename_channel',
            snapshot: JSON.stringify({ name: 'rename_channel', arguments: { name: 'New' } }),
            targetKey: 'channel:updates',
            targetRevision: 2,
        })
    ).toMatchObject({ state: 'pending' })

    advance(120)
    // The card released the lease when it parked; a second claim must not resume the model.
    expect(await turns.claimNext(shared)).toBeNull()
    const status = (await turns.status(writer, shared))!
    expect(status.approvals.map(card => card.callId)).toEqual(['call-1'])
    // The author's own decision may claim the parked turn, which is how an effect runs.
    expect(await approvals.decide(writer, shared, 1, 'call-1', true)).toMatchObject({
        kind: 'decided',
    })
    expect((await turns.claimNext(shared, { allowParked: 1 }))?.run.position).toBe(1)
})

it('expires search rows and notices with the transcript, and archiving never extends it', async () => {
    await using opened = await openFixtureDatabase()
    const { a, addUser, advance, conversations, create, grant, mentions, search, sql, turns } =
        await fixture(opened)
    await addUser('reader', 'Reader')
    await grant(a, 'reader', 'viewer')
    await grant(a, writer.userId, 'editor')
    const shared = (await create({ kind: 'project', projectId: a }))!
    expect(
        await turns.admit(
            writer,
            shared,
            'one',
            `Checklist for ${assistantPersonToken({ id: 'reader', name: 'Reader' })}`
        )
    ).toMatchObject({ kind: 'accepted' })
    const claimed = (await turns.claimNext(shared))!
    advance(40)
    expect(await turns.complete(claimed.run, 'Here is the checklist')).toBe(true)

    const reader: SharedAssistantActor = { userId: 'reader' }
    expect((await search.search(reader, 'checklist')).map(hit => hit.id)).toEqual([shared])
    expect(await mentions.unread(reader)).toBe(1)

    // Retention counts from the last message, so archiving at 60 keeps the cutoff at 40.
    expect(await conversations.update(owner, shared, 1, { state: 'archived' }, 60)).toBe(true)
    expect(await conversations.expireBefore(40)).toBe(0)
    expect(await conversations.expireBefore(41)).toBe(1)

    const count = (table: string) =>
        sql.statement<{ count: number }, []>(`select count(*) as count from ${table}`).get()
    expect(await count('assistant_shared_search_messages')).toEqual({ count: 0 })
    expect(await count('assistant_shared_mentions')).toEqual({ count: 0 })
    expect(await search.search(reader, 'checklist')).toEqual([])
    expect(await mentions.inbox(reader)).toEqual([])
})
