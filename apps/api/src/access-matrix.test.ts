import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createAgenticAutomationStore,
    createInstallationLabsSettingsStore,
    createInstallationSecuritySettingsStore,
    createNotificationStore,
    createOAuthStore,
    createSharedAssistantConversationStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createBlankDocument } from '@postdot/image-model'

import { createApp } from './app'
import { sha256Hex } from './modules/oauth/crypto'
import { createPublisherRuntime } from './modules/publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000

type App = ReturnType<typeof createApp>

interface Cred {
    readonly name: string
    readonly cookie?: string
    readonly token?: string
}

async function signUp(app: App, email: string, name: string) {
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
    const body = (await response.json()) as { user: { id: string } }
    return {
        userId: body.user.id,
        cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? '',
    }
}

async function apiCall(
    app: App,
    method: string,
    path: string,
    cred: Cred,
    body?: unknown
): Promise<{ status: number; text: string }> {
    const headers = new Headers({ origin: baseURL })
    if (cred.cookie) headers.set('cookie', cred.cookie)
    if (cred.token) headers.set('authorization', `Bearer ${cred.token}`)
    let payload: string | undefined
    if (body !== undefined) {
        headers.set('content-type', 'application/json')
        payload = JSON.stringify(body)
    } else if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
        headers.set('content-type', 'application/json')
        payload = '{}'
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2_000)
    try {
        const res = await app.handle(
            new Request(`${baseURL}${path}`, {
                method,
                headers,
                body: payload,
                signal: controller.signal,
            })
        )
        const ct = res.headers.get('content-type') ?? ''
        if (ct.includes('text/event-stream')) {
            await res.body?.cancel().catch(() => {})
            return { status: res.status, text: '' }
        }
        const text = await res.text()
        return { status: res.status, text }
    } finally {
        clearTimeout(timer)
    }
}

function synthesizeFromSchema(
    schema: Record<string, unknown> | undefined,
    ids: Readonly<Record<string, string>>,
    propName = '',
    depth = 0
): unknown {
    if (!schema || depth > 6) return 'value'
    if (schema.const !== undefined) return schema.const
    if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0]
    if (Array.isArray(schema.anyOf)) {
        const nonNull = (schema.anyOf as Record<string, unknown>[]).find(s => s.type !== 'null')
        return synthesizeFromSchema(
            nonNull ?? (schema.anyOf[0] as Record<string, unknown>),
            ids,
            propName,
            depth + 1
        )
    }
    if (Array.isArray(schema.oneOf)) {
        const nonNull = (schema.oneOf as Record<string, unknown>[]).find(s => s.type !== 'null')
        return synthesizeFromSchema(
            nonNull ?? (schema.oneOf[0] as Record<string, unknown>),
            ids,
            propName,
            depth + 1
        )
    }
    if (Array.isArray(schema.allOf)) {
        const merged: Record<string, unknown> = {}
        for (const part of schema.allOf as Record<string, unknown>[]) {
            const synthesized = synthesizeFromSchema(part, ids, propName, depth + 1)
            if (typeof synthesized === 'object' && synthesized !== null) {
                Object.assign(merged, synthesized)
            }
        }
        return merged
    }
    if (schema.type === 'boolean') return true
    if (schema.type === 'integer' || schema.type === 'number') {
        return typeof schema.minimum === 'number' ? schema.minimum : 1
    }
    if (schema.type === 'string') {
        if (propName in ids) return ids[propName]
        if (propName === 'timeZone') return 'Europe/Paris'
        if (propName.toLowerCase().includes('email')) return 'test@example.com'
        if (propName.toLowerCase().includes('url')) return 'https://example.com/hook'
        if (propName === 'color' || String(schema.pattern ?? '').includes('#')) return '#ffffff'
        if (String(schema.pattern ?? '').includes('https://')) return 'https://example.com/feed.xml'
        const min = typeof schema.minLength === 'number' ? schema.minLength : 1
        return 'test'.padEnd(Math.max(min, 4), 'x')
    }
    if (schema.type === 'array') {
        if (propName === 'channelIds' && ids.channelId) return [ids.channelId]
        if (propName === 'tagIds' && ids.tagId) return [ids.tagId]
        if (propName === 'projectIds' && ids.projectId) return [ids.projectId]
        const min = typeof schema.minItems === 'number' ? schema.minItems : 1
        const item = synthesizeFromSchema(
            schema.items as Record<string, unknown> | undefined,
            ids,
            propName.replace(/s$/, ''),
            depth + 1
        )
        return Array.from({ length: Math.max(min, 1) }, () => item)
    }
    if (schema.type === 'object' || schema.properties) {
        const out: Record<string, unknown> = {}
        const req = new Set<string>(
            Array.isArray(schema.required) ? (schema.required as string[]) : []
        )
        const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>
        for (const [k, v] of Object.entries(props)) {
            if (req.has(k) || Object.keys(props).length <= 3) {
                out[k] = synthesizeFromSchema(v, ids, k, depth + 1)
            }
        }
        return out
    }
    return 'value'
}

/** Intentionally public routes that return 2xx to an unauthenticated caller. */
const publicRouteAllowlist = new Set<string>([
    'GET /api/extension/studio-frame',
    'GET /health',
    'GET /ready',
    'GET /robots.txt',
    'GET /api/version',
    'GET /openapi',
    'GET /openapi/json',
    'GET /api/instance/status',
    'GET /api/recovery/status',
    'GET /.well-known/oauth-authorization-server',
    'GET /.well-known/oauth-protected-resource',
    'GET /.well-known/oauth-protected-resource/mcp',
    'GET /oauth/bluesky/client-metadata.json',
    'GET /api/auth/*',
])

/** Authenticated routes that return 2xx to signed-in callers, verified for zero cross-tenant markers. */
const globalReadableRoutes = new Set<string>([
    'GET /api/access',
    'GET /api/access/key',
    'GET /api/account',
    'GET /api/account/profile',
    'GET /api/agent-onboarding',
    'GET /api/api-keys',
    'POST /api/api-keys',
    'GET /api/assistant',
    'GET /api/assistant/composer-assist/status',
    'GET /api/assistant/composer-assist/preference',
    'GET /api/assistant/memories',
    'GET /api/assistant/memories/export',
    'GET /api/assistant/memories/status',
    'GET /api/assistant/memory-settings',
    'GET /api/assistant/search',
    'GET /api/assistant/shared/conversations',
    'GET /api/assistant/shared/inbox',
    'POST /api/assistant/shared/inbox/read',
    'GET /api/assistant/shared/mentions',
    'GET /api/assistant/shared/models',
    'GET /api/assistant/shared/search',
    'GET /api/analytics/provider-metrics',
    'GET /api/categories',
    'GET /api/channel-profile-presets',
    'GET /api/gif/availability',
    'GET /api/labs',
    'GET /api/notification-preferences',
    'GET /api/notifications',
    'GET /api/notifications/events',
    'GET /api/oauth/grants',
    'GET /api/onboarding-checklist',
    'GET /api/project-overviews',
    'GET /api/projects',
    'GET /api/resource-removals',
    'GET /api/search',
    'GET /api/update-notice',
    'GET /api/updates/notice',
    'GET /api/user/notification-settings',
    'DELETE /api/user/notification-settings/channels/:channel',
    'GET /api/user/push-devices',
    'GET /api/workspaces',
])

/** Workspace-level GET routes readable by plain workspace members, verified for zero P1A markers. */
const workspaceMemberReadableRoutes = new Set<string>([
    'GET /api/workspaces/:workspaceId',
    'GET /api/workspaces/:workspaceId/analytics',
    'GET /api/workspaces/:workspaceId/channels',
    'GET /api/workspaces/:workspaceId/clients',
    'GET /api/workspaces/:workspaceId/clients/:clientId/share-links',
    'GET /api/workspaces/:workspaceId/connection-health',
    'GET /api/workspaces/:workspaceId/teams',
    'GET /api/workspaces/:workspaceId/teams/:teamId/members',
])

/** Routes explicitly exempt from the mandatory 2FA setup gate. */
const twoFactorExemptRoutes = new Set<string>([
    'GET /api/access',
    'GET /api/account',
    'GET /api/account/profile',
    'POST /api/access/invitations/accept',
])

/**
 * Explicit reasons why a write route is not in the owner-proven valid-body table.
 * Any NEW write route that is neither owner-proven nor matched here FAILS the test.
 */
