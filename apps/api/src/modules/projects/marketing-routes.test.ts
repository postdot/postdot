import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createManualStore,
    createNotificationStore,
    type AccessStore,
    type DatabaseHandle,
} from '@postdot/db'
import { openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-postdot-test-secret'
const now = 1_800_000_000_000
const password = 'correct-horse-battery-staple'

type App = ReturnType<typeof createApp>
type Manual = ReturnType<typeof createManualStore>

interface Fixture {
    readonly app: App
    readonly database: DatabaseHandle
    readonly access: AccessStore
    readonly manual: Manual
    readonly close: () => Promise<void>
}

async function fixture(): Promise<Fixture> {
    const opened = await openTestDatabase()
    const { database } = opened
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL,
        secret,
        access,
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'test-v1',
    })
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        manualStore: { now: () => now },
        notifications: createNotificationStore(database, { now: () => now }),
        accountOrigins: ['http://localhost:5173'],
    })
    return {
        app,
        database,
        access,
        manual: createManualStore(database, { now: () => now }),
        close: opened.close,
    }
}

interface Person {
    readonly cookie: string
    readonly id: string
}

async function signUp(fx: Fixture, email: string, name: string): Promise<Person> {
    const response = await fx.app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({ email, name, password }),
        })
    )
    expect(response.status).toBe(200)
    const cookie = response.headers.get('set-cookie')?.split(';', 1)[0]
    if (!cookie) throw new Error(`Sign-up failed for ${email}`)
    const user = await fx.database.sql
        .statement<{ id: string }, [string]>('select id from "user" where email = ?1')
        .get(email)
    if (!user) throw new Error(`The user ${email} is missing`)
    return { cookie, id: user.id }
}

async function ensureInstanceMember(fx: Fixture, userId: string) {
    await fx.database.sql
        .statement(
            `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
             values (?1, ?1, 'member', 'enabled', 1, 1) on conflict do nothing`
        )
        .run(userId)
}

async function grant(fx: Fixture, projectId: string, person: Person, role: 'viewer' | 'editor') {
    await ensureInstanceMember(fx, person.id)
    const result = await fx.access.grantProjectUserAccess({
        projectId,
        userId: person.id,
        role,
    })
    if (result === null) throw new Error(`Granting ${role} to ${person.id} failed`)
}

async function setWorkspaceRole(
    fx: Fixture,
    workspaceId: string,
    userId: string,
    role: 'owner' | 'admin' | 'member'
) {
    await fx.database.sql
        .statement(
            `update member
             set role = ?1
             where user_id = ?2
               and organization_id = (select organization_id from workspaces where id = ?3)`
        )
        .run(role, userId, workspaceId)
}

async function createOwnedProject(fx: Fixture, owner: Person, name: string) {
    const workspace = await fx.access.getDefaultWorkspace()
    if (workspace === null) throw new Error('The default workspace is missing')
    const created = await fx.manual.createProject({
        name,
        subjectId: owner.id,
        displayName: 'Owner',
        workspaceId: workspace.id,
    })
    await fx.access.ensureProjectOwnerMembership({
        projectId: created.project.id,
        userId: owner.id,
    })
    return { workspaceId: workspace.id, projectId: created.project.id }
}

function call(fx: Fixture, cookie: string, path: string, init: RequestInit = {}) {
    return fx.app.handle(
        new Request(`${baseURL}${path}`, {
            ...init,
            headers: {
                cookie,
                ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
                ...init.headers,
            },
        })
    )
}

function callKey(fx: Fixture, token: string, path: string, init: RequestInit = {}) {
    return fx.app.handle(
        new Request(`${baseURL}${path}`, {
            ...init,
            headers: {
                authorization: `Bearer ${token}`,
                ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
            },
        })
    )
}

async function makeKey(fx: Fixture, cookie: string, input: Record<string, unknown>) {
    const response = await call(fx, cookie, '/api/api-keys', {
        method: 'POST',
        body: JSON.stringify(input),
    })
    expect(response.status).toBe(201)
    return ((await response.json()) as { token: string }).token
}

