import { expect, it } from 'bun:test'

import { createManualChannelProfile } from '@postdot/core'

import { createAccessStore, type AccessProjectRole } from './access-store'
import { createAssistantConversationStore } from './assistant-conversation-store'
import { createInstallationLabsSettingsStore } from './installation-labs-settings-store'
import { createManualStore } from './manual-store'
import {
    createSharedAssistantConversationStore,
    type SharedAssistantActor,
    type SharedAssistantScope,
} from './shared-assistant-conversation-store'
import { createSharedAssistantTurnStore } from './shared-assistant-turn-store'
import { openTestDatabase, seedTestWorkspace, seedWorkspaceMember } from './testing'

const owner = { userId: 'owner' }
const member = { userId: 'member' }
const title = 'Release'
const selection = { connectionId: 'connection', model: 'model', reasoningLevel: null }

async function fixture(opened: Awaited<ReturnType<typeof openTestDatabase>>) {
    const { database } = opened
    const { sql } = database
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
    const a = await project('A')
    const b = await project('B')
    async function addUser(userId: string, instanceRole = 'member') {
        await sql
            .statement('insert into "user" (id, name, email) values (?1, ?1, ?2)')
            .run(userId, `${userId}@postdot.test`)
        await sql
            .statement(
                `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
             values (?1, ?1, ?2, 'enabled', 1, 1)`
            )
            .run(userId, instanceRole)
        await seedWorkspaceMember(database, workspace.id, userId)
    }
    await addUser(member.userId)
    const grant = (projectId: string, role: AccessProjectRole) =>
        access.grantProjectUserAccess({ projectId, userId: member.userId, role })

    const store = createSharedAssistantConversationStore(database)
    return {
        sql,
        access,
        workspace,
        manual,
        a,
        b,
        grant,
        addUser,
        store,
        create: (scope: SharedAssistantScope, actor = owner) =>
            store.create(actor, { title, ...selection, scope }, 10),
    }
}

it('intersects direct and team grants and reevaluates privileges after revocation', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, access, create, grant, sql, store, workspace } = await fixture(opened)
    expect(await create({ kind: 'cross_project', projectIds: [a, b] }, member)).toBeNull()
    await grant(a, 'viewer')
    const id = (await create({ kind: 'cross_project', projectIds: [a, b] }))!
    expect(await store.read(member, id)).toBeNull()

    await grant(b, 'viewer')
    expect(await create({ kind: 'cross_project', projectIds: [a, b] }, member)).toBeNull()
    expect(await store.read(member, id)).toMatchObject({
        title,
        permissions: { write: false, manage: false },
    })
    expect(await store.join(member, id, 11)).toBe(false)
    const teamId = `postdot-workspace-team:${workspace.id}:editors`
    await sql
        .statement(
            'insert into team_member (id, team_id, user_id, membership_key, created_at) values (?1, ?2, ?3, ?1, 1)'
        )
        .run('team-member', teamId, member.userId)
    await access.grantProjectTeamAccess({ projectId: a, teamId, role: 'editor' })
    expect(await store.join(member, id, 12)).toBe(true)
    expect(await store.update(member, id, 1, { title: 'Revised' }, 13)).toBe(false)
    expect(await store.changeScope(member, id, 1, { kind: 'project', projectId: a }, 13)).toBe(
        false
    )

    const createdByMember = (await create({ kind: 'cross_project', projectIds: [a, b] }, member))!
    await grant(b, 'editor')
    expect(await store.update(member, id, 1, { title: 'Revised' }, 14)).toBe(true)
    const newSelection = {
        connectionId: 'other-connection',
        model: 'new-model',
        reasoningLevel: 'low',
    }
    expect(await store.update(member, id, 1, { selection: newSelection }, 15)).toBe(false)
    expect(await store.update(member, id, 2, { selection: newSelection }, 15)).toBe(true)
    await access.removeProjectTeamAccess(a, teamId)
    expect(await store.read(member, id)).toMatchObject({
        title: 'Revised',
        ...newSelection,
        permissions: { write: true, manage: false },
        editableProjects: [b],
    })
    await access.removeProjectUserAccess(a, member.userId)
    expect(await store.read(member, createdByMember)).toBeNull()
    expect(await store.read(member, id)).toBeNull()
    expect(await store.read(owner, createdByMember)).toMatchObject({
        createdByUserId: member.userId,
    })
})

