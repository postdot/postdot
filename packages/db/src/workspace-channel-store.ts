import {
    ChannelProfileCompiler,
    createChannel,
    createManualChannelProfile,
    DomainInvariantError,
    requireNonBlank,
    requireTimestamp,
    type ChannelExecutionMode,
    type ChannelProfileDefinition,
    type IdentityImageSource,
} from '@postdot/core'

import { createChannelCadenceStore, validateCadence, type ChannelCadence } from './channel-cadence'
import {
    createChannelSlotStore,
    validateSlots,
    type ChannelSlot,
    type FreeSlotResult,
} from './channel-slots'
import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'
import { normalizeCreationProfile } from './manual-store/channel-profile-definition'
import { invalidProfileError } from './manual-store/content-codec'
import { toProject } from './manual-store/project-channel-mappers'
import type { ProjectRow } from './manual-store/rows'
import { scalarMaxSql } from './sql/dialect'
import { chunksOf, filterSequential, mapSequential, someSequential } from './sql/sequential'
import { createWorkspaceActorStore } from './workspace-actor-store'

export type ChannelProjectAction =
    | 'read_channels'
    | 'create_channels'
    | 'manage_channels'
    | 'share_channels'
    | 'attach_channels'
    | 'withdraw_channels'
    | 'accept_channel_management'
export type ChannelManagementIntent = 'manage_channels' | 'share_channels'

/** Request-bound adapter to the common live authorization path; never an actor-derived grant. */
/** Request-bound authorization port; decisions may read persistence (ADR-097). */
export interface ChannelAccessPolicy {
    authorizeProject(projectId: string, action: ChannelProjectAction): Promise<boolean>
    /**
     * Batch form of `authorizeProject` for list surfaces: every requested
     * project is decided from one membership read, so a page of rows never
     * pays a round trip per row.
     */
    authorizeProjects(
        projectIds: readonly string[],
        action: ChannelProjectAction
    ): Promise<ReadonlyMap<string, boolean>>
    authorizeWorkspace(workspaceId: string, action: ChannelManagementIntent): Promise<boolean>
    /** Includes the sharing capability and key scope for every affected/context project. */
    authorizeSharing(projectIds: readonly string[]): Promise<boolean>
}

export interface WorkspaceChannelContext {
    readonly actorId: string
    readonly authorization: ChannelAccessPolicy
    readonly contextProjectId?: string
}

export type ChannelConnectionState = 'active' | 'reconnect_required' | 'revoked' | 'none'

