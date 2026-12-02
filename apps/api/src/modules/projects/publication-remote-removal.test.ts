import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createCustomHttpTransport } from '@postdot/custom-http'
import {
    createAccessStore,
    createManualStore,
    createPublicationThreadStore,
    createWorkflowStore,
    type DatabaseHandle,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { mastodonChannelProfile, mastodonThreadChannelProfile } from '@postdot/mastodon'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { createPublicationRemoteRemovalService } from './publication-remote-removal-service'

type Mode = 'success' | 'gone' | 'unauthorized' | 'hang' | 'limit_middle_message'

/** A published Mastodon channel version with a mocked Mastodon server; no network. */
async function fixture({
    thread = false,
    customRetraction,
}: { thread?: boolean; customRetraction?: boolean } = {}) {
    const custom = customRetraction !== undefined
    const providerId = custom ? 'custom_http' : 'mastodon'
    const endpointUrl = custom ? 'https://receiver.example/' : 'https://social.example'
    const retractions: string[] = []
    const database = (await openTestDatabase()).database
    const baseURL = 'http://localhost:3000'
    const auth = createAuth(database, {
        baseURL,
        secret: 'removal-fixture-secret-which-is-long-enough',
        allowAdditionalSignups: true,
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
                    if (mode === 'hang')
                        return new Promise<Response>((_resolve, reject) => {
                            init.signal?.addEventListener('abort', () =>
                                reject(new DOMException('Timeout', 'TimeoutError'))
                            )
                        })
                    return Response.json({ id: '100', text: 'Source' })
                }
                return Response.json({ id: '10' })
            },
        },
    })
    const service = createPublicationRemoteRemovalService({
        database,
        publisher,
        timeoutMs: 50,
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
        allowAdditionalSignups: true,
    })
    async function request(path: string, cookie: string, body?: unknown) {
        return app.handle(
            new Request(baseURL + path, {
                method: body === undefined ? 'GET' : 'POST',
                headers: {
                    cookie,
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
            : thread
              ? mastodonThreadChannelProfile
              : mastodonChannelProfile,
    }))!
    const actorId = (await publisher.publisherStore.getProjectActorId(project.id, owner.id))!
    const credential = await publisher.credentialStore.createPublisherCredential({
        projectId: project.id,
        connectedByActorId: actorId,
        providerId,
        scopes: ['read:accounts', 'write:statuses'],
        externalAccountId: '10',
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
                endpointUrl,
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

test('records a timeout as ambiguous, then a retry completes the removal', async () => {
    const f = await fixture()
    try {
        f.setMode('hang')
        const response = await f.request(f.path, f.owner.cookie, {})
        expect(await response.json()).toMatchObject({
            remoteRemoval: { state: 'ambiguous', requiresReconnect: false },
        })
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