it('preserves ordered requirements when projects are dropped and private is terminal', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, create, grant, store } = await fixture(opened)
    await grant(a, 'editor')
    const id = (await create({ kind: 'project', projectId: a }))!
    expect(await store.read(member, id)).not.toBeNull()
    expect(
        await store.changeScope(owner, id, 1, { kind: 'cross_project', projectIds: [a, b, b] }, 11)
    ).toBe(true)
    expect(await store.read(member, id)).toBeNull()
    expect(await store.changeScope(owner, id, 2, { kind: 'project', projectId: a }, 12)).toBe(true)
    expect(await store.read(member, id)).toBeNull()

    await grant(b, 'viewer')
    expect(await store.read(member, id)).toMatchObject({ permissions: { manage: true } })
    expect((await store.read(member, id))?.scopeHistory.map(entry => entry.scope.kind)).toEqual([
        'project',
        'cross_project',
        'project',
    ])
    expect(await store.changeScope(owner, id, 3, { kind: 'private' }, 13)).toBe(true)
    expect(await store.read(member, id)).toBeNull()
    expect(await store.read(owner, id)).toMatchObject({
        id,
        revision: 4,
        scope: { kind: 'private' },
    })
    expect(await store.changeScope(owner, id, 4, { kind: 'project', projectId: a }, 14)).toBe(false)

    const privateStore = createAssistantConversationStore(opened.database)
    await privateStore.create(owner.userId, 'legacy', 'private-model', 5)
    expect(await store.changeScope(owner, 'legacy', 1, { kind: 'project', projectId: a }, 15)).toBe(
        false
    )
    expect(await privateStore.read(owner.userId, 'legacy')).toMatchObject({
        model: 'private-model',
    })
    expect(await privateStore.read(member.userId, 'legacy')).toBeNull()
})

it('opens to who runs the workspace, and not to who only runs the installation', async () => {
    await using opened = await openFixtureDatabase()
    const { a, addUser, create, sql, store } = await fixture(opened)
    await addUser('installation-admin', 'admin')
    await sql.statement("update member set role = 'owner' where user_id = ?").run(member.userId)
    const id = (await create({ kind: 'project', projectId: a }))!
    expect(await store.read(member, id)).toMatchObject({ permissions: { write: true } })
    await sql.statement("update member set role = 'member' where user_id = ?").run(member.userId)
    expect(await store.read(member, id)).toBeNull()
    expect(await store.read({ userId: 'installation-admin' }, id)).toBeNull()
})

it('gives the private owner conversation permissions while historical read access holds', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, access, create, grant, store } = await fixture(opened)
    await grant(a, 'editor')
    await grant(b, 'editor')
    const id = (await create({ kind: 'cross_project', projectIds: [a, b] }))!
    expect(await store.changeScope(member, id, 1, { kind: 'private' }, 11)).toBe(true)
    await grant(b, 'viewer')

    expect(await store.read(owner, id)).toBeNull()
    expect(await store.read(member, id)).toMatchObject({
        scope: { kind: 'private', userId: member.userId },
        editableProjects: [],
        permissions: { write: true, approve: true, manage: true, restore: false, delete: true },
    })
    const readOnly: SharedAssistantActor = {
        ...member,
        key: { projectIds: [a, b], actionAccess: ['conversation:read'] },
    }
    expect(await store.read(readOnly, id)).toMatchObject({
        permissions: { write: false, approve: false, manage: false, delete: false },
    })
    expect(await store.join(readOnly, id, 12)).toBe(false)
    expect(await store.join(member, id, 12)).toBe(true)
    expect(await store.update(member, id, 2, { title: 'Private release' }, 13)).toBe(true)

    await access.removeProjectUserAccess(b, member.userId)
    expect(await store.read(member, id)).toBeNull()
    expect(await store.join(member, id, 14)).toBe(false)
    expect(await store.update(member, id, 3, { title: 'Revised' }, 14)).toBe(false)
})

it('deletes a private-narrowed conversation when its private owner is deleted', async () => {
    await using opened = await openFixtureDatabase()
    const { a, create, grant, sql, store } = await fixture(opened)
    await grant(a, 'editor')
    const id = (await create({ kind: 'project', projectId: a }))!
    const retained = (await create({ kind: 'project', projectId: a }, member))!
    expect(await store.changeScope(member, id, 1, { kind: 'private' }, 11)).toBe(true)
    await sql.statement('delete from instance_memberships where user_id = ?').run(member.userId)
    await sql.statement('delete from "user" where id = ?').run(member.userId)
    expect(
        await sql.statement('select id from assistant_shared_conversations where id = ?').get(id)
    ).toBeNull()
    expect(await store.read(owner, retained)).toMatchObject({ createdByUserId: null })
})

