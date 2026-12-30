import { describe, expect, it } from 'bun:test'

import { createAssistantConnectionsStore } from './assistant-connections-store'
import { createAssistantMemoryStore, type AssistantMemoryRecord } from './assistant-memory-store'
import { createSecretCipher } from './encrypted-secret-crypto'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

const now = 1_800_000_000_000

async function createFixture() {
    const opened = await openTestDatabase()
    const sql = opened.database.sql
    const insertUser = sql.statement(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values (?1, ?2, ?3, 1, ?4, ?4)`
    )
    await insertUser.run('user-1', 'Ada', 'ada@postdot.test', now)
    await insertUser.run('user-2', 'Bo', 'bo@postdot.test', now)
    const workspace = await seedTestWorkspace(opened.database)
    const insertProject = sql.statement(
        `insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
         values (?1, ?2, 'UTC', ?3, ?4, ?4)`
    )
    await insertProject.run('project-1', 'Launch', workspace, now)
    await insertProject.run('project-2', 'Blog', workspace, now)
    return opened
}

function entry(overrides: Partial<AssistantMemoryRecord> & { id: string }): AssistantMemoryRecord {
    return {
        userId: 'user-1',
        projectId: null,
        topic: 'tone',
        statement: 'Friendly, no exclamation marks.',
        channelIds: null,
        expiresAt: null,
        basisMessageId: null,
        basis: null,
        source: 'studio',
        sourceRef: null,
        revision: 1,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

describe('assistant memory store', () => {
    it('keeps entries per person and scope and returns them in injection order', async () => {
        const opened = await createFixture()
        try {
            const store = createAssistantMemoryStore(opened.database)
            await store.insert(entry({ id: 'm-project', projectId: 'project-1', createdAt: now }))
            await store.insert(entry({ id: 'm-all', createdAt: now + 1 }))
            await store.insert(
                entry({
                    id: 'm-channels',
                    projectId: 'project-1',
                    topic: 'length',
                    channelIds: ['channel-1'],
                    createdAt: now + 2,
                })
            )
            await store.insert(entry({ id: 'm-other', userId: 'user-2' }))
            await store.insert(entry({ id: 'm-expired', expiresAt: now - 1, createdAt: now + 3 }))

            expect((await store.list('user-1')).map(item => item.id)).toEqual([
                'm-all',
                'm-expired',
                'm-project',
                'm-channels',
            ])
            expect((await store.scope('user-1', null)).map(item => item.id)).toEqual([
                'm-all',
                'm-expired',
            ])
            expect(
                (await store.effective('user-1', 'project-1', now)).map(item => item.id)
            ).toEqual(['m-all', 'm-project', 'm-channels'])
            expect((await store.effective('user-1', null, now)).map(item => item.id)).toEqual([
                'm-all',
            ])
            expect((await store.read('user-1', 'm-channels'))?.channelIds).toEqual(['channel-1'])
            expect(await store.read('user-2', 'm-all')).toBeNull()

            await store.update(
                'user-1',
                'm-all',
                {
                    projectId: null,
                    topic: 'tone',
                    statement: 'Warm and direct.',
                    channelIds: null,
                    expiresAt: null,
                },
                now + 5
            )
            expect(await store.read('user-1', 'm-all')).toMatchObject({
                statement: 'Warm and direct.',
                revision: 2,
                updatedAt: now + 5,
            })

            expect(await store.removeExpired(now)).toBe(1)
            expect(await store.projectScopes({ userId: 'user-1' })).toEqual([
                { userId: 'user-1', projectId: 'project-1' },
            ])
            expect(await store.countByUser()).toEqual(
                new Map([
                    ['user-1', 3],
                    ['user-2', 1],
                ])
            )
            expect(await store.removeProject('user-1', 'project-1')).toBe(2)
            expect(await store.countUser('user-1')).toBe(1)
            expect(await store.removeEverything()).toBe(2)
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('cascades with the project and the account', async () => {
        const opened = await createFixture()
        try {
            const store = createAssistantMemoryStore(opened.database)
            await store.insert(entry({ id: 'm-project', projectId: 'project-2' }))
            await store.insert(entry({ id: 'm-all', userId: 'user-2' }))
            await store.setPersonEnabled('user-2', true, now)
            await opened.database.sql
                .statement('delete from projects where id = ?1')
                .run('project-2')
            await opened.database.sql.statement('delete from "user" where id = ?1').run('user-2')
            expect(await store.countAll()).toBe(0)
            expect(await store.personEnabled('user-2')).toBe(false)
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('rejects statements outside the stored rules', async () => {
        const opened = await createFixture()
        try {
            const store = createAssistantMemoryStore(opened.database)
            await expect(store.insert(entry({ id: 'm-empty', statement: '' }))).rejects.toThrow()
            await expect(
                store.insert(entry({ id: 'm-channels', channelIds: ['channel-1'] }))
            ).rejects.toThrow()
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('reads the installation switch beside the Assistant settings, off by default', async () => {
        const opened = await createFixture()
        try {
            const store = createAssistantMemoryStore(opened.database)
            expect(await store.installation()).toEqual({
                enabled: false,
                chosen: false,
                limits: {
                    maxEntriesAllProjects: 20,
                    maxEntriesPerProject: 20,
                    maxCharactersAllProjects: 1_600,
                    maxCharactersPerProject: 1_600,
                },
            })
            const next = {
                enabled: true,
                chosen: true,
                limits: {
                    maxEntriesAllProjects: 10,
                    maxEntriesPerProject: 30,
                    maxCharactersAllProjects: 800,
                    maxCharactersPerProject: 2_000,
                },
            }
            expect(await store.writeInstallation(next)).toBe(false)
            const connections = createAssistantConnectionsStore(
                opened.database,
                createSecretCipher({
                    domain: 'postdot.installation-assistant',
                    keyId: 'primary',
                    key: new Uint8Array(32).fill(3),
                })
            )
            await connections.writeConfig({
                enabled: true,
                defaultConnectionId: '',
                defaultModel: '',
                maxRunning: 4,
                maxTurns: 12,
                answerTimeoutSeconds: 120,
                retentionDays: 90,
            })
            expect((await store.installation()).enabled).toBe(false)
            expect(await store.writeInstallation(next)).toBe(true)
            expect(await store.installation()).toEqual(next)
            // Saving the Assistant settings keeps the memory columns.
            await connections.writeConfig({
                enabled: false,
                defaultConnectionId: '',
                defaultModel: '',
                maxRunning: 4,
                maxTurns: 12,
                answerTimeoutSeconds: 120,
                retentionDays: 90,
            })
            expect(await store.installation()).toEqual(next)
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
