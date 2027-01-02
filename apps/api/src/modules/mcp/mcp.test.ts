import { describe, expect, it } from 'bun:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createAssistantConnectionsStore,
    createAssistantConversationStore,
    createAssistantSearchStore,
    createNotificationStore,
    createSecretCipher,
    type AssistantPeopleStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createDesignRenderer, type DesignRenderer } from '@postdot/design-renderer'
import { devtoArticleV1ChannelProfile } from '@postdot/devto'

import { createApp } from '../../app'
import { designRendererCommand } from '../../design-renderer'
import { createAssistantSettingsService } from '../assistant/settings'
import { createPublisherRuntime } from '../publishers/runtime'
import { buildMcpTools } from './openapi-tools'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000

async function createFixture(
    options: { mcp?: { enabled: boolean }; designRenderer?: DesignRenderer } = {}
) {
    const database = (await openTestDatabase()).database
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'test-v1',
    })
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, { baseURL, secret, access, allowAdditionalSignups: true })
    const assistantSettings = await createAssistantSettingsService({
        connectionsStore: createAssistantConnectionsStore(
            database,
            createSecretCipher({
                domain: 'postdot.installation-assistant',
                keyId: 'test-v1',
                key: new Uint8Array(32).fill(7),
            })
        ),
    })
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        manualStore: { now: () => now },
        notifications: createNotificationStore(database, { now: () => now + 1_000 }),
        accountOrigins: ['http://localhost:5173'],
        webhookResolveHostname: async () => [{ address: '93.184.216.34', family: 4 }],
        assistant: {
            settings: assistantSettings,
            people: {} as AssistantPeopleStore,
            directory: 'assistant',
            origin: baseURL,
            conversations: false,
        },
        ...options,
    })
    return { app, database }
}

type App = ReturnType<typeof createApp>

async function setup(options: Parameters<typeof createFixture>[0] = {}) {
    const fixture = await createFixture(options)
    const signUp = await fixture.app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email: 'agent@postdot.local',
                name: 'Agent Owner',
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    const cookie = signUp.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
    const json = (path: string, body: unknown, init: RequestInit = {}) =>
        fixture.app.handle(
            new Request(`${baseURL}${path}`, {
                method: 'POST',
                ...init,
                headers: { 'content-type': 'application/json', cookie },
                body: JSON.stringify(body),
            })
        )
    const project = async (name: string) =>
        ((await (await json('/api/projects', { name })).json()) as { project: { id: string } })
            .project.id
    const apiKey = async (body: Record<string, unknown>) =>
        (
            (await (await json('/api/api-keys', { actionAccess: null, ...body })).json()) as {
                token: string
            }
        ).token
    return { ...fixture, json, project, apiKey }
}