it('bounds key actions by explicit capabilities, project scope, and live roles', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, create, grant, store } = await fixture(opened)
    const id = (await create({ kind: 'cross_project', projectIds: [a, b] }))!
    const key = (
        actionAccess: NonNullable<SharedAssistantActor['key']>['actionAccess'],
        projectIds = [a, b],
        actor = owner
    ): SharedAssistantActor => ({ ...actor, key: { actionAccess, projectIds } })
    expect(await store.read(key(['project:read']), id)).toBeNull()
    expect(await store.read(key('all', [a]), id)).toBeNull()
    expect(await store.read(key(['conversation:read']), id)).toMatchObject({
        permissions: { write: false, manage: false, approve: false },
    })
    expect(await store.read(key(['conversation:read', 'conversation:write']), id)).toMatchObject({
        permissions: { write: true, manage: false, approve: false },
    })
    expect(await store.read(key(['conversation:read', 'conversation:manage']), id)).toMatchObject({
        permissions: { write: false, manage: true, approve: false },
    })
    expect(await store.read(key(['conversation:read', 'conversation:approve']), id)).toMatchObject({
        permissions: { write: false, manage: false, approve: true },
    })
    expect(await store.read(key('all'), id)).toMatchObject({
        permissions: { write: true, manage: true, approve: true },
    })
    await grant(a, 'editor')
    await grant(b, 'viewer')
    expect(await store.read(key('all', [a, b], member), id)).toMatchObject({
        permissions: { write: true, manage: false, approve: true, delete: false },
    })
    await grant(a, 'viewer')
    expect(await store.read(key('all', [a, b], member), id)).toMatchObject({
        permissions: { write: false, manage: false, approve: false, delete: false },
    })
})

it('archives on anchored detachment, hides despite a second attachment, and requires explicit restore', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, create, grant, manual, sql, store, workspace } = await fixture(opened)
    const channel = (await manual.createChannel({
        projectId: a,
        subjectId: owner.userId,
        name: 'Updates',
        profile: createManualChannelProfile(),
    }))!
    await sql
        .statement(
            `insert into project_channel_attachments (workspace_id, project_id, channel_id, origin, attached_at)
         values (?, ?, ?, 'migrated', 1)`
        )
        .run(workspace.id, b, channel.id)
    const id = (await create({ kind: 'channel', projectId: a, channelId: channel.id }))!
    await grant(b, 'owner')
    expect(await store.read(member, id)).toBeNull()
    await grant(a, 'viewer')
    expect(await store.read(member, id)).not.toBeNull()
    // A previous attachment remains a requirement even after selecting a project scope.
    expect(await store.changeScope(owner, id, 1, { kind: 'project', projectId: a }, 11)).toBe(true)
    await sql
        .statement(
            "update project_channel_attachments set state = 'detached', detached_at = 15 where project_id = ? and channel_id = ?"
        )
        .run(a, channel.id)
    expect(await store.read(owner, id)).toBeNull()
    expect(
        await store.create(
            owner,
            {
                title,
                ...selection,
                scope: { kind: 'channel', projectId: a, channelId: channel.id },
            },
            16
        )
    ).toBeNull()
    await sql
        .statement(
            "update project_channel_attachments set state = 'active', detached_at = null where project_id = ? and channel_id = ?"
        )
        .run(a, channel.id)
    expect(await store.read(owner, id)).toMatchObject({
        state: 'archived',
        revision: 3,
        archivedAt: 15,
        permissions: { write: false },
    })
    expect(await store.update(member, id, 3, { state: 'active' }, 17)).toBe(false)
    expect(await store.update(owner, id, 3, { state: 'active' }, 17)).toBe(true)
    expect(await store.join(owner, id, 18)).toBe(true)

    await sql.statement('delete from channels where id = ?').run(channel.id)
    expect(await store.read(owner, id)).toBeNull()
})

it('restricts permanent deletion to archived conversations and owners of the current project set', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, create, grant, sql, store } = await fixture(opened)
    const scope = { kind: 'cross_project' as const, projectIds: [a, b] }
    const id = (await create(scope))!
    await grant(a, 'owner')
    await grant(b, 'editor')
    expect(await store.remove(owner, id, { conversationId: id, revision: 1 })).toBe(false)
    expect(await store.update(member, id, 1, { state: 'archived' }, 11)).toBe(true)
    expect(await store.remove(member, id, { conversationId: id, revision: 2 })).toBe(false)
    expect(await store.remove(owner, id, { conversationId: id, revision: 1 })).toBe(false)
    expect(await store.remove(owner, id, { conversationId: 'another', revision: 2 })).toBe(false)
    expect(await store.remove(owner, id, { conversationId: id, revision: 2 })).toBe(true)
    expect(await store.read(owner, id)).toBeNull()

    const retired = (await create(scope))!
    expect(await store.changeScope(owner, retired, 1, { kind: 'project', projectId: a }, 12)).toBe(
        true
    )
    const retained = (await create({ kind: 'project', projectId: a }))!
    await sql.statement('delete from projects where id = ?').run(b)
    expect(await store.read(owner, retired)).toBeNull()
    expect(await store.read(owner, retained)).not.toBeNull()
    expect(
        await sql
            .statement('select id from assistant_shared_conversations where id = ?')
            .get(retired)
    ).toBeNull()
})