export interface ChannelRecord {
    readonly id: string
    readonly workspaceId: string
    readonly name: string
    readonly profileVersionId: string
    readonly profileId: string
    readonly connectionState: ChannelConnectionState
    readonly state: 'active' | 'archived'
    readonly archivedAt: number | null
    readonly revision: number
    readonly websiteUrl?: string | null
    readonly imageUrl?: string | null
    readonly imageSource?: IdentityImageSource | null
    readonly executionMode?: ChannelExecutionMode
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ProjectChannelView extends ChannelRecord {
    /** An attachment context, not ownership. */
    readonly projectId: string
    readonly attachmentState: 'active' | 'detached'
    readonly attachmentRevision: number
    readonly profileId: string
    readonly shared: boolean
    readonly canManage: boolean
    readonly canShare: boolean
    readonly canWithdraw: boolean
    readonly management:
        | { readonly kind: 'workspace' }
        | {
              readonly kind: 'project'
              readonly project: { readonly id: string; readonly name: string } | null
          }
}

/** A workspace channel without its project-relative attachment fields. */
export type WorkspaceChannelSummary = Omit<
    ProjectChannelView,
    'projectId' | 'attachmentState' | 'attachmentRevision' | 'canWithdraw'
>

/** A workspace channel plus every project that uses it, detached uses included. */
export type WorkspaceChannelView = WorkspaceChannelSummary & {
    readonly usages: readonly WorkspaceChannelUsage[]
}

/** One project attachment of a channel the caller may read. */
export interface WorkspaceChannelUsage {
    readonly projectId: string
    readonly name: string
    readonly state: 'active' | 'detached'
    readonly revision: number
}

export interface ChannelOccupancyItem {
    readonly channelId: string
    /** Scheduled time, or the recorded publication time once published. */
    readonly at: number
    readonly state: 'scheduled' | 'ready' | 'publishing' | 'published' | 'ambiguous'
    /**
     * Present only for a project the caller can read. Otherwise the item is anonymous:
     * no name, content, publication identity or project count.
     */
    readonly project: {
        readonly id: string
        readonly name: string
        readonly publicationId: string
        readonly title: string | null
    } | null
}

/** Cadence rules with the channel's weekly slots, as the cadence endpoints answer them. */
export type ChannelCadenceRules = ChannelCadence & { readonly slots: ChannelSlot[] }

export type MutationResult =
    | { readonly kind: 'not_found' }
    | { readonly kind: 'stale'; readonly revision: number }
    | { readonly kind: 'unchanged'; readonly revision: number }
    | { readonly kind: 'changed'; readonly revision: number }
    | { readonly kind: 'retirement_required'; readonly revision: number }

/**
 * A manual profile can only be published by hand; any other profile follows the requested mode
 * and is published automatically by default (GH #146).
 */
export function channelExecutionModeFor(
    profile: Pick<ChannelProfileDefinition, 'execution'>,
    requested: ChannelExecutionMode | undefined
): ChannelExecutionMode {
    if (profile.execution.kind === 'manual') {
        if (requested === 'automatic')
            throw new DomainInvariantError(
                'invalid_input',
                'A channel with manual content rules can only be published by hand'
            )
        return 'manual'
    }
    if (requested !== undefined && requested !== 'automatic' && requested !== 'manual')
        throw new DomainInvariantError('invalid_input', `Unknown execution mode: ${requested}`)
    return requested ?? 'automatic'
}

/** Canonical workspace schema only. Wired into the runtime when its ownership migration is activated. */
export function createWorkspaceChannelStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number; readonly createId?: () => string } = {}
) {
    const sql = database.sql
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())
    const journal = createEventJournalStore(database, { createId })
    const compiler = new ChannelProfileCompiler()
    const project = sql.statement<ProjectRow, [string]>(
        `select id,name,time_zone as timeZone,workspace_id as workspaceId,primary_category_id as primaryCategoryId,client_id as clientId,marketing_enabled as marketingEnabled,website_url as websiteUrl,image_url as imageUrl,image_source as imageSource,created_at as createdAt,updated_at as updatedAt from projects where id=?`
    )
    const channelSelect = `select c.id,c.workspace_id as workspaceId,c.name,c.profile_version_id as profileVersionId,p.profile_id as profileId,coalesce(cred.state,'none') as connectionState,c.state,c.archived_at as archivedAt,c.revision,c.website_url as websiteUrl,c.image_url as imageUrl,c.image_source as imageSource,c.execution_mode as executionMode,c.created_at as createdAt,c.updated_at as updatedAt from channels c join channel_profile_versions p on p.workspace_id=c.workspace_id and p.channel_id=c.id and p.id=c.profile_version_id left join publishers pub on pub.workspace_id=c.workspace_id and pub.channel_id=c.id left join publisher_connections conn on conn.workspace_id=pub.workspace_id and conn.publisher_id=pub.id left join publisher_credentials cred on cred.workspace_id=conn.workspace_id and cred.id=conn.credential_id`
    const channel = sql.statement<ChannelRecord, [string]>(`${channelSelect} where c.id=?`)
    /** Batched channel read for list operations: one query instead of one per row. */
    const channelsById = async (ids: readonly string[]): Promise<Map<string, ChannelRecord>> => {
        const byId = new Map<string, ChannelRecord>()
        for (const chunk of chunksOf(ids)) {
            const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ')
            const rows = await sql
                .statement<ChannelRecord, [string, ...string[]]>(
                    `${channelSelect} where c.id in (${placeholders})`
                )
                .all(chunk[0]!, ...chunk.slice(1))
            for (const row of rows) byId.set(row.id, row)
        }
        return byId
    }
    const manager = sql.statement<{ projectId: string; name: string }, [string]>(
        `select m.project_id as projectId,p.name from channel_managers m join projects p on p.id=m.project_id where m.channel_id=?`
    )
    const attachment = sql.statement<
        { state: 'active' | 'detached'; revision: number },
        [string, string]
    >(`select state,revision from project_channel_attachments where project_id=? and channel_id=?`)
    const validActor = sql.statement<{ id: string }, [string, string]>(
        `select id from actors where workspace_id=? and id=?`
    )
    const lifecycle = sql.statement<{ state: string }, [string, string]>(
        `select state from resource_lifecycles where kind=? and resource_id=?`
    )
    /**
     * Per-call preloads for list operations: managers and active attachments
     * are read in one query each, lifecycle checks are shared between rows, and
     * authorization answers are asked once per distinct question instead of
     * once per row. Absent outside a list call, where helpers read as before.
     */
    interface ChannelReadBatch {
        readonly managers: ReadonlyMap<string, { projectId: string; name: string } | null>
        readonly attachments?: ReadonlyMap<string, readonly string[]>
        readonly active: Map<string, Promise<boolean>>
        readonly workspaces: Map<string, Promise<boolean>>
        readonly projects: Map<string, boolean>
    }
    const newChannelReadBatch = (): ChannelReadBatch => ({
        managers: new Map(),
        active: new Map(),
        workspaces: new Map(),
        projects: new Map(),
    })
    const managersByChannel = async (
        batch: ChannelReadBatch,
        ids: readonly string[]
    ): Promise<ChannelReadBatch> => {
        const managers = new Map<string, { projectId: string; name: string } | null>(batch.managers)
        for (const chunk of chunksOf(ids)) {
            const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ')
            const rows = await sql
                .statement<
                    { channelId: string; projectId: string; name: string },
                    [string, ...string[]]
                >(
                    `select m.channel_id as channelId,m.project_id as projectId,p.name from channel_managers m join projects p on p.id=m.project_id where m.channel_id in (${placeholders})`
                )
                .all(chunk[0]!, ...chunk.slice(1))
            for (const row of rows)
                managers.set(row.channelId, { projectId: row.projectId, name: row.name })
        }
        return { ...batch, managers }
    }
    const attachmentsByChannel = async (
        batch: ChannelReadBatch,
        ids: readonly string[]
    ): Promise<ChannelReadBatch> => {
        const attachments = new Map<string, string[]>()
        for (const id of ids) attachments.set(id, [])
        for (const chunk of chunksOf(ids)) {
            const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ')
            const rows = await sql
                .statement<{ channelId: string; projectId: string }, [string, ...string[]]>(
                    `select channel_id as channelId,project_id as projectId from project_channel_attachments where channel_id in (${placeholders}) and state='active' order by channel_id,project_id`
                )
                .all(chunk[0]!, ...chunk.slice(1))
            for (const row of rows) attachments.get(row.channelId)?.push(row.projectId)
        }
        return { ...batch, attachments }
    }
    /**
     * Attached projects per channel in one read per 500 ids, so a page of
     * channels never pays a query per channel to learn where it is used.
     */
    const usagesByChannel = async (
        ids: readonly string[],
        includeDetached: boolean
    ): Promise<Map<string, WorkspaceChannelUsage[]>> => {
        const usages = new Map<string, WorkspaceChannelUsage[]>()
        for (const id of ids) usages.set(id, [])
        for (const chunk of chunksOf(ids)) {
            const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ')
            const includeAll = `?${chunk.length + 1}`
            const rows = await sql
                .statement<WorkspaceChannelUsage & { channelId: string }, [...string[], number]>(
                    `select a.channel_id as channelId,a.project_id as projectId,p.name,a.state,a.revision from project_channel_attachments a join projects p on p.workspace_id=a.workspace_id and p.id=a.project_id where a.channel_id in (${placeholders}) and (${includeAll}=1 or a.state='active') order by p.name,p.id`
                )
                .all(chunk[0]!, ...chunk.slice(1), includeDetached ? 1 : 0)
            for (const row of rows)
                usages.get(row.channelId)?.push({
                    projectId: row.projectId,
                    name: row.name,
                    state: row.state,
                    revision: row.revision,
                })
        }
        return usages
    }
    const managerFor = async (channelId: string, batch?: ChannelReadBatch) =>
        batch === undefined ? manager.get(channelId) : (batch.managers.get(channelId) ?? null)
    const isActive = async (
        kind: 'workspace' | 'project',
        id: string,
        batch?: ChannelReadBatch
    ) => {
        const load = async () => {
            const value = await lifecycle.get(kind, id)
            return value === null || value.state === 'active'
        }
        if (batch === undefined) return load()
        const key = `${kind}:${id}`
        let pending = batch.active.get(key)
        if (pending === undefined) {
            pending = load()
            batch.active.set(key, pending)
        }
        return pending
    }
    /**
     * Workspace management asked once per call. A list asks the same question
     * about the same workspace for every row, so the answer is memoized.
     */
    const workspaceAllowed = async (
        ctx: WorkspaceChannelContext,
        workspaceId: string,
        intent: ChannelManagementIntent,
        batch?: ChannelReadBatch
    ): Promise<boolean> => {
        if (batch === undefined)
            return (await ctx.authorization.authorizeWorkspace(workspaceId, intent)) === true
        const key = `${workspaceId}\n${intent}`
        let pending = batch.workspaces.get(key)
        if (pending === undefined) {
            pending = ctx.authorization
                .authorizeWorkspace(workspaceId, intent)
                .then(value => value === true)
            batch.workspaces.set(key, pending)
        }
        return pending
    }
    /**
     * A project decision the page already holds, or the single question the
     * policy port answers when a row was not preloaded (write paths, one-off
     * reads). Results land in the batch so a repeated row costs nothing.
     */
    const projectAllowed = async (
        ctx: WorkspaceChannelContext,
        projectId: string,
        action: ChannelProjectAction,
        batch?: ChannelReadBatch
    ): Promise<boolean> => {
        if (batch === undefined)
            return (await ctx.authorization.authorizeProject(projectId, action)) === true
        const key = `${action}\n${projectId}`
        const decided = batch.projects.get(key)
        if (decided !== undefined) return decided
        const value = (await ctx.authorization.authorizeProject(projectId, action)) === true
        batch.projects.set(key, value)
        return value
    }
    /**
     * Answers a page of project questions with one policy call per action, so a
     * list of rows managed by different projects still costs a bounded number
     * of reads instead of one per row.
     */
    const preloadProjectDecisions = async (
        ctx: WorkspaceChannelContext,
        batch: ChannelReadBatch,
        projectIds: readonly string[],
        actions: readonly ChannelProjectAction[]
    ) => {
        for (const action of actions) {
            const missing = [...new Set(projectIds)].filter(
                projectId => !batch.projects.has(`${action}\n${projectId}`)
            )
            if (missing.length === 0) continue
            const decisions = await ctx.authorization.authorizeProjects(missing, action)
            for (const projectId of missing)
                batch.projects.set(`${action}\n${projectId}`, decisions.get(projectId) === true)
        }
    }
    /**
     * Answers every lifecycle question a page can ask in one read per kind, so
     * a list of rows never pays a query per row to learn whether the project or
     * workspace around it is still active. Absent rows read as active, exactly
     * as the single-row path reports them.
     */
    const preloadActivity = async (
        batch: ChannelReadBatch,
        ids: {
            readonly projects: readonly string[]
            readonly workspaces: readonly string[]
        }
    ): Promise<void> => {
        const kinds = [
            ['project', ids.projects],
            ['workspace', ids.workspaces],
        ] as const
        for (const [kind, values] of kinds) {
            const missing = [...new Set(values)].filter(id => !batch.active.has(`${kind}:${id}`))
            for (const chunk of chunksOf(missing)) {
                const placeholders = chunk.map((_, index) => `?${index + 2}`).join(', ')
                const rows = await sql
                    .statement<{ resourceId: string; state: string }, [string, ...string[]]>(
                        `select resource_id as resourceId,state from resource_lifecycles where kind=?1 and resource_id in (${placeholders})`
                    )
                    .all(kind, ...chunk)
                for (const row of rows)
                    batch.active.set(
                        `${kind}:${row.resourceId}`,
                        Promise.resolve(row.state === 'active')
                    )
                for (const id of chunk)
                    if (!batch.active.has(`${kind}:${id}`))
                        batch.active.set(`${kind}:${id}`, Promise.resolve(true))
            }
        }
    }
    const manages = async (
        ctx: WorkspaceChannelContext,
        row: ChannelRecord,
        intent: ChannelManagementIntent,
        batch?: ChannelReadBatch
    ) => {
        if (!(await isActive('workspace', row.workspaceId, batch))) return false
        if (await workspaceAllowed(ctx, row.workspaceId, intent, batch)) return true
        const managing = await managerFor(row.id, batch)
        return (
            managing !== null &&
            (await isActive('project', managing.projectId, batch)) &&
            (await projectAllowed(ctx, managing.projectId, intent, batch))
        )
    }
    const affected = async (
        ctx: WorkspaceChannelContext,
        row: ChannelRecord,
        target: string,
        batch?: ChannelReadBatch
    ) => {
        const source = (await managerFor(row.id, batch))?.projectId
        return [
            ...new Set(
                [ctx.contextProjectId, source, target].filter(
                    (id): id is string => id !== undefined
                )
            ),
        ].sort()
    }
    const allowedActor = async (ctx: WorkspaceChannelContext, row: ChannelRecord) =>
        (await validActor.get(row.workspaceId, requireNonBlank(ctx.actorId, 'actorId'))) !== null
    const validateRevision = (revision: number) => {
        if (!Number.isSafeInteger(revision) || revision < 1)
            throw new DomainInvariantError(
                'invalid_input',
                'Expected channel revision must be a positive safe integer'
            )
    }
    const record = async (
        ctx: WorkspaceChannelContext,
        row: ChannelRecord,
        name: string,
        projectId: string,
        timestamp: number,
        payload: Readonly<Record<string, unknown>> = {}
    ) => {
        await journal.appendWorkspace({
            workspaceId: row.workspaceId,
            actorId: ctx.actorId,
            name,
            version: 1,
            subject: { type: 'channel', id: row.id },
            payload: { projectId, ...payload },
            occurredAt: timestamp,
        })
        recordDatabaseCommitProject(database, projectId)
    }
    const bump = async (row: ChannelRecord, timestamp: number) => {
        const result = await sql
            .statement(
                'update channels set revision=revision+1,updated_at=? where id=? and revision=?'
            )
            .run(timestamp, row.id, row.revision)
        if (result.changes !== 1)
            throw new Error('Channel revision changed inside its write transaction')
        return row.revision + 1
    }

    const create = defineTransaction(
        database,
        async (
            ctx: WorkspaceChannelContext,
            input: {
                projectId: string
                name: string
                profile?: ChannelProfileDefinition
                executionMode?: ChannelExecutionMode
            }
        ) => {
            const target = await project.get(input.projectId)
            if (
                !target?.workspaceId ||
                (await ctx.authorization.authorizeProject(target.id, 'create_channels')) !== true ||
                !(await isActive('project', target.id)) ||
                !(await isActive('workspace', target.workspaceId)) ||
                !(await validActor.get(target.workspaceId, ctx.actorId))
            )
                return { kind: 'not_found' } as const
            const compiled = compiler.compile(
                normalizeCreationProfile(input.profile ?? createManualChannelProfile())
            )
            if (!compiled.ok) throw invalidProfileError(compiled.issues)
            const profile = compiled.value.profile
            const timestamp = requireTimestamp(now(), 'now')
            const value = createChannel({
                id: createId(),
                project: toProject(target),
                name: input.name,
                profileId: profile.id,
                profileVersionId: createId(),
                executionMode: channelExecutionModeFor(profile, input.executionMode),
                now: timestamp,
            })
            await sql
                .statement(
                    `insert into channels (id,workspace_id,name,profile_version_id,execution_mode,created_at,updated_at) values (?,?,?,?,?,?,?)`
                )
                .run(
                    value.id,
                    target.workspaceId,
                    value.name,
                    value.profileVersionId,
                    value.executionMode ?? 'automatic',
                    timestamp,
                    timestamp
                )
            await sql
                .statement(
                    `insert into channel_profile_versions (id,workspace_id,channel_id,profile_id,version,origin,state,profile_json,profile_hash,schema_hash,created_by_actor_id,created_at,updated_at) values (?,?,?,?,?,?,'active',?,?,?,?,?,?)`
                )
                .run(
                    value.profileVersionId,
                    target.workspaceId,
                    value.id,
                    profile.id,
                    profile.version,
                    profile.origin,
                    JSON.stringify(profile),
                    profile.profileHash,
                    profile.schemaHash,
                    ctx.actorId,
                    timestamp,
                    timestamp
                )
            await sql
                .statement(
                    `insert into project_channel_attachments (project_id,channel_id,workspace_id,origin,attached_by_actor_id,attached_at) values (?,?,?,'explicit',?,?)`
                )
                .run(target.id, value.id, target.workspaceId, ctx.actorId, timestamp)
            await sql
                .statement(
                    `insert into channel_managers (channel_id,project_id,workspace_id) values (?,?,?)`
                )
                .run(value.id, target.id, target.workspaceId)
            const saved = (await channel.get(value.id))!
            await record(ctx, saved, 'channel.created', target.id, timestamp)
            return { kind: 'created', channel: saved } as const
        }
    )

    const attach = defineTransaction(
        database,
        async (
            ctx: WorkspaceChannelContext,
            input: { channelId: string; projectId: string; expectedRevision: number }
        ): Promise<MutationResult> => {
            const row = await channel.get(input.channelId),
                target = await project.get(input.projectId)
            if (
                !row ||
                row.state !== 'active' ||
                target?.workspaceId !== row.workspaceId ||
                !(await isActive('project', target.id)) ||
                !(await isActive('workspace', row.workspaceId)) ||
                !(await allowedActor(ctx, row)) ||
                !(await manages(ctx, row, 'share_channels')) ||
                (await ctx.authorization.authorizeProject(target.id, 'attach_channels')) !== true ||
                (await ctx.authorization.authorizeSharing(await affected(ctx, row, target.id))) !==
                    true
            )
                return { kind: 'not_found' }
            validateRevision(input.expectedRevision)
            if (input.expectedRevision !== row.revision)
                return { kind: 'stale', revision: row.revision }
            const existing = await attachment.get(target.id, row.id)
            if (existing?.state === 'active') return { kind: 'unchanged', revision: row.revision }
            const timestamp = requireTimestamp(now(), 'now')
            if (existing)
                await sql
                    .statement(
                        `update project_channel_attachments set state='active',detached_at=NULL,revision=revision+1 where project_id=? and channel_id=?`
                    )
                    .run(target.id, row.id)
            else
                await sql
                    .statement(
                        `insert into project_channel_attachments(project_id,channel_id,workspace_id,origin,attached_by_actor_id,attached_at) values (?,?,?,'explicit',?,?)`
                    )
                    .run(target.id, row.id, row.workspaceId, ctx.actorId, timestamp)
            const revision = await bump(row, timestamp)
            await record(ctx, row, 'channel.project_attached', target.id, timestamp)
            return { kind: 'changed', revision }
        }
    )

    const detach = defineTransaction(
        database,
        async (
            ctx: WorkspaceChannelContext,
            input: {
                channelId: string
                projectId: string
                expectedRevision: number
                lastAttachment?: 'archive'
            }
        ): Promise<MutationResult> => {
            const row = await channel.get(input.channelId),
                target = await project.get(input.projectId)
            if (
                !row ||
                target?.workspaceId !== row.workspaceId ||
                !(await isActive('project', target.id)) ||
                !(await isActive('workspace', row.workspaceId)) ||
                !(await allowedActor(ctx, row)) ||
                !(
                    (await ctx.authorization.authorizeProject(target.id, 'withdraw_channels')) ===
                        true || (await manages(ctx, row, 'share_channels'))
                ) ||
                (await ctx.authorization.authorizeSharing(
                    (await ctx.authorization.authorizeProject(target.id, 'withdraw_channels')) ===
                        true
                        ? [
                              ...new Set(
                                  [ctx.contextProjectId, target.id].filter(
                                      (id): id is string => id !== undefined
                                  )
                              ),
                          ].sort()
                        : await affected(ctx, row, target.id)
                )) !== true
            )
                return { kind: 'not_found' }
            const existing = await attachment.get(target.id, row.id)
            if (!existing) return { kind: 'not_found' }
            validateRevision(input.expectedRevision)
            if (input.expectedRevision !== row.revision)
                return { kind: 'stale', revision: row.revision }
            if (existing.state === 'detached') return { kind: 'unchanged', revision: row.revision }
            const last =
                (
                    await sql
                        .statement<{ present: number }, [string, string]>(
                            "select exists(select 1 from project_channel_attachments where channel_id=? and project_id<>? and state='active') as present"
                        )
                        .get(row.id, target.id)
                )?.present !== 1
            const archive = last && row.state === 'active'
            if (archive && input.lastAttachment !== 'archive')
                return { kind: 'retirement_required', revision: row.revision }
            const timestamp = requireTimestamp(now(), 'now')
            await sql
                .statement(
                    `update project_channel_attachments set state='detached',detached_at=?,revision=revision+1 where project_id=? and channel_id=?`
                )
                .run(timestamp, target.id, row.id)
            if (archive)
                await sql
                    .statement("update channels set state='archived',archived_at=? where id=?")
                    .run(timestamp, row.id)
            const revision = await bump(row, timestamp)
            await record(ctx, row, 'channel.project_detached', target.id, timestamp)
            if (archive) await record(ctx, row, 'channel.archived', target.id, timestamp)
            return { kind: 'changed', revision }
        }
    )

    const transfer = defineTransaction(
        database,
        async (
            ctx: WorkspaceChannelContext,
            input: { channelId: string; projectId: string; expectedRevision: number }
        ): Promise<MutationResult> => {
            const row = await channel.get(input.channelId),
                target = await project.get(input.projectId)
            if (
                !row ||
                target?.workspaceId !== row.workspaceId ||
                !(await isActive('workspace', row.workspaceId)) ||
                !(await isActive('project', target.id)) ||
                !(await allowedActor(ctx, row)) ||
                !(await manages(ctx, row, 'share_channels')) ||
                (await ctx.authorization.authorizeProject(
                    target.id,
                    'accept_channel_management'
                )) !== true ||
                (await ctx.authorization.authorizeSharing(await affected(ctx, row, target.id))) !==
                    true ||
                (await attachment.get(target.id, row.id))?.state !== 'active'
            )
                return { kind: 'not_found' }
            validateRevision(input.expectedRevision)
            if (input.expectedRevision !== row.revision)
                return { kind: 'stale', revision: row.revision }
            const previousManager = await manager.get(row.id)
            if (previousManager?.projectId === target.id)
                return { kind: 'unchanged', revision: row.revision }
            const timestamp = requireTimestamp(now(), 'now')
            await sql
                .statement(
                    `insert into channel_managers(channel_id,project_id,workspace_id) values (?,?,?) on conflict(channel_id) do update set project_id=excluded.project_id,workspace_id=excluded.workspace_id`
                )
                .run(row.id, target.id, row.workspaceId)
            const revision = await bump(row, timestamp)
            await record(ctx, row, 'channel.management_transferred', target.id, timestamp, {
                fromProjectId: previousManager?.projectId ?? null,
                toProjectId: target.id,
            })
            return { kind: 'changed', revision }
        }
    )

    const readable = async (
        ctx: WorkspaceChannelContext,
        row: ChannelRecord,
        batch?: ChannelReadBatch
    ) => {
        // Loaded lazily, only when the checks above have not already passed.
        const attachedProjectIds = async () =>
            batch?.attachments !== undefined
                ? (batch.attachments.get(row.id) ?? []).map(projectId => ({ projectId }))
                : await sql
                      .statement<{ projectId: string }, [string]>(
                          "select project_id as projectId from project_channel_attachments where channel_id=? and state='active'"
                      )
                      .all(row.id)
        return (
            (await workspaceAllowed(ctx, row.workspaceId, 'manage_channels', batch)) ||
            (await workspaceAllowed(ctx, row.workspaceId, 'share_channels', batch)) ||
            (await manages(ctx, row, 'manage_channels', batch)) ||
            (await manages(ctx, row, 'share_channels', batch)) ||
            (await someSequential(
                await attachedProjectIds(),
                async value => await projectAllowed(ctx, value.projectId, 'read_channels', batch)
            ))
        )
    }

    const describe = async (
        ctx: WorkspaceChannelContext,
        row: ChannelRecord,
        shared: boolean,
        contextProjectId?: string,
        batch?: ChannelReadBatch
    ): Promise<WorkspaceChannelSummary> => {
        const managing = await managerFor(row.id, batch)
        const projects =
            contextProjectId === undefined
                ? [
                      ...new Set(
                          [ctx.contextProjectId, managing?.projectId].filter(
                              (id): id is string => id !== undefined
                          )
                      ),
                  ].sort()
                : await affected(ctx, row, contextProjectId, batch)
        return {
            ...row,
            shared,
            canManage: await manages(ctx, row, 'manage_channels', batch),
            canShare:
                (await manages(ctx, row, 'share_channels', batch)) &&
                (await ctx.authorization.authorizeSharing(projects)) === true,
            management:
                managing === null
                    ? { kind: 'workspace' }
                    : {
                          kind: 'project',
                          project:
                              (await projectAllowed(
                                  ctx,
                                  managing.projectId,
                                  'read_channels',
                                  batch
                              )) === true
                                  ? { id: managing.projectId, name: managing.name }
                                  : null,
                      },
        }
    }

    const cadence = createChannelCadenceStore(database)
    const slots = createChannelSlotStore(database)
    const configureCadence = defineTransaction(
        database,
        async (
            ctx: WorkspaceChannelContext,
            input: {
                channelId: string
                expectedRevision: number
                timeZone?: string
                dailyMax: number | null
                weeklyMax: number | null
                minimumIntervalMs: number | null
                /** When present, replaces the channel's weekly slots in the same write. */
                slots?: readonly ChannelSlot[]
            }
        ) => {
            const row = await channel.get(input.channelId)
            if (
                !row ||
                !(await allowedActor(ctx, row)) ||
                !(await manages(ctx, row, 'manage_channels')) ||
                row.state !== 'active'
            )
                return null
            const current = await cadence.get(row.id)
            if ((current?.revision ?? 0) !== input.expectedRevision)
                throw new DomainInvariantError(
                    'write_conflict',
                    'The cadence changed; reload it and retry'
                )
            const defaults = await manager.get(row.id)
            const timeZone =
                input.timeZone ??
                current?.timeZone ??
                (defaults ? (await project.get(defaults.projectId))?.timeZone : undefined) ??
                'UTC'
            const value = {
                timeZone,
                dailyMax: input.dailyMax,
                weeklyMax: input.weeklyMax,
                minimumIntervalMs: input.minimumIntervalMs,
            }
            validateCadence(value)
            const nextSlots = input.slots === undefined ? undefined : validateSlots(input.slots)
            await sql
                .statement(`insert into channel_cadence (channel_id,revision,time_zone,daily_max,weekly_max,minimum_interval_ms,updated_by_actor_id,updated_at)
            values (?,1,?,?,?,?,?,?) on conflict(channel_id) do update set revision=channel_cadence.revision+1,time_zone=excluded.time_zone,
            daily_max=excluded.daily_max,weekly_max=excluded.weekly_max,minimum_interval_ms=excluded.minimum_interval_ms,
            updated_by_actor_id=excluded.updated_by_actor_id,updated_at=excluded.updated_at`)
                .run(
                    row.id,
                    timeZone,
                    input.dailyMax,
                    input.weeklyMax,
                    input.minimumIntervalMs,
                    ctx.actorId,
                    now()
                )
            await sql
                .statement(
                    `update channel_cadence set last_effect_at=nullif(${scalarMaxSql(sql.dialect, 'coalesce(last_effect_at,0)', 'coalesce((select max(j.effect_started_at) from jobs j join publications p on p.id=j.publication_id where p.channel_id=?1),0)')},0) where channel_id=?1`
                )
                .run(row.id)
            await sql
                .statement(
                    'delete from publication_cadence_overrides where publication_id in (select id from publications where channel_id=?)'
                )
                .run(row.id)
            if (nextSlots !== undefined) await slots.replace(row.id, nextSlots)
            await record(
                ctx,
                row,
                'channel.cadence_updated',
                ctx.contextProjectId ?? defaults?.projectId ?? '',
                now(),
                nextSlots === undefined ? value : { ...value, slots: nextSlots }
            )
            for (const item of await sql
                .statement<{ projectId: string }, [string]>(
                    "select project_id as projectId from project_channel_attachments where channel_id=? and state='active'"
                )
                .all(row.id))
                recordDatabaseCommitProject(database, item.projectId)
            const saved = (await cadence.get(row.id))!
            return { ...saved, slots: await slots.get(row.id) }
        }
    )

    const projectActor = sql.statement<{ id: string }, [string, string]>(
        `select id from actors where project_id=? and subject_id=? and kind in ('human','agent','api_token') order by created_at,id limit 1`
    )
    const workspaceActors = createWorkspaceActorStore(database, { now, createId })

    return {
        /** Workspace binding only; each mutation still checks its own live authority. */
        async isWorkspaceChannel(
            ctx: WorkspaceChannelContext,
            workspaceId: string,
            channelId: string
        ): Promise<boolean> {
            return database.sql.transaction(async () => {
                const row = await channel.get(channelId)
                return (
                    row !== null &&
                    row.workspaceId === workspaceId &&
                    (await allowedActor(ctx, row))
                )
            }, 'deferred')
        },
        async workspaceContextFor(input: {
            workspaceId: string
            subjectId: string
            displayName: string
            authorization: ChannelAccessPolicy
        }): Promise<WorkspaceChannelContext | null> {
            return database.sql.transaction(async () => {
                const workspaceId = requireNonBlank(input.workspaceId, 'workspaceId')
                const rows = await sql
                    .statement<{ id: string }, [string]>(
                        'select id from projects where workspace_id=?'
                    )
                    .all(workspaceId)
                if (
                    !(await input.authorization.authorizeWorkspace(
                        workspaceId,
                        'manage_channels'
                    )) &&
                    !(await input.authorization.authorizeWorkspace(
                        workspaceId,
                        'share_channels'
                    )) &&
                    !(await someSequential(rows, row =>
                        someSequential(
                            [
                                'read_channels',
                                'manage_channels',
                                'share_channels',
                                'withdraw_channels',
                            ],
                            action =>
                                input.authorization.authorizeProject(
                                    row.id,
                                    action as ChannelProjectAction
                                )
                        )
                    ))
                )
                    return null
                const actor = await workspaceActors.ensureForSubject(input)
                return { actorId: actor.id, authorization: input.authorization }
            }, 'immediate')
        },
        async getCadence(
            ctx: WorkspaceChannelContext,
            channelId: string
        ): Promise<{ rules: ChannelCadenceRules | null; canManage: boolean } | null> {
            return database.sql.transaction(async () => {
                const row = await channel.get(channelId)
                if (!row || !(await allowedActor(ctx, row)) || !(await readable(ctx, row)))
                    return null
                const rules = await cadence.get(channelId)
                return {
                    rules: rules === null ? null : { ...rules, slots: await slots.get(channelId) },
                    canManage: await manages(ctx, row, 'manage_channels'),
                }
            }, 'deferred')
        },
        configureCadence(
            ctx: WorkspaceChannelContext,
            input: Parameters<typeof configureCadence>[1]
        ) {
            return configureCadence.immediate(ctx, input)
        },
        /**
         * Next free slot instants shared by the given channels in the
         * context project. Every channel must be attached to that project
         * and readable by the caller; otherwise the lookup answers null.
         */
        async findFreeSlots(
            ctx: WorkspaceChannelContext,
            input: {
                channelIds: readonly string[]
                fromMs: number
                count: number
            }
        ): Promise<FreeSlotResult | null> {
            return database.sql.transaction(async () => {
                const projectId = ctx.contextProjectId
                if (!projectId) return null
                const contextProject = await project.get(projectId)
                if (!contextProject) return null
                for (const channelId of new Set(input.channelIds)) {
                    const row = await channel.get(channelId)
                    if (
                        !row ||
                        !(await allowedActor(ctx, row)) ||
                        !(await readable(ctx, row)) ||
                        (await attachment.get(projectId, channelId))?.state !== 'active'
                    )
                        return null
                }
                return slots.findFree({
                    projectTimeZone: contextProject.timeZone,
                    channelIds: input.channelIds,
                    fromMs: input.fromMs,
                    count: input.count,
                })
            }, 'deferred')
        },
        /**
         * Resolve the request's attribution actor from a live project actor. The result carries no grant:
         * every operation still asks the supplied policy port.
         */
        async contextFor(input: {
            readonly subjectId: string
            readonly contextProjectId: string
            readonly authorization: ChannelAccessPolicy
        }): Promise<WorkspaceChannelContext | null> {
            return database.sql.transaction(async () => {
                const contextProject = await project.get(
                    requireNonBlank(input.contextProjectId, 'projectId')
                )
                if (!contextProject?.workspaceId) return null
                const actor = await projectActor.get(
                    contextProject.id,
                    requireNonBlank(input.subjectId, 'subjectId')
                )
                if (!actor) return null
                const attribution = await workspaceActors.ensureFromProjectActor({
                    workspaceId: contextProject.workspaceId,
                    projectActorId: actor.id,
                })
                return attribution
                    ? {
                          actorId: attribution.id,
                          contextProjectId: contextProject.id,
                          authorization: input.authorization,
                      }
                    : null
            }, 'immediate')
        },
        create(
            ctx: WorkspaceChannelContext,
            input: {
                projectId: string
                name: string
                profile?: ChannelProfileDefinition
                executionMode?: ChannelExecutionMode
            }
        ) {
            return create.immediate(ctx, {
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                name: requireNonBlank(input.name, 'name'),
            })
        },
        async listProject(
            ctx: WorkspaceChannelContext,
            projectId: string,
            includeDetached = false
        ): Promise<readonly ProjectChannelView[] | null> {
            return database.sql.transaction(async () => {
                const id = requireNonBlank(projectId, 'projectId')
                if ((await ctx.authorization.authorizeProject(id, 'read_channels')) !== true)
                    return null
                const target = await project.get(id)
                if (!target?.workspaceId) return null
                const rows = await sql
                    .statement<
                        {
                            id: string
                            attachmentState: 'active' | 'detached'
                            attachmentRevision: number
                            profileId: string
                            shared: number
                        },
                        [string, number]
                    >(`select c.id,a.state as attachmentState,a.revision as attachmentRevision,p.profile_id as profileId,
                exists(select 1 from project_channel_attachments other where other.channel_id=c.id and other.state='active' limit 1 offset 1) as shared
                from project_channel_attachments a join channels c on c.workspace_id=a.workspace_id and c.id=a.channel_id join channel_profile_versions p on p.workspace_id=c.workspace_id and p.channel_id=c.id and p.id=c.profile_version_id
                where a.project_id=?1 and (?2=1 or a.state='active') order by c.created_at,c.id`)
                    .all(id, includeDetached ? 1 : 0)
                const channelIds = rows.map(value => value.id)
                const channels = await channelsById(channelIds)
                const batch = await managersByChannel(newChannelReadBatch(), channelIds)
                // Every row asks about the same workspace and about its channel's
                // manager, so the whole page is decided up front: workspace management
                // once per intent, then one batched call per project action a row that
                // workspace management did not settle will actually need.
                const manageWorkspace = await workspaceAllowed(
                    ctx,
                    target.workspaceId,
                    'manage_channels',
                    batch
                )
                const shareWorkspace = await workspaceAllowed(
                    ctx,
                    target.workspaceId,
                    'share_channels',
                    batch
                )
                const managerProjectIds = [
                    ...new Set(
                        [...batch.managers.values()]
                            .map(manager => manager?.projectId)
                            .filter((projectId): projectId is string => projectId !== undefined)
                    ),
                ]
                const actions: ChannelProjectAction[] = ['read_channels']
                if (!manageWorkspace) actions.push('manage_channels')
                if (!shareWorkspace) actions.push('share_channels')
                await preloadProjectDecisions(ctx, batch, managerProjectIds, actions)
                // The withdraw checks repeat the same project on every row:
                // decide each distinct question once per call.
                const sharingCache = new Map<string, Promise<boolean>>()
                const sharingAllowed = async (projectIds: readonly string[]) => {
                    const key = projectIds.join('\n')
                    let pending = sharingCache.get(key)
                    if (pending === undefined) {
                        pending = ctx.authorization
                            .authorizeSharing(projectIds)
                            .then(value => value === true)
                        sharingCache.set(key, pending)
                    }
                    return pending
                }
                let withdrawPending: Promise<boolean> | undefined
                const withdrawAllowed = async () => {
                    withdrawPending ??= ctx.authorization
                        .authorizeProject(id, 'withdraw_channels')
                        .then(value => value === true)
                    return withdrawPending
                }
                return mapSequential(rows, async value => {
                    const row = channels.get(value.id)!
                    return {
                        ...(await describe(ctx, row, value.shared === 1, id, batch)),
                        projectId: id,
                        attachmentState: value.attachmentState,
                        attachmentRevision: value.attachmentRevision,
                        canWithdraw:
                            value.attachmentState === 'active' &&
                            (await isActive('workspace', row.workspaceId, batch)) &&
                            (await isActive('project', id, batch)) &&
                            ((await withdrawAllowed())
                                ? await sharingAllowed(
                                      [
                                          ...new Set(
                                              [ctx.contextProjectId, id].filter(
                                                  (value): value is string => value !== undefined
                                              )
                                          ),
                                      ].sort()
                                  )
                                : (await manages(ctx, row, 'share_channels', batch)) &&
                                  (await sharingAllowed(await affected(ctx, row, id, batch)))),
                    }
                })
            }, 'deferred')
        },
        /**
         * Time already taken on the channels this project uses by OTHER attached projects.
         * Drafts, cancelled and definitely failed work occupy nothing and are never reported.
         */
        async occupancy(
            ctx: WorkspaceChannelContext,
            projectId: string,
            range: { readonly from: number; readonly to: number }
        ): Promise<readonly ChannelOccupancyItem[] | null> {
            return database.sql.transaction(async () => {
                const id = requireNonBlank(projectId, 'projectId')
                if ((await ctx.authorization.authorizeProject(id, 'read_channels')) !== true)
                    return null
                if (
                    !Number.isSafeInteger(range.from) ||
                    !Number.isSafeInteger(range.to) ||
                    range.to <= range.from
                )
                    throw new DomainInvariantError(
                        'invalid_input',
                        'The occupancy range is invalid'
                    )
                const rows = await sql
                    .statement<
                        {
                            publicationId: string
                            projectId: string
                            projectName: string
                            channelId: string
                            state: ChannelOccupancyItem['state']
                            at: number
                            title: string | null
                        },
                        [string, number, number]
                    >(`select p.id as publicationId,p.project_id as projectId,pr.name as projectName,p.channel_id as channelId,p.state,
                    case when p.state='published' then coalesce(p.published_at,p.scheduled_at) else p.scheduled_at end as at,
                    post.title as title
                    from publications p
                    join project_channel_attachments mine on mine.project_id=?1 and mine.channel_id=p.channel_id and mine.state='active'
                    join projects pr on pr.id=p.project_id
                    left join posts post on post.project_id=p.project_id and post.id=p.post_id
                    left join project_channel_attachments theirs on theirs.project_id=p.project_id and theirs.channel_id=p.channel_id
                    where p.project_id<>?1
                      and p.state in ('scheduled','ready','publishing','published','ambiguous')
                      and (theirs.state='active' or p.state in ('published','ambiguous'))
                      and (case when p.state='published' then coalesce(p.published_at,p.scheduled_at) else p.scheduled_at end) >= ?2
                      and (case when p.state='published' then coalesce(p.published_at,p.scheduled_at) else p.scheduled_at end) < ?3
                    order by at,p.id limit 500`)
                    .all(id, range.from, range.to)
                // One lifecycle read for every distinct project, instead of
                // one per row. A project with no lifecycle row is active.
                const projectIds = [...new Set(rows.map(row => row.projectId))]
                const lifecycleByProject = new Map<string, string>()
                for (const chunk of chunksOf(projectIds)) {
                    const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ')
                    const lifecycleRows = await sql
                        .statement<{ projectId: string; state: string }, [string, ...string[]]>(
                            `select resource_id as projectId,state from resource_lifecycles where kind='project' and resource_id in (${placeholders})`
                        )
                        .all(chunk[0]!, ...chunk.slice(1))
                    for (const row of lifecycleRows)
                        lifecycleByProject.set(row.projectId, row.state)
                }
                const visible = rows.filter(row => {
                    const state = lifecycleByProject.get(row.projectId)
                    return state === undefined || state === 'active'
                })
                const readCache = new Map<string, Promise<boolean>>()
                const projectReadable = async (projectId: string) => {
                    let pending = readCache.get(projectId)
                    if (pending === undefined) {
                        pending = ctx.authorization
                            .authorizeProject(projectId, 'read_channels')
                            .then(value => value === true)
                        readCache.set(projectId, pending)
                    }
                    return pending
                }
                return mapSequential(visible, async row => ({
                    channelId: row.channelId,
                    at: row.at,
                    state: row.state,
                    project: (await projectReadable(row.projectId))
                        ? {
                              id: row.projectId,
                              name: row.projectName,
                              publicationId: row.publicationId,
                              title: row.title,
                          }
                        : null,
                }))
            }, 'immediate')
        },
        /**
         * A workspace page: channels, their planning state, the projects that
         * use each of them and every decision a row needs are answered in a
         * bounded number of reads, so the listing costs the same whether the
         * workspace owns one channel or many.
         */
        async listWorkspace(
            ctx: WorkspaceChannelContext,
            workspaceId: string,
            includeArchived = false
        ): Promise<readonly WorkspaceChannelView[]> {
            return database.sql.transaction(async () => {
                const id = requireNonBlank(workspaceId, 'workspaceId')
                const values = await sql
                    .statement<{ id: string; shared: number }, [string, number]>(
                        `select c.id,exists(select 1 from project_channel_attachments a where a.channel_id=c.id and a.state='active' limit 1 offset 1) as shared from channels c where c.workspace_id=? and (?=1 or c.state='active') order by c.created_at,c.id`
                    )
                    .all(id, includeArchived ? 1 : 0)
                const channelIds = values.map(value => value.id)
                const channels = await channelsById(channelIds)
                let batch = await managersByChannel(newChannelReadBatch(), channelIds)
                batch = await attachmentsByChannel(batch, channelIds)
                await preloadActivity(batch, {
                    projects: [...batch.managers.values()].flatMap(value =>
                        value === null ? [] : [value.projectId]
                    ),
                    workspaces: [id, ...[...channels.values()].map(row => row.workspaceId)],
                })
                await preloadProjectDecisions(
                    ctx,
                    batch,
                    [...(batch.attachments?.values() ?? [])].flat(),
                    ['read_channels']
                )
                await preloadProjectDecisions(
                    ctx,
                    batch,
                    [...batch.managers.values()].flatMap(value =>
                        value === null ? [] : [value.projectId]
                    ),
                    ['manage_channels', 'share_channels']
                )
                const views = await mapSequential(values, async value => {
                    const row = channels.get(value.id)
                    if (!row || !(await readable(ctx, row, batch))) return []
                    return [await describe(ctx, row, value.shared === 1, undefined, batch)]
                })
                const visible = views.flat()
                if (visible.length === 0) return []
                const usages = await usagesByChannel(
                    visible.map(view => view.id),
                    true
                )
                await preloadActivity(batch, {
                    projects: [...usages.values()].flat().map(usage => usage.projectId),
                    workspaces: [],
                })
                await preloadProjectDecisions(
                    ctx,
                    batch,
                    [...usages.values()].flat().map(usage => usage.projectId),
                    ['read_channels']
                )
                return mapSequential(visible, async view => ({
                    ...view,
                    usages: await filterSequential(
                        usages.get(view.id) ?? [],
                        async usage =>
                            (await projectAllowed(ctx, usage.projectId, 'read_channels', batch)) ===
                            true
                    ),
                }))
            }, 'deferred')
        },
        async listProjectUsages(
            ctx: WorkspaceChannelContext,
            channelId: string,
            includeDetached = false
        ): Promise<readonly WorkspaceChannelUsage[] | null> {
            return database.sql.transaction(async () => {
                const row = await channel.get(requireNonBlank(channelId, 'channelId'))
                if (!row || !(await readable(ctx, row))) return null
                const usages = await sql
                    .statement<WorkspaceChannelUsage, [string, number]>(
                        `select a.project_id as projectId,p.name,a.state,a.revision from project_channel_attachments a join projects p on p.workspace_id=a.workspace_id and p.id=a.project_id where a.channel_id=? and (?=1 or a.state='active') order by p.name,p.id`
                    )
                    .all(row.id, includeDetached ? 1 : 0)
                return filterSequential(
                    usages,
                    async value =>
                        (await ctx.authorization.authorizeProject(
                            value.projectId,
                            'read_channels'
                        )) === true
                )
            }, 'deferred')
        },
        attach(
            ctx: WorkspaceChannelContext,
            input: { channelId: string; projectId: string; expectedRevision: number }
        ) {
            return attach.immediate(ctx, input)
        },
        detach(
            ctx: WorkspaceChannelContext,
            input: {
                channelId: string
                projectId: string
                expectedRevision: number
                lastAttachment?: 'archive'
            }
        ) {
            return detach.immediate(ctx, input)
        },
        transferManagement(
            ctx: WorkspaceChannelContext,
            input: { channelId: string; projectId: string; expectedRevision: number }
        ) {
            return transfer.immediate(ctx, input)
        },
    }
}
