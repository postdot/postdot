import {
    createPostdotAuthServerActions,
    runWithAuthorizedMemberProvisioning,
    type PostdotAuth,
} from '@postdot/auth'
import {
    createPublisherCredentialCipher,
    createResourceLifecycleStore,
    createWorkspaceActorStore,
    type AccessStore,
    type DatabaseHandle,
} from '@postdot/db'
import type { MediaStore } from '@postdot/media'

import { seedDemoWorkspace } from './seed'

/**
 * Ephemeral demo workspaces (Track B, Architecture 1).
 *
 * Every visitor gets a throwaway Better Auth user whose only organization is
 * a dedicated `demo-<uuid>` workspace. Isolation is structural: workspace
 * visibility joins through the `member` table on `organization_id`, and the
 * demo user is an instance `member`, never an administrator, so every
 * `/api/settings/*` surface and `POST /api/workspaces` already refuse them.
 *
 * Demo ownership is carried by an explicit `postdotDemo` marker in the
 * organization metadata, never by the slug alone: a real workspace that
 * merely happens to be named `demo-foo` must never be treated as ephemeral.
 */

export const demoWorkspaceSlugPrefix = 'demo-'

const demoMetadataMarkerKey = 'postdotDemo'

function hasDemoMarker(metadata: unknown): boolean {
    if (metadata === null || metadata === undefined) return false
    let parsed: unknown = metadata
    if (typeof metadata === 'string') {
        try {
            parsed = JSON.parse(metadata)
        } catch {
            return false
        }
    }
    return (
        typeof parsed === 'object' &&
        parsed !== null &&
        (parsed as Record<string, unknown>)[demoMetadataMarkerKey] === true
    )
}

export interface DemoWorkspace {
    readonly id: string
    readonly organizationId: string
    readonly name: string
    readonly slug: string
    readonly createdAt: number
}

export interface DemoSession {
    readonly userId: string
    readonly workspace: DemoWorkspace
    readonly projectId: string
    readonly expiresAt: number
    readonly setCookies: readonly string[]
}

export interface DemoResetResult {
    readonly workspace: DemoWorkspace
    readonly projectId: string
    readonly expiresAt: number
}

export class DemoWorkspaceNotFoundError extends Error {
    constructor() {
        super('The current user does not belong to a demo workspace')
        this.name = 'DemoWorkspaceNotFoundError'
    }
}

interface DemoServiceOptions {
    readonly database: DatabaseHandle
    readonly access: AccessStore
    readonly auth: PostdotAuth
    /** In-process API handle used to seed through the real routes. */
    readonly handle: (request: Request) => Promise<Response>
    readonly ttlMs: number
    readonly maxWorkspaceMediaBytes: number
    /**
     * Object store handed to the lifecycle reconciler so purged media objects
     * are deleted. When absent, rows are finalized and object deletion is
     * left to the installation media maintenance pass.
     */
    readonly mediaStore?: MediaStore
    /**
     * Publisher encryption key used to seal the inert demo credentials.
     * Without it, demo channels are seeded without connections and automatic
     * publications are never queued.
     */
    readonly publisherEncryption?: { readonly keyId: string; readonly key: Uint8Array }
    readonly now?: () => number
    readonly createId?: () => string
    readonly onError?: (error: unknown) => void
}

export interface DemoService {
    readonly maxWorkspaceMediaBytes: number
    createSession(): Promise<DemoSession>
    resetWorkspace(userId: string, cookie: string): Promise<DemoResetResult>
    purgeExpired(): Promise<number>
    findDemoWorkspaceForUser(userId: string): Promise<DemoWorkspace | null>
    isDemoProject(projectId: string): Promise<boolean>
    countWorkspaceMediaBytes(workspaceId: string): Promise<number>
    exceedsWorkspaceMediaQuota(projectId: string, additionalBytes: number): Promise<boolean>
    /** Bytes left under the demo workspace quota, or null outside demo workspaces. */
    remainingWorkspaceMediaBytes(projectId: string): Promise<number | null>
    /**
     * Hard byte limit for one streamed upload: the remaining workspace quota
     * plus this intent's declared size (already counted in the used total).
     */
    uploadByteLimit(projectId: string, intentId: string): Promise<number | null>
    /**
     * Runs `run` serialized per demo workspace so concurrent check-then-
     * reserve sequences cannot race past the quota on this single instance.
     */
    withWorkspaceQuota<T>(projectId: string, run: () => Promise<T>): Promise<T>
    startReaper(): Promise<void>
    stopReaper(): Promise<void>
}

