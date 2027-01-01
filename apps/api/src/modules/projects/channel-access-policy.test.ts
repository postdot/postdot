import { describe, expect, it } from 'bun:test'

import { createAccessStore, createManualStore, type AccessStore } from '@postdot/db'
import type { DatabaseHandle } from '@postdot/db'
import { closeTestDatabase, countingDatabaseHandle, openTestDatabase } from '@postdot/db/testing'

import type { PostdotApiKeyPermissions } from './api-key-permissions'
import { createChannelAccessPolicy } from './channel-access-policy'

const now = 1_800_000_000_000

interface Fixture {
    readonly database: DatabaseHandle
    readonly counter: { statements: number }
    readonly access: AccessStore
    readonly granted: string
    readonly notGranted: string
    readonly owner: string
    readonly editor: string
    readonly viewer: string
    readonly outsider: string
    readonly banned: string
    readonly teamer: string
}

/**
 * The matrix below runs against the real access store, so every expectation
 * proves the batched decision agrees with `canAccessProject` on the same rows
 * instead of restating the policy's own rule table.
 */
async function fixture(): Promise<Fixture> {
    const database = (await openTestDatabase()).database
    const { counter, handle } = countingDatabaseHandle(database)
    await database.sql.exec(`
        insert into "user" (id, name, email, email_verified, created_at, updated_at)
        values
            ('owner', 'Project Owner', 'owner@postdot.local', 0, 1, 1),
            ('editor', 'Project Editor', 'editor@postdot.local', 0, 2, 2),
            ('viewer', 'Project Viewer', 'viewer@postdot.local', 0, 3, 3),
            ('outsider', 'Project Outsider', 'outsider@postdot.local', 0, 4, 4),
            ('banned', 'Banned Member', 'banned@postdot.local', 0, 5, 5),
            ('teamer', 'Team Member', 'teamer@postdot.local', 0, 6, 6)
    `)
    const access = createAccessStore(handle, { now: () => now })
    await access.claimFirstAccount({ userId: 'owner' })
    const workspace = await access.getDefaultWorkspace()
    if (workspace === null) throw new Error('The default workspace was not created')
    await database.sql
        .statement(
            `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
             values
                 ('instance-membership:editor', 'editor', 'member', 'enabled', 2, 2),
                 ('instance-membership:viewer', 'viewer', 'member', 'enabled', 3, 3),
                 ('instance-membership:outsider', 'outsider', 'member', 'enabled', 4, 4),
                 ('instance-membership:banned', 'banned', 'member', 'enabled', 5, 5),
                 ('instance-membership:teamer', 'teamer', 'member', 'enabled', 6, 6)`
        )
        .run()
    await database.sql
        .statement(
            `insert into member (id, organization_id, user_id, role, created_at)
             values
                 ('workspace-member:editor', ?1, 'editor', 'member', 2),
                 ('workspace-member:viewer', ?1, 'viewer', 'member', 3),
                 ('workspace-member:outsider', ?1, 'outsider', 'member', 4),
                 ('workspace-member:banned', ?1, 'banned', 'member', 5),
                 ('workspace-member:teamer', ?1, 'teamer', 'member', 6)`
        )
        .run(workspace.organizationId)
    const editorsTeamId = `postdot-workspace-team:${workspace.id}:editors`
    await database.sql
        .statement(
            `insert into team_member (id, team_id, user_id, membership_key, created_at)
             values ('editors-member:teamer', ?1, 'teamer', 'editors-member:teamer', 6)`
        )
        .run(editorsTeamId)
    // A banned account keeps its membership rows: the grant reads, not the
    // rows, must decide that it holds no project access.
    await database.sql.statement('update "user" set banned = 1 where id = ?1').run('banned')

    const manual = createManualStore(database, { now: () => now })
    const create = async (name: string) =>
        (
            await manual.createProject({
                name,
                subjectId: 'owner',
                displayName: 'Project Owner',
                workspaceId: workspace.id,
            })
        ).project.id
    const granted = await create('Granted project')
    const notGranted = await create('Not granted project')
    for (const [userId, role] of [
        ['owner', 'owner'],
        ['editor', 'editor'],
        ['viewer', 'viewer'],
        ['banned', 'owner'],
    ] as const) {
        await access.grantProjectUserAccess({ projectId: granted, userId, role })
    }
    await access.grantProjectTeamAccess({
        projectId: granted,
        teamId: editorsTeamId,
        role: 'editor',
    })
    return {
        database,
        counter,
        access,
        granted,
        notGranted,
        owner: 'owner',
        editor: 'editor',
        viewer: 'viewer',
        outsider: 'outsider',
        banned: 'banned',
        teamer: 'teamer',
    }
}

