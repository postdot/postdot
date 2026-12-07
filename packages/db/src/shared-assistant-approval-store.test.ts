import { expect, it } from 'bun:test'

import { createAccessStore } from './access-store'
import { createInstallationLabsSettingsStore } from './installation-labs-settings-store'
import { createManualStore } from './manual-store'
import { createSharedAssistantApprovalStore } from './shared-assistant-approval-store'
import { createSharedAssistantConversationStore } from './shared-assistant-conversation-store'
import { createSharedAssistantTurnStore } from './shared-assistant-turn-store'
import { openTestDatabase, seedWorkspaceMember } from './testing'

const owner = { userId: 'owner' }
const editor = { userId: 'editor' }
const sharedLabs = 'shared-assistant-conversations'
const callId = 'call-1'
const targetKey = 'schedule_publications|project|post-1'

async function openFixture() {
    const opened = await openTestDatabase()
    const { database } = opened
    const { sql } = database
    let time = 100
    let created = 0
    const now = () => time
    await sql
        .statement('insert into "user" (id, name, email) values (?1, ?1, ?2)')
        .run(owner.userId, 'owner@postdot.test')
    const access = createAccessStore(database, { now })
    await access.claimFirstAccount(owner)
    const workspace = (await access.getDefaultWorkspace())!
    const manual = createManualStore(database, { now })
    const project = (
        await manual.createProject({
            name: 'Launch',
            subjectId: owner.userId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
    ).project.id
    await access.ensureProjectOwnerMembership({ projectId: project, ...owner })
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
        projectId: project,
        userId: editor.userId,
        role: 'editor',
    })
    const labs = createInstallationLabsSettingsStore(database, { now })
    await labs.write([{ id: sharedLabs, enabled: true }])
    const conversations = createSharedAssistantConversationStore(database)
    const turns = createSharedAssistantTurnStore(database, { now })
    const approvals = createSharedAssistantApprovalStore(database, {
        now,
        labsEnabled: () => labs.isEnabled(sharedLabs),
    })

    async function newConversation() {
        created += 1
        return (await conversations.create(
            owner,
            {
                title: `Launch ${created}`,
                connectionId: 'connection',
                model: 'model',
                reasoningLevel: null,
                scope: { kind: 'project', projectId: project },
            },
            now()
        ))!
    }
    /** Accepts one message and claims it, so a running turn can park an approval. */
    async function startTurn(
        conversationId: string,
        actor: { userId: string },
        content = 'Schedule the launch post.'
    ) {
        created += 1
        const admitted = await turns.admit(actor, conversationId, `send-${created}`, content)
        if (admitted.kind !== 'accepted') throw new Error(`admit ${admitted.kind}`)
        const claimed = (await turns.claimNext(conversationId))!
        return { run: claimed.run, messageId: admitted.id }
    }
    /** Makes one project-scoped key with an explicit conversation action list. */
    async function createKey(userId: string, actions: readonly string[]) {
        const credentialId = `key-${userId}-${actions.join('-')}`
        await sql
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
                    postdotProjectIds: [project],
                })
            )
        return { userId, credentialId }
    }
    return {
        database,
        sql,
        access,
        projectId: project,
        conversations,
        turns,
        approvals,
        newConversation,
        startTurn,
        createKey,
        advance: (elapsed: number) => {
            time += elapsed
        },
        close: () => opened.close(),
    }
}

type Fixture = Awaited<ReturnType<typeof openFixture>>
type Run = { readonly conversationId: string; readonly position: number }

async function park(
    fixture: Fixture,
    run: Run,
    input: { readonly targetKey?: string; readonly targetRevision?: number | null } = {}
) {
    return fixture.approvals.request(run, {
        callId,
        tool: 'schedule_publications',
        snapshot: JSON.stringify({
            name: 'schedule_publications',
            arguments: { project: 'Launch' },
        }),
        targetKey: input.targetKey ?? targetKey,
        targetRevision: input.targetRevision ?? 4,
    })
}

it('lets the turn author decide and refuses every other principal', async () => {
    const fixture = await openFixture()
    try {
        const { approvals } = fixture
        const conversationId = await fixture.newConversation()
        const { run } = await fixture.startTurn(conversationId, owner)
        expect(await park(fixture, run)).toMatchObject({ state: 'pending', created: true })
        // Re-parking the same call is idempotent, and a decided card is never reused.
        expect(await park(fixture, run)).toMatchObject({ state: 'pending', created: false })

        // A collaborator who did not send the turn cannot decide it.
        expect(await approvals.decide(editor, conversationId, run.position, callId, true)).toEqual({
            kind: 'refused',
            reason: 'not_author',
        })
        expect((await approvals.pending(conversationId, run.position)).length).toBe(1)

        // Declining runs nothing.
        expect(
            await approvals.decide(owner, conversationId, run.position, callId, false)
        ).toMatchObject({ kind: 'decided', allow: false })
        expect(await approvals.admit(run, { callId, targetKey, targetRevision: 4 })).toEqual({
            kind: 'refused',
            reason: 'refused_by_author',
        })
    } finally {
        await fixture.close()
    }
})