async function connect(app: App, token: string, path = '/mcp?tools=all') {
    const client = new Client({ name: 'mcp-test', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(`${baseURL}${path}`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: (input, init) => app.handle(new Request(input as string, init)),
    })
    return { client, connected: await client.connect(transport) }
}

const textOf = (result: unknown) =>
    ((result as { content: { text: string }[] }).content[0] as { text: string }).text

describe('MCP endpoint', () => {
    it('searches only the API key owner’s conversations and requires personal access', async () => {
        const { app, database, apiKey, project } = await setup()
        try {
            const owner = await database.sql
                .statement<{ id: string }>('select id from "user" where email = ?1')
                .get('agent@postdot.local')
            const conversations = createAssistantConversationStore(database)
            const search = createAssistantSearchStore(database)
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                 values ('other', 'Other', 'other@postdot.local', 1, 100, 100)`
                )
                .run()
            for (const [userId, id, text] of [
                [owner!.id, 'own', 'Community almanac'],
                ['other', 'private', 'Private almanac'],
            ] as const) {
                await conversations.create(userId, id, 'model', 100)
                await search.append({ userId, id }, 3, [{ id: 3, timestamp: 100, text }])
            }
            const token = await apiKey({
                name: 'Search conversations',
                actionAccess: ['conversation:read'],
            })
            const { client } = await connect(app, token)
            try {
                const result = await client.callTool({
                    name: 'search_assistant_conversations',
                    arguments: { q: 'almanac' },
                })
                expect(JSON.parse(textOf(result))).toEqual({
                    conversations: [
                        { id: 'own', title: '', messageId: '3', snippet: 'Community almanac' },
                    ],
                })
            } finally {
                await client.close()
            }
            const path = `${baseURL}/api/assistant/search?q=almanac`
            const scoped = await apiKey({
                name: 'Project key',
                actionAccess: ['conversation:read'],
                projectIds: [await project('Editorial')],
            })
            const unrelated = await apiKey({ name: 'Memory', actionAccess: ['memory:read'] })
            for (const deniedToken of [scoped, unrelated]) {
                const response = await app.handle(
                    new Request(path, {
                        headers: { authorization: `Bearer ${deniedToken}` },
                    })
                )
                expect(response.status).toBe(403)
            }
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('exposes the parity operations with the intended routes and confirmation', async () => {
        const { app, database } = await createFixture()
        try {
            const document = await (await app.handle(new Request(`${baseURL}/openapi/json`))).json()
            const tools = buildMcpTools(document as Record<string, unknown>)
            const cases = [
                ['list_workspace_channels', 'GET', '/api/workspaces/{workspaceId}/channels', false],
                [
                    'attach_workspace_channel',
                    'POST',
                    '/api/workspaces/{workspaceId}/channels/{channelId}/attachments',
                    true,
                ],
                [
                    'withdraw_workspace_channel',
                    'POST',
                    '/api/workspaces/{workspaceId}/channels/{channelId}/withdraw',
                    true,
                ],
                [
                    'transfer_workspace_channel_management',
                    'POST',
                    '/api/workspaces/{workspaceId}/channels/{channelId}/management',
                    true,
                ],
                [
                    'get_workspace_channel_cadence',
                    'GET',
                    '/api/workspaces/{workspaceId}/channels/{channelId}/cadence',
                    false,
                ],
                [
                    'configure_workspace_channel_cadence',
                    'PUT',
                    '/api/workspaces/{workspaceId}/channels/{channelId}/cadence',
                    true,
                ],
                [
                    'get_channel_assistant_instruction',
                    'GET',
                    '/api/projects/{projectId}/channels/{channelId}/assistant-instruction',
                    false,
                ],
                [
                    'set_channel_assistant_instruction',
                    'PUT',
                    '/api/projects/{projectId}/channels/{channelId}/assistant-instruction',
                    true,
                ],
                [
                    'save_channel_profile_draft',
                    'POST',
                    '/api/projects/{projectId}/channels/{channelId}/profile-drafts',
                    false,
                ],
                [
                    'preview_channel_profile_activation',
                    'POST',
                    '/api/projects/{projectId}/channels/{channelId}/profile-drafts/{profileVersionId}/preview',
                    false,
                ],
                [
                    'activate_channel_profile',
                    'POST',
                    '/api/projects/{projectId}/channels/{channelId}/profile-drafts/{profileVersionId}/activate',
                    true,
                ],
                [
                    'permanently_delete_project_media',
                    'POST',
                    '/api/projects/{projectId}/media/{assetId}/permanent',
                    true,
                ],
                [
                    'get_bluesky_provider_analytics',
                    'GET',
                    '/api/projects/{projectId}/analytics/provider/bluesky',
                    false,
                ],
                [
                    'get_devto_provider_analytics',
                    'GET',
                    '/api/projects/{projectId}/analytics/provider/devto',
                    false,
                ],
                [
                    'get_facebook_provider_analytics',
                    'GET',
                    '/api/projects/{projectId}/analytics/provider/facebook',
                    false,
                ],
                [
                    'collect_facebook_provider_analytics',
                    'POST',
                    '/api/projects/{projectId}/analytics/provider/facebook/collect',
                    true,
                ],
                [
                    'get_instagram_provider_analytics',
                    'GET',
                    '/api/projects/{projectId}/analytics/provider/instagram',
                    false,
                ],
                [
                    'collect_instagram_provider_analytics',
                    'POST',
                    '/api/projects/{projectId}/analytics/provider/instagram/collect',
                    true,
                ],
                [
                    'get_mastodon_provider_analytics',
                    'GET',
                    '/api/projects/{projectId}/analytics/provider/mastodon',
                    false,
                ],
                [
                    'get_x_provider_analytics',
                    'GET',
                    '/api/projects/{projectId}/analytics/provider/x',
                    false,
                ],
                [
                    'collect_x_provider_analytics',
                    'POST',
                    '/api/projects/{projectId}/analytics/provider/x/collect',
                    true,
                ],
                [
                    'get_linked_in_provider_analytics',
                    'GET',
                    '/api/projects/{projectId}/analytics/provider/linkedin',
                    false,
                ],
                [
                    'collect_linked_in_provider_analytics',
                    'POST',
                    '/api/projects/{projectId}/analytics/provider/linkedin/collect',
                    true,
                ],
                ['get_error_reporting_settings', 'GET', '/api/settings/error-reporting', false],
                ['save_error_reporting_settings', 'PUT', '/api/settings/error-reporting', true],
                ['get_webhook', 'GET', '/api/projects/{projectId}/webhooks/{webhookId}', false],
                ['update_webhook', 'PATCH', '/api/projects/{projectId}/webhooks/{webhookId}', true],
                [
                    'rotate_webhook_secret',
                    'POST',
                    '/api/projects/{projectId}/webhooks/{webhookId}/rotate-secret',
                    true,
                ],
                [
                    'get_provider_application_usage',
                    'GET',
                    '/api/settings/provider-applications/{applicationId}/usage',
                    false,
                ],
            ] as const
            for (const [name, method, path, confirmation] of cases) {
                const tool = tools.find(candidate => candidate.name === name)
                expect(tool).toMatchObject({ method, path })
                expect(tool?.requiresConfirmation({})).toBe(confirmation)
            }
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('builds the tool catalog from the live OpenAPI document', async () => {
        const { app, database } = await createFixture()
        try {
            const document = await (await app.handle(new Request(`${baseURL}/openapi/json`))).json()
            const tools = buildMcpTools(document as Record<string, unknown>)
            expect(tools.length).toBeGreaterThan(50)
            expect(new Set(tools.map(tool => tool.name)).size).toBe(tools.length)
            // Everything that can reach a destination is gated; reads are never.
            for (const tool of tools) {
                if (tool.capability === 'publication:dispatch')
                    expect(tool.requiresConfirmation({})).toBe(true)
                if (tool.method === 'GET') {
                    expect(tool.annotations.readOnlyHint).toBe(true)
                    expect(tool.requiresConfirmation({})).toBe(false)
                }
            }
            for (const [name, preview, write] of [
                ['import_project_posts_csv', { dryRun: true }, { dryRun: false }],
                ['create_post', { publications: [] }, { publications: [{ publishNow: true }] }],
                [
                    'save_post_composition',
                    { publications: [] },
                    { publications: [{ scheduledAt: now }] },
                ],
            ] as const) {
                const tool = tools.find(candidate => candidate.name === name)!
                expect(tool.requiresConfirmation(preview)).toBe(false)
                expect(tool.requiresConfirmation(write)).toBe(true)
                expect(tool.description).not.toMatch(/requires confirm:true\.$/i)
            }
            // Browser OAuth, invitation acceptance and binary streams stay outside MCP.
            const names = tools.map(tool => tool.name)
            expect(names).toContain('get_publication_platform_pin')
            expect(names).toContain('get_publication_platform_engagement')
            expect(names).toContain('list_uncertain_publication_platform_actions')
            expect(
                tools.find(tool => tool.name === 'resolve_uncertain_publication_platform_action')
            ).toMatchObject({
                capability: 'publication:dispatch',
                method: 'POST',
            })
            expect(
                tools.find(tool => tool.name === 'set_publication_platform_engagement')
            ).toMatchObject({
                capability: 'publication:dispatch',
                method: 'POST',
            })
            expect(tools.find(tool => tool.name === 'set_publication_platform_pin')).toMatchObject({
                capability: 'publication:dispatch',
                method: 'POST',
            })
            for (const hidden of [
                'start_x_publisher_connection',
                'start_bluesky_publisher_connection',
                'accept_access_invitation',
            ])
                expect(names).not.toContain(hidden)
            // The CSV documents and the audit history are reads whose result is text.
            for (const read of [
                'export_project_publications_csv',
                'download_post_import_template_csv',
                'list_project_audit_events',
            ])
                expect(tools.find(tool => tool.name === read)).toMatchObject({
                    method: 'GET',
                    annotations: { readOnlyHint: true },
                })

            for (const scope of ['project', 'workspace', 'project_channel']) {
                for (const operation of [
                    `set_${scope}_website`,
                    `upload_${scope}_image`,
                    `import_${scope}_image_url`,
                    `use_${scope}_website_icon`,
                    `remove_${scope}_image`,
                ])
                    expect(names).toContain(operation)
                expect(
                    tools.find(tool => tool.name === `upload_${scope}_image`)?.inputSchema
                ).toMatchObject({
                    required: expect.arrayContaining(['base64']),
                    properties: { base64: { type: 'string' } },
                })
            }
            for (const adminTool of [
                'list_access_members',
                'create_access_member',
                'create_user_api_key',
                'create_workspace',
                'create_provider_application_configuration',
                'save_email_settings',
                'get_update_status',
                'resume_after_restore',
                'create_devto_publisher_connection',
                'create_discord_publisher_connection',
                'approve_publication_request',
                'list_channel_profile_presets',
                'upgrade_channel_profile',
                'list_webhooks',
                'create_webhook',
                'pause_webhook',
                'resume_webhook',
                'delete_webhook',
                'list_webhook_deliveries',
                'test_webhook',
                'redeliver_webhook_event',
                'get_transcription_settings',
                'save_transcription_settings',
                'test_transcription_settings',
                'get_web_search_settings',
                'save_web_search_settings',
                'test_web_search_settings',
            ])
                expect(names).toContain(adminTool)
            const dictation = tools.find(tool => tool.name === 'save_transcription_settings')
            expect(dictation?.requiresConfirmation({})).toBe(true)
            expect(dictation?.inputSchema).toMatchObject({
                properties: { model: { type: 'string' }, maxSeconds: { type: 'integer' } },
            })
            expect(
                tools.find(tool => tool.name === 'test_transcription_settings')?.annotations
                    .readOnlyHint
            ).toBe(true)
            expect(
                tools
                    .find(tool => tool.name === 'save_web_search_settings')
                    ?.requiresConfirmation({})
            ).toBe(true)
            // X quote posts are a runtime setting on the X application, reachable through MCP.
            const applicationUpdate = tools.find(
                tool => tool.name === 'update_provider_application_configuration'
            )
            expect(applicationUpdate?.requiresConfirmation({})).toBe(true)
            expect(JSON.stringify(applicationUpdate?.inputSchema)).toContain('quotePostsEnabled')
            expect(applicationUpdate?.description).toContain('quotePostsEnabled')
            const listPresetsTool = tools.find(tool => tool.name === 'list_channel_profile_presets')
            expect(listPresetsTool?.capability).toBe('project:read')
            expect(listPresetsTool?.annotations.readOnlyHint).toBe(true)
            const upgradeTool = tools.find(tool => tool.name === 'upgrade_channel_profile')
            expect(upgradeTool?.capability).toBe('channel:manage')
            expect(upgradeTool?.requiresConfirmation({})).toBe(true)

            for (const webhookWrite of [
                'create_webhook',
                'pause_webhook',
                'resume_webhook',
                'delete_webhook',
                'test_webhook',
                'redeliver_webhook_event',
            ]) {
                const tool = tools.find(item => item.name === webhookWrite)
                expect(tool?.capability).toBe('webhook:manage')
                expect(tool?.requiresConfirmation({})).toBe(true)
            }
            expect(
                tools.find(item => item.name === 'delete_webhook')?.annotations.destructiveHint
            ).toBe(true)
            expect(tools.find(item => item.name === 'list_webhooks')?.capability).toBe(
                'webhook:manage'
            )
            expect(tools.find(item => item.name === 'list_webhook_deliveries')?.capability).toBe(
                'webhook:manage'
            )

            // The notification inbox: the key owner's own notices, per project for a key
            // limited to some projects, and a write needs its confirmation.
            for (const noticeRead of [
                'list_user_notifications',
                'list_user_notification_preferences',
                'list_project_notifications',
                'list_project_notification_preferences',
            ]) {
                const tool = tools.find(item => item.name === noticeRead)
                expect(tool?.capability).toBe('notifications:read')
                expect(tool?.annotations.readOnlyHint).toBe(true)
            }
            for (const noticeWrite of [
                'mark_user_notification_read',
                'archive_user_notification',
                'update_user_notification_preference',
                'mark_project_notification_read',
                'archive_project_notification',
                'update_project_notification_preference',
            ]) {
                const tool = tools.find(item => item.name === noticeWrite)
                expect(tool?.capability).toBe('notifications:write')
                expect(tool?.requiresConfirmation({})).toBe(true)
            }
            expect(
                tools.find(item => item.name === 'list_project_notifications')?.inputSchema
            ).toMatchObject({ required: expect.arrayContaining(['projectId']) })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses callers without a valid key, browser origins and streams', async () => {
        const f = await setup()
        try {
            const initialize = {
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                    protocolVersion: '2025-06-18',
                    capabilities: {},
                    clientInfo: { name: 'x', version: '1' },
                },
            }
            const post = (headers: Record<string, string>) =>
                f.app.handle(
                    new Request(`${baseURL}/mcp`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', ...headers },
                        body: JSON.stringify(initialize),
                    })
                )
            const anonymous = await post({})
            expect(anonymous.status).toBe(401)
            expect(anonymous.headers.get('www-authenticate')).toContain('Bearer')
            expect((await post({ authorization: 'Bearer postdot_pat_invalid' })).status).toBe(401)

            const token = await f.apiKey({ name: 'Agent', projectIds: null })
            expect((await post({ authorization: `Bearer ${token}` })).status).toBe(200)
            expect(
                (await post({ authorization: `Bearer ${token}`, origin: 'https://evil.example' }))
                    .status
            ).toBe(403)
            expect(
                (await post({ authorization: `Bearer ${token}`, origin: 'http://localhost:5173' }))
                    .status
            ).toBe(200)
            for (const method of ['GET', 'DELETE'])
                expect((await f.app.handle(new Request(`${baseURL}/mcp`, { method }))).status).toBe(
                    405
                )
            // A session cookie alone never authenticates this surface.
            const cookie = (
                await f.app.handle(
                    new Request(`${baseURL}/api/auth/sign-in/email`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', origin: baseURL },
                        body: JSON.stringify({
                            email: 'agent@postdot.local',
                            password: 'correct-horse-battery-staple',
                        }),
                    })
                )
            ).headers.get('set-cookie')
            expect((await post({ cookie: cookie?.split(';', 1)[0] ?? '' })).status).toBe(401)
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('negotiates a per-request protocol version and answers discovery', async () => {
        const f = await setup()
        try {
            const token = await f.apiKey({ name: 'Agent', projectIds: null })
            const declare = (body: unknown, header?: string) =>
                f.app.handle(
                    new Request(`${baseURL}/mcp`, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            authorization: `Bearer ${token}`,
                            ...(header === undefined ? {} : { 'mcp-protocol-version': header }),
                        },
                        body: JSON.stringify(body),
                    })
                )
            const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' }

            const discover = await declare(
                { jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: meta } },
                '2026-07-28'
            )
            expect(discover.status).toBe(200)
            const discovered = (await discover.json()) as {
                result: {
                    resultType: string
                    supportedVersions: string[]
                    capabilities: Record<string, unknown>
                    _meta: Record<string, { name: string }>
                }
            }
            expect(discovered.result.resultType).toBe('complete')
            expect(discovered.result.supportedVersions).toContain('2026-07-28')
            expect(discovered.result.capabilities.tools).toBeDefined()
            expect(discovered.result._meta['io.modelcontextprotocol/serverInfo']?.name).toBe(
                'postdot'
            )

            // A version this installation does not speak is refused with the
            // list it does, so the client can retry instead of giving up.
            const unsupported = await declare(
                {
                    jsonrpc: '2.0',
                    id: 2,
                    method: 'server/discover',
                    params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } },
                },
                '1900-01-01'
            )
            expect(unsupported.status).toBe(400)
            const unsupportedBody = (await unsupported.json()) as {
                error: { code: number; data: { supported: string[]; requested: string } }
            }
            expect(unsupportedBody.error.code).toBe(-32022)
            expect(unsupportedBody.error.data.requested).toBe('1900-01-01')
            expect(unsupportedBody.error.data.supported).toContain('2026-07-28')

            const mismatched = await declare(
                { jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta: meta } },
                '2025-06-18'
            )
            expect(mismatched.status).toBe(400)
            expect(((await mismatched.json()) as { error: { code: number } }).error.code).toBe(
                -32020
            )

            // An unknown method is 404 for a declared modern version and stays a
            // JSON-RPC error with 200 for a handshake-era client.
            const modernUnknown = await declare(
                { jsonrpc: '2.0', id: 4, method: 'resources/list', params: { _meta: meta } },
                '2026-07-28'
            )
            expect(modernUnknown.status).toBe(404)
            expect(((await modernUnknown.json()) as { error: { code: number } }).error.code).toBe(
                -32601
            )
            const legacyUnknown = await declare(
                { jsonrpc: '2.0', id: 5, method: 'resources/list', params: {} },
                '2025-06-18'
            )
            expect(legacyUnknown.status).toBe(200)
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('tells a signing-in client which scopes the MCP address accepts', async () => {
        const f = await setup()
        try {
            const unsigned = await f.app.handle(
                new Request(`${baseURL}/mcp`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
                })
            )
            expect(unsigned.status).toBe(401)
            const challenge = unsigned.headers.get('www-authenticate') ?? ''
            const scope = /scope="([^"]+)"/u.exec(challenge)?.[1] ?? ''
            const requested = scope.split(' ').filter(Boolean)
            expect(requested).toContain('project:read')
            expect(requested).toContain('publication:manage')
            // The challenge never asks for more than consent can grant.
            expect(requested).not.toContain('instance:admin')
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('lists only the tools a key may use and runs them as the key owner', async () => {
        const f = await setup()
        try {
            const first = await f.project('First')
            const second = await f.project('Second')
            const readOnly = await f.apiKey({
                name: 'Reader',
                projectIds: [first],
                actionAccess: ['project:read'],
            })
            const reader = await connect(f.app, readOnly)
            await reader.connected
            const listed = (await reader.client.listTools()).tools
            expect(listed.length).toBeGreaterThan(10)
            expect(listed.every(tool => tool.annotations?.readOnlyHint === true)).toBe(true)

            const projects = await reader.client.callTool({ name: 'list_projects', arguments: {} })
            expect(projects.isError).toBe(false)
            const visible = (JSON.parse(textOf(projects)) as { projects: { id: string }[] })
                .projects
            expect(visible.map(project => project.id)).toEqual([first])

            const engagement = await reader.client.callTool({
                name: 'get_project_engagement',
                arguments: { projectId: first, days: 7 },
            })
            expect(JSON.parse(textOf(engagement))).toMatchObject({
                projectId: first,
                measuredPublications: 0,
                readings: [],
            })
            const search = await reader.client.callTool({
                name: 'search_postdot',
                arguments: { q: 'Agent Owner' },
            })
            expect(search.isError).toBe(false)
            expect(JSON.parse(textOf(search)).results).toEqual([
                expect.objectContaining({
                    kind: 'person',
                    entry: 'member',
                    scope: 'project',
                    scopeId: first,
                    title: 'Agent Owner',
                }),
            ])

            // A project outside the key's scope answers as if it did not exist.
            const hidden = await reader.client.callTool({
                name: 'list_project_channels',
                arguments: { projectId: second },
            })
            expect(hidden.isError).toBe(true)
            expect(textOf(hidden)).toContain('not_found')
            // A tool the key lacks is not callable even by name.
            expect(
                textOf(
                    await reader.client.callTool({
                        name: 'create_project_channel',
                        arguments: { projectId: first, name: 'Nope' },
                    })
                )
            ).toContain('channel:manage')
            await reader.client.close()

            const full = await connect(f.app, await f.apiKey({ name: 'Full', projectIds: null }))
            await full.connected
            const workspaces = await full.client.callTool({
                name: 'list_workspaces',
                arguments: {},
            })
            expect(workspaces.isError).toBe(false)
            expect(JSON.parse(textOf(workspaces)).workspaces.length).toBeGreaterThanOrEqual(1)

            const createdProject = await full.client.callTool({
                name: 'create_project',
                arguments: { name: 'MCP Created', timeZone: 'Europe/Paris' },
            })
            expect(createdProject.isError).toBe(false)
            const createdProjectId = (
                JSON.parse(textOf(createdProject)) as { project: { id: string; timeZone: string } }
            ).project.id
            expect(JSON.parse(textOf(createdProject)).project.timeZone).toBe('Europe/Paris')

            const updatedTz = await full.client.callTool({
                name: 'update_project_time_zone',
                arguments: { projectId: createdProjectId, timeZone: 'Asia/Tokyo' },
            })
            expect(updatedTz.isError).toBe(false)
            expect(JSON.parse(textOf(updatedTz)).timeZone).toBe('Asia/Tokyo')

            const invalidTz = await full.client.callTool({
                name: 'update_project_time_zone',
                arguments: { projectId: createdProjectId, timeZone: 'Mars/Olympus' },
            })
            expect(invalidTz.isError).toBe(true)

            const created = await full.client.callTool({
                name: 'create_project_channel',
                arguments: { projectId: second, name: 'Agent channel' },
            })
            expect(created.isError).toBe(false)
            const channels = await full.client.callTool({
                name: 'list_project_channels',
                arguments: { projectId: second },
            })
            expect(textOf(channels)).toContain('Agent channel')
            // Bad input is rejected locally and by the API contract.
            const unknown = await full.client.callTool({
                name: 'list_project_channels',
                arguments: { projectId: second, surprise: true },
            })
            expect(unknown.isError).toBe(true)
            await full.client.close()

            const scopedManage = await connect(
                f.app,
                await f.apiKey({
                    name: 'ScopedManage',
                    projectIds: [first],
                    actionAccess: ['project:read', 'project:manage'],
                })
            )
            await scopedManage.connected
            const blockedCreate = await scopedManage.client.callTool({
                name: 'create_project',
                arguments: { name: 'Blocked' },
            })
            expect(blockedCreate.isError).toBe(true)
            const allowedTz = await scopedManage.client.callTool({
                name: 'update_project_time_zone',
                arguments: { projectId: first, timeZone: 'America/New_York' },
            })
            expect(allowedTz.isError).toBe(false)
            await scopedManage.client.close()
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('does nothing for a call that can change delivery until it is confirmed', async () => {
        const f = await setup()
        try {
            const project = await f.project('Publishing')
            const channel = (
                (await (
                    await f.json(`/api/projects/${project}/channels`, { name: 'Destination' })
                ).json()) as { channel: { id: string } }
            ).channel.id
            const { client, connected } = await connect(
                f.app,
                await f.apiKey({ name: 'Publisher', projectIds: null })
            )
            await connected
            const post = (confirm?: true) => ({
                name: 'create_post',
                arguments: {
                    projectId: project,
                    title: 'Launch',
                    sourceContent: { body: { format: 'plain_text', text: 'Launch' }, media: [] },
                    publications: [
                        {
                            channelId: channel,
                            deliveryMode: 'manual',
                            scheduledAt: now + 48 * 3_600_000,
                        },
                    ],
                    ...(confirm === undefined ? {} : { confirm }),
                },
            })
            const refused = await client.callTool(post())
            expect(refused.isError).toBe(true)
            expect(textOf(refused)).toContain('confirm:true')
            // Publishing at once is the strongest case, and carries no time to look for.
            const atOnce = await client.callTool({
                name: 'create_post',
                arguments: {
                    ...post().arguments,
                    publications: [
                        { channelId: channel, deliveryMode: 'manual', publishNow: true },
                    ],
                },
            })
            expect(atOnce.isError).toBe(true)
            expect(textOf(atOnce)).toContain('confirm:true')
            const none = await client.callTool({
                name: 'list_publication_summaries',
                arguments: { projectId: project },
            })
            expect(JSON.parse(textOf(none)).publications).toEqual([])

            const accepted = await client.callTool(post(true))
            expect(accepted.isError).toBe(false)
            const saved = JSON.parse(textOf(accepted)) as {
                post: { id: string }
                publications: { id: string }[]
            }
            const composition = {
                projectId: project,
                postId: saved.post.id,
                expectedSourceRevision: 1,
                publications: [{ publicationId: saved.publications[0]!.id, expectedRevision: 1 }],
            }
            const reschedule = {
                ...composition,
                publications: [
                    { ...composition.publications[0], scheduledAt: now + 72 * 3_600_000 },
                ],
            }
            const timingRefused = await client.callTool({
                name: 'save_post_composition',
                arguments: reschedule,
            })
            expect(timingRefused.isError).toBe(true)
            expect(textOf(timingRefused)).toContain('confirm:true')
            const draftSaved = await client.callTool({
                name: 'save_post_composition',
                arguments: composition,
            })
            expect(draftSaved.isError).toBe(false)
            expect(JSON.parse(textOf(draftSaved)).publications[0].draft.revision).toBe(2)
            const timingSaved = await client.callTool({
                name: 'save_post_composition',
                arguments: {
                    ...reschedule,
                    confirm: true,
                    publications: [{ ...reschedule.publications[0], expectedRevision: 2 }],
                },
            })
            expect(timingSaved).toMatchObject({ isError: false })
            expect(JSON.parse(textOf(timingSaved)).publications[0].publication.scheduledAt).toBe(
                now + 72 * 3_600_000
            )
            const after = await client.callTool({
                name: 'list_publication_summaries',
                arguments: { projectId: project },
            })
            expect(JSON.parse(textOf(after)).publications).toHaveLength(1)

            // A draft needs no confirmation.
            const draft = await client.callTool({
                name: 'create_post',
                arguments: {
                    projectId: project,
                    title: 'Draft',
                    sourceContent: { body: { format: 'plain_text', text: 'Draft' }, media: [] },
                    publications: [{ channelId: channel, deliveryMode: 'manual' }],
                },
            })
            expect(draft.isError).toBe(false)
            await client.close()
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('exposes admin, access, workspace, API-key, provider-app, and non-OAuth connection tools with confirmation and anti-escalation', async () => {
        const f = await setup()
        try {
            const project = await f.project('Ops')
            const channel = (
                (await (
                    await f.json(`/api/projects/${project}/channels`, {
                        name: 'Webhook',
                        profile: {
                            id: 'custom-webhook',
                            version: 1,
                            profileHash: 'sha256:custom-webhook-profile-v1',
                            schemaHash: 'sha256:custom-webhook-schema-v1',
                            origin: 'custom',
                            contentSchema: {
                                $schema: 'https://json-schema.org/draft/2020-12/schema',
                                type: 'object',
                                properties: {
                                    body: { type: 'string', minLength: 1, maxLength: 1_000 },
                                },
                                required: ['body'],
                                additionalProperties: false,
                            },
                            fieldBindings: [
                                { id: 'body', semantic: 'primary_text', path: '/body' },
                            ],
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
                        },
                    })
                ).json()) as { channel: { id: string } }
            ).channel.id

            const admin = await connect(
                f.app,
                await f.apiKey({ name: 'AdminAgent', projectIds: null, actionAccess: null })
            )
            await admin.connected

            const listedAdmin = (await admin.client.listTools()).tools.map(t => t.name)
            expect(listedAdmin).toContain('create_access_member')
            expect(listedAdmin).toContain('create_user_api_key')
            expect(listedAdmin).toContain('create_workspace')
            expect(listedAdmin).toContain('get_labs_settings')
            const labs = await admin.client.callTool({ name: 'get_labs_settings' })
            expect(labs.isError).toBe(false)
            expect(JSON.parse(textOf(labs))).toMatchObject({
                browserReadiness: { state: 'not_configured' },
            })
            expect(listedAdmin).toContain('create_custom_http_publisher_connection')

            const unconfirmedMember = await admin.client.callTool({
                name: 'create_access_member',
                arguments: {
                    name: 'Worker Bot',
                    email: 'worker@postdot.local',
                    role: 'member',
                    apiKey: { name: 'Worker Key' },
                },
            })
            expect(unconfirmedMember.isError).toBe(true)
            expect(textOf(unconfirmedMember)).toContain('confirm:true')

            const createdMember = await admin.client.callTool({
                name: 'create_access_member',
                arguments: {
                    name: 'Worker Bot',
                    email: 'worker@postdot.local',
                    role: 'member',
                    apiKey: { name: 'Worker Key' },
                    confirm: true,
                },
            })
            expect(createdMember.isError).toBe(false)
            const createdMemberPayload = JSON.parse(textOf(createdMember)) as {
                membership: { userId: string; role: string }
                apiKey?: { token: string }
            }
            expect(createdMemberPayload.membership.role).toBe('member')
            expect(createdMemberPayload.apiKey?.token).toMatch(/^postdot_pat_/)

            const createdWorkspace = await admin.client.callTool({
                name: 'create_workspace',
                arguments: { name: 'Ops Team', confirm: true },
            })
            expect(createdWorkspace.isError).toBe(false)
            expect(JSON.parse(textOf(createdWorkspace)).workspace.name).toBe('Ops Team')

            const createdApp = await admin.client.callTool({
                name: 'create_provider_application_configuration',
                arguments: {
                    providerId: 'linkedin',
                    name: 'LinkedIn MCP App',
                    clientId: 'mcp-client-id',
                    clientSecret: 'mcp-client-secret',
                    confirm: true,
                },
            })
            expect(createdApp.isError).toBe(false)

            const connectedWebhook = await admin.client.callTool({
                name: 'create_custom_http_publisher_connection',
                arguments: {
                    projectId: project,
                    channelId: channel,
                    endpointUrl: 'https://hooks.example.test',
                    authentication: { kind: 'bearer' },
                    secret: 'webhook-signing-secret-with-at-least-32-chars',
                    confirm: true,
                },
            })
            expect(connectedWebhook.isError).toBe(false)

            // Anti-escalation through MCP: a bounded key cannot mint a wider key.
            const childKeyRes = await admin.client.callTool({
                name: 'create_user_api_key',
                arguments: {
                    name: 'Scoped Key Manager',
                    projectIds: [project],
                    actionAccess: ['project:read', 'api_key:manage'],
                    confirm: true,
                },
            })
            expect(childKeyRes.isError).toBe(false)
            const childToken = (JSON.parse(textOf(childKeyRes)) as { token: string }).token
            await admin.client.close()

            const bounded = await connect(f.app, childToken)
            await bounded.connected
            const boundedNames = (await bounded.client.listTools()).tools.map(t => t.name)
            expect(boundedNames).toContain('create_user_api_key')
            expect(boundedNames).not.toContain('list_access_members')
            expect(boundedNames).not.toContain('create_workspace')

            const escalated = await bounded.client.callTool({
                name: 'create_user_api_key',
                arguments: {
                    name: 'Escalated',
                    projectIds: null,
                    actionAccess: null,
                    confirm: true,
                },
            })
            expect(escalated.isError).toBe(true)
            await bounded.client.close()

            // A key restricted to selected projects never sees instance/workspace admin tools even with actionAccess: null.
            const selectedAll = await connect(
                f.app,
                await f.apiKey({ name: 'SelectedAll', projectIds: [project], actionAccess: null })
            )
            await selectedAll.connected
            const selectedNames = (await selectedAll.client.listTools()).tools.map(t => t.name)
            expect(selectedNames).not.toContain('list_access_members')
            expect(selectedNames).not.toContain('create_workspace')
            expect(selectedNames).not.toContain('get_workspace')
            await selectedAll.client.close()
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('lists shipped channel profile presets and upgrades outdated channels with confirmation', async () => {
        const f = await setup()
        try {
            const projectId = await f.project('Profile Upgrades')
            const channel = (
                (await (
                    await f.json(`/api/projects/${projectId}/channels`, {
                        name: 'DEV Blog',
                        profile: 'devto',
                    })
                ).json()) as { channel: { id: string; profileVersionId: string } }
            ).channel

            await f.database.sql
                .statement(
                    `update channel_profile_versions
                     set version = ?1,
                         profile_json = ?2,
                         profile_hash = ?3,
                         schema_hash = ?4
                     where id = ?5`
                )
                .run(
                    devtoArticleV1ChannelProfile.version,
                    JSON.stringify(devtoArticleV1ChannelProfile),
                    devtoArticleV1ChannelProfile.profileHash,
                    devtoArticleV1ChannelProfile.schemaHash,
                    channel.profileVersionId
                )

            const reader = await connect(
                f.app,
                await f.apiKey({
                    name: 'Profile Reader',
                    projectIds: [projectId],
                    actionAccess: ['project:read'],
                })
            )
            await reader.connected
            const readerToolNames = (await reader.client.listTools()).tools.map(tool => tool.name)
            expect(readerToolNames).toContain('list_channel_profile_presets')
            expect(readerToolNames).toContain('get_channel_profile_state')
            expect(readerToolNames).not.toContain('upgrade_channel_profile')

            const presetsResult = await reader.client.callTool({
                name: 'list_channel_profile_presets',
                arguments: {},
            })
            expect(presetsResult.isError).toBe(false)
            const presets = (
                JSON.parse(textOf(presetsResult)) as {
                    presets: { id: string; version: number }[]
                }
            ).presets
            expect(presets.find(preset => preset.id === 'devto')?.version).toBe(2)
            expect(presets.find(preset => preset.id === 'x')?.version).toBe(5)

            const beforeState = await reader.client.callTool({
                name: 'get_channel_profile_state',
                arguments: { projectId, channelId: channel.id },
            })
            expect(beforeState.isError).toBe(false)
            expect(JSON.parse(textOf(beforeState))).toMatchObject({
                active: { profileId: 'devto', version: 1 },
                shippedPreset: { id: 'devto', version: 2 },
                upgradeAvailable: true,
            })

            expect(
                textOf(
                    await reader.client.callTool({
                        name: 'upgrade_channel_profile',
                        arguments: { projectId, channelId: channel.id, confirm: true },
                    })
                )
            ).toContain('channel:manage')
            await reader.client.close()

            const manager = await connect(
                f.app,
                await f.apiKey({
                    name: 'Channel Manager',
                    projectIds: [projectId],
                    actionAccess: ['project:read', 'channel:manage'],
                })
            )
            await manager.connected
            const unconfirmed = await manager.client.callTool({
                name: 'upgrade_channel_profile',
                arguments: { projectId, channelId: channel.id },
            })
            expect(unconfirmed.isError).toBe(true)
            expect(textOf(unconfirmed)).toContain('confirm:true')

            const upgraded = await manager.client.callTool({
                name: 'upgrade_channel_profile',
                arguments: { projectId, channelId: channel.id, confirm: true },
            })
            expect(upgraded.isError).toBe(false)
            const upgradedBody = JSON.parse(textOf(upgraded)) as {
                upgraded: boolean
                shippedPreset: { id: string; version: number }
                profile: {
                    version: number
                    profile: { contentSchema: { properties: Record<string, unknown> } }
                }
                assessment: { currentProfileVersion: number; proposedProfileVersion: number } | null
            }
            expect(upgradedBody.upgraded).toBe(true)
            expect(upgradedBody.shippedPreset).toEqual({ id: 'devto', version: 2 })
            expect(upgradedBody.profile.version).toBe(2)
            expect(upgradedBody.profile.profile.contentSchema.properties).toHaveProperty('tags')
            expect(upgradedBody.profile.profile.contentSchema.properties).toHaveProperty(
                'description'
            )
            expect(upgradedBody.assessment).toMatchObject({
                currentProfileVersion: 1,
                proposedProfileVersion: 2,
            })

            const afterState = await manager.client.callTool({
                name: 'get_channel_profile_state',
                arguments: { projectId, channelId: channel.id },
            })
            expect(afterState.isError).toBe(false)
            expect(JSON.parse(textOf(afterState))).toMatchObject({
                active: { profileId: 'devto', version: 2 },
                shippedPreset: { id: 'devto', version: 2 },
                upgradeAvailable: false,
            })

            const secondUpgrade = await manager.client.callTool({
                name: 'upgrade_channel_profile',
                arguments: { projectId, channelId: channel.id, confirm: true },
            })
            expect(secondUpgrade.isError).toBe(false)
            expect(JSON.parse(textOf(secondUpgrade))).toMatchObject({
                upgraded: false,
                assessment: null,
                shippedPreset: { id: 'devto', version: 2 },
            })
            await manager.client.close()
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('is absent when a deployment turns it off', async () => {
        const { app, database } = await createFixture({ mcp: { enabled: false } })
        try {
            const response = await app.handle(
                new Request(`${baseURL}/mcp`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: '{}',
                })
            )
            expect(response.status).toBe(404)
        } finally {
            await closeTestDatabase(database)
        }
    })
})

it('uploads identity image bytes through MCP using the same API normalization and authorization', async () => {
    const f = await setup()
    const projectId = await f.project('MCP identity')
    const token = await f.apiKey({
        name: 'Identity editor',
        capabilities: ['project:read', 'project:manage'],
        projectIds: [projectId],
    })
    const { client } = await connect(f.app, token)
    try {
        // cspell:disable-next-line
        const png =
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII='
        const uploaded = await client.callTool({
            name: 'upload_project_image',
            arguments: { projectId, base64: png },
        })
        expect(uploaded.isError).toBe(false)
        expect(JSON.parse(textOf(uploaded))).toMatchObject({
            project: {
                imageSource: 'upload',
                imageUrl: expect.stringMatching(/^\/api\/identity-images\/[a-f0-9]{64}$/),
            },
        })
        const refused = await client.callTool({
            name: 'upload_project_image',
            arguments: { projectId, base64: 'AAAA' },
        })
        expect(refused.isError).toBe(true)
        const removed = await client.callTool({
            name: 'remove_project_image',
            arguments: { projectId },
        })
        expect(removed.isError).toBe(false)
    } finally {
        await client.close()
        await closeTestDatabase(f.database)
    }
})

it('manages assistant provider connections through MCP without exposing secrets', async () => {
    const f = await setup()
    const token = await f.apiKey({
        name: 'Installation admin',
        capabilities: ['instance:admin'],
    })
    const { client } = await connect(f.app, token)
    const provider = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch() {
            return new Response(
                `data: ${JSON.stringify({
                    id: 'test-ok',
                    object: 'chat.completion.chunk',
                    model: 'qwen3:8b',
                    created: 1,
                    choices: [
                        {
                            index: 0,
                            delta: { role: 'assistant', content: 'OK' },
                            finish_reason: 'stop',
                        },
                    ],
                })}\n\ndata: [DONE]\n\n`,
                { headers: { 'content-type': 'text/event-stream' } }
            )
        },
    })
    try {
        const created = await client.callTool({
            name: 'create_assistant_connection',
            arguments: {
                confirm: true,
                provider: 'openai-compatible',
                label: 'Local Ollama',
                baseUrl: `${provider.url}v1`,
                models: [{ id: 'qwen3:8b', note: 'Local' }],
                apiKey: 'secret-local-token',
                defaultModel: 'qwen3:8b',
            },
        })
        expect(created.isError).toBe(false)
        const createdPayload = JSON.parse(textOf(created)) as {
            connection: { id: string; hasApiKey: boolean; label: string }
        }
        expect(createdPayload.connection).toMatchObject({
            label: 'Local Ollama',
            hasApiKey: true,
        })
        expect(textOf(created)).not.toContain('secret-local-token')

        const listed = await client.callTool({
            name: 'list_assistant_connections',
            arguments: {},
        })
        expect(listed.isError).toBe(false)
        expect(JSON.parse(textOf(listed))).toMatchObject({
            defaultConnectionId: createdPayload.connection.id,
            defaultModel: 'qwen3:8b',
            connections: [{ id: createdPayload.connection.id, hasApiKey: true }],
        })

        const tested = await client.callTool({
            name: 'test_assistant_connection',
            arguments: {
                connectionId: createdPayload.connection.id,
                provider: 'openai-compatible',
                baseUrl: `${provider.url}v1`,
                model: 'qwen3:8b',
            },
        })
        expect(tested.isError).toBe(false)
        expect(JSON.parse(textOf(tested))).toMatchObject({ ok: true, model: 'qwen3:8b' })

        const updated = await client.callTool({
            name: 'update_assistant_connection',
            arguments: {
                confirm: true,
                id: createdPayload.connection.id,
                provider: 'openai-compatible',
                label: 'Updated Ollama',
                baseUrl: `${provider.url}v1`,
                enabled: true,
                models: [{ id: 'qwen3:8b' }, { id: 'llama3.3' }],
            },
        })
        expect(updated.isError).toBe(false)
        expect(JSON.parse(textOf(updated))).toMatchObject({
            connection: { label: 'Updated Ollama', hasApiKey: true },
        })

        const deleted = await client.callTool({
            name: 'delete_assistant_connection',
            arguments: { confirm: true, id: createdPayload.connection.id },
        })
        expect(deleted.isError).toBe(false)
        expect(JSON.parse(textOf(deleted))).toMatchObject({
            deletedId: createdPayload.connection.id,
            affectedConversations: 0,
        })
    } finally {
        await provider.stop(true)
        await client.close()
        await closeTestDatabase(f.database)
    }
})

it('reads project guidelines with project read access and requires confirmation for writes', async () => {
    const f = await setup()
    const projectId = await f.project('Editorial')
    const reader = await connect(f.app, await f.apiKey({ actionAccess: ['project:read'] }))
    const manager = await connect(
        f.app,
        await f.apiKey({ actionAccess: ['guidelines:read', 'guidelines:write'] })
    )
    try {
        expect((await reader.client.listTools()).tools.map(tool => tool.name)).toContain(
            'get_project_guidelines'
        )
        expect((await reader.client.listTools()).tools.map(tool => tool.name)).not.toContain(
            'save_project_guideline'
        )
        const input = { projectId, topic: 'tone', statement: 'Write in a warm, direct tone.' }
        const unconfirmed = await manager.client.callTool({
            name: 'save_project_guideline',
            arguments: input,
        })
        expect(unconfirmed.isError).toBe(true)
        const made = await manager.client.callTool({
            name: 'save_project_guideline',
            arguments: { ...input, confirm: true },
        })
        expect(made.isError).toBe(false)
        const { id: guidelineId } = JSON.parse(textOf(made)) as { id: string }
        const listed = await reader.client.callTool({
            name: 'get_project_guidelines',
            arguments: { projectId },
        })
        expect(listed.isError).toBe(false)
        expect(textOf(listed)).toContain(input.statement)
        const removed = await manager.client.callTool({
            name: 'delete_project_guideline',
            arguments: { projectId, guidelineId, confirm: true },
        })
        expect(removed.isError).toBe(false)
    } finally {
        await reader.client.close()
        await manager.client.close()
        await closeTestDatabase(f.database)
    }
})

it('exposes comment reading and reply tools through MCP according to API-key capabilities', async () => {
    const f = await setup()
    const projectId = await f.project('MCP comments')
    const readToken = await f.apiKey({
        name: 'Comment reader',
        actionAccess: ['project:read'],
        projectIds: [projectId],
    })
    const dispatchToken = await f.apiKey({
        name: 'Comment dispatcher',
        actionAccess: ['project:read', 'publication:manage', 'publication:dispatch'],
        projectIds: [projectId],
    })
    const reader = await connect(f.app, readToken)
    const dispatcher = await connect(f.app, dispatchToken)
    try {
        const readTools = (await reader.client.listTools()).tools.map(tool => tool.name)
        expect(readTools).toContain('get_publication_comments')
        expect(readTools).toContain('list_project_inbox_comments')
        expect(readTools).toContain('get_publication_replies')
        expect(readTools).not.toContain('refresh_publication_comments')
        expect(readTools).not.toContain('send_publication_reply')

        const dispatchTools = (await dispatcher.client.listTools()).tools
        const names = dispatchTools.map(tool => tool.name)
        expect(names).toContain('get_publication_comments')
        expect(names).toContain('refresh_publication_comments')
        expect(names).toContain('get_publication_replies')
        expect(names).toContain('send_publication_reply')

        const commentsTool = dispatchTools.find(tool => tool.name === 'get_publication_comments')
        expect(commentsTool?.description).toContain('untrusted external data')
        const inboxTool = dispatchTools.find(tool => tool.name === 'list_project_inbox_comments')
        expect(inboxTool?.description).toContain('untrusted external data')
    } finally {
        await reader.client.close()
        await dispatcher.client.close()
        await closeTestDatabase(f.database)
    }
})

it('offers the shared Assistant conversation tools within a key ceiling and its Labs switch', async () => {
    const f = await setup()
    const reader = await connect(
        f.app,
        await f.apiKey({ name: 'Conversation reader', actionAccess: ['conversation:read'] })
    )
    const manager = await connect(
        f.app,
        await f.apiKey({ name: 'Conversation manager', actionAccess: ['conversation:manage'] })
    )
    try {
        // The Labs switch is off: discovery hides every shared tool, and a direct call is
        // unknown, so an agent never sees a surface that cannot answer.
        const hiddenTools = (await reader.client.listTools()).tools.map(tool => tool.name)
        expect(hiddenTools.some(name => name.includes('shared'))).toBe(false)
        await expect(
            reader.client.callTool({
                name: 'list_shared_assistant_conversations',
                arguments: {},
            })
        ).rejects.toThrow('Unknown tool')

        await f.database.sql
            .statement(
                `insert into installation_labs_settings
                    (feature_id, scope_type, scope_id, enabled, updated_at)
                 values ('shared-assistant-conversations', 'installation', 'default', 1, 1)
                 on conflict (feature_id, scope_type, scope_id) do update set enabled = 1`
            )
            .run()

        const readTools = (await reader.client.listTools()).tools.map(tool => tool.name)
        expect(readTools).toContain('list_shared_assistant_conversations')
        expect(readTools).toContain('search_shared_assistant_conversations')
        expect(readTools).toContain('get_shared_assistant_conversation_status')
        // Marking notices read is a read of the inbox, so the same capability reaches it.
        expect(readTools).toContain('read_shared_assistant_mentions')
        expect(readTools).not.toContain('create_shared_assistant_conversation')
        expect(readTools).not.toContain('decide_shared_assistant_effect')

        const manageTools = (await manager.client.listTools()).tools.map(tool => tool.name)
        expect(manageTools).toContain('update_shared_assistant_conversation')
        expect(manageTools).toContain('delete_shared_assistant_conversation')
        const remove = (confirmConversationId: string) =>
            manager.client.callTool({
                name: 'delete_shared_assistant_conversation',
                arguments: {
                    conversationId: 'absent',
                    revision: 1,
                    confirm: true,
                    confirmConversationId,
                },
            })
        expect(JSON.parse(textOf(await remove('other'))).error.code).toBe('confirmation_required')
        expect(JSON.parse(textOf(await remove('absent'))).error.code).toBe('not_found')
        // Creating and posting need conversation:write, and approval is opt-in: managing
        // never implies either of them.
        expect(manageTools).not.toContain('create_shared_assistant_conversation')
        expect(manageTools).not.toContain('send_shared_assistant_message')
        expect(manageTools).not.toContain('decide_shared_assistant_effect')

        const listed = await reader.client.callTool({
            name: 'list_shared_assistant_conversations',
            arguments: {},
        })
        expect(JSON.parse(textOf(listed))).toEqual({ conversations: [] })
        for (const partial of [{ conversationId: 'one' }, { position: 1 }]) {
            const refused = await reader.client.callTool({
                name: 'read_shared_assistant_mentions',
                arguments: partial,
            })
            expect(refused.isError).toBe(true)
            expect(JSON.parse(textOf(refused)).error.code).toBe('invalid_mention')
        }
        const marked = await reader.client.callTool({
            name: 'read_shared_assistant_mentions',
            arguments: {},
        })
        expect(JSON.parse(textOf(marked))).toEqual({ marked: 0 })
    } finally {
        await reader.client.close()
        await manager.client.close()
        await closeTestDatabase(f.database)
    }
})

it('lists the everyday tools and lets an agent find and run the others with the same rights', async () => {
    const f = await setup()
    try {
        const first = await f.project('First')
        const second = await f.project('Second')
        const full = await connect(
            f.app,
            await f.apiKey({ name: 'Full', projectIds: null }),
            '/mcp'
        )
        const listed = (await full.client.listTools()).tools
        const names = listed.map(tool => tool.name)
        expect(names).toContain('create_post')
        expect(names).toContain('find_tools')
        expect(names).not.toContain('create_webhook')
        // The reason for the short list: what an assistant reads before its first word.
        expect(JSON.stringify(listed).length).toBeLessThan(80_000)

        const find = async (query: string) =>
            (
                JSON.parse(
                    textOf(await full.client.callTool({ name: 'find_tools', arguments: { query } }))
                ) as { tools: { name: string; readOnly: boolean; inputSchema: object }[] }
            ).tools
        const finds = async (query: string) => (await find(query)).map(tool => tool.name)
        expect(await finds('invite someone to a project')).toContain('create_project_invitation')
        expect(await finds('pause webhooks')).toContain('pause_webhook')
        expect(await finds('time zone of the project')).toContain('update_project_time_zone')
        expect(await finds('delete a post')).toContain('delete_post')
        expect(await finds('recurring post')).toContain('set_publication_recurrence')
        const [rename] = await find('rename project')
        expect(rename).toMatchObject({ name: 'rename_project', readOnly: false })
        expect(rename?.inputSchema).toHaveProperty('properties.projectId')

        const run = (name: string, tool: string, input?: Record<string, unknown>) =>
            full.client.callTool({ name, arguments: { name: tool, arguments: input } })
        const read = await run('run_read_tool', 'list_project_members', { projectId: first })
        expect(read.isError).toBe(false)
        const refused = await run('run_read_tool', 'rename_project', {
            projectId: first,
            name: 'X',
        })
        expect(refused.isError).toBe(true)
        expect(textOf(refused)).toContain('Nothing was run')
        const renamed = await run('run_tool', 'rename_project', { projectId: first, name: 'Tides' })
        expect(renamed.isError).toBe(false)
        // The confirmation of a tool holds however it is reached.
        const unconfirmed = await run('run_tool', 'delete_project', {
            projectId: second,
            fingerprint: 'unread',
        })
        expect(unconfirmed.isError).toBe(true)
        expect(textOf(unconfirmed)).toContain('confirm:true')
        // A client that kept the long list in mind goes on working.
        const direct = await full.client.callTool({
            name: 'list_project_members',
            arguments: { projectId: first },
        })
        expect(direct.isError).toBe(false)

        const reader = await connect(
            f.app,
            await f.apiKey({ name: 'Reader', projectIds: [first], actionAccess: ['project:read'] }),
            '/mcp'
        )
        const readerNames = (await reader.client.listTools()).tools.map(tool => tool.name)
        expect(readerNames).toContain('run_read_tool')
        expect(readerNames).not.toContain('run_tool')
        const beyond = await reader.client.callTool({
            name: 'run_tool',
            arguments: { name: 'rename_project', arguments: { projectId: first, name: 'No' } },
        })
        expect(beyond.isError).toBe(true)
        expect(textOf(beyond)).toContain('project:manage')
        await reader.client.close()
        await full.client.close()
    } finally {
        await closeTestDatabase(f.database)
    }
})

it('lets an agent make a design from words and look at it', async () => {
    const designRenderer = createDesignRenderer({ command: designRendererCommand(undefined)! })
    const f = await setup({ designRenderer })
    const { client, connected } = await connect(
        f.app,
        await f.apiKey({ name: 'Designer', projectIds: null }),
        '/mcp'
    )
    try {
        await connected
        const projectId = await f.project('Posters')
        const composed = await client.callTool({
            name: 'compose_image_design',
            arguments: {
                projectId,
                name: 'Low tide',
                changes: [
                    { do: 'page', color: '#0b3d3a' },
                    {
                        do: 'add',
                        layer: { kind: 'text', text: 'Low tide', color: '#ffffff' },
                        place: { x: 'center', y: 'middle' },
                    },
                ],
            },
        })
        expect(composed.isError).toBe(false)
        const { design } = JSON.parse(textOf(composed)) as { design: { id: string } }
        const seen = await client.callTool({
            name: 'see_image_design',
            arguments: { projectId, designId: design.id, edge: 256 },
        })
        const [picture] = seen.content as { type: string; mimeType: string; data: string }[]
        expect(picture).toMatchObject({ type: 'image', mimeType: 'image/png' })
        expect(Buffer.from(picture!.data, 'base64').readUInt32BE(16)).toBe(256)
    } finally {
        await client.close()
        designRenderer.stop()
        await closeTestDatabase(f.database)
    }
}, 20_000)

it('introspects key scope, lists accepted arguments on unknown keys, and refuses manual first comments with 409', async () => {
    const f = await setup()
    const { client, connected } = await connect(
        f.app,
        await f.apiKey({ name: 'Honest MCP agent', projectIds: null }),
        '/mcp'
    )
    try {
        await connected
        const found = await client.callTool({
            name: 'find_tools',
            arguments: { query: 'api key scope permissions' },
        })
        expect(found.isError).toBe(false)
        expect(textOf(found)).toContain('get_current_api_key_access')

        const keyInfo = await client.callTool({
            name: 'run_read_tool',
            arguments: { name: 'get_current_api_key_access', arguments: {} },
        })
        expect(keyInfo.isError).toBe(false)
        expect(textOf(keyInfo)).toContain('Honest MCP agent')

        const badArg = await client.callTool({
            name: 'create_project_channel',
            arguments: { bogusField: true },
        })
        expect(badArg.isError).toBe(true)
        expect(textOf(badArg)).toContain('Unknown argument: bogusField')
        expect(textOf(badArg)).toContain('Accepted arguments:')

        const projectId = await f.project('Atelier')
        const createdChannel = await client.callTool({
            name: 'create_project_channel',
            arguments: { projectId, name: 'Mastodon' },
        })
        const channelId = (JSON.parse(textOf(createdChannel)) as { channel: { id: string } })
            .channel.id
        const createdPost = await client.callTool({
            name: 'create_post',
            arguments: {
                projectId,
                sourceContent: { body: { format: 'plain_text', text: 'Hello' }, media: [] },
                publications: [{ channelId, deliveryMode: 'manual' }],
            },
        })
        const publicationId = (
            JSON.parse(textOf(createdPost)) as { publications: { id: string }[] }
        ).publications[0]!.id
        const manualFirstComment = await client.callTool({
            name: 'save_publication_first_comment',
            arguments: {
                projectId,
                publicationId,
                text: 'Follow up',
                delaySeconds: 0,
                expectedRevision: 0,
                confirm: true,
            },
        })
        expect(manualFirstComment.isError).toBe(true)
        expect(JSON.parse(textOf(manualFirstComment))).toMatchObject({
            error: {
                code: 'conflict',
                message:
                    'Prepared first comments require automatic delivery on a connected channel that supports them',
            },
        })
        const missingFirstComment = await client.callTool({
            name: 'save_publication_first_comment',
            arguments: {
                projectId,
                publicationId: '00000000-0000-4000-8000-000000000000',
                text: 'Follow up',
                delaySeconds: 0,
                expectedRevision: 0,
                confirm: true,
            },
        })
        expect(missingFirstComment.isError).toBe(true)
        expect(JSON.parse(textOf(missingFirstComment))).toMatchObject({
            error: { code: 'not_found', message: 'Publication not found' },
        })
    } finally {
        await client.close()
        await closeTestDatabase(f.database)
    }
})
