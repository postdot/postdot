import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { blueskyImageChannelProfile } from '@postdot/bluesky'
import type { ChannelProfileDefinition } from '@postdot/core'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { devtoArticleV1ChannelProfile } from '@postdot/devto'
import { xChannelProfile } from '@postdot/x'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(5)

const customWebhookProfile: ChannelProfileDefinition = {
    id: 'custom-webhook',
    version: 1,
    profileHash: 'sha256:custom-webhook-profile-v1',
    schemaHash: 'sha256:custom-webhook-schema-v1',
    origin: 'custom',
    contentSchema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { body: { type: 'string', minLength: 1, maxLength: 1_000 } },
        required: ['body'],
        additionalProperties: false,
    },
    fieldBindings: [{ id: 'body', semantic: 'primary_text', path: '/body' }],
    capabilities: {
        revision: 'custom-webhook-v1',
        textFields: [
            {
                bindingId: 'body',
                acceptedSourceFormats: ['plain_text'],
                maxLength: 1_000,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'declarative_http',
        contractId: 'custom-webhook',
        revision: '1',
        mode: 'postdot_webhook',
    },
}

async function createFixture() {
    const database = (await openTestDatabase()).database
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey,
        publisherEncryptionKeyId: 'test-v1',
    })
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL,
        secret,
        access,
        allowAdditionalSignups: 'members',
    })
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        manualStore: { now: () => now },
    })

    async function signUp(email: string, name = 'Profile Operator') {
        const response = await app.handle(
            new Request(`${baseURL}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: baseURL },
                body: JSON.stringify({
                    email,
                    name,
                    password: 'correct-horse-battery-staple',
                }),
            })
        )
        expect(response.status).toBe(200)
        return response.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
    }

    function request(
        path: string,
        authHeader: { cookie?: string; token?: string },
        init: RequestInit = {}
    ) {
        const headers = new Headers(init.headers)
        if (authHeader.cookie) headers.set('cookie', authHeader.cookie)
        if (authHeader.token) headers.set('authorization', `Bearer ${authHeader.token}`)
        if (init.body !== undefined) headers.set('content-type', 'application/json')
        return app.handle(new Request(`${baseURL}${path}`, { ...init, headers }))
    }

    async function createApiKey(cookie: string, body: Record<string, unknown>) {
        const response = await request(
            '/api/api-keys',
            { cookie },
            { method: 'POST', body: JSON.stringify(body) }
        )
        expect(response.status).toBe(201)
        return ((await response.json()) as { token: string }).token
    }

    async function createProject(cookie: string, name: string) {
        const response = await request(
            '/api/projects',
            { cookie },
            { method: 'POST', body: JSON.stringify({ name }) }
        )
        expect(response.status).toBe(201)
        return ((await response.json()) as { project: { id: string } }).project.id
    }

    async function createChannel(cookie: string, projectId: string, body: Record<string, unknown>) {
        const response = await request(
            `/api/projects/${projectId}/channels`,
            { cookie },
            { method: 'POST', body: JSON.stringify(body) }
        )
        expect(response.status).toBe(201)
        return (
            (await response.json()) as {
                channel: { id: string; profileVersionId: string; revision: number }
            }
        ).channel
    }

    async function seedStoredProfile(profileVersionId: string, profile: ChannelProfileDefinition) {
        await database.sql
            .statement(
                `update channel_profile_versions
                 set version = ?1,
                     profile_json = ?2,
                     profile_hash = ?3,
                     schema_hash = ?4
                 where id = ?5`
            )
            .run(
                profile.version,
                JSON.stringify(profile),
                profile.profileHash,
                profile.schemaHash,
                profileVersionId
            )
    }

    return {
        access,
        app,
        database,
        signUp,
        request,
        createApiKey,
        createProject,
        createChannel,
        seedStoredProfile,
    }
}

describe('channel profile preset catalog and upgrade routes', () => {
    it('allows API keys with project:read to list shipped channel profile presets', async () => {
        const fixture = await createFixture()
        try {
            const cookie = await fixture.signUp('presets-owner@postdot.local')
            const projectId = await fixture.createProject(cookie, 'Presets')
            const adminKey = await fixture.createApiKey(cookie, {
                name: 'Admin All',
                projectIds: null,
                actionAccess: null,
            })
            const readerKey = await fixture.createApiKey(cookie, {
                name: 'Project Reader',
                projectIds: [projectId],
                actionAccess: ['project:read'],
            })
            const writeOnlyKey = await fixture.createApiKey(cookie, {
                name: 'Write Only',
                projectIds: [projectId],
                actionAccess: ['channel:manage'],
            })

            const unauthenticated = await fixture.request('/api/channel-profile-presets', {})
            expect(unauthenticated.status).toBe(401)

            const adminResponse = await fixture.request('/api/channel-profile-presets', {
                token: adminKey,
            })
            expect(adminResponse.status).toBe(200)
            const adminBody = (await adminResponse.json()) as {
                presets: {
                    id: string
                    version: number
                    connection?: { method: string; ready: boolean; fields: unknown[] }
                }[]
            }
            expect(adminBody.presets.find(preset => preset.id === 'manual-message')?.version).toBe(
                1
            )
            // A client connects any network from this list alone: every one says how, and only
            // the channel published by hand has nothing to say.
            expect(
                adminBody.presets
                    .filter(preset => preset.connection === undefined)
                    .map(preset => preset.id)
            ).toEqual(['manual-message'])
            const connection = (id: string) =>
                adminBody.presets.find(preset => preset.id === id)?.connection
            expect(connection('telegram')).toEqual({
                method: 'token',
                ready: true,
                fields: [
                    { name: 'botToken', required: true, secret: true, kind: 'text' },
                    { name: 'chatReference', required: true, secret: false, kind: 'text' },
                ],
            })
            expect(connection('mastodon')).toEqual({
                method: 'link',
                ready: true,
                fields: [{ name: 'instanceUrl', required: true, secret: false, kind: 'text' }],
            })
            expect(connection('x')).toEqual({ method: 'link', ready: false, fields: [] })
            expect(adminBody.presets.find(preset => preset.id === 'devto')?.version).toBe(2)
            expect(adminBody.presets.find(preset => preset.id === 'x')?.version).toBe(5)

            const readerResponse = await fixture.request('/api/channel-profile-presets', {
                token: readerKey,
            })
            expect(readerResponse.status).toBe(200)

            const writeOnlyResponse = await fixture.request('/api/channel-profile-presets', {
                token: writeOnlyKey,
            })
            expect(writeOnlyResponse.status).toBe(403)
            expect(await writeOnlyResponse.json()).toMatchObject({
                error: { code: 'insufficient_api_key_permissions' },
            })

            const openApi = (await (
                await fixture.app.handle(new Request(`${baseURL}/openapi/json`))
            ).json()) as {
                paths: Record<
                    string,
                    { get?: { security?: unknown }; post?: { operationId?: string } }
                >
            }
            expect(openApi.paths['/api/channel-profile-presets']?.get?.security).toBeUndefined()
            expect(
                openApi.paths['/api/projects/{projectId}/channels/{channelId}/profile/upgrade']
                    ?.post?.operationId
            ).toBe('upgradeChannelProfile')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('detects outdated shipped profiles and upgrades them via API key with channel:manage', async () => {
        const fixture = await createFixture()
        try {
            const cookie = await fixture.signUp('upgrade-owner@postdot.local')
            const projectId = await fixture.createProject(cookie, 'Upgrades')
            const xChannel = await fixture.createChannel(cookie, projectId, {
                name: 'X Account',
                profile: 'x',
            })
            await fixture.seedStoredProfile(xChannel.profileVersionId, xChannelProfile)

            const postResponse = await fixture.request(
                `/api/projects/${projectId}/posts`,
                { cookie },
                {
                    method: 'POST',
                    body: JSON.stringify({
                        title: 'Existing draft',
                        sourceContent: {
                            body: { text: 'Hello from an older X profile.', format: 'plain_text' },
                            media: [],
                        },
                        publications: [
                            {
                                channelId: xChannel.id,
                                deliveryMode: 'manual',
                                targetContent: {
                                    text: 'Hello from an older X profile.',
                                    media: [],
                                },
                            },
                        ],
                    }),
                }
            )
            expect(postResponse.status).toBe(201)

            const readerKey = await fixture.createApiKey(cookie, {
                name: 'Reader',
                projectIds: [projectId],
                actionAccess: ['project:read'],
            })
            const managerKey = await fixture.createApiKey(cookie, {
                name: 'Manager',
                projectIds: [projectId],
                actionAccess: ['project:read', 'channel:manage'],
            })

            const beforeStateResponse = await fixture.request(
                `/api/projects/${projectId}/channels/${xChannel.id}/profile`,
                { token: readerKey }
            )
            expect(beforeStateResponse.status).toBe(200)
            expect(await beforeStateResponse.json()).toMatchObject({
                active: { profileId: 'x', version: 2 },
                shippedPreset: { id: 'x', version: 5 },
                upgradeAvailable: true,
            })
            // The channel list marks it too, without exposing the profile itself.
            const listed = await fixture.request(`/api/projects/${projectId}/channels`, {
                token: readerKey,
            })
            const listedChannel = (
                (await listed.json()) as { channels: Record<string, unknown>[] }
            ).channels.find(channel => channel.id === xChannel.id)
            expect(listedChannel).toMatchObject({ profileUpgradeAvailable: true })
            expect(listedChannel).not.toHaveProperty('activeProfile')

            const forbiddenUpgrade = await fixture.request(
                `/api/projects/${projectId}/channels/${xChannel.id}/profile/upgrade`,
                { token: readerKey },
                { method: 'POST' }
            )
            expect(forbiddenUpgrade.status).toBe(403)

            const upgradeResponse = await fixture.request(
                `/api/projects/${projectId}/channels/${xChannel.id}/profile/upgrade`,
                { token: managerKey },
                { method: 'POST' }
            )
            expect(upgradeResponse.status).toBe(200)
            const upgraded = (await upgradeResponse.json()) as {
                upgraded: boolean
                shippedPreset: { id: string; version: number }
                profile: {
                    version: number
                    profile: { contentSchema: { properties: Record<string, unknown> } }
                }
                assessment: {
                    currentProfileVersion: number
                    proposedProfileVersion: number
                    workingDrafts: { state: string }[]
                } | null
            }
            expect(upgraded.upgraded).toBe(true)
            expect(upgraded.shippedPreset).toEqual({ id: 'x', version: 5 })
            expect(upgraded.profile.version).toBe(3)
            expect(upgraded.profile.profile.contentSchema.properties).toHaveProperty('thread')
            expect(upgraded.assessment).toMatchObject({
                currentProfileVersion: 2,
                proposedProfileVersion: 3,
            })
            expect(upgraded.assessment?.workingDrafts).toEqual([
                expect.objectContaining({ state: 'compatible' }),
            ])

            const afterStateResponse = await fixture.request(
                `/api/projects/${projectId}/channels/${xChannel.id}/profile`,
                { token: readerKey }
            )
            expect(afterStateResponse.status).toBe(200)
            expect(await afterStateResponse.json()).toMatchObject({
                active: { profileId: 'x', version: 3 },
                shippedPreset: { id: 'x', version: 5 },
                upgradeAvailable: false,
            })

            const secondUpgrade = await fixture.request(
                `/api/projects/${projectId}/channels/${xChannel.id}/profile/upgrade`,
                { token: managerKey },
                { method: 'POST' }
            )
            expect(secondUpgrade.status).toBe(200)
            expect(await secondUpgrade.json()).toMatchObject({
                upgraded: false,
                assessment: null,
                shippedPreset: { id: 'x', version: 5 },
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('handles multi-version jumps cleanly and does not flag custom edits on the current revision', async () => {
        const fixture = await createFixture()
        try {
            const cookie = await fixture.signUp('jump-owner@postdot.local')
            const projectId = await fixture.createProject(cookie, 'Jumps')
            const blueskyChannel = await fixture.createChannel(cookie, projectId, {
                name: 'Bluesky',
                profile: 'bluesky',
            })
            await fixture.seedStoredProfile(
                blueskyChannel.profileVersionId,
                blueskyImageChannelProfile
            )

            const beforeBluesky = await (
                await fixture.request(
                    `/api/projects/${projectId}/channels/${blueskyChannel.id}/profile`,
                    { cookie }
                )
            ).json()
            expect(beforeBluesky).toMatchObject({
                active: { profileId: 'bluesky', version: 1 },
                shippedPreset: { id: 'bluesky', version: 6 },
                upgradeAvailable: true,
            })

            const upgradedBluesky = await (
                await fixture.request(
                    `/api/projects/${projectId}/channels/${blueskyChannel.id}/profile/upgrade`,
                    { cookie },
                    { method: 'POST' }
                )
            ).json()
            expect(upgradedBluesky).toMatchObject({
                upgraded: true,
                profile: { profileId: 'bluesky', version: 2 },
                shippedPreset: { id: 'bluesky', version: 6 },
            })

            const afterBluesky = await (
                await fixture.request(
                    `/api/projects/${projectId}/channels/${blueskyChannel.id}/profile`,
                    { cookie }
                )
            ).json()
            expect(afterBluesky).toMatchObject({
                active: { profileId: 'bluesky', version: 2 },
                shippedPreset: { id: 'bluesky', version: 6 },
                upgradeAvailable: false,
            })

            // Customizing a rule on the current shipped DEV.to v2 revision should not report an upgrade.
            const devtoChannel = await fixture.createChannel(cookie, projectId, {
                name: 'DEV Custom Rules',
                profile: 'devto',
            })
            const currentDevto = (await (
                await fixture.request(
                    `/api/projects/${projectId}/channels/${devtoChannel.id}/profile`,
                    { cookie }
                )
            ).json()) as { active: { profile: ChannelProfileDefinition } }
            const tightenedSchema = structuredClone(
                currentDevto.active.profile.contentSchema
            ) as Record<string, unknown> & {
                properties: Record<string, Record<string, unknown>>
            }
            tightenedSchema.properties.title!.maxLength = 80
            const draftRes = await fixture.request(
                `/api/projects/${projectId}/channels/${devtoChannel.id}/profile-drafts`,
                { cookie },
                {
                    method: 'POST',
                    body: JSON.stringify({
                        profile: {
                            contentSchema: tightenedSchema,
                            fieldBindings: currentDevto.active.profile.fieldBindings,
                            capabilities: currentDevto.active.profile.capabilities,
                            execution: currentDevto.active.profile.execution,
                        },
                        expectedRevision: 0,
                    }),
                }
            )
            expect(draftRes.status).toBe(200)
            const draft = ((await draftRes.json()) as { profile: { id: string; revision: number } })
                .profile
            const activateRes = await fixture.request(
                `/api/projects/${projectId}/channels/${devtoChannel.id}/profile-drafts/${draft.id}/activate`,
                { cookie },
                { method: 'POST', body: JSON.stringify({ expectedRevision: draft.revision }) }
            )
            expect(activateRes.status).toBe(200)

            const customizedState = await (
                await fixture.request(
                    `/api/projects/${projectId}/channels/${devtoChannel.id}/profile`,
                    { cookie }
                )
            ).json()
            expect(customizedState).toMatchObject({
                active: { profileId: 'devto', version: 3 },
                shippedPreset: { id: 'devto', version: 2 },
                upgradeAvailable: false,
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('rejects upgrades for custom profiles, pending drafts, archived channels, and viewer roles', async () => {
        const fixture = await createFixture()
        try {
            const ownerCookie = await fixture.signUp('guard-owner@postdot.local')
            const viewerCookie = await fixture.signUp('guard-viewer@postdot.local', 'Viewer')
            const viewerId = (await fixture.database.sql
                .statement<{ id: string }, []>(
                    'select id from "user" where email = \'guard-viewer@postdot.local\''
                )
                .get())!.id
            const projectId = await fixture.createProject(ownerCookie, 'Guardrails')
            await fixture.access.grantProjectUserAccess({
                projectId,
                userId: viewerId,
                role: 'viewer',
            })

            const customChannel = await fixture.createChannel(ownerCookie, projectId, {
                name: 'Custom Webhook',
                profile: customWebhookProfile,
            })
            const customState = await (
                await fixture.request(
                    `/api/projects/${projectId}/channels/${customChannel.id}/profile`,
                    { cookie: ownerCookie }
                )
            ).json()
            expect(customState).toMatchObject({
                shippedPreset: null,
                upgradeAvailable: false,
            })
            const customUpgrade = await fixture.request(
                `/api/projects/${projectId}/channels/${customChannel.id}/profile/upgrade`,
                { cookie: ownerCookie },
                { method: 'POST' }
            )
            expect(customUpgrade.status).toBe(400)
            expect(await customUpgrade.json()).toMatchObject({
                error: { code: 'no_shipped_preset' },
            })

            const devtoChannel = await fixture.createChannel(ownerCookie, projectId, {
                name: 'DEV Outdated',
                profile: 'devto',
            })
            await fixture.seedStoredProfile(
                devtoChannel.profileVersionId,
                devtoArticleV1ChannelProfile
            )

            const viewerUpgrade = await fixture.request(
                `/api/projects/${projectId}/channels/${devtoChannel.id}/profile/upgrade`,
                { cookie: viewerCookie },
                { method: 'POST' }
            )
            // Who may not manage a channel is not told that it is there.
            expect(viewerUpgrade.status).toBe(404)

            // An uncommitted profile draft blocks automatic preset upgrade.
            const draftRes = await fixture.request(
                `/api/projects/${projectId}/channels/${devtoChannel.id}/profile-drafts`,
                { cookie: ownerCookie },
                {
                    method: 'POST',
                    body: JSON.stringify({
                        profile: {
                            contentSchema: devtoArticleV1ChannelProfile.contentSchema,
                            fieldBindings: devtoArticleV1ChannelProfile.fieldBindings,
                            capabilities: devtoArticleV1ChannelProfile.capabilities,
                            execution: devtoArticleV1ChannelProfile.execution,
                        },
                        expectedRevision: 0,
                    }),
                }
            )
            expect(draftRes.status).toBe(200)
            const draftConflict = await fixture.request(
                `/api/projects/${projectId}/channels/${devtoChannel.id}/profile/upgrade`,
                { cookie: ownerCookie },
                { method: 'POST' }
            )
            expect(draftConflict.status).toBe(409)
            expect(await draftConflict.json()).toMatchObject({
                error: { code: 'profile_draft_exists' },
            })

            // Archiving a channel prevents profile upgrades.
            const archiveRes = await fixture.request(
                `/api/projects/${projectId}/channels/${devtoChannel.id}/archive`,
                { cookie: ownerCookie },
                {
                    method: 'POST',
                    body: JSON.stringify({ expectedRevision: devtoChannel.revision }),
                }
            )
            expect(archiveRes.status).toBe(200)
            const archivedUpgrade = await fixture.request(
                `/api/projects/${projectId}/channels/${devtoChannel.id}/profile/upgrade`,
                { cookie: ownerCookie },
                { method: 'POST' }
            )
            expect(archivedUpgrade.status).toBe(409)
            expect(await archivedUpgrade.json()).toMatchObject({
                error: { code: 'invalid_transition' },
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('creates platform channels published by hand and converts generic ones (GH #146)', async () => {
        const fixture = await createFixture()
        try {
            const cookie = await fixture.signUp('hand-owner@postdot.local')
            const projectId = await fixture.createProject(cookie, 'By hand')
            const handX = await fixture.createChannel(cookie, projectId, {
                name: 'X.com (@postdotapp) (manual)',
                profile: 'x',
                executionMode: 'manual',
            })
            expect(handX).toMatchObject({ profileId: 'x', executionMode: 'manual' })
            const refused = await fixture.request(
                `/api/projects/${projectId}/channels`,
                { cookie },
                {
                    method: 'POST',
                    body: JSON.stringify({ name: 'Generic', executionMode: 'automatic' }),
                }
            )
            expect(refused.status).toBeGreaterThanOrEqual(400)
            expect(refused.status).toBeLessThan(500)

            const generic = await fixture.createChannel(cookie, projectId, { name: 'Hand' })
            const post = await fixture.request(
                `/api/projects/${projectId}/posts`,
                { cookie },
                {
                    method: 'POST',
                    body: JSON.stringify({
                        sourceContent: {
                            body: { text: 'One post, every channel.', format: 'plain_text' },
                            media: [],
                        },
                        publications: [{ channelId: generic.id, deliveryMode: 'manual' }],
                    }),
                }
            )
            expect(post.status).toBe(201)
            const publicationId = ((await post.json()) as { publications: { id: string }[] })
                .publications[0]!.id

            const automaticUpgrade = await fixture.request(
                `/api/projects/${projectId}/channels/${handX.id}/profile/upgrade`,
                { cookie },
                { method: 'POST', body: JSON.stringify({ profile: 'bluesky' }) }
            )
            expect(automaticUpgrade.status).toBe(409)

            const converted = await fixture.request(
                `/api/projects/${projectId}/channels/${generic.id}/profile/upgrade`,
                { cookie },
                { method: 'POST', body: JSON.stringify({ profile: 'x' }) }
            )
            expect(converted.status).toBe(200)
            expect(await converted.json()).toMatchObject({
                upgraded: true,
                channel: { profileId: 'x', executionMode: 'manual' },
                assessment: { hasReviewRequired: false },
            })
            // A retried request answers with the channel as converted instead of failing.
            const retried = await fixture.request(
                `/api/projects/${projectId}/channels/${generic.id}/profile/upgrade`,
                { cookie },
                { method: 'POST', body: JSON.stringify({ profile: 'x' }) }
            )
            expect(retried.status).toBe(200)
            expect(await retried.json()).toMatchObject({
                upgraded: false,
                channel: { profileId: 'x', executionMode: 'manual' },
                assessment: null,
            })
            const listed = (await (
                await fixture.request(`/api/projects/${projectId}/channels`, { cookie })
            ).json()) as {
                channels: { id: string; executionMode: string; execution: unknown }[]
            }
            expect(listed.channels.find(channel => channel.id === generic.id)).toMatchObject({
                executionMode: 'manual',
                execution: { kind: 'built_in', contractId: 'x' },
            })
            const editor = (await (
                await fixture.request(
                    `/api/projects/${projectId}/publications/${publicationId}/editor`,
                    { cookie }
                )
            ).json()) as { editor: { draft: { content: unknown } } }
            expect(editor.editor.draft.content).toEqual({
                text: 'One post, every channel.',
                media: [],
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})
