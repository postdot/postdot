import { afterEach, describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createAssistantPeopleStore,
    createManualStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { assistantKeyCapabilities, assistantTools, type AssistantApi } from './assistant-tools'
import { createAssistantCredentials } from './credentials'

/**
 * The approval workflow through the assistant's own tools against the real API: one member
 * submits, another decides, and the rules that guard a decision (no self-approval, approval
 * rights, editor access) come back as refusals instead of silent success.
 */

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const encryptionKey = new Uint8Array(32).fill(7)
const proposedTime = '2030-01-01 10:00'
const proposedInstant = Date.UTC(2030, 0, 1, 10, 0)

type TestDatabase = Awaited<ReturnType<typeof openTestDatabase>>['database']
const openDatabases: TestDatabase[] = []

afterEach(async () => {
    while (openDatabases.length > 0) {
        await closeTestDatabase(openDatabases.pop()!)
    }
})

async function createHarness() {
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
        allowAdditionalSignups: 'members',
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
            .map(candidate => candidate.split(';')[0])
            .join('; ')
        return { userId: body.user.id, cookie }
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

    /** An unscheduled draft on a manual channel, created by the member who writes it. */
    async function draftPublication(
        projectId: string,
        subjectId: string,
        title: string
    ): Promise<{ postId: string; publicationId: string }> {
        const channel = await store.createChannel({
            projectId,
            subjectId,
            name: 'Newsletter',
        })
        expect(channel).not.toBeNull()
        const created = await store.createPost({
            projectId,
            subjectId,
            title,
            sourceContent: { body: { text: title, format: 'plain_text' }, media: [] },
            publications: [
                {
                    channelId: channel!.id,
                    targetContent: { body: title, media: [] },
                    deliveryMode: 'manual',
                },
            ],
        })
        expect(created).not.toBeNull()
        return { postId: created!.post.id, publicationId: created!.publications[0]!.id }
    }

    const tool = (name: string) => {
        const found = assistantTools.find(item => item.name === name)
        if (!found) throw new Error(`Unknown tool ${name}`)
        return found
    }

    async function clientFor(userId: string): Promise<AssistantApi> {
        const token = await credentials.ensure(userId)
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

    /** The first segment of a `- id | ...` line one of the listing tools returned. */
    const lineId = (line: string | undefined): string | undefined =>
        line?.replace(/^- /, '').split(' | ')[0]

    return {
        database,
        access,
        store,
        signUp,
        createProject,
        draftPublication,
        clientFor,
        tool,
        lineId,
    }
}

describe('assistant approval workflow', () => {
    it('submits a draft, refuses the author and a viewer, and lets an approver decide', async () => {
        const harness = await createHarness()
        const owner = await harness.signUp('Ada', 'ada-owner@postdot.test')
        const author = await harness.signUp('Editor', 'editor-author@postdot.test')
        const viewer = await harness.signUp('Viewer', 'viewer-member@postdot.test')
        const project = await harness.createProject(owner.cookie, 'Editorial')
        expect(
            await harness.access.grantProjectUserAccess({
                projectId: project.id,
                userId: author.userId,
                role: 'editor',
            })
        ).not.toBeNull()
        expect(
            await harness.access.grantProjectUserAccess({
                projectId: project.id,
                userId: viewer.userId,
                role: 'viewer',
            })
        ).not.toBeNull()

        const draft = await harness.draftPublication(project.id, author.userId, 'Launch note')
        const authorApi = await harness.clientFor(author.userId)

        await harness
            .tool('submit_for_approval')
            .run(
                { project: project.id, publication: draft.publicationId, time: proposedTime },
                authorApi
            )
        const waiting = await harness.store.listPendingPublicationApprovalRequests(
            project.id,
            owner.userId,
            { throughAgent: false }
        )
        expect(waiting?.map(entry => entry.request.publicationId)).toEqual([draft.publicationId])

        // The author cannot decide their own request, so the publication stays a draft.
        await expect(
            harness
                .tool('approve_publication_request')
                .run({ project: project.id, publication: draft.publicationId }, authorApi)
        ).rejects.toThrow()
        const afterSelfApproval = await harness.store.listPostPublicationSummaries(
            project.id,
            draft.postId,
            owner.userId
        )
        expect(afterSelfApproval?.[0]?.state).toBe('draft')

        // A viewer has no editor access, so the same request is refused for them too.
        const viewerApi = await harness.clientFor(viewer.userId)
        await expect(
            harness
                .tool('approve_publication_request')
                .run({ project: project.id, publication: draft.publicationId }, viewerApi)
        ).rejects.toThrow()
        expect(
            await harness.store.listPendingPublicationApprovalRequests(project.id, owner.userId, {
                throughAgent: false,
            })
        ).toHaveLength(1)

        // The owner decides it and the publication takes the proposed time.
        const ownerApi = await harness.clientFor(owner.userId)
        const approved = await harness
            .tool('approve_publication_request')
            .run({ project: project.id, publication: draft.publicationId }, ownerApi)
        expect(approved).toContain('scheduled')
        const afterApproval = await harness.store.listPostPublicationSummaries(
            project.id,
            draft.postId,
            owner.userId
        )
        expect(afterApproval?.[0]?.state).toBe('scheduled')
        expect(afterApproval?.[0]?.scheduledAt).toBe(proposedInstant)
    })

    it('rejects a request with the reason the person gave', async () => {
        const harness = await createHarness()
        const owner = await harness.signUp('Ada', 'ada-owner@postdot.test')
        const author = await harness.signUp('Editor', 'editor-author@postdot.test')
        const project = await harness.createProject(owner.cookie, 'Editorial')
        await harness.access.grantProjectUserAccess({
            projectId: project.id,
            userId: author.userId,
            role: 'editor',
        })
        const draft = await harness.draftPublication(project.id, author.userId, 'Draft to reject')
        const authorApi = await harness.clientFor(author.userId)
        await harness
            .tool('submit_for_approval')
            .run(
                { project: project.id, publication: draft.publicationId, time: proposedTime },
                authorApi
            )

        const ownerApi = await harness.clientFor(owner.userId)
        const rejected = await harness.tool('reject_publication_request').run(
            {
                project: project.id,
                publication: draft.publicationId,
                reason: 'The quote needs a source.',
            },
            ownerApi
        )
        expect(rejected).toContain('Rejected')
        expect(
            await harness.store.listPendingPublicationApprovalRequests(project.id, owner.userId, {
                throughAgent: false,
            })
        ).toEqual([])
        const afterRejection = await harness.store.listPostPublicationSummaries(
            project.id,
            draft.postId,
            owner.userId
        )
        expect(afterRejection?.[0]?.state).toBe('draft')
    })

    it('shares a review link, lists it, and turns it off', async () => {
        const harness = await createHarness()
        const owner = await harness.signUp('Ada', 'ada-owner@postdot.test')
        const project = await harness.createProject(owner.cookie, 'Editorial')
        const draft = await harness.draftPublication(project.id, owner.userId, 'Draft to review')
        const ownerApi = await harness.clientFor(owner.userId)

        const created = await harness.tool('create_review_link').run(
            {
                project: project.id,
                publication: draft.publicationId,
                reviewerName: 'Reviewer',
                expiresInDays: 7,
            },
            ownerApi
        )
        expect(created).toContain('/review/')

        const listed = await harness
            .tool('list_review_links')
            .run({ project: project.id, publication: draft.publicationId }, ownerApi)
        expect(listed).toContain('Reviewer')
        const linkId = harness.lineId(listed.split('\n')[1])
        expect(linkId).toBeDefined()

        await harness
            .tool('revoke_review_link')
            .run(
                { project: project.id, publication: draft.publicationId, reviewLink: linkId! },
                ownerApi
            )
        const afterRevoke = await harness
            .tool('list_review_links')
            .run({ project: project.id, publication: draft.publicationId }, ownerApi)
        expect(afterRevoke).toContain('revoked')
    })
})
