import { afterEach, describe, expect, it } from 'bun:test'

import { createAuth, postdotUserApiKeyConfigId } from '@postdot/auth'
import {
    createAccessStore,
    createAssistantPeopleStore,
    createManualStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { metadataForProjectAccess } from '../access/api-key-routes'
import {
    capabilitiesForPermissions,
    permissionsForCapabilities,
} from '../projects/api-key-permissions'
import { createPublisherRuntime } from '../publishers/runtime'
import {
    assistantKeyCapabilities,
    assistantTools,
    captureApprovalSnapshot,
    type AssistantApi,
} from './assistant-tools'
import { assistantApiKeyName, createAssistantCredentials } from './credentials'
import { createPostActionTransaction } from './post-action-transaction'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const encryptionKey = new Uint8Array(32).fill(7)

type TestDatabase = Awaited<ReturnType<typeof openTestDatabase>>['database']
const openDatabases: TestDatabase[] = []

afterEach(async () => {
    while (openDatabases.length > 0) {
        await closeTestDatabase(openDatabases.pop()!)
    }
})

async function createTestHarness() {
    const { database } = await openTestDatabase()
    openDatabases.push(database)
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: encryptionKey,
        publisherEncryptionKeyId: 'test-v1',
        bluesky: {
            clientMetadataUrl: 'https://postdot.example.test/oauth/bluesky/client-metadata.json',
            handleResolver: 'https://bsky.social',
        },
    })
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL,
        secret,
        access,
        allowAdditionalSignups: true,
    })
    const app = createApp({ auth, access, database, publisher, manualStore: { now: () => now } })
    const store = createManualStore(database, { now: () => now })
    const people = createAssistantPeopleStore(
        database,
        createSecretCipher({
            domain: 'postdot.assistant-people',
            keyId: 'test-v1',
            key: encryptionKey,
        })
    )
    const credentials = createAssistantCredentials({
        auth,
        people,
        capabilities: async () => assistantKeyCapabilities,
        now: () => now,
    })

    async function signUp(name: string, email: string) {
        const response = await app.handle(
            new Request(`${baseURL}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name, email, password: 'Password123!' }),
            })
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as { user: { id: string } }
        const cookie = response.headers
            .getSetCookie()
            .map(c => c.split(';')[0])
            .join('; ')
        return { userId: body.user.id, cookie }
    }

    function createApiClient(token: string): AssistantApi {
        return {
            now: () => now,
            async call(method, path, body) {
                const response = await app.handle(
                    new Request(`${baseURL}${path}`, {
                        method,
                        headers: {
                            authorization: `Bearer ${token}`,
                            accept: 'application/json',
                            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
                        },
                        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                    })
                )
                const text = await response.text()
                return {
                    status: response.status,
                    body: text === '' ? null : JSON.parse(text),
                }
            },
        }
    }

    const tool = (name: string) => {
        const found = assistantTools.find(item => item.name === name)
        if (!found) throw new Error(`Unknown tool ${name}`)
        return found
    }

    async function createProject(ownerCookie: string, name: string) {
        const response = await app.handle(
            new Request(`${baseURL}/api/projects`, {
                method: 'POST',
                headers: { cookie: ownerCookie, 'content-type': 'application/json' },
                body: JSON.stringify({ name, timeZone: 'UTC' }),
            })
        )
        expect(response.status).toBe(201)
        const body = (await response.json()) as { project: { id: string; name: string } }
        return body.project
    }

    const postActionTransaction = createPostActionTransaction(database.sql)

    return {
        database,
        auth,
        access,
        app,
        store,
        people,
        credentials,
        postActionTransaction,
        signUp,
        createProject,
        createApiClient,
        tool,
    }
}

describe('assistant post action review fixes', () => {
    it('keeps the drift check and write atomic in one transaction and refuses concurrent changes', async () => {
        const {
            store,
            credentials,
            postActionTransaction,
            signUp,
            createProject,
            createApiClient,
            tool,
        } = await createTestHarness()
        const owner = await signUp('Ada', 'ada@postdot.test')
        const token = await credentials.ensure(owner.userId)
        const api = createApiClient(token)

        const project = await createProject(owner.cookie, 'Editorial')
        const channel = await store.createChannel({
            projectId: project.id,
            subjectId: owner.userId,
            name: 'Newsletter',
        })
        expect(channel).not.toBeNull()

        const created = await store.createPost({
            projectId: project.id,
            subjectId: owner.userId,
            title: 'Launch note',
            sourceContent: { body: { text: 'Initial copy', format: 'plain_text' }, media: [] },
            publications: [
                {
                    channelId: channel!.id,
                    targetContent: { body: 'Initial copy', media: [] },
                    deliveryMode: 'manual',
                    scheduledAt: now + 3_600_000,
                },
            ],
        })
        expect(created).not.toBeNull()
        const postId = created!.post.id

        const snapshot = await postActionTransaction(() =>
            captureApprovalSnapshot('cancel_post', { project: project.id, post: postId }, api)
        )
        expect(snapshot.targets).toHaveLength(1)

        // A concurrent change committed before execution must be refused cleanly.
        const updated = await store.savePostSource({
            projectId: project.id,
            postId,
            subjectId: owner.userId,
            expectedSourceRevision: 1,
            sourceContent: {
                body: { text: 'Edited after approval', format: 'plain_text' },
                media: [],
            },
        })
        expect(updated).not.toBeNull()

        await expect(
            postActionTransaction(
                () => tool('cancel_post').run({ project: project.id, post: postId }, api, snapshot),
                { projectId: project.id, postId }
            )
        ).rejects.toThrow('changed after approval')

        const afterRefusal = await store.listPostPublicationSummaries(
            project.id,
            postId,
            owner.userId
        )
        expect(afterRefusal?.[0]?.state).toBe('scheduled')

        // Re-capture on the new revision and verify a competing writer from an independent async
        // context cannot interleave between verifyPinnedPost and POST /cancel.
        const freshSnapshot = await postActionTransaction(() =>
            captureApprovalSnapshot('cancel_post', { project: project.id, post: postId }, api)
        )
        const order: string[] = []
        let triggerCompetingWrite!: () => void
        const waitForCheck = new Promise<void>(resolve => {
            triggerCompetingWrite = resolve
        })
        const competingWrite = waitForCheck.then(async () => {
            await store.savePostSource({
                projectId: project.id,
                postId,
                subjectId: owner.userId,
                expectedSourceRevision: 2,
                sourceContent: {
                    body: { text: 'Racing edit', format: 'plain_text' },
                    media: [],
                },
            })
            order.push('racing_write_committed')
        })

        const observedApi: AssistantApi = {
            now: api.now,
            async call(method, path, body) {
                const response = await api.call(method, path, body)
                if (method === 'GET' && path.includes('includePublications=true')) {
                    order.push('checked')
                    triggerCompetingWrite()
                    // Yield so the competing writer attempts to acquire the database write lock.
                    await Bun.sleep(10)
                }
                if (method === 'POST' && path.endsWith('/cancel')) {
                    order.push('cancelled')
                }
                return response
            },
        }

        const result = await postActionTransaction(
            () =>
                tool('cancel_post').run(
                    { project: project.id, post: postId },
                    observedApi,
                    freshSnapshot
                ),
            { projectId: project.id, postId }
        )
        await competingWrite
        expect(result).toContain('Cancelled 1 scheduled channel')
        // The competing write had to wait until after the atomic check+cancel transaction committed.
        expect(order).toEqual(['checked', 'cancelled', 'racing_write_committed'])
    })

    it('serializes duplicate_post against racing source and working draft edits', async () => {
        const {
            store,
            credentials,
            postActionTransaction,
            signUp,
            createProject,
            createApiClient,
            tool,
        } = await createTestHarness()
        const owner = await signUp('Ada', 'ada@postdot.test')
        const token = await credentials.ensure(owner.userId)
        const api = createApiClient(token)

        const project = await createProject(owner.cookie, 'Editorial')
        const channel = await store.createChannel({
            projectId: project.id,
            subjectId: owner.userId,
            name: 'Newsletter',
        })
        expect(channel).not.toBeNull()

        const created = await store.createPost({
            projectId: project.id,
            subjectId: owner.userId,
            title: 'Original title',
            sourceContent: { body: { text: 'Approved copy', format: 'plain_text' }, media: [] },
            publications: [
                {
                    channelId: channel!.id,
                    targetContent: { body: 'Approved channel copy', media: [] },
                    deliveryMode: 'manual',
                },
            ],
        })
        expect(created).not.toBeNull()
        const postId = created!.post.id
        const publicationId = created!.publications[0]!.id

        const snapshot = await postActionTransaction(() =>
            captureApprovalSnapshot('duplicate_post', { project: project.id, post: postId }, api)
        )

        const sourceOrder: string[] = []
        let triggerSourceWrite!: () => void
        const waitForSourceCheck = new Promise<void>(resolve => {
            triggerSourceWrite = resolve
        })
        const competingSourceWrite = waitForSourceCheck.then(async () => {
            await store.savePostSource({
                projectId: project.id,
                postId,
                subjectId: owner.userId,
                expectedSourceRevision: 1,
                sourceContent: {
                    body: { text: 'Racing source edit', format: 'plain_text' },
                    media: [],
                },
            })
            sourceOrder.push('racing_source_committed')
        })

        const observedSourceApi: AssistantApi = {
            now: api.now,
            async call(method, path, body) {
                const response = await api.call(method, path, body)
                if (method === 'GET' && path.includes('includePublications=true')) {
                    sourceOrder.push('checked')
                    triggerSourceWrite()
                    await Bun.sleep(10)
                }
                if (method === 'POST' && path.endsWith('/duplicate')) {
                    sourceOrder.push('duplicated')
                }
                return response
            },
        }

        const sourceResult = await postActionTransaction(
            () =>
                tool('duplicate_post').run(
                    { project: project.id, post: postId },
                    observedSourceApi,
                    snapshot
                ),
            { projectId: project.id, postId }
        )
        await competingSourceWrite
        expect(sourceResult).toContain('Duplicated as a new draft')
        expect(sourceOrder).toEqual(['checked', 'duplicated', 'racing_source_committed'])

        // Also verify racing publication_working_drafts updates wait until duplicate_post commits.
        await store.rebasePublicationDraft({
            projectId: project.id,
            publicationId,
            subjectId: owner.userId,
            expectedRevision: 1,
            targetContent: { body: 'Rebased copy', media: [] },
        })
        const draftSnapshot = await postActionTransaction(() =>
            captureApprovalSnapshot('duplicate_post', { project: project.id, post: postId }, api)
        )
        const draftOrder: string[] = []
        let triggerDraftWrite!: () => void
        const waitForDraftCheck = new Promise<void>(resolve => {
            triggerDraftWrite = resolve
        })
        const competingDraftWrite = waitForDraftCheck.then(async () => {
            await store.savePublicationDraft({
                projectId: project.id,
                publicationId,
                subjectId: owner.userId,
                expectedRevision: 2,
                targetContent: { body: 'Racing draft edit', media: [] },
            })
            draftOrder.push('racing_draft_committed')
        })

        const observedDraftApi: AssistantApi = {
            now: api.now,
            async call(method, path, body) {
                const response = await api.call(method, path, body)
                if (method === 'GET' && path.includes('includePublications=true')) {
                    draftOrder.push('checked')
                    triggerDraftWrite()
                    await Bun.sleep(10)
                }
                if (method === 'POST' && path.endsWith('/duplicate')) {
                    draftOrder.push('duplicated')
                }
                return response
            },
        }

        const draftResult = await postActionTransaction(
            () =>
                tool('duplicate_post').run(
                    { project: project.id, post: postId },
                    observedDraftApi,
                    draftSnapshot
                ),
            { projectId: project.id, postId }
        )
        await competingDraftWrite
        expect(draftResult).toContain('Duplicated as a new draft')
        expect(draftOrder).toEqual(['checked', 'duplicated', 'racing_draft_committed'])
    })

    it('loads every publication of a post directly even past five pages of project history', async () => {
        const { database, store, credentials, signUp, createProject, createApiClient } =
            await createTestHarness()
        const owner = await signUp('Ada', 'ada@postdot.test')
        const token = await credentials.ensure(owner.userId)
        const api = createApiClient(token)

        const project = await createProject(owner.cookie, 'High Volume')
        const channels: { readonly id: string }[] = []
        for (let i = 1; i <= 5; i++) {
            const ch = await store.createChannel({
                projectId: project.id,
                subjectId: owner.userId,
                name: `Channel ${i}`,
            })
            channels.push(ch!)
        }

        const targetPost = await store.createPost({
            projectId: project.id,
            subjectId: owner.userId,
            title: 'Older multi-channel post',
            sourceContent: { body: { text: 'Fan-out', format: 'plain_text' }, media: [] },
            publications: channels.map(ch => ({
                channelId: ch.id,
                targetContent: { body: 'Fan-out', media: [] },
                deliveryMode: 'manual' as const,
                scheduledAt: now + 3_600_000,
            })),
        })
        expect(targetPost).not.toBeNull()

        // Push the target post beyond 5 pages (500 items) of project publication history.
        await database.sql.transaction(async () => {
            for (let i = 0; i < 110; i++) {
                await store.createPost({
                    projectId: project.id,
                    subjectId: owner.userId,
                    title: `Newer post ${i}`,
                    sourceContent: { body: { text: `Body ${i}`, format: 'plain_text' }, media: [] },
                    publications: channels.map(ch => ({
                        channelId: ch.id,
                        targetContent: { body: `Body ${i}`, media: [] },
                        deliveryMode: 'manual' as const,
                    })),
                })
            }
        }, 'immediate')

        const snapshot = await captureApprovalSnapshot(
            'delete_post',
            { project: project.id, post: targetPost!.post.id },
            api
        )
        expect(snapshot.targetsTruncated).toBeUndefined()
        expect(snapshot.targets).toHaveLength(5)
        expect(snapshot.targets.map(t => t.channelName).sort()).toEqual([
            'Channel 1',
            'Channel 2',
            'Channel 3',
            'Channel 4',
            'Channel 5',
        ])
    })

    it('upgrades existing assistant keys for trash/restore and blocks permanent purge', async () => {
        const { auth, app, store, people, credentials, signUp, createProject } =
            await createTestHarness()
        const owner = await signUp('Ada', 'ada@postdot.test')

        // Simulate an existing installation whose Assistant key was created before publication:delete existed.
        const legacyCapabilities = [
            'project:read',
            'publication:manage',
            'publication:dispatch',
            'memory:read',
            'memory:write',
        ] as const
        const legacyKey = await auth.api.createApiKey({
            body: {
                configId: postdotUserApiKeyConfigId,
                name: assistantApiKeyName,
                userId: owner.userId,
                metadata: metadataForProjectAccess(null),
                permissions: permissionsForCapabilities(legacyCapabilities),
            },
        })
        await people.write(owner.userId, legacyKey.id, legacyKey.key, now - 10_000)

        // ensure() detects the capability mismatch and rotates the key seamlessly.
        const upgradedToken = await credentials.ensure(owner.userId)
        expect(upgradedToken).not.toBe(legacyKey.key)

        const verified = await auth.api.verifyApiKey({
            body: { configId: postdotUserApiKeyConfigId, key: upgradedToken },
        })
        expect(verified.valid).toBe(true)
        const caps = capabilitiesForPermissions(verified.key!.permissions)
        expect(caps).toContain('publication:delete')
        expect(caps).not.toContain('publication:permanently_delete')

        // Create a post and verify the Assistant key can trash and restore, but NEVER purge.
        const project = await createProject(owner.cookie, 'Editorial')
        const channel = await store.createChannel({
            projectId: project.id,
            subjectId: owner.userId,
            name: 'Newsletter',
        })
        const created = await store.createPost({
            projectId: project.id,
            subjectId: owner.userId,
            title: 'Removable post',
            sourceContent: { body: { text: 'Hello', format: 'plain_text' }, media: [] },
            publications: [
                {
                    channelId: channel!.id,
                    targetContent: { body: 'Hello', media: [] },
                    deliveryMode: 'manual',
                },
            ],
        })
        const postId = created!.post.id

        const trashRes = await app.handle(
            new Request(`${baseURL}/api/projects/${project.id}/posts/${postId}`, {
                method: 'DELETE',
                headers: { authorization: `Bearer ${upgradedToken}` },
            })
        )
        expect(trashRes.status).toBe(200)

        // Permanent purge must be refused even though Ada is the project owner.
        const purgeRes = await app.handle(
            new Request(`${baseURL}/api/projects/${project.id}/posts/${postId}/purge`, {
                method: 'POST',
                headers: { authorization: `Bearer ${upgradedToken}` },
            })
        )
        expect(purgeRes.status).toBe(403)
        expect(await purgeRes.json()).toMatchObject({
            error: { code: 'insufficient_api_key_permissions' },
        })

        // Restore still works with the Assistant key.
        const restoreRes = await app.handle(
            new Request(`${baseURL}/api/projects/${project.id}/posts/${postId}/restore`, {
                method: 'POST',
                headers: { authorization: `Bearer ${upgradedToken}` },
            })
        )
        expect(restoreRes.status).toBe(200)

        // No Assistant tool exposes purge.
        expect(assistantTools.some(t => t.name.includes('purge'))).toBe(false)
    })

    it('enforces the editors-can-remove-published-posts policy at execution time after parking', async () => {
        const {
            database,
            app,
            store,
            credentials,
            postActionTransaction,
            signUp,
            createProject,
            createApiClient,
            tool,
        } = await createTestHarness()
        const owner = await signUp('Ada', 'ada@postdot.test')
        const editor = await signUp('Ben', 'ben@postdot.test')

        const project = await createProject(owner.cookie, 'Editorial')
        const grantRes = await app.handle(
            new Request(`${baseURL}/api/projects/${project.id}/user-grants`, {
                method: 'POST',
                headers: { cookie: owner.cookie, 'content-type': 'application/json' },
                body: JSON.stringify({ userId: editor.userId, role: 'editor' }),
            })
        )
        expect(grantRes.status).toBe(201)
        const channel = await store.createChannel({
            projectId: project.id,
            subjectId: owner.userId,
            name: 'Newsletter',
        })
        const created = await store.createPost({
            projectId: project.id,
            subjectId: owner.userId,
            title: 'Published post',
            sourceContent: { body: { text: 'Live copy', format: 'plain_text' }, media: [] },
            publications: [
                {
                    channelId: channel!.id,
                    targetContent: { body: 'Live copy', media: [] },
                    deliveryMode: 'manual',
                },
            ],
        })
        const postId = created!.post.id
        const pubId = created!.publications[0]!.id
        const actor = await database.sql
            .statement<{ id: string }, [string]>(
                "select id from actors where project_id = ?1 and kind = 'human' limit 1"
            )
            .get(project.id)
        await database.sql
            .statement(
                "update publications set state = 'published', published_at = ?1, published_by_actor_id = ?2, external_url = ?3 where project_id = ?4 and id = ?5"
            )
            .run(now - 60_000, actor!.id, 'https://example.test/post/1', project.id, pubId)

        const setPolicy = async (editorsCanRemovePublishedPosts: boolean) => {
            const res = await app.handle(
                new Request(`${baseURL}/api/projects/${project.id}/policy`, {
                    method: 'PUT',
                    headers: { cookie: owner.cookie, 'content-type': 'application/json' },
                    body: JSON.stringify({ editorsCanRemovePublishedPosts }),
                })
            )
            expect(res.status).toBe(200)
        }

        // Owner enables the policy so the editor can park delete_post.
        await setPolicy(true)

        const editorToken = await credentials.ensure(editor.userId)
        const editorApi = createApiClient(editorToken)

        const deleteSnapshot = await postActionTransaction(() =>
            captureApprovalSnapshot('delete_post', { project: project.id, post: postId }, editorApi)
        )
        expect(deleteSnapshot.targets[0]?.state).toBe('published')

        // Owner revokes the policy BEFORE the editor approves execution.
        await setPolicy(false)

        await expect(
            postActionTransaction(
                () =>
                    tool('delete_post').run(
                        { project: project.id, post: postId },
                        editorApi,
                        deleteSnapshot
                    ),
                { projectId: project.id, postId }
            )
        ).rejects.toThrow('Only project owners can remove a post with a published channel')

        // Post must still be active (not in trash).
        expect(await store.getPost(project.id, postId, owner.userId)).not.toBeNull()

        // Same execution-time policy check for restore_post:
        await setPolicy(true)
        await store.deletePost({
            projectId: project.id,
            postId,
            subjectId: owner.userId,
            actorRole: 'owner',
        })
        const restoreSnapshot = await postActionTransaction(() =>
            captureApprovalSnapshot(
                'restore_post',
                { project: project.id, post: postId },
                editorApi
            )
        )

        // Owner turns policy OFF before editor approves restore_post.
        await setPolicy(false)

        await expect(
            postActionTransaction(
                () =>
                    tool('restore_post').run(
                        { project: project.id, post: postId },
                        editorApi,
                        restoreSnapshot
                    ),
                { projectId: project.id, postId }
            )
        ).rejects.toThrow('Only project owners can remove a post with a published channel')

        // Post must remain in the trash.
        expect(await store.listPostPublicationSummaries(project.id, postId, owner.userId)).toEqual(
            []
        )
        const trash = await store.listTrashedPosts(project.id, owner.userId)
        expect(trash?.some(item => item.id === postId)).toBe(true)
    })
})