it('deletes a channel conversation when its anchor project is deleted', async () => {
    await using opened = await openFixtureDatabase()
    const { a, create, manual, sql } = await fixture(opened)
    const channel = (await manual.createChannel({
        projectId: a,
        subjectId: owner.userId,
        name: 'Updates',
        profile: createManualChannelProfile(),
    }))!
    const id = (await create({ kind: 'channel', projectId: a, channelId: channel.id }))!
    await sql.statement('delete from projects where id = ?').run(a)
    expect(
        await sql.statement('select id from assistant_shared_conversations where id = ?').get(id)
    ).toBeNull()
})

async function openFixtureDatabase() {
    const opened = await openTestDatabase()
    return { ...opened, [Symbol.asyncDispose]: () => opened.close() }
}

it('enforces the project workspace and channel attachment foreign keys', async () => {
    await using opened = await openFixtureDatabase()
    const { a, b, create, manual, sql, workspace } = await fixture(opened)
    const channel = (await manual.createChannel({
        projectId: a,
        subjectId: owner.userId,
        name: 'Updates',
        profile: createManualChannelProfile(),
    }))!
    const id = (await create({ kind: 'cross_project', projectIds: [a, b] }))!
    await seedTestWorkspace(opened.database, 'foreign')
    const foreign = await manual.createProject({
        name: 'Foreign project',
        subjectId: owner.userId,
        displayName: 'Owner',
        workspaceId: 'foreign',
    })
    await expect(
        sql
            .statement(
                `insert into assistant_shared_scope_projects (conversation_id, position, workspace_id, project_id)
         values (?, 1, ?, ?)`
            )
            .run(id, workspace.id, foreign.project.id)
    ).rejects.toThrow()
    await expect(
        sql
            .statement(
                `insert into assistant_shared_scopes
             (conversation_id, position, scope_kind, workspace_id, project_id, channel_id, created_at)
         values (?, 2, 'channel', ?, ?, ?, 20)`
            )
            .run(id, workspace.id, b, channel.id)
    ).rejects.toThrow()
})

it('requires a user on a private scope', async () => {
    await using opened = await openFixtureDatabase()
    const { a, create, sql } = await fixture(opened)
    const id = (await create({ kind: 'project', projectId: a }))!
    await expect(
        sql
            .statement(
                `insert into assistant_shared_scopes (conversation_id, position, scope_kind, created_at)
                 values (?, 2, 'private', 20)`
            )
            .run(id)
    ).rejects.toThrow()
})

const sharedLabs = 'shared-assistant-conversations'

async function turnFixture(opened: Awaited<ReturnType<typeof openFixtureDatabase>>) {
    const base = await fixture(opened)
    const { database } = opened
    await base.grant(base.a, 'editor')
    const id = (await base.create({ kind: 'project', projectId: base.a }))!
    let time = 20
    const now = () => time
    const labs = createInstallationLabsSettingsStore(database, { now })
    const toggle = (enabled: boolean) => labs.write([{ id: sharedLabs, enabled }])
    const openTurns = () => createSharedAssistantTurnStore(database, { now })
    const turns = openTurns()
    await toggle(true)

    return {
        ...base,
        id,
        turns,
        openTurns,
        toggle,
        advance: (elapsed: number) => {
            time += elapsed
        },
        async createKey(userId: string, actions: readonly string[], projects = [base.a]) {
            const credentialId = `key-for-${userId}`
            await base.sql
                .statement(
                    `insert into apikey (id, reference_id, key, permissions, metadata, created_at, updated_at)
                 values (?, ?, 'hash', ?, ?, 1, 1)`
                )
                .run(
                    credentialId,
                    userId,
                    JSON.stringify({ conversation: actions }),
                    JSON.stringify({
                        postdotApiKeyVersion: 2,
                        postdotProjectAccess: 'selected',
                        postdotProjectIds: projects,
                    })
                )
            return { userId, credentialId }
        },
    }
}