function policy(
    f: Fixture,
    userId: string,
    options: {
        readonly apiKeyProjectIds?: readonly string[] | null
        readonly apiKeyPermissions?: PostdotApiKeyPermissions
        readonly apiKey?: boolean
    } = {}
) {
    return createChannelAccessPolicy({
        access: f.access,
        userId,
        authMethod: options.apiKey === true ? 'user_api_key' : 'session',
        apiKeyProjectIds: options.apiKeyProjectIds,
        apiKeyPermissions: options.apiKeyPermissions,
    })
}

function decisions(value: ReadonlyMap<string, boolean>, ids: readonly string[]) {
    return ids.map(id => value.get(id) === true)
}

describe('channel access policy batched decisions', () => {
    it('answers every role level from live project grants and never from membership alone', async () => {
        const f = await fixture()
        try {
            const ids = [f.granted, f.notGranted]
            // They run the workspace: every project of it is theirs.
            const owner = policy(f, f.owner)
            expect(decisions(await owner.authorizeProjects(ids, 'read_channels'), ids)).toEqual([
                true,
                true,
            ])
            expect(decisions(await owner.authorizeProjects(ids, 'create_channels'), ids)).toEqual([
                true,
                true,
            ])
            expect(decisions(await owner.authorizeProjects(ids, 'withdraw_channels'), ids)).toEqual(
                [true, true]
            )

            const editor = policy(f, f.editor)
            expect(decisions(await editor.authorizeProjects(ids, 'read_channels'), ids)).toEqual([
                true,
                false,
            ])
            expect(decisions(await editor.authorizeProjects(ids, 'create_channels'), ids)).toEqual([
                true,
                false,
            ])
            expect(
                decisions(await editor.authorizeProjects(ids, 'withdraw_channels'), ids)
            ).toEqual([false, false])

            const viewer = policy(f, f.viewer)
            expect(decisions(await viewer.authorizeProjects(ids, 'read_channels'), ids)).toEqual([
                true,
                false,
            ])
            expect(decisions(await viewer.authorizeProjects(ids, 'create_channels'), ids)).toEqual([
                false,
                false,
            ])

            // A plain workspace member without a project grant is not a project member.
            const outsider = policy(f, f.outsider)
            expect(decisions(await outsider.authorizeProjects(ids, 'read_channels'), ids)).toEqual([
                false,
                false,
            ])
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('inherits team grants and ignores grants held by a banned account', async () => {
        const f = await fixture()
        try {
            const ids = [f.granted, f.notGranted]
            const teamer = policy(f, f.teamer)
            expect(decisions(await teamer.authorizeProjects(ids, 'read_channels'), ids)).toEqual([
                true,
                false,
            ])
            expect(decisions(await teamer.authorizeProjects(ids, 'create_channels'), ids)).toEqual([
                true,
                false,
            ])
            expect(
                decisions(await teamer.authorizeProjects(ids, 'withdraw_channels'), ids)
            ).toEqual([false, false])

            expect(
                decisions(await policy(f, f.banned).authorizeProjects(ids, 'read_channels'), ids)
            ).toEqual([false, false])
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('applies the same role and scope rules to unscoped and scoped user API keys', async () => {
        const f = await fixture()
        try {
            const ids = [f.granted, f.notGranted]
            const fullCapabilities: PostdotApiKeyPermissions = {
                project: ['read'],
                channel: ['manage', 'share'],
            }
            const unscoped = policy(f, f.editor, {
                apiKey: true,
                apiKeyProjectIds: null,
                apiKeyPermissions: fullCapabilities,
            })
            expect(decisions(await unscoped.authorizeProjects(ids, 'read_channels'), ids)).toEqual([
                true,
                false,
            ])
            expect(
                decisions(await unscoped.authorizeProjects(ids, 'create_channels'), ids)
            ).toEqual([true, false])
            expect(
                decisions(await unscoped.authorizeProjects(ids, 'withdraw_channels'), ids)
            ).toEqual([false, false])

            const scopedAway = policy(f, f.editor, {
                apiKey: true,
                apiKeyProjectIds: [f.notGranted],
                apiKeyPermissions: fullCapabilities,
            })
            expect(
                decisions(await scopedAway.authorizeProjects(ids, 'read_channels'), ids)
            ).toEqual([false, false])

            // A key never exceeds its owner's live role, even inside its scope.
            const viewerKey = policy(f, f.viewer, {
                apiKey: true,
                apiKeyProjectIds: [f.granted],
                apiKeyPermissions: fullCapabilities,
            })
            expect(decisions(await viewerKey.authorizeProjects(ids, 'read_channels'), ids)).toEqual(
                [true, false]
            )
            expect(
                decisions(await viewerKey.authorizeProjects(ids, 'create_channels'), ids)
            ).toEqual([false, false])
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('decides false everywhere when the key lacks the required capability', async () => {
        const f = await fixture()
        try {
            const ids = [f.granted, f.notGranted]
            const readOnly: PostdotApiKeyPermissions = { project: ['read'] }
            const readKey = policy(f, f.owner, {
                apiKey: true,
                apiKeyProjectIds: null,
                apiKeyPermissions: readOnly,
            })
            expect(decisions(await readKey.authorizeProjects(ids, 'read_channels'), ids)).toEqual([
                true,
                true,
            ])
            expect(decisions(await readKey.authorizeProjects(ids, 'create_channels'), ids)).toEqual(
                [false, false]
            )
            expect(
                decisions(
                    await policy(f, f.owner, {
                        apiKey: true,
                        apiKeyProjectIds: null,
                        apiKeyPermissions: null,
                    }).authorizeProjects(ids, 'withdraw_channels'),
                    ids
                )
            ).toEqual([true, true])
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('reads a scoped page in three statements per 500 projects', async () => {
        const f = await fixture()
        try {
            const absent = Array.from({ length: 499 }, (_, index) => `absent-${index}`)
            const owner = policy(f, f.owner)
            f.counter.statements = 0
            const answered = await owner.authorizeProjects([f.granted, ...absent], 'read_channels')
            expect(answered.size).toBe(500)
            expect(answered.get(f.granted)).toBe(true)
            expect(answered.get('absent-0')).toBe(false)
            // One direct, one team and one workspace read for a single 500-id chunk.
            expect(f.counter.statements).toBe(3)

            f.counter.statements = 0
            const chunked = await owner.authorizeProjects(
                [f.granted, ...absent, 'absent-499', 'absent-0'],
                'read_channels'
            )
            expect(chunked.get(f.granted)).toBe(true)
            expect(chunked.get('absent-499')).toBe(false)
            // Past the bind-parameter ceiling the read repeats per chunk; it
            // never reads the caller's memberships outside the requested ids.
            expect(f.counter.statements).toBe(6)
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('keeps the single and batched decision in agreement for every role and action', async () => {
        const f = await fixture()
        try {
            const ids = [f.granted, f.notGranted]
            for (const userId of [f.owner, f.editor, f.viewer, f.outsider, f.banned, f.teamer]) {
                for (const action of [
                    'read_channels',
                    'create_channels',
                    'manage_channels',
                    'share_channels',
                    'accept_channel_management',
                    'withdraw_channels',
                ] as const) {
                    const subject = policy(f, userId)
                    const batched = await subject.authorizeProjects(ids, action)
                    for (const projectId of ids)
                        expect({
                            userId,
                            action,
                            projectId,
                            granted: batched.get(projectId) === true,
                        }).toEqual({
                            userId,
                            action,
                            projectId,
                            granted: await subject.authorizeProject(projectId, action),
                        })
                }
            }
        } finally {
            await closeTestDatabase(f.database)
        }
    })
})
