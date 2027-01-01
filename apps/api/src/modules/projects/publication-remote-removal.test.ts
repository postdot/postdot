import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { blueskyGalleryChannelProfile } from '@postdot/bluesky'
import { createCustomHttpTransport } from '@postdot/custom-http'
import {
    createAccessStore,
    createManualStore,
    createPublicationPlatformReviewStore,
    createPublicationRemoteEditStore,
    createPublicationRemotePinStore,
    createPublicationRemoteRemovalStore,
    createPublicationThreadStore,
    createWorkflowStore,
    type DatabaseHandle,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { mastodonChannelProfile, mastodonThreadChannelProfile } from '@postdot/mastodon'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { createPublicationRemoteEditService } from './publication-remote-edit-service'
import { createPublicationRemotePinService } from './publication-remote-pin-service'
import { createPublicationRemoteRemovalService } from './publication-remote-removal-service'

type Mode = 'success' | 'gone' | 'unauthorized' | 'hang' | 'limit_middle_message'

/** A published Mastodon channel version with a mocked Mastodon server; no network. */
async function fixture({
    bluesky = false,
    thread = false,
    customRetraction,
    editFetch,
    pinFetch,
    pinScope = false,
    likeScope = false,
    engagementFetch,
    pinDelayMs,
    pinTimeoutMs,
    editTimeoutMs,
}: {
    bluesky?: boolean
    thread?: boolean
    customRetraction?: boolean
    pinFetch?: (url: string, init?: RequestInit) => Promise<Response>
    pinScope?: boolean
    likeScope?: boolean
    engagementFetch?: (url: string, init?: RequestInit) => Promise<Response>
    pinDelayMs?: number
    pinTimeoutMs?: number
    /** Only the timeout scenario shortens the edit deadline; others keep the production one. */
    editTimeoutMs?: number
    editFetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
} = {}) {
    const custom = customRetraction !== undefined
    const providerId = custom ? 'custom_http' : bluesky ? 'bluesky' : 'mastodon'
    const endpointUrl = custom ? 'https://receiver.example/' : 'https://social.example'
    const retractions: string[] = []
    const database = (await openTestDatabase()).database
    const baseURL = 'http://localhost:3000'
    const auth = createAuth(database, {
        baseURL,
        secret: 'removal-fixture-secret-which-is-long-enough',
        allowAdditionalSignups: 'members',
    })
    const deletes: string[] = []
    let mode: Mode = 'success'
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(1),
        publisherEncryptionKeyId: 'test',
        mastodon: {
            fetcher: async (url, init) => {
                const path = new URL(String(url)).pathname
                if (engagementFetch && path.startsWith('/api/v1/statuses/'))
                    return engagementFetch(String(url), init)
                if (init?.method === 'PUT' && editFetch) return editFetch(url, init)
                if (init?.method === 'GET' && path === '/api/v1/statuses/100')
                    return Response.json({
                        id: '100',
                        sensitive: false,
                        spoiler_text: '',
                        media_attachments: [{ id: 'media-1' }],
                        poll: null,
                    })
                if (init?.method === 'DELETE' && path.startsWith('/api/v1/statuses/')) {
                    expect(new Headers(init.headers).get('authorization')).toBe(
                        'Bearer synthetic-removal-token'
                    )
                    deletes.push(path.slice('/api/v1/statuses/'.length))
                    if (mode === 'limit_middle_message' && path.endsWith('/101'))
                        return Response.json({ error: 'Rate limited' }, { status: 429 })
                    if (mode === 'gone')
                        return Response.json({ error: 'Record not found' }, { status: 404 })
                    if (mode === 'unauthorized')
                        return Response.json(
                            { error: 'The access token is invalid' },
                            { status: 401 }
                        )
                    // The platform received the request and never answered in time. Rejecting
                    // here, rather than waiting for a short real timer, keeps the outcome
                    // independent of how long the claim and credential reads took.
                    if (mode === 'hang') throw new DOMException('Timeout', 'TimeoutError')
                    return Response.json({ id: '100', text: 'Source' })
                }
                return Response.json({ id: '10' })
            },
        },
    })
    const service = createPublicationRemoteRemovalService({
        database,
        publisher,
        customHttpTransport: createCustomHttpTransport({
            resolveHostname: async () => [{ address: '8.8.8.8', family: 4 }],
            requester: {
                async request(input) {
                    retractions.push(input.headers['x-postdot-delivery-id']!)
                    expect(input.url.href).toBe(endpointUrl)
                    return { status: 204, headers: {}, body: '', bodyTruncated: false }
                },
            },
        }),
    })
    const app = createApp({
        auth,
        database,
        publisher,
        publicationRemoteRemoval: service,
        publicationRemotePin: createPublicationRemotePinService({
            database,
            publisher:
                pinDelayMs === undefined
                    ? publisher
                    : {
                          ...publisher,
                          publisherStore: {
                              ...publisher.publisherStore,
                              async getPublisherConnection(...args) {
                                  await Bun.sleep(pinDelayMs)
                                  return publisher.publisherStore.getPublisherConnection(...args)
                              },
                          },
                      },
            fetcher: pinFetch,
            timeoutMs: pinTimeoutMs,
        }),
        publicationRemoteEdit: createPublicationRemoteEditService({
            database,
            publisher,
            timeoutMs: editTimeoutMs,
        }),
        allowAdditionalSignups: 'members',
    })
    async function request(path: string, cookie: string, body?: unknown) {
        return app.handle(
            new Request(baseURL + path, {
                method: body === undefined ? 'GET' : 'POST',
                headers: {
                    // A value of the form `Bearer <token>` authenticates with an API key.
                    ...(cookie.startsWith('Bearer ') ? { authorization: cookie } : { cookie }),
                    origin: baseURL,
                    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
    }
    async function signup(email: string) {
        const response = await request('/api/auth/sign-up/email', '', {
            email,
            name: email.split('@')[0],
            password: 'removal-fixture-password',
        })
        expect(response.status).toBe(200)
        return {
            id: ((await response.json()) as { user: { id: string } }).user.id,
            cookie: response.headers.get('set-cookie')!.split(';')[0]!,
        }
    }
    const owner = await signup('removal-owner@postdot.local')
    const made = await request('/api/projects', owner.cookie, {
        name: 'Removal project',
        timeZone: 'UTC',
    })
    const { project } = (await made.json()) as { project: { id: string } }
    const manual = createManualStore(database)
    const channel = (await manual.createChannel({
        projectId: project.id,
        subjectId: owner.id,
        name: 'Mastodon',
        profile: custom
            ? {
                  ...mastodonChannelProfile,
                  origin: 'custom',
                  contentSchema: {
                      $schema: 'https://json-schema.org/draft/2020-12/schema',
                      type: 'object',
                      properties: { text: { type: 'string', maxLength: 500 } },
                      required: ['text'],
                      additionalProperties: false,
                  },
                  capabilities: {
                      ...mastodonChannelProfile.capabilities,
                      mediaFields: [],
                      relations: [],
                  },
                  fieldBindings: [{ id: 'text', semantic: 'primary_text', path: '/text' }],
                  execution: {
                      kind: 'declarative_http',
                      contractId: 'custom-webhook',
                      revision: '1',
                      mode: 'postdot_webhook',
                      ...(customRetraction ? { retraction: true } : {}),
                  },
              }
            : bluesky
              ? blueskyGalleryChannelProfile
              : thread
                ? mastodonThreadChannelProfile
                : mastodonChannelProfile,
    }))!
    const actorId = (await publisher.publisherStore.getProjectActorId(project.id, owner.id))!
    const credential = await publisher.credentialStore.createPublisherCredential({
        projectId: project.id,
        connectedByActorId: actorId,
        providerId,
        scopes: [
            'read:accounts',
            'write:statuses',
            ...(pinScope ? ['write:accounts'] : []),
            ...(likeScope ? ['write:favourites'] : []),
        ],
        externalAccountId: bluesky ? 'did:plc:owner' : '10',
        externalAccountName: 'owner.test',
        accessToken: custom
            ? 'synthetic-connection-secret-for-retractions'
            : 'synthetic-removal-token',
        providerSession: JSON.stringify({
            version: 1,
            instanceUrl: 'https://social.example',
            clientId: 'test-client',
            clientSecret: 'test-secret',
        }),
        expiresAt: null,
    })
    if (credential.kind !== 'created') throw new Error('Fixture credential was not created')
    expect(
        (
            await publisher.publisherStore.createPublisherConnection({
                projectId: project.id,
                channelId: channel.id,
                subjectId: owner.id,
                kind: providerId,
                ...(bluesky ? {} : { endpointUrl }),
                ...(custom ? { authentication: { kind: 'none' } } : {}),
                credentialId: credential.credential.id,
            })
        ).kind
    ).toBe('created')
    const created = (await manual.createPost({
        projectId: project.id,
        subjectId: owner.id,
        sourceContent: { body: { format: 'plain_text', text: 'Source' }, media: [] },
        publications: [
            thread
                ? {
                      channelId: channel.id,
                      deliveryMode: 'automatic',
                      scheduledAt: Date.now() + 1000,
                      targetContent: {
                          text: 'Source',
                          media: [],
                          thread: [{ text: 'Second' }, { text: 'Third' }],
                      },
                  }
                : { channelId: channel.id, deliveryMode: 'manual' },
        ],
    }))!
    const publicationId = created.publications[0]!.id
    if (thread) {
        const workflow = createWorkflowStore(database)
        const now = Date.now() + 1000
        const job = (await workflow.claimNextDueJob({
            actorId: (await workflow.ensureSystemActor(project.id, now))!,
            claimToken: 'thread-publish',
            now,
            leaseExpiresAt: now + 60_000,
        }))!
        expect(await workflow.startExternalEffect(job.id, 'thread-publish', now)).toBe(true)
        const execution = (await database.sql
            .statement<{ id: string }, [string]>(
                'select id from publication_execution_revisions where job_id = ?'
            )
            .get(job.id))!
        const messages = createPublicationThreadStore(database)
        for (const [position, externalId] of ['100', '101', '102'].entries()) {
            const identity = { projectId: project.id, executionRevisionId: execution.id, position }
            await messages.reserve(identity)
            expect(await messages.start(identity)).toBe(true)
            expect(
                await messages.settle({
                    ...identity,
                    state: 'confirmed',
                    receipt: { externalId },
                })
            ).toBe(true)
        }
    } else {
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
            scheduledAt: Date.now() + 1000,
        })
    }
    await database.sql
        .statement(
            "update publications set state = 'published', delivery_mode = 'automatic', external_id = '100', external_url = 'https://social.example/@owner/100', published_at = ?1, published_by_actor_id = created_by_actor_id where id = ?2"
        )
        .run(Date.now(), publicationId)
    if (custom) {
        await database.sql
            .statement(
                'update publications set external_id = null, external_url = null where id = ?'
            )
            .run(publicationId)
    }
    const path = `/api/projects/${project.id}/publications/${publicationId}/remove-remote`
    async function remove(path: string, cookie: string) {
        return app.handle(
            new Request(baseURL + path, { method: 'DELETE', headers: { cookie, origin: baseURL } })
        )
    }
    return {
        database,
        request,
        remove,
        signup,
        owner,
        project,
        publicationId,
        path,
        deletes,
        retractions,
        setMode(value: Mode) {
            mode = value
        },
    }
}

async function auditActions(database: DatabaseHandle, publicationId: string) {
    return (
        await database.sql
            .statement<{ action: string; actorId: string | null }, [string]>(
                "select action, actor_id as actorId from audit_events where entity_id = ?1 and action in ('publication.removed', 'publication.removal_failed', 'publication.removal_ambiguous') order by sequence"
            )
            .all(publicationId)
    ).map(row => row.action)
}

test('removes a published post once, records who removed it and stays idempotent', async () => {
    const f = await fixture()
    try {
        const response = await f.request(f.path, f.owner.cookie, { expectedExternalId: '100' })
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
            alreadyGone: false,
            remoteRemoval: {
                state: 'removed',
                removedBy: { displayName: 'removal-owner' },
                requiresReconnect: false,
            },
        })
        expect(f.deletes).toEqual(['100'])
        expect(await auditActions(f.database, f.publicationId)).toEqual(['publication.removed'])

        // A retry never contacts the platform again and reports the recorded removal.
        const again = await f.request(f.path, f.owner.cookie, {})
        expect(again.status).toBe(200)
        expect(await again.json()).toMatchObject({
            alreadyGone: true,
            remoteRemoval: { state: 'removed' },
        })
        expect(f.deletes).toEqual(['100'])

        const publication = (await (
            await f.request(
                `/api/projects/${f.project.id}/publications/${f.publicationId}/editor`,
                f.owner.cookie
            )
        ).json()) as { editor?: { publication?: { remoteRemoval?: { state: string } } } }
        expect(publication.editor?.publication?.remoteRemoval?.state).toBe('removed')
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('treats a post already gone on the platform (404) as removed', async () => {
    const f = await fixture()
    try {
        f.setMode('gone')
        const response = await f.request(f.path, f.owner.cookie, {})
        expect(await response.json()).toMatchObject({
            alreadyGone: true,
            remoteRemoval: { state: 'removed' },
        })
        expect(await auditActions(f.database, f.publicationId)).toEqual(['publication.removed'])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('retries a partially deleted thread without repeating a confirmed deletion', async () => {
    const f = await fixture({ thread: true })
    try {
        f.setMode('limit_middle_message')
        const partial = await f.request(f.path, f.owner.cookie, { expectedExternalId: '100' })
        expect(partial.status).toBe(200)
        expect(await partial.json()).toMatchObject({
            remoteRemoval: { state: 'failed', errorCode: 'rate_limited' },
        })
        expect(f.deletes).toEqual(['102', '101'])

        f.setMode('success')
        const retry = await f.request(f.path, f.owner.cookie, { expectedExternalId: '100' })
        expect(retry.status).toBe(200)
        expect(await retry.json()).toMatchObject({ remoteRemoval: { state: 'removed' } })
        expect(f.deletes).toEqual(['102', '101', '101', '100'])

        const repeated = await f.request(f.path, f.owner.cookie, { expectedExternalId: '100' })
        expect(await repeated.json()).toMatchObject({ remoteRemoval: { state: 'removed' } })
        expect(f.deletes).toEqual(['102', '101', '101', '100'])
        expect(await auditActions(f.database, f.publicationId)).toEqual([
            'publication.removal_failed',
            'publication.removed',
        ])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('records an authentication failure as failed and asks to reconnect', async () => {
    const f = await fixture()
    try {
        f.setMode('unauthorized')
        const response = await f.request(f.path, f.owner.cookie, {})
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
            alreadyGone: false,
            remoteRemoval: {
                state: 'failed',
                errorCode: 'authentication_required',
                requiresReconnect: true,
            },
        })
        expect(await auditActions(f.database, f.publicationId)).toEqual([
            'publication.removal_failed',
        ])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('records a timeout and requires review before another removal', async () => {
    const f = await fixture()
    try {
        f.setMode('hang')
        const response = await f.request(f.path, f.owner.cookie, {})
        expect(await response.json()).toMatchObject({
            remoteRemoval: { state: 'ambiguous', requiresReconnect: false },
        })
        expect((await f.request(f.path, f.owner.cookie, {})).status).toBe(409)
        expect(f.deletes).toEqual(['100'])
        const path = f.path.replace('remove-remote', 'platform-review')
        const {
            actions: [action],
        } = (await (await f.request(path, f.owner.cookie)).json()) as {
            actions: { id: string; action: string }[]
        }
        expect(action).toMatchObject({ action: 'remove' })
        const input = { action: 'remove', attemptId: action!.id, observed: 'not_done' }
        const reviewed = await f.request(path, f.owner.cookie, input)
        expect(await reviewed.json()).toEqual({ resolved: true })
        expect((await f.request(path, f.owner.cookie, input)).status).toBe(409)
        const audit = await f.database.sql
            .statement<{ actorId: string; metadata: string }, [string]>(`
            select actor_id as "actorId", metadata_json as metadata from audit_events
            where entity_id = ?1 and action = 'publication.platform_action_reviewed'
        `)
            .get(f.publicationId)
        expect(audit?.actorId).toBeTruthy()
        expect(JSON.parse(audit!.metadata)).toMatchObject(input)
        f.setMode('gone')
        const retried = await f.request(f.path, f.owner.cookie, { expectedExternalId: '100' })
        expect(await retried.json()).toMatchObject({ remoteRemoval: { state: 'removed' } })
        expect(f.deletes).toEqual(['100', '100'])
        expect(await auditActions(f.database, f.publicationId)).toEqual([
            'publication.removal_ambiguous',
            'publication.removed',
        ])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('refuses a stale identifier, editors without the policy and viewers, without contacting the platform', async () => {
    const f = await fixture()
    try {
        const stale = await f.request(f.path, f.owner.cookie, { expectedExternalId: '999' })
        expect(stale.status).toBe(409)

        // Postdot only removes what it sent itself; a version published by hand is refused.
        await f.database.sql
            .statement("update publications set delivery_mode = 'manual' where id = ?1")
            .run(f.publicationId)
        const byHand = await f.request(f.path, f.owner.cookie, {})
        expect(byHand.status).toBe(409)
        expect(await byHand.json()).toMatchObject({ error: { code: 'remote_removal_unsupported' } })
        await f.database.sql
            .statement("update publications set delivery_mode = 'automatic' where id = ?1")
            .run(f.publicationId)

        const access = createAccessStore(f.database)
        const editor = await f.signup('removal-editor@postdot.local')
        const viewer = await f.signup('removal-viewer@postdot.local')
        for (const [person, role] of [
            [editor, 'editor'],
            [viewer, 'viewer'],
        ] as const) {
            await access.updateInstanceMembership({
                actorUserId: f.owner.id,
                userId: person.id,
                role: 'member',
            })
            await access.grantProjectUserAccess({
                projectId: f.project.id,
                userId: person.id,
                role,
            })
        }
        expect((await f.request(f.path, editor.cookie, {})).status).toBe(403)
        expect((await f.request(f.path, viewer.cookie, {})).status).toBe(403)
        expect((await f.request(f.path, '', {})).status).toBe(401)
        expect(f.deletes).toEqual([])

        // Editors may remove published posts when the project policy allows it.
        await f.database.sql
            .statement('update projects set editors_remove_published_posts = 1 where id = ?1')
            .run(f.project.id)
        const allowed = await f.request(f.path, editor.cookie, {})
        expect(await allowed.json()).toMatchObject({
            remoteRemoval: { state: 'removed', removedBy: { displayName: 'removal-editor' } },
        })
        expect(f.deletes).toEqual(['100'])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('recovers an expired claim as ambiguous once the platform was contacted', async () => {
    const f = await fixture()
    try {
        await f.database.sql
            .statement(
                "update publications set remote_removal_state = 'running', remote_removal_claim_token = 'stale', remote_removal_lease_expires_at = 1, remote_removal_effect_started_at = 1, remote_removal_requested_by_actor_id = published_by_actor_id where id = ?1"
            )
            .run(f.publicationId)
        const service = createPublicationRemoteRemovalService({
            database: f.database,
            publisher: createPublisherRuntime(f.database, {
                apiOrigin: 'http://localhost:3000',
                webOrigin: 'http://localhost:5173',
                publisherEncryptionKey: new Uint8Array(32).fill(1),
                publisherEncryptionKeyId: 'test',
            }),
        })
        expect(await service.recoverExpiredClaims()).toEqual([f.publicationId])
        expect(await auditActions(f.database, f.publicationId)).toEqual([
            'publication.removal_ambiguous',
        ])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('refuses when the channel now points at another account, without contacting the platform', async () => {
    const f = await fixture()
    try {
        // Reconnecting the channel to another account moves its destination revision on.
        await f.database.sql
            .statement(
                "update publisher_credentials set external_account_id = '99' where provider_id = 'mastodon'"
            )
            .run()
        await f.database.sql
            .statement('update channels set destination_revision = destination_revision + 1')
            .run()
        const response = await f.request(f.path, f.owner.cookie, { expectedExternalId: '100' })
        expect(response.status).toBe(409)
        expect(await response.json()).toMatchObject({ error: { code: 'destination_changed' } })
        const edit = await f.request(
            f.path.replace('remove-remote', 'edit-remote'),
            f.owner.cookie,
            {
                requestId: 'wrong-account',
                expectedExternalId: '100',
                expectedRevision: null,
                content: { text: 'Revision' },
            }
        )
        expect(edit.status).toBe(409)
        expect(await edit.json()).toMatchObject({ error: { code: 'destination_changed' } })
        const pin = await f.request(
            f.path.replace('remove-remote', 'pin-remote'),
            f.owner.cookie,
            pinInput
        )
        expect(pin.status).toBe(409)
        expect(await pin.json()).toMatchObject({ error: { code: 'destination_changed' } })
        expect(await editEvents(f.database, f.publicationId)).toEqual([])
        expect(f.deletes).toEqual([])
        expect(await auditActions(f.database, f.publicationId)).toEqual([])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('concurrent requests contact the platform once', async () => {
    const f = await fixture()
    try {
        const responses = await Promise.all([
            f.request(f.path, f.owner.cookie, {}),
            f.request(f.path, f.owner.cookie, {}),
        ])
        for (const response of responses) expect([200, 409]).toContain(response.status)
        expect(f.deletes).toEqual(['100'])
        expect(await auditActions(f.database, f.publicationId)).toEqual(['publication.removed'])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('a running removal keeps the post out of the trash until its lease expires', async () => {
    const f = await fixture()
    try {
        const postId = (await f.database.sql
            .statement<{ postId: string }, [string]>(
                'select post_id as postId from publications where id = ?1'
            )
            .get(f.publicationId))!.postId
        const claim = (leaseExpiresAt: number) =>
            f.database.sql
                .statement(
                    "update publications set remote_removal_state = 'running', remote_removal_claim_token = 'claim', remote_removal_lease_expires_at = ?1 where id = ?2"
                )
                .run(leaseExpiresAt, f.publicationId)
        const postPath = `/api/projects/${f.project.id}/posts/${postId}`

        await claim(Date.now() + 60_000)
        const refused = await f.remove(postPath, f.owner.cookie)
        expect(refused.status).toBe(409)
        expect(await refused.json()).toMatchObject({ error: { code: 'post_sending' } })

        // A server that stopped mid-removal leaves an expired claim that no longer holds the post.
        await claim(1)
        expect((await f.remove(postPath, f.owner.cookie)).status).toBe(200)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('retracts a configured webhook by publication ID when it returned no platform ID', async () => {
    const f = await fixture({ customRetraction: true })
    try {
        const result = await f.request(f.path, f.owner.cookie, {})
        expect(await result.json()).toMatchObject({ remoteRemoval: { state: 'removed' } })
        expect(result.status).toBe(200)
        expect((await f.request(f.path, f.owner.cookie, {})).status).toBe(200)
        expect(f.retractions).toEqual([`${f.publicationId}:retraction`])
        expect(await auditActions(f.database, f.publicationId)).toEqual(['publication.removed'])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('refuses a custom webhook that did not opt in to retraction', async () => {
    const f = await fixture({ customRetraction: false })
    try {
        const response = await f.request(f.path, f.owner.cookie, {})
        expect(response.status).toBe(409)
        expect(f.retractions).toEqual([])
        expect(await auditActions(f.database, f.publicationId)).toEqual([])
    } finally {
        await closeTestDatabase(f.database)
    }
})

for (const reason of ['repeat', 'late'])
    test(`Bluesky refuses a ${reason} edit on direct POST and replays earlier outcomes`, async () => {
        const f = await fixture({ bluesky: true })
        try {
            const path = f.path.replace('remove-remote', 'edit-remote')
            expect(await (await f.request(path, f.owner.cookie)).json()).toMatchObject({
                notice: 'one_edit',
                fields: ['text'],
                revision: null,
            })
            const input = {
                requestId: 'old-grant',
                expectedExternalId: '100',
                expectedRevision: null,
                content: { text: 'Revised' },
            }
            const attempt = (requestId: string) =>
                f.request(path, f.owner.cookie, { ...input, requestId })
            expect(await (await attempt(input.requestId)).json()).toMatchObject({
                state: 'failed',
                code: 'forbidden',
            })
            if (reason === 'repeat') {
                const store = createPublicationRemoteEditStore(f.database)
                const now = Date.now()
                const claim = await store.claim({
                    ...input,
                    requestId: 'updated',
                    subjectId: f.owner.id,
                    publicationId: f.publicationId,
                    projectId: f.project.id,
                    now,
                    leaseExpiresAt: now + 60000,
                })
                if (claim.kind !== 'claimed') throw new Error(claim.kind)
                await store.start(claim.edit, now)
                await store.finalize(claim.edit, now, { state: 'updated' })
                expect((await f.request(path, f.owner.cookie)).status).toBe(409)
                expect(await (await attempt('updated')).json()).toMatchObject({ state: 'updated' })
                expect(
                    await (
                        await f.request(path, f.owner.cookie, {
                            ...input,
                            requestId: 'second',
                            expectedRevision: 'updated',
                        })
                    ).json()
                ).toMatchObject({ state: 'failed', code: 'edit_window_closed' })
            } else {
                await f.database.sql
                    .statement('update publications set published_at = ? where id = ?')
                    .run(Date.now() - 300000, f.publicationId)
                expect((await f.request(path, f.owner.cookie)).status).toBe(409)
                expect(await (await attempt(input.requestId)).json()).toMatchObject({
                    state: 'failed',
                    code: 'forbidden',
                })
                expect(await (await attempt('late')).json()).toMatchObject({
                    state: 'failed',
                    code: 'edit_window_closed',
                })
            }
        } finally {
            await closeTestDatabase(f.database)
        }
    })

test('edits a published channel once per request and preserves the original target', async () => {
    const sends: unknown[] = []
    const f = await fixture({
        editFetch: async (url, init) => {
            expect(new URL(String(url)).pathname).toBe('/api/v1/statuses/100')
            expect(new Headers(init?.headers).get('authorization')).toBe(
                'Bearer synthetic-removal-token'
            )
            sends.push(JSON.parse(String(init?.body)))
            return Response.json({ id: '100' })
        },
    })
    try {
        const path = f.path.replace('remove-remote', 'edit-remote')
        const before = await f.request(path, f.owner.cookie)
        expect(before.status).toBe(200)
        expect(await before.json()).toMatchObject({
            content: { text: 'Source' },
            revision: null,
            externalId: '100',
        })
        const input = {
            requestId: 'edit-1',
            expectedExternalId: '100',
            expectedRevision: null,
            content: { text: 'Revised' },
        }
        expect(
            (await f.request(path, f.owner.cookie, { ...input, expectedExternalId: '999' })).status
        ).toBe(409)
        for (let attempt = 0; attempt < 2; attempt++) {
            const response = await f.request(path, f.owner.cookie, input)
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ state: 'updated' })
        }
        expect(sends).toEqual([
            { status: 'Revised', media_ids: ['media-1'], sensitive: false, spoiler_text: '' },
        ])
        expect(
            (await f.request(path, f.owner.cookie, { ...input, requestId: 'stale-revision' }))
                .status
        ).toBe(409)
        expect(
            (
                await f.request(path, f.owner.cookie, {
                    ...input,
                    content: { text: 'Changed request' },
                })
            ).status
        ).toBe(409)
        expect(await (await f.request(path, f.owner.cookie)).json()).toMatchObject({
            content: { text: 'Revised' },
            revision: 'edit-1',
        })
        const editor = await createManualStore(f.database).getPublicationEditorState(
            f.project.id,
            f.publicationId,
            f.owner.id
        )
        expect(editor?.publication.state).toBe('published')
        expect(editor?.selectedTarget?.content).toMatchObject({ text: 'Source' })
        expect(editor?.remoteEditContent).toEqual({ text: 'Revised' })
        expect(await editEvents(f.database, f.publicationId)).toEqual(['publication.edit_updated'])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('journals definitive refusals and keeps a late success uncertain after timeout', async () => {
    let calls = 0
    const f = await fixture({
        editTimeoutMs: 150,
        editFetch: async (_url, init) => {
            calls++
            if (calls === 1) return Response.json({}, { status: 422 })
            await new Promise<void>(resolve => {
                if (init?.signal?.aborted) resolve()
                init?.signal?.addEventListener('abort', () => resolve())
            })
            return Response.json({ id: '100' })
        },
    })
    try {
        const path = f.path.replace('remove-remote', 'edit-remote')
        const input = {
            expectedExternalId: '100',
            expectedRevision: null,
            content: { text: 'Revised' },
        }
        const first = await f.request(path, f.owner.cookie, { ...input, requestId: 'rejected' })
        expect(await first.json()).toMatchObject({ state: 'failed', code: 'invalid_content' })
        const second = await f.request(path, f.owner.cookie, { ...input, requestId: 'late' })
        expect(await second.json()).toMatchObject({ state: 'uncertain', code: 'provider_timeout' })
        expect(await editEvents(f.database, f.publicationId)).toEqual([
            'publication.edit_failed',
            'publication.edit_uncertain',
        ])
        expect(await (await f.request(path, f.owner.cookie)).json()).toMatchObject({
            revision: null,
            content: { text: 'Source' },
        })

        // The stored outcome is read as JSON, whatever order its keys were written in.
        await f.database.sql
            .statement(`
            update publication_remote_edits set outcome_json = ?1 where request_id = 'late'
        `)
            .run('{"message":"","code":"provider_timeout","state":"uncertain"}')
        const review = f.path.replace('remove-remote', 'platform-review')
        expect(await (await f.request(review, f.owner.cookie)).json()).toEqual({
            actions: [{ action: 'edit', id: 'late', text: null, requestedActive: null }],
        })
        const blocked = await f.request(path, f.owner.cookie, { ...input, requestId: 'blocked' })
        expect(blocked.status).toBe(409)
        expect(calls).toBe(2)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('fences concurrent edits and removals and recovers expired attempts from the effect marker', async () => {
    const f = await fixture()
    try {
        const edits = createPublicationRemoteEditStore(f.database)
        const input = {
            projectId: f.project.id,
            publicationId: f.publicationId,
            subjectId: f.owner.id,
            requestId: 'first',
            expectedExternalId: '100',
            expectedRevision: null,
            content: { text: 'Revision' },
            now: 100,
            leaseExpiresAt: 200,
        }
        const claimed = await edits.claim(input)
        if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
        expect((await edits.claim({ ...input, requestId: 'parallel' })).kind).toBe('write_conflict')
        expect((await edits.claim(input)).kind).toBe('in_progress')
        expect(
            (
                await createPublicationRemoteRemovalStore(f.database).claimRemoval({
                    ...input,
                    actorRole: 'owner',
                    claimToken: 'attempted-removal',
                    leaseDurationMs: 200,
                })
            ).kind
        ).toBe('in_progress')
        expect(await edits.start(claimed.edit, 101)).toBe(true)
        expect(await edits.start(claimed.edit, 102)).toBe(false)
        await edits.recover(201)
        expect(await edits.finalize(claimed.edit, 202, { state: 'updated' })).toBeNull()
        const replay = await edits.claim(input)
        expect(replay).toMatchObject({ kind: 'completed', outcome: { state: 'uncertain' } })
        expect((await edits.claim({ ...input, requestId: 'blocked' })).kind).toBe('write_conflict')
        expect(
            await createPublicationPlatformReviewStore(f.database).resolve({
                ...input,
                action: 'edit',
                attemptId: input.requestId,
                observed: 'done',
                role: 'owner',
                now: 202,
            })
        ).toBe('resolved')
        expect(await edits.readLatest(f.project.id, f.publicationId)).toEqual({
            revision: input.requestId,
            content: input.content,
        })
        const second = await edits.claim({
            ...input,
            expectedRevision: input.requestId,
            requestId: 'second',
            now: 202,
            leaseExpiresAt: 300,
        })
        expect(second.kind).toBe('claimed')
        await edits.recover(301)
        expect(await editEvents(f.database, f.publicationId)).toEqual([
            'publication.edit_uncertain',
            'publication.edit_failed',
        ])
    } finally {
        await closeTestDatabase(f.database)
    }
})

async function editEvents(database: DatabaseHandle, publicationId: string) {
    const rows = await database.sql
        .statement<{ action: string }, [string]>(`
        select action from audit_events where entity_id = ?1 and action like 'publication.edit_%' order by sequence
    `)
        .all(publicationId)
    return rows.map(row => row.action)
}

const pinInput = {
    requestId: 'pin-request',
    expectedExternalId: '100',
    expectedRevision: null,
    pinned: true,
}

test('pins and unpins once per request and reconciles an external change', async () => {
    const calls: string[] = []
    let pinned = false
    const f = await fixture({
        thread: true,
        pinScope: true,
        pinFetch: async (url, init) => {
            expect(new Headers(init?.headers).get('authorization')).toBe(
                'Bearer synthetic-removal-token'
            )
            const { pathname } = new URL(url)
            calls.push(pathname)
            if (init?.method === 'POST') pinned = pathname.endsWith('/pin')
            return Response.json({ id: '100', pinned })
        },
    })
    try {
        const path = f.path.replace('remove-remote', 'pin-remote')
        expect(await (await f.request(path, f.owner.cookie)).json()).toMatchObject({
            pinned: false,
            revision: null,
            reason: null,
        })
        for (let attempt = 0; attempt < 2; attempt++) {
            const response = await f.request(path, f.owner.cookie, pinInput)
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ state: 'updated', pinned: true })
        }
        expect(calls).toEqual(['/api/v1/statuses/100', '/api/v1/statuses/100/pin'])
        const saved = (await (await f.request(path, f.owner.cookie)).json()) as { revision: string }
        expect(saved.revision).toBeString()
        const reused = await f.request(path, f.owner.cookie, { ...pinInput, pinned: false })
        expect(reused.status).toBe(409)
        const unpin = await f.request(path, f.owner.cookie, {
            ...pinInput,
            requestId: 'unpin-request',
            pinned: false,
            expectedRevision: saved.revision,
        })
        expect(await unpin.json()).toEqual({ state: 'updated', pinned: false })
        pinned = true
        const current = await f.request(`${path}?refresh=true`, f.owner.cookie)
        expect(await current.json()).toMatchObject({ pinned: true, revision: expect.any(String) })
        expect(calls).toEqual([
            '/api/v1/statuses/100',
            '/api/v1/statuses/100/pin',
            '/api/v1/statuses/100',
            '/api/v1/statuses/100/unpin',
            '/api/v1/statuses/100',
        ])
        const latest = (await (await f.request(path, f.owner.cookie)).json()) as {
            revision: string
        }
        // Already pinned on the platform: the read settles it without another pin request.
        const repeated = await f.request(path, f.owner.cookie, {
            ...pinInput,
            requestId: 'already-pinned',
            expectedRevision: latest.revision,
        })
        expect(await repeated.json()).toEqual({ state: 'updated', pinned: true })
        expect(calls.at(-1)).toBe('/api/v1/statuses/100')
        const audit = await f.database.sql
            .statement<{ action: string }, [string]>(`
            select action from audit_events where entity_id = ?1 and action like 'publication.pin_%' order by sequence
        `)
            .all(f.publicationId)
        expect(audit.map(row => row.action)).toEqual([
            'publication.pin_updated',
            'publication.pin_updated',
            'publication.pin_reconciled',
            'publication.pin_updated',
        ])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('asks older credentials to reconnect and refuses manual publications', async () => {
    const f = await fixture({
        pinFetch: async () => {
            throw new Error('Legacy grants cannot send a pin change')
        },
    })
    try {
        const path = f.path.replace('remove-remote', 'pin-remote')
        expect(await (await f.request(path, f.owner.cookie)).json()).toMatchObject({
            reason: 'reconnect_required',
            pinned: false,
        })
        expect(await (await f.request(path, f.owner.cookie, pinInput)).json()).toMatchObject({
            state: 'failed',
            code: 'reconnect_required',
        })
        await f.database.sql
            .statement("update publications set delivery_mode = 'manual' where id = ?")
            .run(f.publicationId)
        const manual = await f.request(path, f.owner.cookie, { ...pinInput, requestId: 'manual' })
        expect(manual.status).toBe(409)
        expect(await manual.json()).toMatchObject({ error: { code: 'unsupported' } })
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('treats a pin timeout before dispatch as failed and a late outcome after dispatch as uncertain', async () => {
    for (const beforeSend of [true, false]) {
        let calls = 0
        const f = await fixture({
            pinScope: true,
            pinDelayMs: beforeSend ? 250 : undefined,
            pinTimeoutMs: 120,
            pinFetch: async (_url, init) => {
                if (init?.method !== 'POST') return Response.json({ id: '100', pinned: false })
                calls++
                if (!init?.signal?.aborted)
                    await new Promise<void>(resolve =>
                        init?.signal?.addEventListener('abort', () => resolve(), { once: true })
                    )
                return Response.json({ id: '100', pinned: true })
            },
        })
        try {
            const path = f.path.replace('remove-remote', 'pin-remote')
            const response = await f.request(path, f.owner.cookie, pinInput)
            expect(await response.json()).toMatchObject({
                state: beforeSend ? 'failed' : 'uncertain',
                code: 'provider_timeout',
            })
            expect(calls).toBe(beforeSend ? 0 : 1)
            expect(
                (
                    await createPublicationRemotePinStore(f.database).readLatest(
                        f.project.id,
                        f.publicationId
                    )
                ).pinned
            ).toBe(false)
        } finally {
            await closeTestDatabase(f.database)
        }
    }
})

test('serializes competing pin claims and fences edit, removal and trash', async () => {
    const f = await fixture({ pinScope: true })
    try {
        const pins = createPublicationRemotePinStore(f.database)
        const at = Date.now()
        const input = {
            ...pinInput,
            projectId: f.project.id,
            publicationId: f.publicationId,
            subjectId: f.owner.id,
            now: at,
            leaseExpiresAt: at + 60_000,
        }
        const attempts = await Promise.all([pins.claim(input), pins.claim(input)])
        expect(attempts.map(attempt => attempt.kind).sort()).toEqual(['claimed', 'in_progress'])
        const claimed = attempts.find(attempt => attempt.kind === 'claimed')!
        expect((await pins.claim({ ...input, requestId: 'other' })).kind).toBe('write_conflict')
        expect(
            (
                await createPublicationRemoteEditStore(f.database).claim({
                    ...input,
                    content: { text: 'Change' },
                })
            ).kind
        ).toBe('write_conflict')
        expect(
            (
                await createPublicationRemoteRemovalStore(f.database).claimRemoval({
                    ...input,
                    actorRole: 'owner',
                    claimToken: 'attempted-removal',
                    leaseDurationMs: 60_000,
                })
            ).kind
        ).toBe('in_progress')
        const post = await f.database.sql
            .statement<{ id: string }, [string]>(
                'select post_id as id from publications where id = ?'
            )
            .get(f.publicationId)
        expect(
            (await f.remove(`/api/projects/${f.project.id}/posts/${post!.id}`, f.owner.cookie))
                .status
        ).toBe(409)
        expect(await pins.start(claimed.pin, at + 1)).toBe(true)
        await pins.recover(at + 60_001)
        expect(
            await pins.finalize(claimed.pin, at + 60_002, { state: 'updated', pinned: true })
        ).toBeNull()
        expect(await pins.claim(input)).toMatchObject({
            kind: 'completed',
            outcome: { state: 'uncertain', code: 'lease_expired' },
        })
        const beforeSend = {
            ...input,
            requestId: 'before-send',
            now: at + 60_003,
            leaseExpiresAt: at + 120_000,
        }
        expect((await pins.claim(beforeSend)).kind).toBe('write_conflict')
        expect(
            await createPublicationPlatformReviewStore(f.database).resolve({
                ...input,
                action: 'pin',
                attemptId: input.requestId,
                observed: 'not_done',
                role: 'owner',
                now: beforeSend.now,
            })
        ).toBe('resolved')
        expect((await pins.claim(beforeSend)).kind).toBe('claimed')
        await pins.recover(at + 120_001)
        expect(await pins.claim(beforeSend)).toMatchObject({
            kind: 'completed',
            outcome: { state: 'failed', code: 'lease_expired' },
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('a pin that replaces the account pin clears the previous pin on the same channel', async () => {
    const f = await fixture({ pinScope: true })
    try {
        const { sql } = f.database
        await sql
            .statement('create temp table previous_pin as select * from publications where id = ?')
            .run(f.publicationId)
        await sql
            .statement(
                "update previous_pin set id = 'previous-pin', external_id = '101', remote_pinned = 1"
            )
            .run()
        await sql.statement('insert into publications select * from previous_pin').run()
        const pins = createPublicationRemotePinStore(f.database)
        const at = Date.now()
        const claimed = await pins.claim({
            ...pinInput,
            projectId: f.project.id,
            publicationId: f.publicationId,
            subjectId: f.owner.id,
            now: at,
            leaseExpiresAt: at + 60_000,
        })
        if (claimed.kind !== 'claimed') throw new Error('Expected a claim')
        await pins.finalize(claimed.pin, at + 1, { state: 'updated', pinned: true }, true)
        expect((await pins.readLatest(f.project.id, f.publicationId)).pinned).toBe(true)
        expect(await pins.readLatest(f.project.id, 'previous-pin')).toMatchObject({
            pinned: false,
            revision: expect.any(String),
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('engagement checks stored scopes and makes no outbound call when a grant is missing', async () => {
    const f = await fixture({
        engagementFetch: async () => {
            throw new Error('Unexpected provider request')
        },
    })
    try {
        const path = f.path.replace('remove-remote', 'engagement-remote')
        expect(
            await (await f.request(`${path}?action=like&refresh=true`, f.owner.cookie)).json()
        ).toMatchObject({ active: false, reason: 'reconnect_required' })
        expect(
            await (
                await f.request(path, f.owner.cookie, {
                    action: 'like',
                    active: true,
                    requestId: 'missing-scope',
                    expectedExternalId: '100',
                    expectedRevision: null,
                })
            ).json()
        ).toMatchObject({ state: 'failed', code: 'reconnect_required' })
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('engagement persists and reconciles independently of pin state', async () => {
    let favourited = false
    const requests: string[] = []
    const f = await fixture({
        likeScope: true,
        async engagementFetch(url) {
            requests.push(new URL(url).pathname)
            if (url.endsWith('/favourite')) favourited = true
            return Response.json({ id: '100', favourited })
        },
    })
    try {
        const path = f.path.replace('remove-remote', 'engagement-remote')
        const input = {
            action: 'like',
            active: true,
            requestId: 'like-once',
            expectedExternalId: '100',
            expectedRevision: null,
        }
        for (let i = 0; i < 2; i++) {
            const result = await f.request(path, f.owner.cookie, input)
            expect(await result.json()).toEqual({ state: 'updated', active: true })
        }
        expect(requests).toEqual(['/api/v1/statuses/100', '/api/v1/statuses/100/favourite'])
        expect(
            await createPublicationRemotePinStore(f.database).readLatest(
                f.project.id,
                f.publicationId
            )
        ).toEqual({ pinned: false, revision: null })
        favourited = false
        expect(
            await (await f.request(`${path}?action=like&refresh=true`, f.owner.cookie)).json()
        ).toMatchObject({ active: false, revision: expect.any(String) })
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('engagement claims serialize with pins and recovery retains the action identity', async () => {
    const f = await fixture()
    try {
        const likes = createPublicationRemotePinStore(f.database, 'like')
        const reposts = createPublicationRemotePinStore(f.database, 'repost')
        const pins = createPublicationRemotePinStore(f.database)
        const now = Date.now()
        const input = {
            ...pinInput,
            projectId: f.project.id,
            publicationId: f.publicationId,
            subjectId: f.owner.id,
            now,
            leaseExpiresAt: now + 60_000,
        }
        const attempts = await Promise.all([likes.claim(input), likes.claim(input)])
        expect(attempts.map(attempt => attempt.kind).sort()).toEqual(['claimed', 'in_progress'])
        const claim = attempts.find(attempt => attempt.kind === 'claimed')!
        expect((await reposts.claim({ ...input, requestId: 'repost' })).kind).toBe('write_conflict')
        expect(await likes.start(claim.pin, now + 1)).toBe(true)
        await pins.recover(now + 60_001)
        expect(await likes.claim(input)).toMatchObject({
            kind: 'completed',
            outcome: { state: 'uncertain' },
        })
        const audit = await f.database.sql
            .statement<{ action: string }, [string]>(
                "select action from audit_events where entity_id = ?1 and action = 'publication.like_uncertain'"
            )
            .get(f.publicationId)
        expect(audit?.action).toBe('publication.like_uncertain')
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('engagement persists repost receipts and distinguishes an unconfirmed forward', async () => {
    const f = await fixture()
    try {
        const reposts = createPublicationRemotePinStore(f.database, 'repost')
        const now = Date.now()
        const input = {
            ...pinInput,
            projectId: f.project.id,
            publicationId: f.publicationId,
            subjectId: f.owner.id,
            now,
            leaseExpiresAt: now + 60_000,
        }
        const forwarded = await reposts.claim(input)
        if (forwarded.kind !== 'claimed') throw new Error('Expected a repost claim')
        expect(await reposts.start(forwarded.pin, now + 1)).toBe(true)
        await reposts.finalize(forwarded.pin, now + 2, {
            state: 'updated',
            pinned: true,
            reference: '42',
        })
        expect(await reposts.readActionReceipt(f.project.id, f.publicationId)).toEqual({
            reference: '42',
            uncertain: false,
        })
        const latest = await reposts.readLatest(f.project.id, f.publicationId)
        const undo = await reposts.claim({
            ...input,
            requestId: 'undo-repost',
            expectedRevision: latest.revision,
            pinned: false,
        })
        if (undo.kind !== 'claimed') throw new Error('Expected an undo claim')
        expect(await reposts.start(undo.pin, now + 3)).toBe(true)
        await reposts.finalize(undo.pin, now + 4, {
            state: 'updated',
            pinned: false,
            reference: null,
        })
        expect(await reposts.readActionReceipt(f.project.id, f.publicationId)).toEqual({
            reference: null,
            uncertain: false,
        })
        const next = await reposts.readLatest(f.project.id, f.publicationId)
        const unknown = await reposts.claim({
            ...input,
            requestId: 'lost-confirmation',
            expectedRevision: next.revision,
        })
        if (unknown.kind !== 'claimed') throw new Error('Expected a new repost claim')
        expect(await reposts.start(unknown.pin, now + 5)).toBe(true)
        await reposts.recover(now + 60_001)
        expect(await reposts.readActionReceipt(f.project.id, f.publicationId)).toEqual({
            reference: null,
            uncertain: true,
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('reviews an ambiguous quote using the frozen execution and the publication journal', async () => {
    const f = await fixture({ thread: true })
    try {
        const { sql } = f.database
        const timestamp = Date.now()
        await sql
            .statement(`
            update publications set state = 'ambiguous', error_message = 'Platform confirmation missing',
                external_id = null, external_url = null, published_at = null, published_by_actor_id = null, updated_at = ?2
              where id = ?1
        `)
            .run(f.publicationId, timestamp)
        await sql
            .statement(`
            update jobs set state = 'failed', claim_token = null, lease_expires_at = null, claimed_at = ?1, started_at = ?1, effect_started_at = ?1,
                completed_at = ?1, error_message = 'Platform confirmation missing'
            where publication_id = ?2
        `)
            .run(timestamp, f.publicationId)
        await sql
            .statement(`
            update publication_execution_revisions set content_json = ?1 where publication_id = ?2
        `)
            .run(
                JSON.stringify({ quoteUrl: 'https://social.example/quote', text: 'Quote text' }),
                f.publicationId
            )
        const path = f.path.replace('remove-remote', 'platform-review')
        const { actions } = (await (await f.request(path, f.owner.cookie)).json()) as {
            actions: { action: string; id: string; text: string; requestedActive: boolean | null }[]
        }
        expect(actions).toEqual([
            { action: 'quote', id: expect.any(String), text: 'Quote text', requestedActive: null },
        ])
        const done = { action: 'quote', attemptId: actions[0]!.id, observed: 'done' }
        expect((await f.request(path, f.owner.cookie, done)).status).toBe(400)
        // The API checks the quote link with the same rule as the field that sends it (#471).
        const badLink = await f.request(path, f.owner.cookie, {
            ...done,
            externalId: '101',
            externalUrl: 'not-a-url',
        })
        expect(badLink.status).toBe(400)
        expect(await badLink.json()).toMatchObject({
            error: { code: 'invalid_input', field: 'externalUrl' },
        })
        expect(
            await (
                await f.request(path, f.owner.cookie, {
                    ...done,
                    externalId: '101',
                    externalUrl: '  HTTPS://Social.Example/101  ',
                })
            ).json()
        ).toEqual({ resolved: true })
        expect((await f.request(path, f.owner.cookie, { ...done, externalId: '101' })).status).toBe(
            409
        )
        const result = await sql
            .statement<{ state: string; externalId: string; externalUrl: string }, [string]>(`
            select state, external_id as "externalId", external_url as "externalUrl" from publications where id = ?1
        `)
            .get(f.publicationId)
        expect(result).toEqual({
            state: 'published',
            externalId: '101',
            externalUrl: 'https://social.example/101',
        })
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('confirms an observed thread removal and marks the recorded messages without resending', async () => {
    const f = await fixture({ thread: true })
    try {
        f.setMode('hang')
        expect(await (await f.request(f.path, f.owner.cookie, {})).json()).toMatchObject({
            remoteRemoval: { state: 'ambiguous' },
        })
        const path = f.path.replace('remove-remote', 'platform-review')
        const { actions } = (await (await f.request(path, f.owner.cookie)).json()) as {
            actions: { id: string }[]
        }
        expect(
            (
                await f.request(path, f.owner.cookie, {
                    action: 'remove',
                    attemptId: actions[0]!.id,
                    observed: 'done',
                })
            ).status
        ).toBe(200)
        expect(f.deletes).toEqual(['102'])
        const messages = await createPublicationThreadStore(f.database).listPublication(
            f.project.id,
            f.publicationId
        )
        expect(messages).toHaveLength(3)
        expect(messages.every(message => message.remoteRemovedAt != null)).toBe(true)
        expect(await auditActions(f.database, f.publicationId)).toEqual([
            'publication.removal_ambiguous',
            'publication.removed',
        ])
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('refuses a platform review on a channel published by hand, even with a platform profile', async () => {
    const f = await fixture()
    try {
        f.setMode('hang')
        await f.request(f.path, f.owner.cookie, {})
        const path = f.path.replace('remove-remote', 'platform-review')
        const { actions } = (await (await f.request(path, f.owner.cookie)).json()) as {
            actions: { id: string }[]
        }
        expect(actions).toHaveLength(1)
        const sent = [...f.deletes]
        // The mode cannot change through the API yet; this stands in for a channel published by hand.
        await f.database.sql
            .statement(`
            update channels set execution_mode = 'manual'
            where id = (select channel_id from publications where id = ?1)
        `)
            .run(f.publicationId)
        expect(await (await f.request(path, f.owner.cookie)).json()).toEqual({ actions: [] })
        const review = { action: 'remove', attemptId: actions[0]!.id, observed: 'done' }
        expect((await f.request(path, f.owner.cookie, review)).status).toBe(409)
        expect(f.deletes).toEqual(sent)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('settles a reviewed removal once under concurrent reviews and keeps the removal fact complete', async () => {
    const f = await fixture()
    try {
        f.setMode('hang')
        await f.request(f.path, f.owner.cookie, {})
        const path = f.path.replace('remove-remote', 'platform-review')
        const { actions } = (await (await f.request(path, f.owner.cookie)).json()) as {
            actions: { id: string }[]
        }
        const input = { action: 'remove', attemptId: actions[0]!.id, observed: 'done' }

        const access = createAccessStore(f.database)
        const editor = await f.signup('review-editor@postdot.local')
        await access.updateInstanceMembership({
            actorUserId: f.owner.id,
            userId: editor.id,
            role: 'member',
        })
        await access.grantProjectUserAccess({
            projectId: f.project.id,
            userId: editor.id,
            role: 'editor',
        })
        expect((await f.request(path, editor.cookie, input)).status).toBe(403)

        // An API key needs the removal capability the action itself requires, not only dispatch.
        const key = async (actionAccess: string[]) =>
            `Bearer ${
                (
                    (await (
                        await f.request('/api/api-keys', f.owner.cookie, {
                            name: `Review key ${actionAccess.length}`,
                            projectIds: [f.project.id],
                            actionAccess,
                        })
                    ).json()) as { token: string }
                ).token
            }`
        const dispatchOnly = await key(['publication:dispatch'])
        const refused = await f.request(path, dispatchOnly, input)
        expect(refused.status).toBe(403)
        expect(await refused.json()).toMatchObject({
            error: { code: 'insufficient_api_key_permissions' },
        })
        expect(
            (await f.request(path, await key(['publication:remove_remote']), input)).status
        ).toBe(403)
        const removalKey = await key(['publication:dispatch', 'publication:remove_remote'])

        const statuses = await Promise.all([
            f.request(path, removalKey, input),
            f.request(path, f.owner.cookie, input),
        ]).then(responses => responses.map(response => response.status).sort())
        expect(statuses).toEqual([200, 409])
        expect(f.deletes).toEqual(['100'])

        const removed = await f.database.sql
            .statement<{ metadata: string }, [string]>(`
            select metadata_json as metadata from audit_events
            where entity_id = ?1 and action = 'publication.removed'
        `)
            .all(f.publicationId)
        expect(removed).toHaveLength(1)
        expect(JSON.parse(removed[0]!.metadata)).toMatchObject({
            externalId: '100',
            externalUrl: expect.any(String),
            alreadyGone: false,
            observed: 'done',
        })
        expect(await (await f.request(path, f.owner.cookie)).json()).toEqual({ actions: [] })
    } finally {
        await closeTestDatabase(f.database)
    }
})