it('commits racing writers in turn order and binds each answer to its own message', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, id } = await turnFixture(opened)
    const submissions = await Promise.all([
        turns.admit(owner, id, 'owner-send', 'Owner question'),
        turns.admit(member, id, 'member-send', 'Member question'),
    ])
    const ordered = submissions
        .flatMap(result => (result.kind === 'accepted' ? [result] : []))
        .sort((a, b) => a.position - b.position)
    expect(ordered.map(turn => turn.position)).toEqual([1, 2])

    const claimants = await Promise.all([turns.claimNext(id), turns.claimNext(id)])
    const claimed = claimants.flatMap(result => (result ? [result] : []))
    expect(claimed).toHaveLength(1)
    const first = claimed[0]!
    expect(first.message.id).toBe(ordered[0]!.id)
    expect((await turns.historyForRun(first.run))?.map(message => message.id)).toEqual([
        first.message.id,
    ])
    expect(await turns.claimNext(id)).toBeNull()
    expect(await turns.complete(first.run, `Answer to ${first.message.content}`)).toBe(true)
    const second = (await turns.claimNext(id))!
    expect(second.message.id).toBe(ordered[1]!.id)
    expect(await turns.complete(second.run, `Answer to ${second.message.content}`)).toBe(true)

    const history = (await turns.history(member, id))!
    expect(history.map(message => message.position)).toEqual([1, 1, 2, 2])
    for (const [question, answer] of [history.slice(0, 2), history.slice(2, 4)]) {
        expect(answer).toMatchObject({
            replyToMessageId: question!.id,
            content: `Answer to ${question!.content}`,
            incomplete: false,
        })
    }
})

it('deduplicates concurrent retries by author across a key and a session and preserves attribution', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, id, sql, createKey } = await turnFixture(opened)
    const key = await createKey(member.userId, ['read', 'write'])
    const record = (await sql
        .statement<{ metadata: string }, [string]>('select metadata from apikey where id = ?')
        .get(key.credentialId))!
    await sql
        .statement('update apikey set metadata = ? where id = ?')
        .run(JSON.stringify(record.metadata), key.credentialId)
    const results = await Promise.all([
        turns.admit(key, id, 'client-send', 'Question'),
        turns.admit(key, id, 'client-send', 'Question'),
    ])
    expect(results[0]).toMatchObject({ kind: 'accepted', position: 1 })
    expect(results[1]).toEqual(results[0]!)
    expect(await turns.admit(member, id, 'client-send', 'Edited question')).toEqual({
        kind: 'conflict',
    })
    await sql.statement('update "user" set name = ? where id = ?').run('Renamed', member.userId)
    const claim = (await turns.claimNext(id))!
    expect(await turns.complete(claim.run, 'One answer')).toBe(true)
    expect(await turns.admit(member, id, 'client-send', 'Question')).toMatchObject({
        ...results[0],
        status: 'completed',
    })
    expect(await turns.claimNext(id)).toBeNull()
    const history = (await turns.history(key, id))!
    expect(history.map(message => message.content)).toEqual(['Question', 'One answer'])
    expect(history[0]?.author).toEqual({ userId: member.userId, name: member.userId })
    expect(JSON.stringify(history)).not.toContain(key.credentialId)
})

it('bounds waiting turns per author and conversation and preserves retries when full', async () => {
    await using opened = await openFixtureDatabase()
    const { a, access, addUser, turns, id } = await turnFixture(opened)
    await turns.admit(owner, id, 'running', 'Running')
    expect(await turns.claimNext(id)).not.toBeNull()
    const waiting = await turns.admit(owner, id, 'waiting', 'Waiting')
    expect(waiting).toMatchObject({ kind: 'accepted' })
    expect(await turns.admit(owner, id, 'extra', 'Extra')).toEqual({ kind: 'busy' })

    for (const userId of ['one', 'two', 'three', 'four', 'five']) {
        await addUser(userId)
        await access.grantProjectUserAccess({ projectId: a, userId, role: 'editor' })
        expect(await turns.admit({ userId }, id, 'send', userId)).toMatchObject({
            kind: userId === 'five' ? 'busy' : 'accepted',
        })
    }
    expect(await turns.admit(owner, id, 'waiting', 'Waiting')).toEqual(waiting)
    expect((await turns.history(owner, id))?.map(message => message.content)).not.toContain('five')
    expect(await turns.stop(owner, id, 2)).toBe(true)
    expect(await turns.admit({ userId: 'five' }, id, 'send', 'five')).toMatchObject({
        kind: 'accepted',
    })
    expect((await turns.history(owner, id))?.find(message => message.position === 2)).toMatchObject(
        {
            content: 'Waiting',
            status: 'stopped',
        }
    )
})