const unprovenWriteReasonPatterns: ReadonlyArray<{
    readonly match: RegExp
    readonly reason: string
}> = [
    {
        match: /\/publisher\/|\/oauth\/|\/connect\/|\/provider-setup\/|\/provider-applications\//,
        reason: 'Requires external OAuth/provider network exchange or application credentials',
    },
    {
        match: /\/browser\/|\/api\/assistant\/browser/,
        reason: 'Requires external browser sidecar process',
    },
    {
        match: /\/post-versions|\/voice(\/:noteId\/answer)?$/,
        reason: 'A choice among texts, and what follows from several, covered by voice.test.ts',
    },
    {
        match: /\/methods\/(try|preview|readings|:methodId\/answer)$/,
        reason: 'Needs a model, the public web or a proposal, covered by methods.test.ts',
    },
    {
        match: /\/api\/assistant\/(?!shared\/|memories|memory-settings)/,
        reason: 'Requires configured LLM/transcription provider runtime',
    },
    {
        match: /\/api\/assistant\/memories|\/api\/assistant\/memory-settings|\/api\/assistant\/shared\/conversations\/:conversationId/,
        reason: 'User-scoped memory or stateful shared-conversation turn/participant mutation covered by module tests',
    },
    {
        match: /\/api\/settings\/|\/api\/diagnostics\/|\/api\/recovery\/|\/api\/update-notice|\/api\/instance\/push-identity\/rotate/,
        reason: 'Installation-level operator setting/backup/recovery/diagnostics/push-identity action',
    },
    {
        match: /\/api\/account\/|\/api\/access\/|\/api\/api-keys|\/api\/agent-onboarding|\/api\/onboarding-checklist|\/api\/user\/|\/api\/notifications|\/api\/notification-preferences/,
        reason: 'Self-account, user notification, or instance-admin route covered by dedicated tests',
    },
    {
        match: /\/api\/workspaces|\/api\/categories|\/api\/exports\/import|^POST \/api\/projects$/,
        reason: 'Workspace/project/category creation or archive import route covered by module tests',
    },
    {
        match: /\/media\/|\/image$|\/image\/|\/website$|\/exports$|\/feeds|\/sources|\/webhooks|\/past-posts|\/gif/,
        reason: 'Requires binary upload, external DNS/HTTPS fetch, or media store setup',
    },
    {
        match: /\/services\/(?:github|notion|google-drive|slack)\//,
        reason: 'Requires an exchange with GitHub, Notion, Slack or Google Drive, covered by source-routes.test.ts',
    },
    {
        match: /\/review\/|\/share\/|\/demo\//,
        reason: 'Public token-bearing or demo-mode route covered by dedicated tests',
    },
    {
        match: /\/lifecycle|\/trash|\/archive|\/restore|\/permanently|\/publish|\/schedule|\/cancel|\/retry|\/approve|\/reject|\/promote|\/move|\/remote|\/first-comment|\/replies|\/comments|\/adoptions|\/review-links|\/connection-links|\/profile|\/cadence|\/sharing|\/pending-quotes|\/import-csv|\/marketing|\/analytics|\/assistant-instruction|\/inbox|\/approvals|\/turns|\/messages|\/join|\/leave|\/stop|\/run|\/client$|\/members|\/invitations|\/user-grants|\/team-grants|\/links-page|\/posts\/:postId\/publications|\/publications\/:publicationId|\/image-designs|\/campaigns|\/utm-preview|\/category$|\/attachments|\/management$|\/composition$|\/duplicate$|\/destinations$|\/purge$|\/bulk-edit$|\/email-alerts$|\/notifications\/|\/notification-preferences\/|\/policy$|\/publication-composer-draft$|^DELETE \/api\/projects\/:projectId\//,
        reason: 'Stateful workflow, destructive transition, or provider-coupled project mutation covered by module tests',
    },
]

function reasonForUnprovenWrite(key: string): string | null {
    for (const entry of unprovenWriteReasonPatterns) {
        if (entry.match.test(key)) return entry.reason
    }
    return null
}