const json = async <T>(response: Response): Promise<T> => (await response.json()) as T

describe('marketing routes access', () => {
    it('hides campaigns while disabled and refuses campaign filtering on list and analytics', async () => {
        const fx = await fixture()
        try {
            const owner = await signUp(fx, 'owner@postdot.local', 'Owner')
            const editor = await signUp(fx, 'editor@postdot.local', 'Editor')
            const viewer = await signUp(fx, 'viewer@postdot.local', 'Viewer')
            const outsider = await signUp(fx, 'outsider@postdot.local', 'Outsider')
            const { projectId } = await createOwnedProject(fx, owner, 'Marketing')
            await grant(fx, projectId, editor, 'editor')
            await grant(fx, projectId, viewer, 'viewer')
            const base = `/api/projects/${projectId}`

            // The mode read stays reachable for project readers while off.
            const mode = await call(fx, viewer.cookie, `${base}/marketing`)
            expect(mode.status).toBe(200)
            expect(await json<{ marketing: { enabled: boolean } }>(mode)).toEqual({
                marketing: { enabled: false },
            })

            // Campaign surface answers not found while off, for readers and editors alike.
            expect((await call(fx, viewer.cookie, `${base}/campaigns`)).status).toBe(404)
            expect(
                (
                    await call(fx, editor.cookie, `${base}/campaigns`, {
                        method: 'POST',
                        body: JSON.stringify({ name: 'Launch' }),
                    })
                ).status
            ).toBe(404)

            // Direct API calls cannot filter by campaign while off.
            const list = await call(fx, viewer.cookie, `${base}/publications?campaignId=c-1`)
            expect(list.status).toBe(422)
            expect(await json<{ error: { code: string } }>(list)).toMatchObject({
                error: { code: 'invalid_input' },
            })
            const analytics = await call(fx, viewer.cookie, `${base}/analytics?campaignId=c-1`)
            expect(analytics.status).toBe(422)
            expect(await json<{ error: { code: string } }>(analytics)).toMatchObject({
                error: { code: 'invalid_input' },
            })

            // Without the filter both reads work for a viewer.
            expect((await call(fx, viewer.cookie, `${base}/publications`)).status).toBe(200)
            expect((await call(fx, viewer.cookie, `${base}/analytics`)).status).toBe(200)

            // Someone outside the project learns nothing: not found, never the refusal.
            expect((await call(fx, outsider.cookie, `${base}/marketing`)).status).toBe(404)
            expect(
                (await call(fx, outsider.cookie, `${base}/publications?campaignId=c-1`)).status
            ).toBe(404)
            expect(
                (await call(fx, outsider.cookie, `${base}/analytics?campaignId=c-1`)).status
            ).toBe(404)
        } finally {
            await fx.close()
        }
    })

    it('lets viewers read and editors write, and workspace managers open it', async () => {
        const fx = await fixture()
        try {
            const owner = await signUp(fx, 'owner@postdot.local', 'Owner')
            const editor = await signUp(fx, 'editor@postdot.local', 'Editor')
            const viewer = await signUp(fx, 'viewer@postdot.local', 'Viewer')
            const managerViewer = await signUp(fx, 'manager-viewer@postdot.local', 'Manager')
            const managerOutsider = await signUp(fx, 'manager-out@postdot.local', 'Manager Out')
            const { workspaceId, projectId } = await createOwnedProject(fx, owner, 'Marketing')
            await grant(fx, projectId, editor, 'editor')
            await grant(fx, projectId, viewer, 'viewer')
            await grant(fx, projectId, managerViewer, 'viewer')
            await setWorkspaceRole(fx, workspaceId, managerViewer.id, 'admin')
            await setWorkspaceRole(fx, workspaceId, managerOutsider.id, 'admin')
            expect(await fx.access.canManageWorkspace(workspaceId, managerViewer.id)).toBe(true)
            expect(await fx.access.canManageWorkspace(workspaceId, managerOutsider.id)).toBe(true)
            const base = `/api/projects/${projectId}`

            // Mode toggle: editors on, viewers off the switch.
            const toggleOff = await call(fx, viewer.cookie, `${base}/marketing`, {
                method: 'PATCH',
                body: JSON.stringify({ enabled: true }),
            })
            expect(toggleOff.status).toBe(403)
            const enabled = await call(fx, editor.cookie, `${base}/marketing`, {
                method: 'PATCH',
                body: JSON.stringify({ enabled: true }),
            })
            expect(enabled.status).toBe(200)
            expect(await json<{ marketing: { enabled: boolean } }>(enabled)).toEqual({
                marketing: { enabled: true },
            })

            // Who runs the workspace runs its projects, whatever an older grant says.
            expect((await call(fx, managerViewer.cookie, `${base}/campaigns`)).status).toBe(200)
            const managerWrite = await call(fx, managerViewer.cookie, `${base}/campaigns`, {
                method: 'POST',
                body: JSON.stringify({ name: 'Manager launch' }),
            })
            expect(managerWrite.status).toBe(201)
            const { campaign: theirs } = await json<{ campaign: { id: string } }>(managerWrite)
            expect(
                (
                    await call(fx, managerViewer.cookie, `${base}/campaigns/${theirs.id}`, {
                        method: 'DELETE',
                    })
                ).status
            ).toBe(200)
            expect(
                (
                    await call(fx, managerViewer.cookie, `${base}/marketing`, {
                        method: 'PATCH',
                        body: JSON.stringify({ enabled: true }),
                    })
                ).status
            ).toBe(200)
            expect((await call(fx, managerOutsider.cookie, `${base}/campaigns`)).status).toBe(200)
            // Losing the role closes the project at once.
            await setWorkspaceRole(fx, workspaceId, managerOutsider.id, 'member')
            expect((await call(fx, managerOutsider.cookie, `${base}/campaigns`)).status).toBe(404)
            expect((await call(fx, managerOutsider.cookie, `${base}/marketing`)).status).toBe(404)

            // Viewer reads, editor writes.
            const viewerWrite = await call(fx, viewer.cookie, `${base}/campaigns`, {
                method: 'POST',
                body: JSON.stringify({ name: 'Viewer launch' }),
            })
            expect(viewerWrite.status).toBe(403)
            const created = await call(fx, editor.cookie, `${base}/campaigns`, {
                method: 'POST',
                body: JSON.stringify({ name: 'Launch' }),
            })
            expect(created.status).toBe(201)
            const { campaign } = await json<{ campaign: { id: string; name: string } }>(created)
            expect(campaign.name).toBe('Launch')

            const listed = await call(fx, viewer.cookie, `${base}/campaigns`)
            expect(listed.status).toBe(200)
            expect(await json<{ campaigns: { name: string }[] }>(listed)).toMatchObject({
                campaigns: [{ name: 'Launch' }],
            })

            // Campaign filtering works while the mode is on.
            expect(
                (await call(fx, viewer.cookie, `${base}/publications?campaignId=${campaign.id}`))
                    .status
            ).toBe(200)
            expect(
                (await call(fx, viewer.cookie, `${base}/analytics?campaignId=${campaign.id}`))
                    .status
            ).toBe(200)

            // Post assignment follows the same split.
            const channel = await fx.manual.createChannel({
                projectId,
                subjectId: owner.id,
                name: 'Weblog',
            })
            if (channel === null) throw new Error('The test channel was not created')
            const post = await fx.manual.createPost({
                projectId,
                subjectId: owner.id,
                sourceContent: {
                    body: { text: 'Launch post', format: 'plain_text' },
                    media: [],
                },
                publications: [{ channelId: channel.id }],
            })
            if (post === null) throw new Error('The test post was not created')
            const postMarketing = `${base}/posts/${post.post.id}/marketing`
            const assign = { campaignId: campaign.id, utmOptOut: false }
            expect(
                (
                    await call(fx, viewer.cookie, postMarketing, {
                        method: 'PATCH',
                        body: JSON.stringify(assign),
                    })
                ).status
            ).toBe(403)
            const assigned = await call(fx, editor.cookie, postMarketing, {
                method: 'PATCH',
                body: JSON.stringify(assign),
            })
            expect(assigned.status).toBe(200)
            expect(
                await json<{ marketing: { campaignId: string | null } }>(assigned)
            ).toMatchObject({ marketing: { campaignId: campaign.id } })
            expect((await call(fx, viewer.cookie, postMarketing)).status).toBe(200)
        } finally {
            await fx.close()
        }
    })

    it('bounds API keys by capability and project scope, and follows live grants', async () => {
        const fx = await fixture()
        try {
            const owner = await signUp(fx, 'owner@postdot.local', 'Owner')
            const editor = await signUp(fx, 'editor@postdot.local', 'Editor')
            const { projectId } = await createOwnedProject(fx, owner, 'Marketing')
            const { projectId: otherProjectId } = await createOwnedProject(fx, owner, 'Other')
            await grant(fx, projectId, editor, 'editor')
            const base = `/api/projects/${projectId}`
            expect(
                (
                    await call(fx, owner.cookie, `${base}/marketing`, {
                        method: 'PATCH',
                        body: JSON.stringify({ enabled: true }),
                    })
                ).status
            ).toBe(200)

            // A read-only key scoped to the project reads campaigns but cannot write.
            const readKey = await makeKey(fx, owner.cookie, {
                name: 'Reader',
                projectIds: [projectId],
                actionAccess: ['project:read'],
            })
            expect((await callKey(fx, readKey, `${base}/campaigns`)).status).toBe(200)
            const refused = await callKey(fx, readKey, `${base}/campaigns`, {
                method: 'POST',
                body: JSON.stringify({ name: 'Key launch' }),
            })
            expect(refused.status).toBe(403)
            expect(await json<{ error: { code: string } }>(refused)).toMatchObject({
                error: { code: 'insufficient_api_key_permissions' },
            })
            const refusedToggle = await callKey(fx, readKey, `${base}/marketing`, {
                method: 'PATCH',
                body: JSON.stringify({ enabled: false }),
            })
            expect(refusedToggle.status).toBe(403)

            // A manage key scoped to the project writes campaigns.
            const manageKey = await makeKey(fx, owner.cookie, {
                name: 'Manager',
                projectIds: [projectId],
                actionAccess: ['project:read', 'publication:manage'],
            })
            const keyCreated = await callKey(fx, manageKey, `${base}/campaigns`, {
                method: 'POST',
                body: JSON.stringify({ name: 'Key launch' }),
            })
            expect(keyCreated.status).toBe(201)

            // A key scoped to another project cannot reach this one at all.
            const otherKey = await makeKey(fx, owner.cookie, {
                name: 'Other project',
                projectIds: [otherProjectId],
                actionAccess: ['project:read', 'publication:manage'],
            })
            expect((await callKey(fx, otherKey, `${base}/campaigns`)).status).toBe(404)

            // The owner's live grant bounds their keys: downgrading the editor
            // stops key writes at once while reads continue as a viewer.
            const editorKey = await makeKey(fx, editor.cookie, {
                name: 'Editor key',
                projectIds: [projectId],
                actionAccess: ['project:read', 'publication:manage'],
            })
            expect(
                (
                    await callKey(fx, editorKey, `${base}/campaigns`, {
                        method: 'POST',
                        body: JSON.stringify({ name: 'Editor launch' }),
                    })
                ).status
            ).toBe(201)
            await grant(fx, projectId, editor, 'viewer')
            const afterDowngrade = await callKey(fx, editorKey, `${base}/campaigns`, {
                method: 'POST',
                body: JSON.stringify({ name: 'After downgrade' }),
            })
            expect(afterDowngrade.status).toBe(403)
            expect((await callKey(fx, editorKey, `${base}/campaigns`)).status).toBe(200)
        } finally {
            await fx.close()
        }
    })
})
