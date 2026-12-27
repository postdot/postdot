import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createNotificationStore,
    createWorkspaceActorStore,
    type DatabaseHandle,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const day = 24 * 60 * 60 * 1000

type App = ReturnType<typeof createApp>

async function signUp(app: App, email: string) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email,
                name: email.split('@')[0],
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { user: { id: string } }
    return {
        userId: body.user.id,
        cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? '',
    }
}

async function call(
    app: App,
    path: string,
    credential: { cookie?: string; token?: string },
    init: RequestInit = {}
) {
    const headers = new Headers(init.headers)
    if (credential.cookie) headers.set('cookie', credential.cookie)
    if (credential.token) headers.set('authorization', `Bearer ${credential.token}`)
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    return app.handle(new Request(`${baseURL}${path}`, { ...init, headers }))
}

async function seedChannelConnection(
    database: DatabaseHandle,
    input: {
        readonly workspaceId: string
        readonly projectId: string
        readonly channelId: string
        readonly subjectId: string
        readonly suffix: string
    }
) {
    const actorId = `actor-${input.suffix}`
    await database.sql
        .statement(
            `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
             values (?1, ?2, 'human', ?3, 'Owner', ?4, ?4)`
        )
        .run(actorId, input.projectId, input.subjectId, now)
    const workspaceActor = await createWorkspaceActorStore(database).ensureFromProjectActor({
        workspaceId: input.workspaceId,
        projectActorId: actorId,
    })
    if (workspaceActor === null) throw new Error('expected workspace actor')
    const publisherId = `publisher-${input.suffix}`
    const credentialId = `credential-${input.suffix}`
    await database.sql
        .statement(`update channels set execution_mode = 'automatic' where id = ?1`)
        .run(input.channelId)
    await database.sql
        .statement(
            `insert into publishers (id, workspace_id, channel_id, kind, created_at, updated_at)
             values (?1, ?2, ?3, 'linkedin', ?4, ?4)`
        )
        .run(publisherId, input.workspaceId, input.channelId, now)
    await database.sql
        .statement(
            `insert into publisher_credentials
             (id, workspace_id, provider_id, external_account_id, scopes, state, expires_at,
              connected_by_actor_id, encryption_version, encryption_key_id,
              access_token_ciphertext, access_token_nonce,
              refresh_token_ciphertext, refresh_token_nonce, created_at, updated_at)
             values (?1, ?2, 'linkedin', ?3, '[]', 'active', ?4, ?5, 1, 'primary', ?6, ?7, ?8, ?9, ?10, ?10)`
        )
        .run(
            credentialId,
            input.workspaceId,
            `account-${input.suffix}`,
            now + 30 * day,
            workspaceActor.id,
            new Uint8Array(24).fill(1),
            new Uint8Array(12).fill(2),
            new Uint8Array(24).fill(3),
            new Uint8Array(12).fill(4),
            now
        )
    await database.sql
        .statement(
            `insert into publisher_connections
             (id, workspace_id, publisher_id, credential_id, connected_by_actor_id, created_at, updated_at)
             values (?1, ?2, ?3, ?4, ?5, ?6, ?6)`
        )
        .run(
            `connection-${input.suffix}`,
            input.workspaceId,
            publisherId,
            credentialId,
            workspaceActor.id,
            now
        )
}

