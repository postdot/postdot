import { expect, it } from 'bun:test'

import { createManualChannelProfile } from '@postdot/core'

import { createAccessStore, type AccessProjectRole } from './access-store'
import { createAssistantConversationStore } from './assistant-conversation-store'
import { createManualStore } from './manual-store'
import {
    createSharedAssistantConversationStore,
    type SharedAssistantActor,
    type SharedAssistantScope,
} from './shared-assistant-conversation-store'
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

it('requires a project grant even from workspace and installation administrators', async () => {
    await using opened = await openFixtureDatabase()
    const { a, addUser, create, sql, store } = await fixture(opened)
    await addUser('installation-admin', 'admin')
    await sql.statement("update member set role = 'owner' where user_id = ?").run(member.userId)
    const id = (await create({ kind: 'project', projectId: a }))!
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