it('admits a session approval once, then needs a fresh request', async () => {
    const fixture = await openFixture()
    try {
        const { approvals } = fixture
        const conversationId = await fixture.newConversation()
        const { run } = await fixture.startTurn(conversationId, owner)
        await park(fixture, run)
        expect(
            await approvals.decide(owner, conversationId, run.position, callId, true)
        ).toMatchObject({ kind: 'decided', allow: true })
        const admitted = await approvals.admit(run, { callId, targetKey, targetRevision: 4 })
        expect(admitted).toMatchObject({ kind: 'admitted', decidedBy: owner.userId })
        expect(admitted).toMatchObject({ decidedCredentialId: null })
        expect(await approvals.admit(run, { callId, targetKey, targetRevision: 4 })).toEqual({
            kind: 'gone',
        })
    } finally {
        await fixture.close()
    }
})

it('refuses a key without conversation:approve and allows one that holds it', async () => {
    const fixture = await openFixture()
    try {
        const { approvals, createKey } = fixture
        const conversationId = await fixture.newConversation()
        const { run } = await fixture.startTurn(conversationId, owner)
        await park(fixture, run)

        const writer = await createKey(owner.userId, ['read', 'write'])
        expect(await approvals.decide(writer, conversationId, run.position, callId, true)).toEqual({
            kind: 'refused',
            reason: 'no_capability',
        })

        const approver = await createKey(owner.userId, ['read', 'write', 'approve'])
        expect(
            await approvals.decide(approver, conversationId, run.position, callId, true)
        ).toMatchObject({ kind: 'decided', credentialId: approver.credentialId })
        expect(await approvals.admit(run, { callId, targetKey, targetRevision: 4 })).toMatchObject({
            decidedCredentialId: approver.credentialId,
            kind: 'admitted',
        })
    } finally {
        await fixture.close()
    }
})

it('refuses a stale target, an expired card and a live role downgrade', async () => {
    const fixture = await openFixture()
    try {
        const { access, approvals, projectId } = fixture
        const conversationId = await fixture.newConversation()
        const { run } = await fixture.startTurn(conversationId, owner)
        await park(fixture, run)
        await approvals.decide(owner, conversationId, run.position, callId, true)

        // The exact target moved after approval: a different object, or a new revision.
        expect(
            await approvals.admit(run, {
                callId,
                targetKey: 'schedule_publications|project|post-2',
                targetRevision: 4,
            })
        ).toEqual({ kind: 'refused', reason: 'stale' })
        expect(await approvals.admit(run, { callId, targetKey, targetRevision: 5 })).toEqual({
            kind: 'refused',
            reason: 'stale',
        })

        // The bounded wait expires a card nobody executed in time.
        fixture.advance(16 * 60_000)
        expect(await approvals.admit(run, { callId, targetKey, targetRevision: 4 })).toEqual({
            kind: 'refused',
            reason: 'expired',
        })

        // An editor downgraded to viewer can still read, and loses the approval right.
        const second = await fixture.newConversation()
        const downgraded = await fixture.startTurn(second, editor)
        await park(fixture, downgraded.run)
        expect(
            await approvals.decide(editor, second, downgraded.run.position, callId, true)
        ).toMatchObject({ kind: 'decided' })
        await access.grantProjectUserAccess({ projectId, userId: editor.userId, role: 'viewer' })
        expect(
            await approvals.admit(downgraded.run, { callId, targetKey, targetRevision: 4 })
        ).toEqual({ kind: 'refused', reason: 'no_capability' })
    } finally {
        await fixture.close()
    }
})

it('fails closed when the author key is revoked before the effect is admitted', async () => {
    const fixture = await openFixture()
    try {
        const { approvals, createKey, sql } = fixture
        const key = await createKey(owner.userId, ['read', 'write', 'approve'])

        const first = await fixture.newConversation()
        const approved = await fixture.startTurn(first, key, 'Schedule it with my key.')
        await park(fixture, approved.run)
        expect(
            await approvals.decide(key, first, approved.run.position, callId, true)
        ).toMatchObject({ kind: 'decided' })
        expect(
            await approvals.admit(approved.run, { callId, targetKey, targetRevision: 4 })
        ).toMatchObject({ kind: 'admitted' })

        const second = await fixture.newConversation()
        const revoked = await fixture.startTurn(second, key, 'Schedule it again.')
        await park(fixture, revoked.run)
        await sql.statement('update apikey set enabled = 0 where id = ?').run(key.credentialId)
        expect(await approvals.decide(key, second, revoked.run.position, callId, true)).toEqual({
            kind: 'refused',
            reason: 'revoked',
        })
        expect(
            await approvals.admit(revoked.run, { callId, targetKey, targetRevision: 4 })
        ).toEqual({ kind: 'refused', reason: 'revoked' })
    } finally {
        await fixture.close()
    }
})