const demoWorkspaceName = 'Demo workspace'

export function createDemoService(options: DemoServiceOptions): DemoService {
    const { database, access, auth } = options
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())
    const serverActions = createPostdotAuthServerActions(auth)
    const lifecycle = createResourceLifecycleStore(database)
    const reconcileStore: MediaStore = options.mediaStore ?? unusedMediaStore

    const isDemoWorkspace = async (workspaceId: string): Promise<boolean> => {
        const row = await database.sql
            .statement<{ metadata: string | null }, [string]>(
                `select organization.metadata as metadata
                 from workspaces
                 inner join organization on organization.id = workspaces.organization_id
                 where workspaces.id = ?1`
            )
            .get(workspaceId)
        return row !== null && hasDemoMarker(row.metadata)
    }

    const findDemoWorkspaceForUser = async (userId: string): Promise<DemoWorkspace | null> => {
        const rows = await database.sql
            .statement<DemoWorkspaceRow & { metadata: string | null }, [string, string]>(
                `select w.id as id, w.organization_id as organizationId, w.name as name,
                        w.slug as slug, w.created_at as createdAt, organization.metadata as metadata
                 from workspaces as w
                 inner join organization on organization.id = w.organization_id
                 inner join member on member.organization_id = w.organization_id
                 where member.user_id = ?1 and w.slug like ?2
                 order by w.created_at desc, w.id desc
                 limit 5`
            )
            .all(userId, `${demoWorkspaceSlugPrefix}%`)
        const marked = rows.find(row => hasDemoMarker(row.metadata))
        return marked === undefined ? null : toDemoWorkspace(marked)
    }

    const isDemoProject = async (projectId: string): Promise<boolean> => {
        const row = await database.sql
            .statement<{ metadata: string | null }, [string]>(
                `select organization.metadata as metadata
                 from projects
                 inner join workspaces as w on w.id = projects.workspace_id
                 inner join organization on organization.id = w.organization_id
                 where projects.id = ?1`
            )
            .get(projectId)
        return row !== null && hasDemoMarker(row.metadata)
    }

    const countWorkspaceMediaBytes = async (workspaceId: string): Promise<number> => {
        const row = await database.sql
            .statement<{ bytes: string }, [string]>(
                `select cast(coalesce(sum(coalesce(representation.byte_size, intent.expected_size, intent.max_bytes)), 0) as text) as bytes
                 from projects
                 inner join media_representations as representation
                     on representation.project_id = projects.id
                    and representation.kind = 'original'
                    and representation.state <> 'deleted'
                 left join media_upload_intents as intent
                     on intent.project_id = representation.project_id
                    and intent.representation_id = representation.id
                 where projects.workspace_id = ?1
                   and coalesce(representation.failure_code, representation.deletion_restore_failure_code, '') <> 'storage_missing'`
            )
            .get(workspaceId)
        return row === null ? 0 : Number(row.bytes)
    }

    const exceedsWorkspaceMediaQuota = async (
        projectId: string,
        additionalBytes: number
    ): Promise<boolean> => {
        const workspaceId = await access.getProjectWorkspaceId(projectId)
        if (workspaceId === null) return false
        if (!(await isDemoWorkspace(workspaceId))) return false
        const used = await countWorkspaceMediaBytes(workspaceId)
        return used + Math.max(0, additionalBytes) > options.maxWorkspaceMediaBytes
    }

    const remainingWorkspaceMediaBytes = async (projectId: string): Promise<number | null> => {
        const workspaceId = await access.getProjectWorkspaceId(projectId)
        if (workspaceId === null) return null
        if (!(await isDemoWorkspace(workspaceId))) return null
        const used = await countWorkspaceMediaBytes(workspaceId)
        return Math.max(0, options.maxWorkspaceMediaBytes - used)
    }

    const uploadByteLimit = async (projectId: string, intentId: string): Promise<number | null> => {
        const remaining = await remainingWorkspaceMediaBytes(projectId)
        if (remaining === null) return null
        const intent = await database.sql
            .statement<{ declared: number | null }, [string, string]>(
                `select coalesce(expected_size, max_bytes) as declared
                 from media_upload_intents
                 where project_id = ?1 and id = ?2`
            )
            .get(projectId, intentId)
        return remaining + (intent?.declared ?? 0)
    }

    const quotaChains = new Map<string, Promise<void>>()
    const withWorkspaceQuota = async <T>(projectId: string, run: () => Promise<T>): Promise<T> => {
        const workspaceId = await access.getProjectWorkspaceId(projectId)
        if (workspaceId === null || !(await isDemoWorkspace(workspaceId))) return run()
        const previous = quotaChains.get(workspaceId) ?? Promise.resolve()
        let release!: () => void
        const current = new Promise<void>(resolve => {
            release = resolve
        })
        const chained = previous.then(() => current)
        quotaChains.set(workspaceId, chained)
        await previous
        try {
            return await run()
        } finally {
            release()
            if (quotaChains.get(workspaceId) === chained) quotaChains.delete(workspaceId)
        }
    }

    const purgeProject = async (projectId: string, actorId: string): Promise<boolean> => {
        const impact = (await lifecycle.impacts([{ kind: 'project', id: projectId }]))[0]
        if (!impact) return false
        if (impact.state !== 'deleted') {
            await lifecycle.mutate({
                kind: 'project',
                id: projectId,
                action: 'delete',
                actorId,
                fingerprint: impact.fingerprint,
                confirmName: impact.name,
                cancelPending: true,
                acknowledgeUncertain: true,
                authorize: async () => true,
            })
        }
        return waitForDeletion(async () => (await projectExists(projectId)) === false)
    }

    const purgeWorkspaceById = async (workspaceId: string, actorId: string): Promise<boolean> => {
        const projectIds = (
            await database.sql
                .statement<{ id: string }, [string]>(
                    'select id from projects where workspace_id = ?1 order by created_at, id'
                )
                .all(workspaceId)
        ).map(row => row.id)
        for (const projectId of projectIds) {
            await purgeProject(projectId, actorId)
        }
        const impact = (await lifecycle.impacts([{ kind: 'workspace', id: workspaceId }]))[0]
        if (!impact) return false
        if (impact.state !== 'deleted') {
            await lifecycle.mutate({
                kind: 'workspace',
                id: workspaceId,
                action: 'delete',
                actorId,
                fingerprint: impact.fingerprint,
                confirmName: impact.name,
                cancelPending: true,
                acknowledgeUncertain: true,
                authorize: async () => true,
            })
        }
        return waitForDeletion(async () => (await workspaceExists(workspaceId)) === false)
    }

    const projectExists = async (projectId: string): Promise<boolean> =>
        (await database.sql
            .statement<{ id: string }, [string]>('select id from projects where id = ?1')
            .get(projectId)) !== null

    const workspaceExists = async (workspaceId: string): Promise<boolean> =>
        (await database.sql
            .statement<{ id: string }, [string]>('select id from workspaces where id = ?1')
            .get(workspaceId)) !== null

    const waitForDeletion = async (isGone: () => Promise<boolean>): Promise<boolean> => {
        for (let attempt = 0; attempt < 12; attempt += 1) {
            await lifecycle.reconcile(reconcileStore)
            if (await isGone()) return true
        }
        return isGone()
    }

    const deleteDemoUser = async (userId: string): Promise<void> => {
        // The instance membership references the user, so it goes first;
        // otherwise the auth user deletion below fails on the foreign key.
        try {
            await database.sql
                .statement('delete from instance_memberships where user_id = ?1')
                .run(userId)
        } catch (error) {
            console.error('[postdot-demo] failed to delete membership', error)
            options.onError?.(error)
        }
        try {
            await serverActions.deleteUser({ userId })
        } catch (error) {
            console.error('[postdot-demo] server action user deletion failed', error)
            options.onError?.(error)
        }
        // Belt and braces: remove any auth rows the server action left behind
        // (sessions, accounts, organization memberships), logging rather
        // than swallowing failures.
        for (const table of ['session', 'account', 'member'] as const) {
            try {
                await database.sql.statement(`delete from ${table} where user_id = ?1`).run(userId)
            } catch (error) {
                console.error(`[postdot-demo] failed to delete ${table} rows`, error)
                options.onError?.(error)
            }
        }
    }

    const seedFor = async (
        userId: string,
        cookie: string,
        workspaceId: string
    ): Promise<string> => {
        const seeded = await seedDemoWorkspace({
            handle: options.handle,
            cookie,
            workspaceId,
            now: now(),
            afterChannels: async ({ projectId, channels }) => {
                await seedDemoPublisherConnections({ projectId, workspaceId, userId, channels })
            },
        })
        return seeded.projectId
    }

    /**
     * Inert publisher connections for the seeded channels. Automatic
     * scheduling queues a dispatch job only when a publisher exists, and
     * demo dispatch is simulated before any credential is read, so these
     * rows carry no usable secrets and are never contacted.
     */
    const seedDemoPublisherConnections = async (input: {
        readonly projectId: string
        readonly workspaceId: string
        readonly userId: string
        readonly channels: readonly {
            readonly key: string
            readonly channelId: string
            readonly endpoint: string
        }[]
    }): Promise<void> => {
        if (options.publisherEncryption === undefined) return
        const cipher = createPublisherCredentialCipher({
            keyId: options.publisherEncryption.keyId,
            key: options.publisherEncryption.key,
        })
        const projectActor = await database.sql
            .statement<{ id: string }, [string, string]>(
                `select id from actors
                 where project_id = ?1 and subject_id = ?2 and kind = 'human'
                 order by created_at, id
                 limit 1`
            )
            .get(input.projectId, input.userId)
        if (projectActor === null) return
        const workspaceActor = await createWorkspaceActorStore(database).ensureFromProjectActor({
            workspaceId: input.workspaceId,
            projectActorId: projectActor.id,
        })
        if (workspaceActor === null) return

        const timestamp = now()
        for (const channel of input.channels) {
            const credentialId = createId()
            const publisherId = createId()
            const connectionId = createId()
            const envelope = await cipher.encrypt(
                { recordId: credentialId, providerId: channel.key, field: 'access_token' },
                'demo-simulated-token'
            )
            await database.sql.transaction(async () => {
                await database.sql
                    .statement(
                        `insert into publisher_credentials
                             (id, workspace_id, provider_id, external_account_id, external_account_name,
                              scopes, state, connected_by_actor_id, encryption_version, encryption_key_id,
                              access_token_ciphertext, access_token_nonce, created_at, updated_at)
                         values (?1, ?2, ?3, ?4, ?5, '[]', 'active', ?6, ?7, ?8, ?9, ?10, ?11, ?11)`
                    )
                    .run(
                        credentialId,
                        input.workspaceId,
                        channel.key,
                        `demo-account-${channel.key}`,
                        'Demo account',
                        workspaceActor.id,
                        envelope.version,
                        envelope.keyId,
                        envelope.ciphertext,
                        envelope.nonce,
                        timestamp
                    )
                await database.sql
                    .statement(
                        `insert into publishers (id, workspace_id, channel_id, kind, created_at, updated_at)
                         values (?1, ?2, ?3, ?4, ?5, ?5)`
                    )
                    .run(publisherId, input.workspaceId, channel.channelId, channel.key, timestamp)
                await database.sql
                    .statement(
                        `insert into publisher_connections
                             (id, workspace_id, publisher_id, credential_id, endpoint_url,
                              connected_by_actor_id, created_at, updated_at)
                         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`
                    )
                    .run(
                        connectionId,
                        input.workspaceId,
                        publisherId,
                        credentialId,
                        channel.endpoint,
                        workspaceActor.id,
                        timestamp
                    )
            })
        }
    }

    const createSession = async (): Promise<DemoSession> => {
        const id = createId()
        const email = `${demoWorkspaceSlugPrefix}${id}@demo.postdot.invalid`
        const password = `${createId()}${createId()}`.replaceAll('-', '')
        const created = await runWithAuthorizedMemberProvisioning(() =>
            auth.api.createUser({
                body: { email, name: 'Demo visitor', role: 'user', password },
            })
        )
        const userId = created.user.id
        let organizationId: string | undefined
        try {
            // Instance member (never admin) with no default-workspace join:
            // the visitor's only workspace is the ephemeral one below.
            await access.provisionDirectInstanceMembership({
                userId,
                role: 'member',
                displayName: 'Demo visitor',
                joinDefaultWorkspace: false,
            })

            const slug = `${demoWorkspaceSlugPrefix}${id}`
            const organization = await auth.api.createOrganization({
                body: {
                    name: demoWorkspaceName,
                    slug,
                    userId,
                    metadata: { postdotResource: 'workspace', postdotDemo: true },
                },
            })
            organizationId = organization.id
            const workspace = await access.createWorkspaceProjection({
                organizationId: organization.id,
                name: demoWorkspaceName,
                slug,
                ownerUserId: userId,
            })

            const baseURL = auth.options.baseURL
            const origin =
                typeof baseURL === 'string' && baseURL.length > 0
                    ? new URL(baseURL).origin
                    : 'http://demo.postdot.invalid'
            const signIn = await auth.handler(
                new Request(`${origin}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', origin },
                    body: JSON.stringify({ email, password }),
                })
            )
            if (!signIn.ok) {
                throw new Error(`Demo sign-in answered ${signIn.status}`)
            }
            const setCookies = signIn.headers.getSetCookie()
            const cookie = setCookies.map(value => value.split(';')[0]).join('; ')
            const projectId = await seedFor(userId, cookie, workspace.id)

            return {
                userId,
                workspace: toDemoWorkspace(workspace),
                projectId,
                expiresAt: workspace.createdAt + options.ttlMs,
                setCookies,
            }
        } catch (error) {
            if (organizationId !== undefined) {
                await serverActions.deleteOrganization({ organizationId }).catch(() => undefined)
            }
            await deleteDemoUser(userId)
            throw error
        }
    }

    const resetWorkspace = async (userId: string, cookie: string): Promise<DemoResetResult> => {
        const workspace = await findDemoWorkspaceForUser(userId)
        if (workspace === null) throw new DemoWorkspaceNotFoundError()

        // Only this user's own ephemeral workspace is touched: the lookup
        // above is scoped by their membership, and projects are listed by
        // that workspace id alone.
        const projectIds = (
            await database.sql
                .statement<{ id: string }, [string]>(
                    'select id from projects where workspace_id = ?1 order by created_at, id'
                )
                .all(workspace.id)
        ).map(row => row.id)
        for (const projectId of projectIds) {
            await purgeProject(projectId, userId)
        }

        const projectId = await seedFor(userId, cookie, workspace.id)
        return { workspace, projectId, expiresAt: workspace.createdAt + options.ttlMs }
    }

    const purgeExpired = async (): Promise<number> => {
        const cutoff = now() - options.ttlMs
        // Prefilter by age and non-null metadata in SQL (portable across
        // SQLite and PostgreSQL), then require the explicit demo marker in
        // TypeScript so a real workspace can never be reaped by slug alone.
        const rows = await database.sql
            .statement<ExpiredDemoWorkspaceRow, [number]>(
                `select w.id as id, w.organization_id as organizationId, w.created_at as createdAt,
                        coalesce(member.user_id, '') as memberUserId,
                        organization.metadata as metadata
                 from workspaces as w
                 inner join organization on organization.id = w.organization_id
                 left join member on member.organization_id = w.organization_id
                 where organization.metadata is not null and w.created_at < ?1
                 order by w.created_at, w.id`
            )
            .all(cutoff)
            .then(all => all.filter(row => hasDemoMarker(row.metadata)))

        const workspaceIds = [...new Set(rows.map(row => row.id))]
        const memberByWorkspace = new Map<string, Set<string>>()
        for (const row of rows) {
            if (row.memberUserId.length === 0) continue
            const members = memberByWorkspace.get(row.id) ?? new Set<string>()
            members.add(row.memberUserId)
            memberByWorkspace.set(row.id, members)
        }

        let purged = 0
        for (const workspaceId of workspaceIds) {
            const members = [...(memberByWorkspace.get(workspaceId) ?? [])]
            const actorId = members[0] ?? 'demo-reaper'
            try {
                if (await purgeWorkspaceById(workspaceId, actorId)) purged += 1
            } catch (error) {
                options.onError?.(error)
                continue
            }
            for (const memberUserId of members) {
                await deleteDemoUser(memberUserId)
            }
        }
        return purged
    }

    let reaperTimer: ReturnType<typeof setInterval> | undefined
    const startReaper = async (): Promise<void> => {
        if (reaperTimer !== undefined) return
        await purgeExpired().catch(error => options.onError?.(error))
        reaperTimer = setInterval(() => {
            void purgeExpired().catch(error => options.onError?.(error))
        }, 60_000)
        reaperTimer.unref?.()
    }
    const stopReaper = async (): Promise<void> => {
        if (reaperTimer !== undefined) clearInterval(reaperTimer)
        reaperTimer = undefined
    }

    return {
        maxWorkspaceMediaBytes: options.maxWorkspaceMediaBytes,
        createSession,
        resetWorkspace,
        purgeExpired,
        findDemoWorkspaceForUser,
        isDemoProject,
        countWorkspaceMediaBytes,
        exceedsWorkspaceMediaQuota,
        remainingWorkspaceMediaBytes,
        uploadByteLimit,
        withWorkspaceQuota,
        startReaper,
        stopReaper,
    }
}

interface DemoWorkspaceRow {
    readonly id: string
    readonly organizationId: string
    readonly name: string
    readonly slug: string
    readonly createdAt: number
}

interface ExpiredDemoWorkspaceRow {
    readonly id: string
    readonly organizationId: string
    readonly createdAt: number
    readonly memberUserId: string
    readonly metadata: string | null
}

function toDemoWorkspace(workspace: DemoWorkspaceRow): DemoWorkspace {
    return {
        id: workspace.id,
        organizationId: workspace.organizationId,
        name: workspace.name,
        slug: workspace.slug,
        createdAt: workspace.createdAt,
    }
}

/**
 * Placeholder handed to the lifecycle reconciler when the caller did not
 * provide the real object store. Its store id never matches a queued cleanup
 * object, so reconciliation still finalizes rows while object deletion
 * remains with the installation media maintenance pass.
 */
const unusedMediaStore: MediaStore = {
    storeId: 'demo-reaper-unused-store',
    maxObjectBytes: 1,
    async put(key) {
        return { key, size: 0, lastModified: new Date() }
    },
    async stat() {
        return null
    },
    async open() {
        return null
    },
    async delete() {},
}
