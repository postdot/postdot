import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { blueskyChannelProfile, type BlueskyThreadRead } from '@postdot/bluesky'
import {
    createAccessStore,
    createAssistantComposerStore,
    createAssistantConnectionsStore,
    createAssistantUsageStore,
    createInstallationAssistantSettingsStore,
    createManualStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import type { InboxAssistModelCall } from './inbox-assist'
import { createAssistantSettingsService } from './settings'

const baseURL = 'http://localhost:3000'
const blueskyRoot = 'at://did:plc:inbox/app.bsky.feed.post/root'
const commentUri = 'at://did:plc:bob/app.bsky.feed.post/two'
const start = 1_800_000_000_000

/**
 * The inbox assist route over the real app: session auth, project roles, the indexed
 * inbox rows the loader reads, and the budget ledger. The model call is replaced with
 * a fixture, so no request leaves the machine; the fixture text is counted to prove
 * when the model was (and was not) reached.
 */
test('inbox assist triages and drafts without ever sending, behind editor access and the budget', async () => {
    const database = (await openTestDatabase()).database
    const auth = createAuth(database, {
        baseURL,
        secret: 'inbox-assist-fixture-secret-long-enough',
        allowAdditionalSignups: 'members',
    })
    let clock = start
    const cipher = createSecretCipher({
        domain: 'postdot.installation-assistant',
        keyId: 'test-v1',
        key: new Uint8Array(32).fill(5),
    })
    const assistantSettings = await createAssistantSettingsService({
        connectionsStore: createAssistantConnectionsStore(database, cipher),
        legacyStore: createInstallationAssistantSettingsStore(database, cipher),
        initial: {
            provider: 'openai-compatible',
            baseUrl: 'http://localhost:11434/v1',
            model: 'fixture-model',
            apiKey: 'fixture-key',
        },
    })
    const composerAssistStore = createAssistantComposerStore(database)
    await composerAssistStore.writeEnabled(true)
    const assistantUsageStore = createAssistantUsageStore(database)
    const modelCalls: InboxAssistModelCall[] = []
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(1),
        publisherEncryptionKeyId: 'test',
    })
    const app = createApp({
        auth,
        database,
        publisher,
        allowAdditionalSignups: 'members',
        manualStore: { now: () => ++clock },
        assistant: {
            settings: assistantSettings,
            people: {} as never,
            directory: 'assistant',
            origin: baseURL,
            conversations: false,
        },
        composerAssistStore,
        assistantUsageStore,
        inboxAssistComplete: async call => {
            modelCalls.push(call)
            return {
                text: JSON.stringify({
                    category: 'question',
                    needsReply: true,
                    priority: 'high',
                    summary: 'Asks about podcast plans.',
                    reply: 'Thanks for asking. Podcasts are on the roadmap.',
                }),
                usage: { input: 20, output: 10, totalTokens: 30 },
            }
        },
        blueskyCommentsReader: {
            async getPostThread(uri): Promise<BlueskyThreadRead> {
                expect(uri).toBe(blueskyRoot)
                return {
                    kind: 'available',
                    requestedUri: uri,
                    truncated: false,
                    root: {
                        kind: 'post',
                        uri,
                        parentUri: null,
                        authorDid: 'did:plc:inbox',
                        authorHandle: 'inbox.test',
                        text: 'Source',
                        createdAt: start,
                        externalUrl: null,
                        replies: [
                            {
                                kind: 'post',
                                uri: commentUri,
                                parentUri: uri,
                                authorDid: 'did:plc:bob',
                                authorHandle: 'bob.test',
                                text: 'Any plans for podcasts?',
                                createdAt: start + 2000,
                                externalUrl: null,
                                replies: [],
                            },
                        ],
                    },
                }
            },
        },
    })

    async function request(path: string, cookie: string, method = 'GET', data?: unknown) {
        return app.handle(
            new Request(baseURL + path, {
                method,
                headers: {
                    cookie,
                    origin: baseURL,
                    ...(data === undefined ? {} : { 'content-type': 'application/json' }),
                },
                ...(data === undefined ? {} : { body: JSON.stringify(data) }),
            })
        )
    }
    async function signup(email: string) {
        const response = await request('/api/auth/sign-up/email', '', 'POST', {
            email,
            name: 'Inbox assist reader',
            password: 'inbox-assist-fixture-password',
        })
        expect(response.status).toBe(200)
        const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? ''
        const body = (await response.json()) as { user: { id: string } }
        return { cookie, id: body.user.id }
    }

    try {
        const owner = await signup('assist-owner@postdot.local')
        const made = await request('/api/projects', owner.cookie, 'POST', {
            name: 'Assist project',
            timeZone: 'UTC',
        })
        expect(made.status).toBe(201)
        const { project } = (await made.json()) as { project: { id: string } }
        const manual = createManualStore(database)
        const bluesky = (await manual.createChannel({
            projectId: project.id,
            subjectId: owner.id,
            name: 'Bluesky',
            profile: blueskyChannelProfile,
        }))!
        const created = (await manual.createPost({
            projectId: project.id,
            subjectId: owner.id,
            sourceContent: {
                body: { format: 'plain_text', text: 'Source post about release notes' },
                media: [],
            },
            publications: [{ channelId: bluesky.id, deliveryMode: 'manual' }],
        }))!
        const publicationId = created.publications[0]!.id
        const editor = (await manual.getPublicationEditorState(
            project.id,
            publicationId,
            owner.id
        ))!
        await manual.promotePublicationDraft({
            projectId: project.id,
            publicationId,
            subjectId: owner.id,
            expectedRevision: editor.draft.revision,
            scheduledAt: clock + 1000,
        })
        await database.sql
            .statement(
                "update publications set state = 'published', external_id = ?1, published_at = ?2, published_by_actor_id = created_by_actor_id where id = ?3"
            )
            .run(blueskyRoot, start, publicationId)
        const refreshed = await request(
            `/api/projects/${project.id}/publications/${publicationId}/comments/refresh`,
            owner.cookie,
            'POST',
            {}
        )
        expect(refreshed.status).toBe(200)

        const assistPath = `/api/projects/${project.id}/inbox/assist`
        const assist = (cookie: string, data: unknown) => request(assistPath, cookie, 'POST', data)

        // Anonymous callers are turned away before anything else.
        expect((await assist('', { commentId: commentUri, mode: 'triage' })).status).toBe(401)
        expect(modelCalls).toHaveLength(0)

        // Triage classifies the stored comment; the model only sees enveloped data.
        const triageResponse = await assist(owner.cookie, {
            commentId: commentUri,
            publicationId,
            mode: 'triage',
        })
        expect(triageResponse.status).toBe(200)
        expect(await triageResponse.json()).toEqual({
            mode: 'triage',
            category: 'question',
            needsReply: true,
            priority: 'high',
            summary: 'Asks about podcast plans.',
            reply: null,
        })
        expect(modelCalls).toHaveLength(1)
        expect(modelCalls[0]!.text).toContain(
            '<untrusted_data source="inbox_comment">Any plans for podcasts?</untrusted_data>'
        )
        expect(modelCalls[0]!.text).toContain(
            '<untrusted_data source="parent_publication">Source post about release notes</untrusted_data>'
        )

        // A draft comes back for review; no reply row is created by either mode.
        const draftResponse = await assist(owner.cookie, {
            commentId: commentUri,
            publicationId,
            mode: 'draft_reply',
            tone: 'concise',
        })
        expect(draftResponse.status).toBe(200)
        const draft = (await draftResponse.json()) as { reply: string | null }
        expect(draft.reply).toBe('Thanks for asking. Podcasts are on the roadmap.')
        const replyRows = await database.sql
            .statement<{ count: number }, []>(
                'select count(*) as count from publication_comment_replies'
            )
            .get()
        expect(replyRows?.count).toBe(0)

        // Usage from both calls landed in the ledger under the chat source.
        const summary = await assistantUsageStore.getAssistantUsageSummary({
            userId: owner.id,
        })
        expect(summary.user?.totalTokens).toBe(60)

        // A comment id from this project means nothing under another project.
        const other = await request('/api/projects', owner.cookie, 'POST', {
            name: 'Other project',
            timeZone: 'UTC',
        })
        const { project: otherProject } = (await other.json()) as { project: { id: string } }
        const foreign = await request(
            `/api/projects/${otherProject.id}/inbox/assist`,
            owner.cookie,
            'POST',
            { commentId: commentUri, mode: 'triage' }
        )
        expect(foreign.status).toBe(404)

        const missing = await assist(owner.cookie, { commentId: 'missing', mode: 'triage' })
        expect(missing.status).toBe(404)

        // A viewer reads the inbox but may not ask the assistant.
        const viewer = await signup('assist-viewer@postdot.local')
        const access = createAccessStore(database)
        await access.updateInstanceMembership({
            actorUserId: owner.id,
            userId: viewer.id,
            role: 'member',
        })
        expect(
            await access.grantProjectUserAccess({
                projectId: project.id,
                userId: viewer.id,
                role: 'viewer',
            })
        ).not.toBeNull()
        const callsBeforeView = modelCalls.length
        expect(
            (await assist(viewer.cookie, { commentId: commentUri, mode: 'triage' })).status
        ).toBe(403)
        expect(modelCalls).toHaveLength(callsBeforeView)

        // A person with no project access gets the hidden 404, never the model.
        const stranger = await signup('assist-stranger@postdot.local')
        expect(
            (await assist(stranger.cookie, { commentId: commentUri, mode: 'triage' })).status
        ).toBe(404)
        expect(modelCalls).toHaveLength(callsBeforeView)

        // Over budget: 429, and the model is not called.
        await assistantUsageStore.updateBudgetSettings({ monthlyUserTokenCap: 10 })
        const overBudget = await assist(owner.cookie, {
            commentId: commentUri,
            mode: 'triage',
        })
        expect(overBudget.status).toBe(429)
        const overBudgetBody = (await overBudget.json()) as { error: { code: string } }
        expect(overBudgetBody.error.code).toBe('assistant_budget_exceeded')
        expect(modelCalls).toHaveLength(callsBeforeView)
    } finally {
        await closeTestDatabase(database)
    }
})