describe('workspace connection health routes', () => {
    it('filters channels and project ids to projects the caller and API key can access', async () => {
        const opened = await openTestDatabase()
        try {
            const publisher = createPublisherRuntime(opened.database, {
                apiOrigin: baseURL,
                webOrigin: 'http://localhost:5173',
                publisherEncryptionKey: new Uint8Array(32).fill(7),
                publisherEncryptionKeyId: 'test-v1',
            })
            const access = createAccessStore(opened.database, { now: () => now })
            const auth = createAuth(opened.database, {
                baseURL,
                secret,
                access,
                allowAdditionalSignups: true,
            })
            const app = createApp({
                auth,
                access,
                database: opened.database,
                publisher,
                manualStore: { now: () => now },
                notifications: createNotificationStore(opened.database, { now: () => now + 1_000 }),
            })

            const owner = await signUp(app, 'owner@postdot.local')
            const member = await signUp(app, 'member@postdot.local')

            const createProject = async (name: string) => {
                const res = await call(
                    app,
                    '/api/projects',
                    { cookie: owner.cookie },
                    { method: 'POST', body: JSON.stringify({ name }) }
                )
                expect(res.status).toBe(201)
                return ((await res.json()) as { project: { id: string; workspaceId: string } })
                    .project
            }

            const projectA = await createProject('Project A')
            const projectB = await createProject('Project B')
            const workspaceId = projectA.workspaceId

            const createChannel = async (projectId: string, name: string) => {
                const res = await call(
                    app,
                    `/api/projects/${projectId}/channels`,
                    { cookie: owner.cookie },
                    { method: 'POST', body: JSON.stringify({ name }) }
                )
                expect(res.status).toBe(201)
                return ((await res.json()) as { channel: { id: string } }).channel.id
            }

            const channelA = await createChannel(projectA.id, 'Channel A')
            const channelB = await createChannel(projectB.id, 'Channel B')

            await seedChannelConnection(opened.database, {
                workspaceId,
                projectId: projectA.id,
                channelId: channelA,
                subjectId: owner.userId,
                suffix: 'a',
            })
            await seedChannelConnection(opened.database, {
                workspaceId,
                projectId: projectB.id,
                channelId: channelB,
                subjectId: owner.userId,
                suffix: 'b',
            })

            // Attach channelA to projectB as well to verify projectIds filtering on shared channels.
            const attachRes = await call(
                app,
                `/api/workspaces/${workspaceId}/channels/${channelA}/attachments`,
                { cookie: owner.cookie },
                {
                    method: 'POST',
                    body: JSON.stringify({ projectId: projectB.id, expectedRevision: 1 }),
                }
            )
            expect(attachRes.status).toBe(200)

            // Demote member from workspace manager to plain workspace member and grant access ONLY to Project A.
            await opened.database.sql
                .statement(`update member set role = 'member' where user_id = ?1`)
                .run(member.userId)
            await access.grantProjectUserAccess({
                projectId: projectA.id,
                userId: member.userId,
                role: 'viewer',
                actorUserId: owner.userId,
            })
            expect(await access.canAccessProject(projectA.id, member.userId)).toBe(true)
            expect(await access.canAccessProject(projectB.id, member.userId)).toBe(false)
            expect(await access.canManageWorkspace(workspaceId, member.userId)).toBe(false)

            // Member should only see Channel A (with only Project A in projectIds), never Channel B.
            const memberRes = await call(app, `/api/workspaces/${workspaceId}/connection-health`, {
                cookie: member.cookie,
            })
            expect(memberRes.status).toBe(200)
            const memberBody = (await memberRes.json()) as {
                channels: Array<{ channelId: string; projectIds: string[] }>
            }
            expect(memberBody.channels.map(c => c.channelId)).toEqual([channelA])
            expect(memberBody.channels[0]?.projectIds).toEqual([projectA.id])

            // Owner's API key scoped ONLY to Project A should also only see Channel A and Project A.
            const keyRes = await call(
                app,
                '/api/api-keys',
                { cookie: owner.cookie },
                {
                    method: 'POST',
                    body: JSON.stringify({
                        name: 'Project A read key',
                        projectAccess: 'selected',
                        projectIds: [projectA.id],
                        capabilities: ['project:read'],
                    }),
                }
            )
            expect(keyRes.status).toBe(201)
            const { token } = (await keyRes.json()) as { token: string }

            const keyHealthRes = await call(
                app,
                `/api/workspaces/${workspaceId}/connection-health`,
                { token }
            )
            expect(keyHealthRes.status).toBe(200)
            const keyHealthBody = (await keyHealthRes.json()) as {
                channels: Array<{ channelId: string; projectIds: string[] }>
            }
            expect(keyHealthBody.channels.map(c => c.channelId)).toEqual([channelA])
            expect(keyHealthBody.channels[0]?.projectIds).toEqual([projectA.id])
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