it('replays committed events from a cursor after reconnect without stopping the answer', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, openTurns, id } = await turnFixture(opened)
    const signal = new AbortController().signal
    const subscribe = (await turns.subscribe(member, id))!
    const stream = subscribe(signal)
    await turns.admit(owner, id, 'send', 'Question')
    const { value: first } = await stream.next()
    expect(first).toEqual([{ position: 1, sequence: 1, status: 'queued' }])
    const result = (await turns.claimNext(id))!
    await stream.return(undefined)
    expect(await turns.complete(result.run, 'Answer')).toBe(true)
    const reconnected = (await openTurns().subscribe(member, id, first!.at(-1)!.sequence))!(signal)
    expect((await reconnected.next()).value).toEqual([
        { position: 1, sequence: 2, status: 'running' },
        { position: 1, sequence: 3, status: 'completed' },
    ])
    await reconnected.return(undefined)
})

it('closes a live subscription after project revocation and stops the revoked author at dequeue', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, id, access, sql, a } = await turnFixture(opened)
    await turns.admit(owner, id, 'first', 'First')
    const first = (await turns.claimNext(id))!
    await turns.admit(member, id, 'second', 'Second')
    const session = (await turns.subscribe(member, id))!(new AbortController().signal)
    const delivered = (await session.next()).value!
    await access.removeProjectUserAccess(a, member.userId)
    expect(await turns.complete(first.run, 'First answer')).toBe(true)
    expect(await turns.claimNext(id)).toBeNull()
    expect(await session.next()).toEqual({ done: true, value: undefined })
    expect(await turns.subscribe(member, id, delivered.at(-1)!.sequence)).toBeNull()
    expect(await turns.history(member, id)).toBeNull()
    expect(await turns.history(owner, id)).toContainEqual(
        expect.objectContaining({ position: 2, content: 'Second', status: 'stopped' })
    )
    expect(
        await sql
            .statement(
                'select user_id from assistant_shared_participants where conversation_id = ? and user_id = ?'
            )
            .get(id, member.userId)
    ).toBeNull()
})

it('uses the submitting key at execution and rechecks the credential before replay', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, sql, id, b, create, createKey } = await turnFixture(opened)
    const foreign = (await create({ kind: 'project', projectId: b }))!
    const restricted = await createKey(owner.userId, ['read', 'write'])
    expect(await turns.subscribe(restricted, foreign)).toBeNull()
    expect(await turns.history(restricted, foreign)).toBeNull()
    await turns.admit(restricted, id, 'send', 'Question')
    const session = (await turns.subscribe(restricted, id))!(new AbortController().signal)
    expect((await session.next()).value).toHaveLength(1)
    const claimed = (await turns.claimNext(id))!
    await sql.statement('delete from apikey where id = ?').run(restricted.credentialId)
    expect(await turns.renew(claimed.run)).toBeNull()
    expect(await turns.complete(claimed.run, 'Revoked answer')).toBeNull()
    expect(await session.next()).toEqual({ done: true, value: undefined })
    expect(await turns.history(owner, id)).toMatchObject([
        { content: 'Question', status: 'stopped' },
    ])
})

it('lets viewers read after downgrade while removing their write and stop authority', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, id, grant, a } = await turnFixture(opened)
    await turns.admit(member, id, 'send', 'Question')
    await grant(a, 'viewer')
    expect(await turns.stop(member, id, 1)).toBe(false)
    expect(await turns.admit(member, id, 'another', 'Another')).toEqual({ kind: 'forbidden' })
    expect(await turns.claimNext(id)).toBeNull()
    expect(await turns.history(member, id)).toMatchObject([{ status: 'stopped' }])
})

for (const stopFirst of [true, false]) {
    it(`commits one terminal result when ${stopFirst ? 'stop' : 'completion'} races the other`, async () => {
        await using opened = await openFixtureDatabase()
        const { turns, id } = await turnFixture(opened)
        await turns.admit(member, id, 'send', 'Question')
        const { run } = (await turns.claimNext(id))!
        expect(await turns.savePartial(run, 'Partial')).toBe(true)
        const stop = () => turns.stop(owner, id, run.position)
        const complete = () => turns.complete(run, 'Final')
        const operations = stopFirst ? [stop, complete] : [complete, stop]
        const results = await Promise.all(operations.map(operation => operation()))
        expect(results.filter(result => result === true)).toHaveLength(1)
        const stopped = results[stopFirst ? 0 : 1]
        expect(await turns.history(member, id)).toMatchObject([
            { content: 'Question', status: stopped ? 'stopped' : 'completed' },
            { content: stopped ? 'Partial' : 'Final', incomplete: Boolean(stopped) },
        ])
        expect(await turns.beginEffect(run, 'late-effect')).toBeNull()
    })
}