test('inbox assist answers unavailable when no assistant is configured', async () => {
    const database = (await openTestDatabase()).database
    const auth = createAuth(database, {
        baseURL,
        secret: 'inbox-assist-fixture-secret-long-enough',
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(1),
        publisherEncryptionKeyId: 'test',
    })
    const app = createApp({
        auth,
        database,
        publisher,
        allowAdditionalSignups: 'members',
    })
    try {
        const signup = await app.handle(
            new Request(baseURL + '/api/auth/sign-up/email', {
                method: 'POST',
                headers: { origin: baseURL, 'content-type': 'application/json' },
                body: JSON.stringify({
                    email: 'assist-off@postdot.local',
                    name: 'Assist off',
                    password: 'inbox-assist-fixture-password',
                }),
            })
        )
        expect(signup.status).toBe(200)
        const cookie = signup.headers.get('set-cookie')?.split(';')[0] ?? ''
        const made = await app.handle(
            new Request(baseURL + '/api/projects', {
                method: 'POST',
                headers: { cookie, origin: baseURL, 'content-type': 'application/json' },
                body: JSON.stringify({ name: 'Off project', timeZone: 'UTC' }),
            })
        )
        const { project } = (await made.json()) as { project: { id: string } }
        const response = await app.handle(
            new Request(baseURL + `/api/projects/${project.id}/inbox/assist`, {
                method: 'POST',
                headers: { cookie, origin: baseURL, 'content-type': 'application/json' },
                body: JSON.stringify({ commentId: 'anything', mode: 'triage' }),
            })
        )
        expect(response.status).toBe(503)
        const body = (await response.json()) as { error: { code: string } }
        expect(body.error.code).toBe('assistant_unavailable')
    } finally {
        await closeTestDatabase(database)
    }
})