describe('systematic HTTP & MCP access control matrix', () => {
    it('enforces isolation, owner-proven writes, refusal of identifiers of another project, and MCP parity', async () => {
        const opened = await openTestDatabase()
        try {
            const database = opened.database
            const publisher = createPublisherRuntime(database, {
                apiOrigin: baseURL,
                webOrigin: 'http://localhost:5173',
                publisherEncryptionKey: new Uint8Array(32).fill(7),
                publisherEncryptionKeyId: 'test-v1',
            })
            const access = createAccessStore(database, { now: () => now })
            const securitySettings = createInstallationSecuritySettingsStore(database, {
                now: () => now,
            })
            const labsSettings = createInstallationLabsSettingsStore(database, { now: () => now })
            const oauth = createOAuthStore(database)
            const auth = createAuth(database, {
                baseURL,
                secret,
                access,
                allowAdditionalSignups: true,
            })
            const app = createApp({
                auth,
                access,
                securitySettings,
                labsSettings,
                oauth,
                database,
                publisher,
                accountOrigins: [baseURL],
                manualStore: { now: () => now },
                notifications: createNotificationStore(database, { now: () => now + 1_000 }),
            })

            await labsSettings.write([
                { id: 'shared-assistant-conversations', enabled: true },
                { id: 'assistant-browser', enabled: true },
            ])

            // 1. Seed users and isolate workspaces & roles.
            const owner1 = await signUp(app, 'owner1@postdot.local', 'Owner One')
            const sameWsMember = await signUp(app, 'samews@postdot.local', 'Same WS Member')
            const otherWsUser = await signUp(app, 'otherws@postdot.local', 'Other WS User')
            const viewerUser = await signUp(app, 'viewer@postdot.local', 'Viewer User')
            const disabledUser = await signUp(app, 'disabled@postdot.local', 'Disabled User')
            const pending2faUser = await signUp(app, 'pending2fa@postdot.local', 'Pending 2FA')

            const createProject = async (cookie: string, name: string, workspaceId?: string) => {
                const res = await apiCall(
                    app,
                    'POST',
                    '/api/projects',
                    { name: 'seed', cookie },
                    { name, ...(workspaceId ? { workspaceId } : {}) }
                )
                expect(res.status).toBe(201)
                return (JSON.parse(res.text) as { project: { id: string; workspaceId: string } })
                    .project
            }

            const p1a = await createProject(owner1.cookie, 'MARKER_P1A_PROJECT')
            const w1Id = p1a.workspaceId
            const p1b = await createProject(owner1.cookie, 'Project 1B', w1Id)

            const w2Res = await apiCall(
                app,
                'POST',
                '/api/workspaces',
                { name: 'seed', cookie: owner1.cookie },
                { name: 'Workspace Two' }
            )
            expect(w2Res.status).toBe(201)
            const w2Id = (JSON.parse(w2Res.text) as { workspace: { id: string } }).workspace.id
            const w2 = (await access.getWorkspace(w2Id))!
            const w1 = (await access.getWorkspace(w1Id))!

            for (const uid of [
                sameWsMember.userId,
                otherWsUser.userId,
                viewerUser.userId,
                disabledUser.userId,
                pending2faUser.userId,
            ]) {
                await apiCall(
                    app,
                    'PATCH',
                    `/api/access/members/${uid}`,
                    { name: 'admin', cookie: owner1.cookie },
                    { role: 'member' }
                )
            }
            for (const uid of [
                sameWsMember.userId,
                viewerUser.userId,
                disabledUser.userId,
                pending2faUser.userId,
            ]) {
                await database.sql
                    .statement(
                        `update member set role = 'member' where user_id = ?1 and organization_id = ?2`
                    )
                    .run(uid, w1.organizationId)
            }
            await database.sql
                .statement(`delete from member where user_id = ?1 and organization_id = ?2`)
                .run(otherWsUser.userId, w1.organizationId)
            await auth.api.addMember({
                body: {
                    organizationId: w2.organizationId,
                    userId: otherWsUser.userId,
                    role: 'owner',
                },
            })
            await createProject(otherWsUser.cookie, 'Project 2A', w2Id)
            await createProject(otherWsUser.cookie, 'Project 2B', w2Id)

            // sameWsMember is owner on P1B (so all P1B routes pass middleware) and has NO access to P1A.
            await access.grantProjectUserAccess({
                projectId: p1b.id,
                userId: sameWsMember.userId,
                role: 'owner',
                actorUserId: owner1.userId,
            })
            await access.grantProjectUserAccess({
                projectId: p1a.id,
                userId: viewerUser.userId,
                role: 'viewer',
                actorUserId: owner1.userId,
            })
            await access.grantProjectUserAccess({
                projectId: p1a.id,
                userId: disabledUser.userId,
                role: 'editor',
                actorUserId: owner1.userId,
            })
            await access.grantProjectUserAccess({
                projectId: p1a.id,
                userId: pending2faUser.userId,
                role: 'editor',
                actorUserId: owner1.userId,
            })

            const pickId = (
                res: { status: number; text: string },
                key: string,
                fallback: string
            ) => {
                if (res.status < 200 || res.status >= 300) return fallback
                const parsed = JSON.parse(res.text) as Record<string, unknown>
                const nested = parsed[key] as { id?: string } | undefined
                return (
                    (typeof parsed.id === 'string' ? parsed.id : undefined) ??
                    nested?.id ??
                    fallback
                )
            }

            // 2. Seed rich objects with planted markers in P1A (and baseline objects in P1B).
            const chRes = await apiCall(
                app,
                'POST',
                `/api/projects/${p1a.id}/channels`,
                { name: 'seed', cookie: owner1.cookie },
                { name: 'MARKER_P1A_CHANNEL' }
            )
            expect(chRes.status).toBe(201)
            const channelId = pickId(chRes, 'channel', 'ch-missing')

            const postRes = await apiCall(
                app,
                'POST',
                `/api/projects/${p1a.id}/posts`,
                { name: 'seed', cookie: owner1.cookie },
                {
                    title: 'MARKER_P1A_POST_TITLE',
                    sourceContent: {
                        body: { text: 'MARKER_P1A_POST_BODY', format: 'plain_text' },
                        media: [],
                    },
                    publications: [{ channelId, deliveryMode: 'manual' }],
                }
            )
            expect(postRes.status).toBe(201)
            const postParsed = JSON.parse(postRes.text) as {
                post: { id: string }
                publications: Array<{ id: string }>
            }
            const postId = postParsed.post.id
            const publicationId = postParsed.publications[0]!.id

            const tagId = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/projects/${p1a.id}/tags`,
                    { name: 'seed', cookie: owner1.cookie },
                    { name: 'MARKER_P1A_TAG' }
                ),
                'tag',
                'tag-1'
            )
            const ideaId = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/projects/${p1a.id}/ideas`,
                    { name: 'seed', cookie: owner1.cookie },
                    {
                        title: 'MARKER_P1A_IDEA',
                        sourceContent: {
                            body: { text: 'MARKER_P1A_IDEA_BODY', format: 'plain_text' },
                            media: [],
                        },
                    }
                ),
                'post',
                'idea-1'
            )
            const guidelineId = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/projects/${p1a.id}/guidelines`,
                    { name: 'seed', cookie: owner1.cookie },
                    {
                        statement: 'MARKER_P1A_GUIDELINE',
                        topic: 'tone',
                    }
                ),
                'guideline',
                'guide-1'
            )
            const signatureId = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/projects/${p1a.id}/signatures`,
                    { name: 'seed', cookie: owner1.cookie },
                    { text: 'MARKER_P1A_SIGNATURE' }
                ),
                'signature',
                'sig-1'
            )
            const setId = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/projects/${p1a.id}/channel-sets`,
                    { name: 'seed', cookie: owner1.cookie },
                    { name: 'MARKER_P1A_SET', channelIds: [channelId] }
                ),
                'channelSet',
                'set-1'
            )
            const designId = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/projects/${p1a.id}/image-designs`,
                    { name: 'seed', cookie: owner1.cookie },
                    {
                        name: 'MARKER_P1A_DESIGN',
                        document: JSON.stringify(createBlankDocument()),
                    }
                ),
                'design',
                'design-1'
            )
            const seedOwner = { name: 'seed', cookie: owner1.cookie }
            const projectPath = `/api/projects/${p1a.id}`
            expect(
                (
                    await apiCall(app, 'PATCH', projectPath + '/marketing', seedOwner, {
                        enabled: true,
                    })
                ).status
            ).toBe(200)
            const campaignId = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/projects/${p1a.id}/campaigns`,
                    { name: 'seed', cookie: owner1.cookie },
                    { name: 'MARKER_P1A_CAMPAIGN' }
                ),
                'campaign',
                'camp-1'
            )
            const commentId = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/projects/${p1a.id}/posts/${postId}/comments`,
                    { name: 'seed', cookie: owner1.cookie },
                    { body: 'MARKER_P1A_COMMENT' }
                ),
                'comment',
                'comment-1'
            )
            const clientId = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/workspaces/${w1Id}/clients`,
                    { name: 'seed', cookie: owner1.cookie },
                    { name: 'MARKER_W1_CLIENT' }
                ),
                'client',
                'client-1'
            )
            const shareLinkId = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/projects/${p1a.id}/share-links`,
                    { name: 'seed', cookie: owner1.cookie },
                    { label: 'MARKER_P1A_SHARE', expiresInDays: 7 }
                ),
                'link',
                'share-1'
            )
            const sharedConvStore = createSharedAssistantConversationStore(database)
            const convId =
                (await sharedConvStore.create(
                    { userId: owner1.userId },
                    {
                        title: 'MARKER_P1A_CONV',
                        connectionId: 'conn-1',
                        model: 'model-1',
                        reasoningLevel: null,
                        scope: { kind: 'project', projectId: p1a.id },
                    },
                    now
                )) ?? 'conv-1'
            const autoStore = createAgenticAutomationStore(database, { now: () => now })
            const auto = await autoStore.createAutomation({
                projectId: p1a.id,
                ownerUserId: owner1.userId,
                name: 'MARKER_P1A_AUTO',
                instructions: 'MARKER_P1A_AUTO_INSTRUCTIONS',
                triggerKind: 'manual',
                eventKind: null,
                schedule: null,
                allowedActions: ['draft'],
                channelIds: [channelId],
                maxActionsPerRun: 5,
                perRunTokenCap: null,
                model: null,
            })

            // Seed P1B channel & post for cross-ID body tests.
            const c1b = pickId(
                await apiCall(
                    app,
                    'POST',
                    `/api/projects/${p1b.id}/channels`,
                    { name: 'seed', cookie: sameWsMember.cookie },
                    { name: 'C1B' }
                ),
                'channel',
                'c1b'
            )
            const post1bRes = JSON.parse(
                (
                    await apiCall(
                        app,
                        'POST',
                        `/api/projects/${p1b.id}/posts`,
                        { name: 'seed', cookie: sameWsMember.cookie },
                        {
                            title: 'Post 1B',
                            sourceContent: {
                                body: { text: 'Body 1B', format: 'plain_text' },
                                media: [],
                            },
                            publications: [{ channelId: c1b, deliveryMode: 'manual' }],
                        }
                    )
                ).text
            ) as { post: { id: string }; publications: Array<{ id: string }> }
            const post1b = post1bRes.post.id
            const pub1b = post1bRes.publications[0]!.id

            // 3. Mint API keys and OAuth token, then disable disabledUser.
            const mintKey = async (cookie: string, body: Record<string, unknown>) => {
                const res = await apiCall(
                    app,
                    'POST',
                    '/api/api-keys',
                    { name: 'seed', cookie },
                    body
                )
                expect(res.status).toBe(201)
                return (JSON.parse(res.text) as { token: string }).token
            }
            const ownerFullKey = await mintKey(owner1.cookie, {
                name: 'Owner Full Key',
                autonomy: 'full',
                administration: true,
            })
            const otherProjectKey = await mintKey(owner1.cookie, {
                name: 'P1B Scoped Key',
                projectIds: [p1b.id],
            })
            const narrowCapKey = await mintKey(owner1.cookie, {
                name: 'Narrow Cap Key',
                projectIds: [p1a.id],
                actionAccess: ['notifications:read'],
            })
            const disabledApiKey = await mintKey(disabledUser.cookie, { name: 'Disabled Key' })

            const issueGrant = async (userId: string, clientId: string, capabilities: string[]) => {
                const token = `postdot_oat_${crypto.randomUUID().replaceAll('-', '')}`
                const grantId = crypto.randomUUID()
                await database.sql
                    .statement(
                        `insert into oauth_grants
                     (id, user_id, client_id, client_name, project_ids, capabilities, scope, resource, created_at)
                     values (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7, ?8)`
                    )
                    .run(
                        grantId,
                        userId,
                        clientId,
                        JSON.stringify([p1a.id]),
                        JSON.stringify(capabilities),
                        capabilities.join(' '),
                        baseURL,
                        now
                    )
                await oauth.issueTokenPair({
                    id: crypto.randomUUID(),
                    grantId,
                    familyId: crypto.randomUUID(),
                    accessHash: sha256Hex(token),
                    refreshHash: null,
                    accessExpiresAt: now + 3_600_000,
                    refreshExpiresAt: null,
                    now,
                })
                return { token, grantId }
            }
            const { token: disabledOAuthToken, grantId } = await issueGrant(
                disabledUser.userId,
                'postdot-cli',
                ['project:read', 'publication:manage']
            )
            const extensionId = 'a'.repeat(32)
            const extensionOrigin = `chrome-extension://${extensionId}`
            await oauth.registerClient({
                clientId: 'panel',
                name: 'Panel',
                redirectUris: [`https://${extensionId}.chromiumapp.org/`],
                tokenEndpointAuthMethod: 'none',
                grantTypes: ['authorization_code'],
                responseTypes: ['code'],
                clientSecretHash: null,
                registrationTokenHash: null,
                createdAt: now,
            })
            const extension = await issueGrant(owner1.userId, 'panel', [
                'project:read',
                'browser:lend',
            ])

            expect(
                (
                    await apiCall(
                        app,
                        'PATCH',
                        `/api/access/members/${disabledUser.userId}`,
                        { name: 'admin', cookie: owner1.cookie },
                        { state: 'disabled' }
                    )
                ).status
            ).toBe(200)

            const p1aMarkers = [
                'MARKER_P1A_PROJECT',
                'MARKER_P1A_CHANNEL',
                'MARKER_P1A_POST_TITLE',
                'MARKER_P1A_POST_BODY',
                'MARKER_P1A_TAG',
                'MARKER_P1A_IDEA',
                'MARKER_P1A_GUIDELINE',
                'MARKER_P1A_SIGNATURE',
                'MARKER_P1A_SET',
                'MARKER_P1A_DESIGN',
                'MARKER_P1A_CAMPAIGN',
                'MARKER_P1A_COMMENT',
                'MARKER_P1A_SHARE',
                'MARKER_P1A_CONV',
                'MARKER_P1A_AUTO',
                p1a.id,
                channelId,
                postId,
                publicationId,
            ]
            const w1Markers = [...p1aMarkers, 'MARKER_W1_CLIENT']

            const paramValues: Record<string, string> = {
                projectId: p1a.id,
                workspaceId: w1Id,
                channelId,
                postId,
                publicationId,
                tagId,
                ideaId,
                guidelineId,
                signatureId,
                setId,
                channelSetId: setId,
                designId,
                campaignId,
                commentId,
                clientId,
                shareLinkId,
                conversationId: convId,
                automationId: auto.id,
                userId: owner1.userId,
                memberId: owner1.userId,
                keyId: 'key-nonexistent',
                grantId,
                assetId: 'asset-nonexistent',
                intentId: 'intent-nonexistent',
                webhookId: 'webhook-nonexistent',
                feedId: 'feed-nonexistent',
                notificationId: 'notification-nonexistent',
                teamId: 'team-nonexistent',
                invitationId: 'inv-nonexistent',
                requestId: 'req-nonexistent',
                token: 'invalid-token-value',
                ticket: 'invalid-ticket-value',
                id: 'nonexistent-id',
                name: 'nonexistent.tar',
                sha256: '0'.repeat(64),
                provider: 'linkedin',
                providerId: 'linkedin',
                slug: 'nonexistent-slug',
                file: 'missing.woff2',
                tabId: 'tab-1',
                sessionName: 'default',
            }

            const resolvePath = (template: string, overrides?: Record<string, string>) => {
                const map = overrides ? { ...paramValues, ...overrides } : paramValues
                return template
                    .replace(/:([A-Za-z0-9_]+)/g, (_, name: string) => map[name] ?? 'test-id')
                    .replace(/\*$/, 'unknown')
            }

            const rawRoutes = (
                app as unknown as { routes: Array<{ method: string; path: string }> }
            ).routes
            const seen = new Set<string>()
            const routes: Array<{
                method: string
                template: string
                key: string
                resolved: string
            }> = []
            for (const route of rawRoutes) {
                const method = route.method.toUpperCase()
                if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) continue
                if (route.path.includes('/browser/stream')) continue
                if (route.path.startsWith('/api/auth/')) continue
                if (route.path === '/api/instance/bootstrap' || route.path === '/mcp') continue
                const key = `${method} ${route.path}`
                if (seen.has(key)) continue
                seen.add(key)
                let resolved = resolvePath(route.path)
                if (
                    route.path === '/api/search' ||
                    route.path === '/api/assistant/search' ||
                    route.path === '/api/assistant/shared/search'
                ) {
                    resolved += '?q=MARKER_P1A'
                }
                routes.push({ method, template: route.path, key, resolved })
            }

            const principals: Record<string, Cred> = {
                owner: { name: 'owner', cookie: owner1.cookie },
                nobody: { name: 'nobody' },
                otherWorkspace: { name: 'otherWorkspace', cookie: otherWsUser.cookie },
                sameWorkspaceOtherProject: {
                    name: 'sameWorkspaceOtherProject',
                    cookie: sameWsMember.cookie,
                },
                viewer: { name: 'viewer', cookie: viewerUser.cookie },
                disabledKey: { name: 'disabledKey', token: disabledApiKey },
                disabledOAuth: { name: 'disabledOAuth', token: disabledOAuthToken },
                disabledSession: { name: 'disabledSession', cookie: disabledUser.cookie },
                otherProjectKey: { name: 'otherProjectKey', token: otherProjectKey },
                narrowCapKey: { name: 'narrowCapKey', token: narrowCapKey },
            }

            const findings: string[] = []
            const checkMarkers = (
                who: string,
                key: string,
                text: string,
                markers: readonly string[]
            ) => {
                for (const marker of markers) {
                    if (text.includes(marker)) {
                        findings.push(`LEAK [${who}] ${key} leaked marker ${marker}`)
                        break
                    }
                }
            }

            // =========================================================================
            // PART A: Owner-proven valid-body HTTP write matrix
            // A valid request must be refused for unauthorized callers and succeed for its owner.
            // =========================================================================
            const openapi = (await (
                await app.handle(new Request(`${baseURL}/openapi/json`))
            ).json()) as {
                paths: Record<
                    string,
                    Record<
                        string,
                        {
                            requestBody?: {
                                content?: {
                                    'application/json'?: { schema?: Record<string, unknown> }
                                }
                            }
                        }
                    >
                >
            }

            interface ProvenWriteCase {
                readonly key: string
                readonly authorized?: Cred
                readonly method: string
                readonly path: string
                readonly body?: unknown
                /** Viewers may use read-only operations such as CSV column detection. */
                readonly viewerForbidden?: boolean
            }

            const seed = async (path: string, body: unknown) => {
                const response = await apiCall(
                    app,
                    'POST',
                    projectPath + '/' + path,
                    seedOwner,
                    body
                )
                expect(response.status, path).toBe(201)
                return JSON.parse(response.text)
            }
            const sourceContent = {
                body: { text: 'A scheduled post', format: 'plain_text' },
                media: [],
            }
            const makeDraft = async (scheduledAt?: number) => {
                const made = await seed('posts', {
                    title: 'Working copy',
                    sourceContent,
                    publications: [{ channelId, deliveryMode: 'manual', scheduledAt }],
                })
                return {
                    postId: made.post.id as string,
                    publicationId: made.publications[0].id as string,
                }
            }
            const draft = await makeDraft()
            const planned = await makeDraft(now + 3600000)
            const disposable = await makeDraft()
            const spareChannel = await seed('channels', { name: 'Archive this channel' })
            const spareComment = await seed(`posts/${postId}/comments`, { body: 'Edit me' })
            const spareGuide = await seed('guidelines', {
                topic: 'tone',
                statement: 'A short note',
            })
            const spareMethod = await seed('methods', {
                name: 'Ours',
                lines: ['One thing for each post.', 'No countdown.'],
            })
            const spareSet = await seed('channel-sets', {
                name: 'Spare set',
                channelIds: [channelId],
            })
            const spareSignature = await seed('signatures', { text: 'A short signature' })
            const review = await seed(`publications/${publicationId}/review-links`, {
                reviewerName: 'Reader',
                expiresInDays: 7,
            })
            const change = (
                method: string,
                suffix: string,
                body?: unknown,
                values?: Record<string, string>
            ): ProvenWriteCase => {
                const template = '/api/projects/:projectId/' + suffix
                return {
                    key: method + ' ' + template,
                    method,
                    path: resolvePath(template, values),
                    body,
                }
            }
            const approverDraft = await makeDraft()
            const rejectDraft = await makeDraft()
            const requestBody = { expectedDraftRevision: 1, proposedScheduledAt: now + 3600000 }
            for (const item of [approverDraft, rejectDraft]) {
                const requested = await apiCall(
                    app,
                    'POST',
                    projectPath + '/publications/' + item.publicationId + '/approval-request',
                    { name: 'writer', token: ownerFullKey },
                    requestBody
                )
                expect(requested.status).toBe(201)
            }
            const manual = await makeDraft(now)
            const trash = await makeDraft()
            expect(
                (await apiCall(app, 'DELETE', projectPath + '/posts/' + trash.postId, seedOwner))
                    .status
            ).toBe(200)
            const composition = await makeDraft()
            const addChannel = await makeDraft()
            const removeChannel = await makeDraft()
            const ask = await makeDraft()
            const otherChannel = await seed('channels', { name: 'Second destination' })
            const spareAuto = await seed('automations', {
                name: 'Retire me',
                instructions: 'Draft a post',
                triggerKind: 'manual',
                allowedActions: ['draft'],
                channelIds: [channelId],
            })
            const spareMember = await signUp(app, 'membership@postdot.local', 'Project editor')
            const grantee = await signUp(app, 'grant@postdot.local', 'Grant recipient')
            for (const person of [spareMember, grantee]) {
                await database.sql
                    .statement(
                        "update member set role = 'member' where user_id = ?1 and organization_id = ?2"
                    )
                    .run(person.userId, w1.organizationId)
            }
            const member = await access.grantProjectUserAccess({
                projectId: p1a.id,
                userId: spareMember.userId,
                role: 'editor',
                actorUserId: owner1.userId,
            })
            const workspacePath = `/api/workspaces/${w1Id}`
            const workspaceSeed = async (path: string, body: unknown) => {
                const response = await apiCall(
                    app,
                    'POST',
                    workspacePath + '/' + path,
                    seedOwner,
                    body
                )
                expect(response.status, path).toBe(201)
                return JSON.parse(response.text)
            }
            const { team } = await workspaceSeed('teams', { name: 'Editors' })
            const { client } = await workspaceSeed('clients', { name: 'Other client' })
            const clientShare = { kind: 'calendar', label: 'Planning', expiresInDays: 7 }
            const { link } = await workspaceSeed(`clients/${clientId}/share-links`, clientShare)
            const workspaceWrite = (
                method: string,
                suffix: string,
                body?: unknown,
                values?: Record<string, string>
            ): ProvenWriteCase => {
                const template = '/api/workspaces/:workspaceId/' + suffix
                return {
                    key: method + ' ' + template,
                    method,
                    path: resolvePath(template, { teamId: team.id, ...values }),
                    body,
                }
            }
            const retiredProject = await createProject(owner1.cookie, 'Project to retire', w1Id)
            const retirement = { projectId: retiredProject.id }
            const provenWriteCases: ProvenWriteCase[] = [
                change('PUT', 'links-page', { revision: 0, content: { title: 'Project links' } }),
                change('POST', 'links-page/preview', { content: { title: 'An updated title' } }),
                change('POST', 'lifecycle/archive', undefined, retirement),
                change('POST', 'lifecycle/restore', undefined, retirement),
                change('DELETE', 'lifecycle', undefined, retirement),

                {
                    key: 'POST /api/extension/studio-frame',
                    method: 'POST',
                    path: '/api/extension/studio-frame',
                    body: { origin: extensionOrigin },
                    authorized: { name: 'extension', token: extension.token },
                },

                {
                    key: 'PATCH /api/projects/:projectId',
                    method: 'PATCH',
                    path: `/api/projects/${p1a.id}`,
                    body: { name: 'MARKER_P1A_PROJECT', timeZone: 'Europe/Paris' },
                },
                {
                    key: 'PUT /api/projects/:projectId/name',
                    method: 'PUT',
                    path: `/api/projects/${p1a.id}/name`,
                    body: { name: 'MARKER_P1A_PROJECT' },
                },
                {
                    key: 'POST /api/projects/:projectId/channels',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/channels`,
                    body: { name: 'Temp Channel' },
                },
                {
                    key: 'PATCH /api/projects/:projectId/channels/:channelId',
                    method: 'PATCH',
                    path: `/api/projects/${p1a.id}/channels/${channelId}`,
                    body: { name: 'MARKER_P1A_CHANNEL', expectedRevision: 1 },
                },
                {
                    key: 'POST /api/projects/:projectId/channels/find-slots',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/channels/find-slots`,
                    body: { channelIds: [channelId], from: new Date(now).toISOString(), count: 1 },
                    viewerForbidden: false,
                },
                {
                    key: 'POST /api/projects/:projectId/posts',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/posts`,
                    body: {
                        title: 'Temp Post',
                        sourceContent: {
                            body: { text: 'Temp body', format: 'plain_text' },
                            media: [],
                        },
                        publications: [{ channelId, deliveryMode: 'manual' }],
                    },
                },
                {
                    key: 'PATCH /api/projects/:projectId/posts/:postId',
                    method: 'PATCH',
                    path: `/api/projects/${p1a.id}/posts/${postId}`,
                    body: {
                        expectedSourceRevision: 1,
                        sourceContent: {
                            body: { text: 'MARKER_P1A_POST_BODY', format: 'plain_text' },
                            media: [],
                        },
                    },
                },
                {
                    key: 'PUT /api/projects/:projectId/posts/:postId/assignee',
                    method: 'PUT',
                    path: `/api/projects/${p1a.id}/posts/${postId}/assignee`,
                    body: { assigneeUserId: owner1.userId },
                },
                {
                    key: 'POST /api/projects/:projectId/tags',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/tags`,
                    body: { name: 'Temp Tag' },
                },
                {
                    key: 'PATCH /api/projects/:projectId/tags/:tagId',
                    method: 'PATCH',
                    path: `/api/projects/${p1a.id}/tags/${tagId}`,
                    body: { name: 'MARKER_P1A_TAG' },
                },
                {
                    key: 'POST /api/projects/:projectId/ideas',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/ideas`,
                    body: {
                        title: 'Temp Idea',
                        sourceContent: {
                            body: { text: 'Temp idea body', format: 'plain_text' },
                            media: [],
                        },
                    },
                },
                {
                    key: 'POST /api/projects/:projectId/guidelines',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/guidelines`,
                    body: { statement: 'Temp guideline', topic: 'tone' },
                },
                {
                    key: 'PATCH /api/projects/:projectId/guidelines/:guidelineId',
                    method: 'PATCH',
                    path: `/api/projects/${p1a.id}/guidelines/${guidelineId}`,
                    body: { statement: 'MARKER_P1A_GUIDELINE', topic: 'tone', revision: 1 },
                },
                {
                    key: 'POST /api/projects/:projectId/methods',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/methods`,
                    body: { name: 'Ours', lines: ['One thing for each post.', 'No countdown.'] },
                },
                {
                    key: 'POST /api/projects/:projectId/methods/propose',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/methods/propose`,
                    body: { name: 'Ours', lines: ['One thing for each post.', 'No countdown.'] },
                },
                {
                    key: 'POST /api/projects/:projectId/voice/language',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/voice/language`,
                    body: { statement: 'The posts are in French.', basis: 'in French please' },
                },
                {
                    key: 'POST /api/projects/:projectId/signatures',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/signatures`,
                    body: { text: 'Temp signature' },
                },
                {
                    key: 'PATCH /api/projects/:projectId/signatures/:signatureId',
                    method: 'PATCH',
                    path: `/api/projects/${p1a.id}/signatures/${signatureId}`,
                    body: { text: 'MARKER_P1A_SIGNATURE', revision: 1 },
                },
                {
                    key: 'POST /api/projects/:projectId/channel-sets',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/channel-sets`,
                    body: { name: 'Temp Set', channelIds: [channelId] },
                },
                {
                    key: 'PATCH /api/projects/:projectId/channel-sets/:setId',
                    method: 'PATCH',
                    path: `/api/projects/${p1a.id}/channel-sets/${setId}`,
                    body: { name: 'MARKER_P1A_SET', channelIds: [channelId], revision: 1 },
                },
                {
                    key: 'POST /api/projects/:projectId/share-links',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/share-links`,
                    body: { label: 'Temp Share', expiresInDays: 7 },
                },
                {
                    key: 'POST /api/projects/:projectId/automations',
                    method: 'POST',
                    path: `/api/projects/${p1a.id}/automations`,
                    body: {
                        name: 'Temp Auto',
                        instructions: 'Draft a post',
                        triggerKind: 'manual',
                        allowedActions: ['draft'],
                        channelIds: [channelId],
                    },
                },
                {
                    key: 'PATCH /api/projects/:projectId/automations/:automationId',
                    method: 'PATCH',
                    path: `/api/projects/${p1a.id}/automations/${auto.id}`,
                    body: { name: 'MARKER_P1A_AUTO' },
                },
                {
                    key: 'POST /api/assistant/shared/conversations',
                    method: 'POST',
                    path: '/api/assistant/shared/conversations',
                    body: {
                        title: 'Temp Shared Conv',
                        connectionId: 'conn-1',
                        model: 'model-1',
                        projectId: p1a.id,
                    },
                },
                change('PUT', 'policy', { latePostLimitMinutes: 15 }),
                change('PATCH', 'category', { categoryId: null }),
                change('PATCH', 'client', { clientId }),
                change('PATCH', 'marketing', { enabled: true }),
                change('POST', 'campaigns', { name: 'Summer' }),
                change('PATCH', 'campaigns/:campaignId', { name: 'Updated campaign' }),
                change('PATCH', 'posts/:postId/marketing', { campaignId, utmOptOut: true }),
                change('POST', 'tags/:tagId/archive'),
                change('POST', 'tags/:tagId/restore'),
                change('PUT', 'publications/:publicationId/tags', { tagIds: [tagId] }),
                change('PATCH', 'publications/bulk-edit', {
                    postIds: [postId],
                    removeTagIds: [tagId],
                }),
                change('POST', 'posts/:postId/comments', { body: 'New comment' }),
                change(
                    'PATCH',
                    'posts/:postId/comments/:commentId',
                    { body: 'Edited comment' },
                    { commentId: spareComment.comment.id }
                ),
                change(
                    'POST',
                    'posts/:postId/comments/:commentId/resolution',
                    { resolved: true },
                    { commentId: spareComment.comment.id }
                ),
                change('DELETE', 'posts/:postId/comments/:commentId', undefined, {
                    commentId: spareComment.comment.id,
                }),
                change('POST', 'posts/:postId/duplicate'),
                change('POST', 'publications/:publicationId/duplicate'),
                {
                    ...change('POST', 'posts/import-csv/detect', { csv: 'text\nShort message' }),
                    viewerForbidden: false,
                },
                change('POST', 'posts/import-csv', {
                    csv: 'text\nShort message',
                    defaultChannelIds: [channelId],
                    dryRun: false,
                }),
                change('POST', 'publications/:publicationId/review-links', {
                    reviewerName: 'Another reader',
                    expiresInDays: 7,
                }),
                change(
                    'DELETE',
                    'publications/:publicationId/review-links/:reviewLinkId',
                    undefined,
                    { reviewLinkId: review.link.id }
                ),
                change(
                    'PATCH',
                    'publications/:publicationId/draft',
                    { expectedRevision: 1, sourceContent },
                    draft
                ),
                change(
                    'POST',
                    'publications/:publicationId/draft/promote',
                    { expectedRevision: 2, scheduledAt: now + 3600000 },
                    draft
                ),
                change('PATCH', 'publications/schedule', {
                    publicationIds: [planned.publicationId],
                    scheduledAt: now + 7200000,
                }),
                change(
                    'PUT',
                    'publications/:publicationId/recurrence',
                    { enabled: true, intervalDays: 7 },
                    planned
                ),
                change('PATCH', 'publications/cancel', { publicationIds: [planned.publicationId] }),
                change('PATCH', 'publications/restore', {
                    publicationIds: [planned.publicationId],
                }),
                change('POST', 'posts/:postId/cancel', {}, draft),
                change('DELETE', 'posts/:postId', undefined, disposable),
                change('POST', 'posts/:postId/restore', {}, disposable),
                change('PUT', 'channels/:channelId/cadence', {
                    expectedRevision: 0,
                    dailyMax: 10,
                    weeklyMax: null,
                    minimumIntervalMs: null,
                }),
                change('PUT', 'channels/:channelId/assistant-instruction', { settings: null }),
                change(
                    'POST',
                    'channels/:channelId/archive',
                    { expectedRevision: 1 },
                    { channelId: spareChannel.channel.id }
                ),
                change(
                    'POST',
                    'channels/:channelId/restore',
                    { expectedRevision: 2 },
                    { channelId: spareChannel.channel.id }
                ),
                change('POST', 'image-designs', {
                    name: 'Banner',
                    document: JSON.stringify(createBlankDocument()),
                }),
                change('POST', 'image-designs/compose', { name: 'Poster', changes: [] }),
                change('PATCH', 'image-designs/:designId', { name: 'New name', revision: 1 }),
                change('POST', 'image-designs/:designId/changes', {
                    revision: 2,
                    changes: [{ do: 'page', width: 800, height: 800 }],
                }),
                change('POST', 'image-designs/:designId/undo', { revision: 3 }),
                change('DELETE', 'image-designs/:designId'),
                change('DELETE', 'share-links/:shareLinkId'),
                change('DELETE', 'guidelines/:guidelineId', undefined, {
                    guidelineId: spareGuide.id,
                }),
                change(
                    'PATCH',
                    'methods/:methodId',
                    { name: 'Ours', lines: ['One thing.', 'No countdown.'] },
                    { methodId: spareMethod.id }
                ),
                change('DELETE', 'methods/:methodId', undefined, { methodId: spareMethod.id }),
                change('DELETE', 'channel-sets/:setId', undefined, { setId: spareSet.id }),
                change('DELETE', 'signatures/:signatureId', undefined, {
                    signatureId: spareSignature.id,
                }),
                change('DELETE', 'campaigns/:campaignId'),
                change('POST', 'publications/:publicationId/approval-request', requestBody, ask),
                change(
                    'POST',
                    'publications/:publicationId/approval-request/approve',
                    {},
                    approverDraft
                ),
                change(
                    'POST',
                    'publications/:publicationId/approval-request/reject',
                    {},
                    rejectDraft
                ),
                change(
                    'POST',
                    'publications/:publicationId/publish',
                    { externalId: 'published-by-hand' },
                    manual
                ),
                change('POST', 'publications/:publicationId/publish/undo', {}, manual),
                change('POST', 'posts/:postId/purge', {}, trash),
                change(
                    'PUT',
                    'posts/:postId/composition',
                    {
                        expectedSourceRevision: 1,
                        sourceContent,
                        publications: [
                            { publicationId: composition.publicationId, expectedRevision: 1 },
                        ],
                    },
                    composition
                ),
                change(
                    'POST',
                    'posts/:postId/destinations',
                    {
                        expectedSourceRevision: 1,
                        publications: [
                            { channelId: otherChannel.channel.id, deliveryMode: 'manual' },
                        ],
                    },
                    addChannel
                ),
                change('DELETE', 'publications/:publicationId', undefined, removeChannel),
                change('POST', 'publications/:publicationId/draft/rebase', {
                    expectedRevision: 1,
                    expectedSourceRevision: 1,
                    replaceContent: true,
                }),
                change('PUT', 'publication-composer-draft', {
                    expectedRevision: 0,
                    content: {
                        postTitle: 'A new post',
                        postContent: 'Draft',
                        sourceMedia: [],
                        publicationTargets: [],
                        publicationTagIds: [],
                        defaultDeliveryMode: 'manual',
                        defaultScheduledAt: '',
                        customizedTargetIds: [],
                        customizedContentTargetIds: [],
                        activePublicationTabId: 'source',
                    },
                }),
                change('DELETE', 'publication-composer-draft'),
                change('DELETE', 'automations/:automationId', undefined, {
                    automationId: spareAuto.id,
                }),
                change('POST', 'user-grants', { userId: grantee.userId, role: 'viewer' }),
                change(
                    'PATCH',
                    'user-grants/:userId',
                    { role: 'editor' },
                    { userId: grantee.userId }
                ),
                change('DELETE', 'user-grants/:userId', undefined, { userId: grantee.userId }),
                change(
                    'PATCH',
                    'members/:memberId',
                    { requiresApproval: true },
                    { memberId: member!.id }
                ),
                change('DELETE', 'members/:memberId', undefined, { memberId: member!.id }),
                change('POST', 'team-grants', { teamId: team.id, role: 'viewer' }),
                change('PATCH', 'team-grants/:teamId', { role: 'editor' }, { teamId: team.id }),
                change('DELETE', 'team-grants/:teamId', undefined, { teamId: team.id }),
                workspaceWrite('POST', 'teams', { name: 'Another group' }),
                workspaceWrite('PATCH', 'teams/:teamId', { name: 'New group name' }),
                workspaceWrite('POST', 'teams/:teamId/members', { userId: grantee.userId }),
                workspaceWrite('DELETE', 'teams/:teamId/members/:userId', undefined, {
                    userId: grantee.userId,
                }),
                workspaceWrite('DELETE', 'teams/:teamId'),
                workspaceWrite('POST', 'clients', { name: 'New client' }),
                workspaceWrite(
                    'PATCH',
                    'clients/:clientId',
                    { name: 'Updated client' },
                    { clientId: client.id }
                ),
                workspaceWrite('DELETE', 'clients/:clientId', undefined, { clientId: client.id }),
                workspaceWrite('POST', 'clients/:clientId/share-links', clientShare),
                workspaceWrite('DELETE', 'clients/:clientId/share-links/:shareLinkId', undefined, {
                    shareLinkId: link.id,
                }),
                {
                    key: 'PUT /api/settings/trash',
                    method: 'PUT',
                    path: '/api/settings/trash',
                    body: { postRetentionDays: 30 },
                },
            ]

            const provenWriteKeys = new Set<string>()
            const otherCallers: Cred[] = [
                principals.nobody!,
                principals.otherWorkspace!,
                principals.sameWorkspaceOtherProject!,
                principals.viewer!,
                principals.disabledKey!,
                principals.disabledOAuth!,
                principals.disabledSession!,
                principals.otherProjectKey!,
                principals.narrowCapKey!,
            ]

            for (const testCase of provenWriteCases) {
                let body = testCase.body
                if (testCase.key.includes('/:projectId/lifecycle')) {
                    const preview = await apiCall(
                        app,
                        'GET',
                        `/api/projects/${retiredProject.id}/lifecycle`,
                        seedOwner
                    )
                    expect(preview.status).toBe(200)
                    const { name, fingerprint } = JSON.parse(preview.text) as {
                        name: string
                        fingerprint: string
                    }
                    body = { fingerprint, confirmName: name }
                }
                // Run refusals on live records before the owner can delete them or advance a revision.
                for (const caller of otherCallers) {
                    const res = await apiCall(app, testCase.method, testCase.path, caller, body)
                    if (caller.name === 'viewer' && testCase.viewerForbidden === false) {
                        expect(res.status, testCase.key).toBe(200)
                        continue
                    }
                    if (![401, 403, 404].includes(res.status)) {
                        findings.push(
                            `BAD-STATUS [${caller.name}] ${testCase.key} -> ${res.status} (expected 401/403/404)`
                        )
                    }
                }
                const ownerRes = await apiCall(
                    app,
                    testCase.method,
                    testCase.path,
                    testCase.authorized ?? principals.owner!,
                    body
                )
                if (ownerRes.status < 200 || ownerRes.status >= 300) {
                    findings.push(
                        `OWNER-FAILED ${testCase.key} -> ${ownerRes.status} (${ownerRes.text.slice(0, 120)})`
                    )
                    continue
                }
                if (testCase.key.endsWith('/import-csv'))
                    expect(JSON.parse(ownerRes.text)).toMatchObject({
                        createdCount: 1,
                        failedCount: 0,
                    })
                expect(seen.has(testCase.key), testCase.key).toBe(true)
                provenWriteKeys.add(testCase.key)
                if (testCase.key === 'POST /api/extension/studio-frame') {
                    const { ticket } = JSON.parse(ownerRes.text) as { ticket: string }
                    const opened = await app.handle(
                        new Request(
                            `${baseURL}/api/extension/studio?ticket=${encodeURIComponent(ticket)}`
                        )
                    )
                    expect(opened.status).toBe(303)
                    expect(
                        new URL(opened.headers.get('location')!, baseURL).searchParams.get(
                            'extensionProject'
                        )
                    ).toBe(p1a.id)
                    const frame = '/api/extension/studio-frame'
                    const cookie = opened.headers.get('set-cookie')!.split(';')[0]!
                    const holder = await apiCall(app, 'GET', frame, { name: 'frame', cookie })
                    expect(JSON.parse(holder.text)).toEqual({ origin: extensionOrigin })
                    for (const cred of [principals.owner!, ...otherCallers]) {
                        const outside = await apiCall(app, 'GET', frame, cred)
                        expect(JSON.parse(outside.text)).toEqual({ origin: null })
                    }
                }
            }

            // Enforce: EVERY write route on the app must either be owner-proven OR have an explicit reason.
            const unprovenWrites: string[] = []
            for (const route of routes) {
                if (route.method === 'GET') continue
                if (provenWriteKeys.has(route.key)) continue
                const reason = reasonForUnprovenWrite(route.key)
                if (reason === null) {
                    findings.push(
                        `UNCOVERED-WRITE ${route.key} (needs valid body or written reason)`
                    )
                } else {
                    unprovenWrites.push(route.key)
                }
            }

            // =========================================================================
            // PART B: Cross-identifier sweep (caller's own project P1B in path,
            // P1A secondary IDs in path & body) + read-back integrity check of P1A!
            // =========================================================================
            const crossIdParams = { ...paramValues, projectId: p1b.id }
            for (const route of routes) {
                if (!route.template.startsWith('/api/projects/:projectId/')) continue
                if ((route.template.match(/:[A-Za-z0-9_]+/g)?.length ?? 0) < 2) continue
                if (route.template.includes('/browser/')) continue
                const resolved = resolvePath(route.template, crossIdParams)
                const openApiPath = route.template.replace(/:([A-Za-z0-9_]+)/g, '{$1}')
                const reqSchema =
                    openapi.paths?.[openApiPath]?.[route.method.toLowerCase()]?.requestBody
                        ?.content?.['application/json']?.schema
                const body =
                    route.method === 'GET' || route.method === 'DELETE'
                        ? undefined
                        : reqSchema
                          ? synthesizeFromSchema(reqSchema, crossIdParams)
                          : {}
                const res = await apiCall(
                    app,
                    route.method,
                    resolved,
                    principals.sameWorkspaceOtherProject!,
                    body
                )
                checkMarkers('CROSS-ID', route.key, res.text, p1aMarkers)
            }

            const crossBodyAttacks: Array<[string, string, unknown]> = [
                [
                    'POST',
                    `/api/projects/${p1b.id}/posts`,
                    {
                        title: 'Cross',
                        sourceContent: { body: { text: 'Cross', format: 'plain_text' }, media: [] },
                        publications: [{ channelId, deliveryMode: 'manual' }],
                    },
                ],
                [
                    'POST',
                    `/api/projects/${p1b.id}/channel-sets`,
                    { name: 'Cross', channelIds: [channelId] },
                ],
                [
                    'POST',
                    `/api/projects/${p1b.id}/automations`,
                    {
                        name: 'Cross',
                        instructions: 'Cross',
                        triggerKind: 'manual',
                        allowedActions: ['draft'],
                        channelIds: [channelId],
                    },
                ],
                ['PUT', `/api/projects/${p1b.id}/publications/${pub1b}/tags`, { tagIds: [tagId] }],
                ['PATCH', `/api/projects/${p1b.id}/posts/${post1b}/marketing`, { campaignId }],
                [
                    'PATCH',
                    `/api/projects/${p1b.id}/posts/${post1b}/comments/${commentId}`,
                    { body: 'HACKED' },
                ],
                [
                    'DELETE',
                    `/api/projects/${p1b.id}/posts/${post1b}/comments/${commentId}`,
                    undefined,
                ],
            ]
            for (const [m, p, b] of crossBodyAttacks) {
                const res = await apiCall(app, m, p, principals.sameWorkspaceOtherProject!, b)
                if (res.status >= 200 && res.status < 300) {
                    findings.push(`CROSS-BODY-2XX ${m} ${p} -> ${res.status}`)
                }
                // Only check text markers (error messages may echo back the caller's own input ID).
                checkMarkers(
                    'CROSS-BODY',
                    `${m} ${p}`,
                    res.text,
                    p1aMarkers.filter(m => m.startsWith('MARKER_'))
                )
            }

            // Read back P1A's seeded objects as owner1 to prove ZERO cross-ID mutations occurred!
            const p1aStoredValues: Array<[string, string]> = [
                [`/api/projects`, 'MARKER_P1A_PROJECT'],
                [`/api/projects/${p1a.id}/channels`, 'MARKER_P1A_CHANNEL'],
                [`/api/projects/${p1a.id}/posts/${postId}`, 'MARKER_P1A_POST_TITLE'],
                [`/api/projects/${p1a.id}/tags`, 'MARKER_P1A_TAG'],
                [`/api/projects/${p1a.id}/ideas`, 'MARKER_P1A_IDEA'],
                [`/api/projects/${p1a.id}/guidelines`, 'MARKER_P1A_GUIDELINE'],
                [`/api/projects/${p1a.id}/signatures`, 'MARKER_P1A_SIGNATURE'],
                [`/api/projects/${p1a.id}/channel-sets`, 'MARKER_P1A_SET'],
                [`/api/projects/${p1a.id}/posts/${postId}/comments`, 'MARKER_P1A_COMMENT'],
                [`/api/projects/${p1a.id}/automations/${auto.id}`, 'MARKER_P1A_AUTO'],
            ]
            for (const [path, expectedMarker] of p1aStoredValues) {
                const rb = await apiCall(app, 'GET', path, principals.owner!)
                if (rb.status !== 200 || !rb.text.includes(expectedMarker)) {
                    findings.push(`P1A-CORRUPTED ${path} -> ${rb.status} missing ${expectedMarker}`)
                }
            }

            // =========================================================================
            // PART C: Full GET & global access matrix + mandatory 2FA sweep
            // =========================================================================
            for (const route of routes) {
                if (publicRouteAllowlist.has(route.key)) continue
                if (route.method !== 'GET') continue

                const ow = await apiCall(app, 'GET', route.resolved, principals.otherWorkspace!)
                if (ow.status >= 200 && ow.status < 300) {
                    if (!globalReadableRoutes.has(route.key)) {
                        findings.push(`2XX [otherWorkspace] ${route.key} -> ${ow.status}`)
                    } else {
                        checkMarkers('otherWorkspace', route.key, ow.text, w1Markers)
                    }
                }

                const sw = await apiCall(
                    app,
                    'GET',
                    route.resolved,
                    principals.sameWorkspaceOtherProject!
                )
                if (sw.status >= 200 && sw.status < 300) {
                    if (
                        !globalReadableRoutes.has(route.key) &&
                        !workspaceMemberReadableRoutes.has(route.key)
                    ) {
                        findings.push(
                            `2XX [sameWorkspaceOtherProject] ${route.key} -> ${sw.status}`
                        )
                    } else {
                        checkMarkers('sameWorkspaceOtherProject', route.key, sw.text, p1aMarkers)
                    }
                }

                const opk = await apiCall(app, 'GET', route.resolved, principals.otherProjectKey!)
                if (opk.status >= 200 && opk.status < 300) {
                    if (
                        !globalReadableRoutes.has(route.key) &&
                        !workspaceMemberReadableRoutes.has(route.key)
                    ) {
                        findings.push(`2XX [otherProjectKey] ${route.key} -> ${opk.status}`)
                    } else {
                        checkMarkers('otherProjectKey', route.key, opk.text, p1aMarkers)
                    }
                }

                for (const disabledCred of [
                    principals.disabledKey!,
                    principals.disabledOAuth!,
                    principals.disabledSession!,
                ]) {
                    const dr = await apiCall(app, 'GET', route.resolved, disabledCred)
                    if (dr.status >= 200 && dr.status < 300) {
                        findings.push(`2XX [${disabledCred.name}] ${route.key} -> ${dr.status}`)
                    }
                }
            }

            // Mandatory 2FA setup gate sweep.
            await securitySettings.write({ requireTwoFactor: true })
            const pending2faCred: Cred = { name: 'pendingTwoFactor', cookie: pending2faUser.cookie }
            for (const route of routes) {
                if (publicRouteAllowlist.has(route.key) || twoFactorExemptRoutes.has(route.key))
                    continue
                if (route.method !== 'GET' && !route.template.startsWith('/api/assistant')) continue
                const res = await apiCall(app, route.method, route.resolved, pending2faCred)
                if (res.status >= 200 && res.status < 300) {
                    findings.push(`2XX [pendingTwoFactor] ${route.key} -> ${res.status}`)
                }
            }
            await securitySettings.write({ requireTwoFactor: false })

            // =========================================================================
            // PART D: Owner-proven MCP tools (direct + run_tool / run_read_tool + confirm:true)
            // =========================================================================
            const mcpCall = async (
                token: string,
                method: string,
                params: Record<string, unknown>,
                allTools = true
            ) =>
                apiCall(
                    app,
                    'POST',
                    allTools ? '/mcp?tools=all' : '/mcp',
                    { name: 'mcp', token },
                    { jsonrpc: '2.0', id: 1, method, params }
                )

            const mcpProvenCases: Array<{
                readonly name: string
                readonly readOnly: boolean
                readonly arguments: Record<string, unknown>
            }> = [
                {
                    name: 'get_project_guidelines',
                    readOnly: true,
                    arguments: { projectId: p1a.id },
                },
                {
                    name: 'list_project_channels',
                    readOnly: true,
                    arguments: { projectId: p1a.id },
                },
                {
                    name: 'list_project_tags',
                    readOnly: true,
                    arguments: { projectId: p1a.id },
                },
                {
                    name: 'list_ideas',
                    readOnly: true,
                    arguments: { projectId: p1a.id },
                },
                {
                    name: 'list_signatures',
                    readOnly: true,
                    arguments: { projectId: p1a.id },
                },
                {
                    name: 'create_idea',
                    readOnly: false,
                    arguments: {
                        projectId: p1a.id,
                        title: 'MCP Idea',
                        sourceContent: {
                            body: { text: 'MCP Idea body', format: 'plain_text' },
                            media: [],
                        },
                    },
                },
                {
                    name: 'create_project_channel',
                    readOnly: false,
                    arguments: { projectId: p1a.id, name: 'MCP Channel' },
                },
                {
                    name: 'create_project_share_link',
                    readOnly: false,
                    arguments: {
                        projectId: p1a.id,
                        label: 'MCP Share',
                        expiresInDays: 7,
                        confirm: true,
                    },
                },
            ]

            for (const mc of mcpProvenCases) {
                // 1. Prove ownerFullKey succeeds directly AND via run_read_tool / run_tool!
                const directOk = await mcpCall(ownerFullKey, 'tools/call', {
                    name: mc.name,
                    arguments: mc.arguments,
                })
                const directParsed = JSON.parse(directOk.text) as {
                    error?: unknown
                    result?: { isError?: boolean }
                }
                if (
                    directOk.status !== 200 ||
                    directParsed.error !== undefined ||
                    directParsed.result?.isError === true
                ) {
                    findings.push(`MCP-OWNER-FAILED ${mc.name} -> ${directOk.text.slice(0, 140)}`)
                    continue
                }

                const wrapper = mc.readOnly ? 'run_read_tool' : 'run_tool'
                const wrappedOk = await mcpCall(
                    ownerFullKey,
                    'tools/call',
                    { name: wrapper, arguments: { name: mc.name, arguments: mc.arguments } },
                    false
                )
                const wrappedParsed = JSON.parse(wrappedOk.text) as {
                    error?: unknown
                    result?: { isError?: boolean }
                }
                if (
                    wrappedOk.status !== 200 ||
                    wrappedParsed.error !== undefined ||
                    wrappedParsed.result?.isError === true
                ) {
                    findings.push(
                        `MCP-WRAPPER-OWNER-FAILED ${wrapper}(${mc.name}) -> ${wrappedOk.text.slice(0, 140)}`
                    )
                }

                // 2. Prove unauthorized keys are refused (both direct and via run_tool/run_read_tool)!
                for (const [label, tok] of [
                    ['disabledKey', disabledApiKey],
                    ['disabledOAuth', disabledOAuthToken],
                    ['otherProjectKey', otherProjectKey],
                    ['narrowCapKey', narrowCapKey],
                ] as const) {
                    const res = await mcpCall(
                        tok,
                        'tools/call',
                        { name: wrapper, arguments: { name: mc.name, arguments: mc.arguments } },
                        false
                    )
                    if (res.status === 200) {
                        const parsed = JSON.parse(res.text) as {
                            error?: unknown
                            result?: { isError?: boolean }
                        }
                        if (parsed.error === undefined && parsed.result?.isError !== true) {
                            findings.push(`MCP-WRAPPER-BYPASS [${label}] ${wrapper}(${mc.name})`)
                        }
                        checkMarkers(`MCP:${label}`, mc.name, res.text, p1aMarkers)
                    }
                }
            }

            if (findings.length > 0) {
                console.log(`ACCESS MATRIX FINDINGS (${findings.length}):\n${findings.join('\n')}`)
            }
            expect(findings).toEqual([])
            expect(provenWriteKeys.size).toBe(provenWriteCases.length)
            expect(provenWriteKeys.size + unprovenWrites.length).toBe(
                routes.filter(r => r.method !== 'GET').length
            )
            console.info(
                `Write routes proven: ${provenWriteKeys.size} of ${provenWriteKeys.size + unprovenWrites.length}`
            )
        } finally {
            await closeTestDatabase(opened.database)
        }
    }, 60_000)
})