it('lets a replacement leader resume a settled checkpoint and fences the old lease', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, openTurns, advance, id } = await turnFixture(opened)
    await turns.admit(owner, id, 'send', 'Question')
    const { run: old } = (await turns.claimNext(id))!
    const effectId = (await turns.beginEffect(old, 'step-one'))!
    expect(await turns.settleEffect(old, effectId, 'Receipt')).toBe(true)
    const successor = openTurns()
    expect(await successor.pendingConversations()).toEqual([id])
    expect(await successor.claimNext(id)).toBeNull()
    advance(30_001)

    const claim = (await successor.claimNext(id))!
    expect(claim.checkpoint).toMatchObject({ effectId, stepKey: 'step-one', checkpoint: 'Receipt' })
    expect(claim.run.position).toBe(old.position)
    expect(await turns.complete(old, 'Late')).toBeNull()
    expect(await successor.beginEffect(claim.run, 'step-one')).toBeNull()
    expect(await successor.complete(claim.run, 'Recovered')).toBe(true)
    expect(await successor.pendingConversations()).toEqual([])
})

for (const write of ['savePartial', 'complete'] as const) {
    it(`fails an oversized answer from ${write} without reclaiming the turn`, async () => {
        await using opened = await openFixtureDatabase()
        const { turns, openTurns, advance, id } = await turnFixture(opened)
        await turns.admit(member, id, 'send', 'Question')
        const { run } = (await turns.claimNext(id))!
        expect(await turns.savePartial(run, 'Partial')).toBe(true)

        const result = await turns[write](run, 'x'.repeat(100_001))
        expect(await turns.history(member, id)).toMatchObject([
            { content: 'Question', status: 'failed' },
            { content: 'Partial', status: 'failed', incomplete: true },
        ])
        expect(result).toBe(false)
        advance(30_001)
        const successor = openTurns()
        expect(await successor.pendingConversations()).toEqual([])
        expect(await successor.claimNext(id)).toBeNull()
    })
}

it('surfaces an uncertain effect after restart without rerunning it', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, openTurns, advance, id } = await turnFixture(opened)
    await turns.admit(owner, id, 'first', 'First')
    const { run: first } = (await turns.claimNext(id))!
    const effectId = (await turns.beginEffect(first, 'uncertain'))!
    await turns.admit(member, id, 'second', 'Second')
    const successor = openTurns()
    advance(30_001)
    const claim = (await successor.claimNext(id))!
    expect(claim.run.position).toBe(2)
    expect(await successor.history(owner, id)).toMatchObject([
        { content: 'First', status: 'review', needsReview: true },
        { content: 'Second', status: 'running' },
    ])
    expect(await turns.beginEffect(first, 'uncertain')).toBeNull()
    expect(await turns.complete(first, 'Stale')).toBeNull()
    expect(await turns.settleEffect(first, effectId, 'Late receipt')).toBe(true)
    expect(await successor.history(owner, id)).toMatchObject([
        { content: 'First', status: 'failed', needsReview: false },
        { content: 'Second', status: 'running' },
    ])
    expect(await successor.complete(claim.run, 'Second answer')).toBe(true)
    expect(await successor.claimNext(id)).toBeNull()
})

for (const stopper of [member, owner]) {
    it(`lets the ${stopper === member ? 'author' : 'owner'} stop a turn under review`, async () => {
        await using opened = await openFixtureDatabase()
        const { turns, id, advance, grant, a } = await turnFixture(opened)
        await turns.admit(member, id, 'send', 'Question')
        const { run } = (await turns.claimNext(id))!
        const effectId = (await turns.beginEffect(run, 'dispatched'))!
        advance(30_001)
        expect(await turns.claimNext(id)).toBeNull()
        expect(await turns.history(owner, id)).toMatchObject([
            { status: 'review', needsReview: true },
        ])

        await grant(a, 'viewer')
        expect(await turns.stop(member, id, run.position)).toBe(false)
        if (stopper === member) await grant(a, 'editor')
        expect(await turns.stop(stopper, id, run.position)).toBe(true)
        expect(await turns.history(owner, id)).toMatchObject([
            { status: 'stopped', needsReview: true },
        ])
        expect(await turns.settleEffect(run, effectId, 'Late receipt')).toBe(true)
        expect(await turns.history(owner, id)).toMatchObject([
            { status: 'stopped', needsReview: false },
        ])
    })
}

it('refuses effect checkpoints while shared Assistant Labs is disabled', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, id, toggle } = await turnFixture(opened)
    await turns.admit(member, id, 'send', 'Question')
    const { run } = (await turns.claimNext(id))!
    const effectId = (await turns.beginEffect(run, 'dispatched'))!

    await toggle(false)
    expect(await turns.settleEffect(run, effectId, 'Blocked receipt')).toBe(false)
    await toggle(true)
    expect(await turns.settleEffect(run, effectId, 'Receipt after enabling')).toBe(true)
})

it('rejects invalid turn and event state in the database', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, id, sql } = await turnFixture(opened)
    await turns.admit(member, id, 'send', 'Question')

    await expect(
        sql
            .statement('update assistant_shared_conversations set event_sequence = -1 where id = ?')
            .run(id)
    ).rejects.toThrow(/check constraint/i)
    await expect(
        sql
            .statement(`update assistant_shared_turns set run_token = 'token', lease_until = 1
            where conversation_id = ? and position = 1`)
            .run(id)
    ).rejects.toThrow(/check constraint/i)
    await expect(
        sql
            .statement(`update assistant_shared_events set status = 'invalid'
            where conversation_id = ? and sequence = 1`)
            .run(id)
    ).rejects.toThrow(/check constraint/i)
})

it('allows a stopped effect to settle before the next answer begins', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, id } = await turnFixture(opened)
    await turns.admit(owner, id, 'first', 'First')
    const { run } = (await turns.claimNext(id))!
    const effectId = (await turns.beginEffect(run, 'dispatched'))!
    await turns.admit(member, id, 'second', 'Second')
    expect(await turns.savePartial(run, 'Partial to hide from the next run')).toBe(true)
    expect(await turns.stop(owner, id, run.position)).toBe(true)
    expect(await turns.beginEffect(run, 'new-effect')).toBeNull()
    expect(await turns.claimNext(id)).toBeNull()
    expect(await turns.settleEffect(run, effectId, 'Receipt')).toBe(true)
    expect(await turns.complete(run, 'Late')).toBeNull()
    const next = (await turns.claimNext(id))!
    expect(next.run.position).toBe(2)
    expect((await turns.historyForRun(next.run))?.map(message => message.content)).toEqual([
        'First',
        'Second',
    ])
})

it('stops work on archive and disable, preserving the transcript across restoration', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, id, store, toggle } = await turnFixture(opened)
    await turns.admit(owner, id, 'first', 'First')
    const { run } = (await turns.claimNext(id))!
    await turns.admit(member, id, 'second', 'Second')
    expect(await store.update(owner, id, 1, { state: 'archived' }, 21)).toBe(true)
    expect(await store.update(owner, id, 2, { state: 'active' }, 22)).toBe(true)
    expect(await turns.claimNext(id)).toBeNull()
    expect(await turns.complete(run, 'Late')).toBeNull()

    await turns.admit(owner, id, 'third', 'Third')
    const active = (await turns.claimNext(id))!
    const stream = (await turns.subscribe(member, id))!(new AbortController().signal)
    expect((await stream.next()).value).toHaveLength(7)
    await toggle(false)
    expect(await turns.admit(owner, id, 'fourth', 'Fourth')).toEqual({ kind: 'disabled' })
    expect(await turns.history(member, id)).toBeNull()
    expect(await stream.next()).toEqual({ done: true, value: undefined })
    await toggle(true)
    expect(await turns.complete(active.run, 'Still late')).toBeNull()
    expect(await turns.claimNext(id)).toBeNull()
    expect((await turns.history(owner, id))?.map(message => message.status)).toEqual([
        'stopped',
        'stopped',
        'stopped',
    ])
})

it('retains shared history from the last completed message and expires its replay with it', async () => {
    await using opened = await openFixtureDatabase()
    const { turns, id, advance, store } = await turnFixture(opened)
    await turns.admit(member, id, 'send', 'Question')
    const { run } = (await turns.claimNext(id))!
    advance(20)
    expect(await turns.complete(run, 'Answer')).toBe(true)
    expect(await store.update(owner, id, 1, { state: 'archived' }, 50)).toBe(true)
    expect(await store.expireBefore(40)).toBe(0)
    expect(await store.expireBefore(41)).toBe(1)
    expect(await turns.subscribe(owner, id)).toBeNull()
    expect(await turns.history(member, id)).toBeNull()
})

it('paginates shared conversations with a cursor without gaps or duplicates', async () => {
    await using opened = await openFixtureDatabase()
    const { a, store } = await fixture(opened)
    const created: string[] = []
    for (let i = 0; i < 5; i++) {
        const id = (await store.create(
            owner,
            {
                title: `Thread ${i}`,
                connectionId: 'conn',
                model: 'model',
                reasoningLevel: null,
                scope: { kind: 'project', projectId: a },
            },
            // Exercise equal last_activity_at tie-breaking across page boundaries.
            i < 3 ? 100 : 200
        ))!
        created.push(id)
    }
    const collected: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 5; page++) {
        const result = await store.listPage(owner, { projectId: a, limit: 2, cursor })
        expect(result).not.toBeNull()
        collected.push(...result!.conversations.map(item => item.id))
        if (result!.nextCursor === null) break
        cursor = result!.nextCursor
    }
    expect(collected).toHaveLength(5)
    expect(new Set(collected)).toEqual(new Set(created))
})
