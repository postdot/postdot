import { createHash } from 'node:crypto'

import type { MediaStore } from '@postdot/media'

import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'
import { deferForeignKeysSql } from './sql/dialect'
import { chunksOf, everySequential } from './sql/sequential'

export type ResourceKind = 'project' | 'workspace'
export type ResourceState = 'active' | 'archiving' | 'archived' | 'deleting' | 'deleted'
export class ResourceLifecycleError extends Error {
    constructor(
        readonly code: string,
        message: string
    ) {
        super(message)
    }
}
type Binding = string | number | null
type LifecycleRow = {
    kind: ResourceKind
    resource_id: string
    name: string
    state: ResourceState
    revision: number
    actor_id: string
    impact_json: string
    updated_at: number
}
const activity = new WeakMap<object, { requests: Map<string, number>; writes: number }>()

/** Tables whose row count a retirement impact reports per project. */
const countedTables = [
    'posts',
    'publication_composer_drafts',
    'publications',
    'media_assets',
    'audit_events',
    'project_user_grants',
    'project_team_grants',
] as const

/** One `metric, projectId, n` row of a grouped impact read. */
type MetricRow = { readonly metric: string; readonly projectId: string; readonly n: number }

/** The per-project numbers a retirement impact reports, read for a whole set. */
type ProjectMetrics = {
    readonly counts: Map<string, number>
    readonly states: { state: string; n: number }[]
    maxPublicationUpdatedAt: number
    pending: number
    uncertain: number
    running: number
}

export interface ResourceLifecycleStoreOptions {
    /**
     * Minimum age of a retired object before it is deleted. In-flight object
     * writes are tracked in memory, which only covers this process; with
     * several servers (ADR-097 §7) a write started elsewhere before
     * retirement is covered by this delay instead. Zero with one server.
     */
    readonly cleanupGraceMs?: number
}

export function createResourceLifecycleStore(
    database: DatabaseHandle,
    options: ResourceLifecycleStoreOptions = {}
) {
    const cleanupGraceMs = options.cleanupGraceMs ?? 0
    const sql = database.sql
    const live = activity.get(database) ?? { requests: new Map<string, number>(), writes: 0 }
    activity.set(database, live)
    const rows = <T>(text: string, ...params: Binding[]): Promise<T[]> =>
        sql.statement<T, Binding[]>(text).all(...params)
    const run = (text: string, ...params: Binding[]) => sql.statement(text).run(...params)
    const count = async (text: string, ...params: Binding[]) =>
        (await rows<{ n: number }>(text, ...params))[0]?.n ?? 0
    const record = async (kind: ResourceKind, id: string) =>
        (
            await rows<LifecycleRow>(
                'select * from resource_lifecycles where kind = ? and resource_id = ?',
                kind,
                id
            )
        )[0]
    const state = async (kind: ResourceKind, id: string): Promise<ResourceState> =>
        (await record(kind, id))?.state ?? 'active'
    async function projects(kind: ResourceKind, id: string) {
        return await rows<{
            id: string
            name: string
            updated_at: number
            workspace_id: string | null
        }>(
            `select id, name, updated_at, workspace_id from projects where ${kind === 'project' ? 'id' : 'workspace_id'} = ? order by id`,
            id
        )
    }
    /**
     * Batch form of `record` for a whole set of ids of one kind. Ids without a
     * row are absent, exactly as `record` reports them as undefined.
     */
    async function receipts(kind: ResourceKind, ids: readonly string[]) {
        const found = new Map<string, LifecycleRow>()
        for (const chunk of chunksOf([...new Set(ids)])) {
            const placeholders = chunk.map((_, index) => `?${index + 2}`).join(', ')
            for (const row of await rows<LifecycleRow>(
                `select * from resource_lifecycles where kind = ?1 and resource_id in (${placeholders})`,
                kind,
                ...chunk
            ))
                found.set(row.resource_id, row)
        }
        return found
    }
    /**
     * Batch form of `state` for list surfaces. One query answers a whole page, so
     * a project list never pays a round trip per project; larger id sets are read
     * in bounded chunks, so no caller can build an `IN` list past an engine's
     * bind-parameter ceiling. Ids without a row are absent from the map, exactly
     * as `state` would report them as active.
     */
    async function readStates(kind: ResourceKind, ids: readonly string[]) {
        const found = new Map<string, ResourceState>()
        for (const chunk of chunksOf([...new Set(ids.filter(id => id.length > 0))])) {
            const placeholders = chunk.map((_, index) => `?${index + 2}`).join(', ')
            for (const row of await rows<{ id: string; state: ResourceState }>(
                `select resource_id as id, state from resource_lifecycles
                 where kind = ?1 and resource_id in (${placeholders})`,
                kind,
                ...chunk
            ))
                found.set(row.id, row.state)
        }
        return found
    }
    /**
     * Every per-project number `impact` reports, for a whole set of projects at
     * once. `impact` used to run a count per table per project, so a workspace
     * impact and the archives list both grew with the number of projects they
     * described. Each metric group is now one grouped read over a bounded `IN`
     * list, and the ten per-project totals of one chunk share a statement, so the
     * cost is flat however many projects a retired resource owns.
     */
    async function readProjectMetrics(projectIds: readonly string[]) {
        const metrics = new Map<string, ProjectMetrics>()
        for (const projectId of new Set(projectIds)) {
            metrics.set(projectId, {
                counts: new Map(),
                states: [],
                maxPublicationUpdatedAt: 0,
                pending: 0,
                uncertain: 0,
                running: 0,
            })
        }
        if (metrics.size === 0) return metrics
        const countsFor = (projectId: string) => metrics.get(projectId)?.counts
        const addCounts = (found: readonly MetricRow[]) => {
            for (const row of found) {
                const counts = countsFor(row.projectId)
                if (counts === undefined) continue
                counts.set(row.metric, (counts.get(row.metric) ?? 0) + Number(row.n))
            }
        }
        const addTotals = (
            found: readonly MetricRow[],
            field: 'pending' | 'uncertain' | 'running'
        ) => {
            for (const row of found) {
                const entry = metrics.get(row.projectId)
                if (entry !== undefined) entry[field] += Number(row.n)
            }
        }
        for (const chunk of chunksOf([...metrics.keys()])) {
            const inList = chunk.map((_, index) => `?${index + 1}`).join(', ')
            const branch = (metric: string, from: string, condition = '') =>
                `select '${metric}' as metric, project_id as "projectId", count(*) as n
                   from ${from} where project_id in (${inList})${condition} group by project_id`
            addCounts(
                await rows<MetricRow>(
                    [
                        ...countedTables.map(table => branch(table, table)),
                        branch('channels', 'project_channel_attachments', " and state = 'active'"),
                        branch('publishers', 'project_channel_publishers'),
                        `select 'mediaBytes' as metric, project_id as "projectId",
                                cast(coalesce(sum(byte_size), 0) as bigint) as n
                           from media_representations where project_id in (${inList})
                          group by project_id`,
                    ].join(' union all '),
                    ...chunk
                )
            )
            for (const row of await rows<{ projectId: string; state: string; n: number }>(
                `select project_id as "projectId", state, count(*) as n from publications
                  where project_id in (${inList}) group by project_id, state
                  order by project_id, state`,
                ...chunk
            ))
                metrics.get(row.projectId)?.states.push({ state: row.state, n: Number(row.n) })
            for (const row of await rows<{ projectId: string; n: number }>(
                `select project_id as "projectId", coalesce(max(updated_at), 0) as n from publications
                  where project_id in (${inList}) group by project_id`,
                ...chunk
            )) {
                const entry = metrics.get(row.projectId)
                if (entry !== undefined) entry.maxPublicationUpdatedAt = Number(row.n)
            }
            addTotals(
                await rows<MetricRow>(
                    [
                        branch(
                            'pendingPublications',
                            'publications',
                            " and state in ('scheduled', 'ready')"
                        ),
                        branch(
                            'pendingReplies',
                            'publication_comment_replies',
                            " and (state = 'pending' or (state = 'running' and effect_started_at is null))"
                        ),
                        branch(
                            'pendingFirstComments',
                            'publication_first_comments',
                            " and state in ('waiting', 'pending')"
                        ),
                    ].join(' union all '),
                    ...chunk
                ),
                'pending'
            )
            addTotals(
                await rows<MetricRow>(
                    [
                        branch('uncertainPublications', 'publications', " and state = 'ambiguous'"),
                        branch(
                            'uncertainReplies',
                            'publication_comment_replies',
                            " and state = 'ambiguous'"
                        ),
                        branch(
                            'uncertainFirstComments',
                            'publication_first_comments',
                            " and state = 'ambiguous'"
                        ),
                    ].join(' union all '),
                    ...chunk
                ),
                'uncertain'
            )
            addTotals(
                await rows<MetricRow>(
                    [
                        branch('runningJobs', 'jobs', " and state = 'running'"),
                        branch(
                            'runningDeliveries',
                            'notification_deliveries',
                            " and state = 'running'"
                        ),
                        branch(
                            'runningReplies',
                            'publication_comment_replies',
                            " and state = 'running'"
                        ),
                        branch(
                            'runningFirstComments',
                            'publication_first_comments',
                            " and state = 'running'"
                        ),
                        branch('runningPublications', 'publications', " and state = 'publishing'"),
                    ].join(' union all '),
                    ...chunk
                ),
                'running'
            )
        }
        return metrics
    }
    /**
     * Impact snapshots for several resources at once. The archives page lists
     * every retired resource, so reading them one by one paid the whole cost of a
     * snapshot per row; this answers a page with a constant number of statements
     * and keeps each row's snapshot identical to what `impact` reports alone.
     */
    async function impacts(requests: readonly { kind: ResourceKind; id: string }[]) {
        const unique = new Map<string, { kind: ResourceKind; id: string }>()
        for (const request of requests)
            unique.set(`${request.kind}:${request.id}`, { kind: request.kind, id: request.id })
        const wanted = [...unique.values()]
        if (wanted.length === 0) return []
        const idsOf = (kind: ResourceKind) =>
            wanted.filter(request => request.kind === kind).map(request => request.id)
        const projectResourceIds = idsOf('project')
        const workspaceResourceIds = idsOf('workspace')

        interface ResourceRow {
            readonly id: string
            readonly name: string
            readonly image_url: string | null
            readonly is_default?: number
        }
        const resources = new Map<string, ResourceRow>()
        for (const chunk of chunksOf(projectResourceIds)) {
            const inList = chunk.map((_, index) => `?${index + 1}`).join(', ')
            for (const row of await rows<ResourceRow>(
                `select id, name, image_url from projects where id in (${inList})`,
                ...chunk
            ))
                resources.set(`project:${row.id}`, row)
        }
        for (const chunk of chunksOf(workspaceResourceIds)) {
            const inList = chunk.map((_, index) => `?${index + 1}`).join(', ')
            for (const row of await rows<ResourceRow>(
                `select id, name, image_url, is_default from workspaces where id in (${inList})`,
                ...chunk
            ))
                resources.set(`workspace:${row.id}`, row)
        }

        const projectReceipts = await receipts('project', projectResourceIds)
        const workspaceReceipts = await receipts('workspace', workspaceResourceIds)
        const receiptOf = (request: { kind: ResourceKind; id: string }) =>
            (request.kind === 'project' ? projectReceipts : workspaceReceipts).get(request.id)

        // One read answers every resource: a project resource owns its own row, a
        // workspace resource owns the rows pointing at it.
        interface ProjectRow {
            readonly id: string
            readonly name: string
            readonly updated_at: number
            readonly workspaceId: string | null
        }
        const projectIds = new Set(projectResourceIds)
        const workspaceIds = new Set(workspaceResourceIds)
        const itemsByResource = new Map<string, ProjectRow[]>()
        for (const chunk of chunksOf([...unique.values()].map(request => request.id))) {
            const inList = chunk.map((_, index) => `?${index + 1}`).join(', ')
            for (const row of await rows<ProjectRow>(
                `select id, name, updated_at, workspace_id as "workspaceId" from projects
                  where id in (${inList}) or workspace_id in (${inList}) order by id`,
                ...chunk
            )) {
                if (projectIds.has(row.id)) itemsByResource.set(`project:${row.id}`, [row])
                if (row.workspaceId !== null && workspaceIds.has(row.workspaceId)) {
                    const bucket = itemsByResource.get(`workspace:${row.workspaceId}`) ?? []
                    if (bucket.length === 0)
                        itemsByResource.set(`workspace:${row.workspaceId}`, bucket)
                    bucket.push(row)
                }
            }
        }
        // A project asked for on its own and through its workspace arrives twice when
        // the two ids land in different chunks, and each chunk is only ordered
        // within itself. Keep one row per id and order every bucket by id, so the
        // totals, `projects` and fingerprint never depend on where a chunk broke.
        for (const [key, bucket] of itemsByResource) {
            if (!key.startsWith('workspace:')) continue
            const byId = new Map<string, ProjectRow>()
            for (const row of bucket) byId.set(row.id, row)
            itemsByResource.set(
                key,
                [...byId.values()].sort((left, right) =>
                    left.id < right.id ? -1 : left.id > right.id ? 1 : 0
                )
            )
        }
        const itemsOf = (kind: ResourceKind, id: string) =>
            itemsByResource.get(`${kind}:${id}`) ?? []
        const metrics = await readProjectMetrics([
            ...new Set(
                wanted.flatMap(request => itemsOf(request.kind, request.id).map(item => item.id))
            ),
        ])
        const projectStates = await readStates(
            'project',
            wanted.flatMap(request => itemsOf(request.kind, request.id).map(item => item.id))
        )
        // Keyed by kind as well as id, so a project and a workspace that happen to
        // share an id still report their own state.
        const resourceStates = new Map<string, ResourceState>()
        for (const [kind, ids] of [
            ['project', projectResourceIds],
            ['workspace', workspaceResourceIds],
        ] as const)
            for (const [id, state] of await readStates(kind, ids))
                resourceStates.set(`${kind}:${id}`, state)

        // Cleanup rows are counted per (workspace, project) pair, so one grouped
        // read still answers every resource in the request.
        const cleanupByResource = new Map<string, number>()
        for (const chunk of chunksOf([...new Set(wanted.map(request => request.id))])) {
            const inList = chunk.map((_, index) => `?${index + 1}`).join(', ')
            for (const row of await rows<{
                workspaceId: string | null
                projectId: string | null
                n: number
            }>(
                `select workspace_id as "workspaceId", project_id as "projectId", count(*) as n
                   from resource_cleanup_objects
                  where workspace_id in (${inList}) or project_id in (${inList})
                  group by workspace_id, project_id`,
                ...chunk
            )) {
                for (const resourceId of chunk) {
                    const matches =
                        row.workspaceId === resourceId ||
                        (row.projectId === resourceId && projectIds.has(resourceId))
                    if (!matches) continue
                    const key = `${workspaceIds.has(resourceId) ? 'workspace' : 'project'}:${resourceId}`
                    cleanupByResource.set(key, (cleanupByResource.get(key) ?? 0) + Number(row.n))
                }
            }
        }
        const purgeCounts = new Map<string, number>()
        for (const chunk of chunksOf(projectResourceIds)) {
            const inList = chunk.map((_, index) => `?${index + 1}`).join(', ')
            for (const row of await rows<{ projectId: string; n: number }>(
                `select project_id as "projectId", count(*) as n from browser_archive_purges
                  where project_id in (${inList}) and failed_at is null group by project_id`,
                ...chunk
            ))
                purgeCounts.set(row.projectId, Number(row.n))
        }

        // A workspace counts its own channels and publishers, not one set per
        // attached project, and reports its member and group totals once.
        interface WorkspaceTotalsRow {
            readonly id: string
            readonly channels: number
            readonly publishers: number
            readonly workspaceMembers: number
            readonly workspaceGroups: number
        }
        const workspaceTotals = new Map<string, WorkspaceTotalsRow>()
        for (const chunk of chunksOf(workspaceResourceIds)) {
            const inList = chunk.map((_, index) => `?${index + 1}`).join(', ')
            for (const row of await rows<WorkspaceTotalsRow>(
                `select id,
                        (select count(*) from channels where channels.workspace_id = workspaces.id) as channels,
                        (select count(*) from publishers where publishers.workspace_id = workspaces.id) as publishers,
                        (select count(*) from member where member.organization_id = workspaces.organization_id) as "workspaceMembers",
                        (select count(*) from team where team.organization_id = workspaces.organization_id) as "workspaceGroups"
                   from workspaces where id in (${inList})`,
                ...chunk
            ))
                workspaceTotals.set(row.id, row)
        }

        return wanted.map(request => {
            const key = `${request.kind}:${request.id}`
            const resource = resources.get(key)
            const receipt = receiptOf(request)
            if (resource === undefined && receipt === undefined) return null
            const items = itemsOf(request.kind, request.id)
            const totals: Record<string, number> = {}
            const states: Record<string, number> = {}
            let changedAt = 0
            let pending = 0
            let uncertain = 0
            let active = 0
            for (const project of items) {
                const metric = metrics.get(project.id)
                for (const table of countedTables)
                    totals[table] = (totals[table] ?? 0) + (metric?.counts.get(table) ?? 0)
                // Channel resources are workspace-owned; a project uses them through active attachments.
                totals.channels = (totals.channels ?? 0) + (metric?.counts.get('channels') ?? 0)
                totals.publishers =
                    (totals.publishers ?? 0) + (metric?.counts.get('publishers') ?? 0)
                totals.mediaBytes =
                    (totals.mediaBytes ?? 0) + (metric?.counts.get('mediaBytes') ?? 0)
                for (const row of metric?.states ?? [])
                    states[row.state] = (states[row.state] ?? 0) + row.n
                changedAt += project.updated_at + (metric?.maxPublicationUpdatedAt ?? 0)
                pending += metric?.pending ?? 0
                uncertain += metric?.uncertain ?? 0
                active +=
                    (metric?.running ?? 0) + (live.requests.get(project.id) ?? 0) + live.writes
            }
            if (request.kind === 'workspace') {
                const own = workspaceTotals.get(request.id)
                // Shared channels are one resource, not one per attached project.
                totals.channels = Number(own?.channels ?? 0)
                totals.publishers = Number(own?.publishers ?? 0)
                totals.workspaceMembers = Number(own?.workspaceMembers ?? 0)
                totals.workspaceGroups = Number(own?.workspaceGroups ?? 0)
            }
            const snapshot = {
                kind: request.kind,
                id: request.id,
                name: resource?.name ?? receipt!.name,
                imageUrl: resource?.image_url ?? null,
                state: resourceStates.get(key) ?? 'active',
                revision: receipt?.revision ?? 0,
                isDefault: resource?.is_default === 1,
                projects: items.map(item => ({
                    id: item.id,
                    name: item.name,
                    state: projectStates.get(item.id) ?? 'active',
                })),
                counts: totals,
                publications: states,
                pending,
                uncertain,
                active,
                members:
                    request.kind === 'workspace'
                        ? Number(workspaceTotals.get(request.id)?.workspaceMembers ?? 0)
                        : 0,
                changedAt,
            }
            return {
                ...snapshot,
                fingerprint: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
                cleanupPending:
                    (cleanupByResource.get(key) ?? 0) +
                    (request.kind === 'project' ? (purgeCounts.get(request.id) ?? 0) : 0),
            }
        })
    }
    const impact = async (kind: ResourceKind, id: string) =>
        (await impacts([{ kind, id }]))[0] ?? null

    async function running(id: string) {
        let total = 0
        for (const table of [
            'jobs',
            'notification_deliveries',
            'publication_comment_replies',
            'publication_first_comments',
        ]) {
            total += await count(
                `select count(*) as n from ${table} where project_id = ? and state = 'running'`,
                id
            )
        }
        return (
            total +
            (await count(
                "select count(*) as n from publications where project_id = ? and state = 'publishing'",
                id
            )) +
            (live.requests.get(id) ?? 0) +
            live.writes
        )
    }
    async function cancel(id: string, now: number) {
        await run(
            "update jobs set state = 'cancelled', claim_token = null, lease_expires_at = null, completed_at = ?, updated_at = ? where project_id = ? and state = 'running' and effect_started_at is null",
            now,
            now,
            id
        )
        await run(
            "update publication_comment_replies set state = 'failed', claim_token = null, lease_expires_at = null, last_error = 'Cancelled by resource retirement', updated_at = ? where project_id = ? and state = 'running' and effect_started_at is null",
            now,
            id
        )
        await run(
            "update publication_first_comments set state = 'cancelled', claim_token = null, lease_expires_at = null, updated_at = ? where project_id = ? and state = 'running' and effect_started_at is null",
            now,
            id
        )
        await run(
            "update notification_deliveries set state = 'failed', lease_token = null, lease_expires_at = null, failed_at = ?, last_error = 'Cancelled by resource retirement', updated_at = ? where project_id = ? and state = 'running' and effect_started_at is null",
            now,
            now,
            id
        )

        await run(
            "update jobs set state = 'cancelled', completed_at = ?, updated_at = ? where project_id = ? and state = 'pending'",
            now,
            now,
            id
        )
        await run(
            "update publications set state = 'cancelled', error_message = null, updated_at = ? where project_id = ? and state in ('planned', 'scheduled', 'ready') and not exists (select 1 from jobs where jobs.project_id = publications.project_id and jobs.publication_id = publications.id and jobs.state = 'running')",
            now,
            id
        )
        await run(
            "update publication_first_comments set state = 'cancelled', claim_token = null, lease_expires_at = null, updated_at = ? where project_id = ? and state in ('waiting', 'pending', 'suspended')",
            now,
            id
        )
        // Replies have no cancelled state: failed, never claimed, is an explicit local cancellation.
        await run(
            "update publication_comment_replies set state = 'failed', last_error = 'Cancelled by resource retirement', updated_at = ? where project_id = ? and state = 'pending'",
            now,
            id
        )
        await run(
            "update notification_deliveries set state = 'failed', failed_at = ?, last_error = 'Cancelled by resource retirement', updated_at = ? where project_id = ? and state = 'pending'",
            now,
            now,
            id
        )
        await run(
            "update oauth_authorization_attempts set status = 'expired', completed_at = ?, updated_at = ? where project_id = ? and status = 'pending'",
            now,
            now,
            id
        )
    }
    async function writeState(
        kind: ResourceKind,
        id: string,
        name: string,
        next: ResourceState,
        actor: string,
        snapshot: unknown
    ) {
        await run(
            `insert into resource_lifecycles (kind, resource_id, name, state, revision, actor_id, impact_json, updated_at) values (?, ?, ?, ?, 1, ?, ?, ?) on conflict(kind, resource_id) do update set state = excluded.state, revision = resource_lifecycles.revision + 1, actor_id = excluded.actor_id, impact_json = excluded.impact_json, updated_at = excluded.updated_at`,
            kind,
            id,
            name,
            next,
            actor,
            JSON.stringify(snapshot),
            Date.now()
        )
        await run(
            'insert into resource_lifecycle_events (id, kind, resource_id, action, actor_id, impact_json, created_at) values (?, ?, ?, ?, ?, ?, ?)',
            crypto.randomUUID(),
            kind,
            id,
            next,
            actor,
            JSON.stringify(snapshot),
            Date.now()
        )
        if (kind === 'project') {
            const existing = (
                await rows<{ id: string }>(
                    "select id from actors where project_id = ? and subject_id = ? and kind = 'human' limit 1",
                    id,
                    actor
                )
            )[0]
            const actorId = existing?.id ?? crypto.randomUUID()
            if (!existing)
                await run(
                    "insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at) values (?, ?, 'human', ?, ?, ?, ?)",
                    actorId,
                    id,
                    actor,
                    (await rows<{ name: string }>('select name from "user" where id = ?', actor))[0]
                        ?.name ?? actor,
                    Date.now(),
                    Date.now()
                )
            await createEventJournalStore(database).append({
                projectId: id,
                actorId,
                name: 'project.lifecycle_updated',
                version: 1,
                subject: { type: 'project', id },
                payload: { state: next },
                occurredAt: Date.now(),
            })
            recordDatabaseCommitProject(database, id)
        }
    }
    const mutate = defineTransaction(
        database,
        async (input: {
            kind: ResourceKind
            id: string
            action: 'archive' | 'restore' | 'delete'
            actorId: string
            fingerprint: string
            confirmName?: string
            cancelPending?: boolean
            acknowledgeUncertain?: boolean
            replacementWorkspaceId?: string
            authorize: () => Promise<boolean>
        }) => {
            if (!(await input.authorize()))
                throw new ResourceLifecycleError(
                    'forbidden',
                    'Resource management permission required'
                )
            const current = await impact(input.kind, input.id)
            if (!current) throw new ResourceLifecycleError('not_found', 'Resource not found')
            if (current.fingerprint !== input.fingerprint)
                throw new ResourceLifecycleError(
                    'stale_impact',
                    'Resource changed; review its current impact'
                )
            if (current.state === 'deleted' || current.state === 'deleting')
                throw new ResourceLifecycleError(
                    'retirement_started',
                    'Deletion has already started'
                )
            if (input.action === 'archive' && current.state !== 'active')
                throw new ResourceLifecycleError(
                    'invalid_transition',
                    'Only an active resource can be archived'
                )
            if (input.action === 'restore') {
                if (current.state !== 'archived')
                    throw new ResourceLifecycleError(
                        'invalid_transition',
                        'Only an archived resource can be restored'
                    )
                if (input.kind === 'project') {
                    const workspace = (await projects('project', input.id))[0]?.workspace_id
                    if (workspace && (await state('workspace', workspace)) !== 'active')
                        throw new ResourceLifecycleError(
                            'workspace_archived',
                            'Restore the workspace first'
                        )
                }
                await writeState(
                    input.kind,
                    input.id,
                    current.name,
                    'active',
                    input.actorId,
                    current
                )
                return (await impact(input.kind, input.id))!
            }
            if (current.pending && !input.cancelPending)
                throw new ResourceLifecycleError(
                    'cancellation_required',
                    'Confirm cancellation of pending publication work'
                )
            if (input.action === 'delete' && input.confirmName !== current.name)
                throw new ResourceLifecycleError(
                    'name_required',
                    'Type the resource name to confirm permanent deletion'
                )
            if (input.action === 'delete' && current.uncertain && !input.acknowledgeUncertain)
                throw new ResourceLifecycleError(
                    'uncertain_outcomes',
                    'Acknowledge unresolved external publication outcomes'
                )
            if (current.isDefault) {
                if (
                    !input.replacementWorkspaceId ||
                    input.replacementWorkspaceId === input.id ||
                    (await state('workspace', input.replacementWorkspaceId)) !== 'active'
                )
                    throw new ResourceLifecycleError(
                        'replacement_required',
                        'Choose an active replacement default workspace'
                    )
                if (
                    !(
                        await rows(
                            'select id from workspaces where id = ?',
                            input.replacementWorkspaceId
                        )
                    ).length
                )
                    throw new ResourceLifecycleError(
                        'replacement_required',
                        'Replacement workspace not found'
                    )
                await run('update workspaces set is_default = 0 where id = ?', input.id)
                await run(
                    'update workspaces set is_default = 1 where id = ?',
                    input.replacementWorkspaceId
                )
                await run(
                    'update instance_state set default_workspace_id = ?, updated_at = ? where default_workspace_id = ?',
                    input.replacementWorkspaceId,
                    Date.now(),
                    input.id
                )
            }
            const next = input.action === 'delete' ? 'deleting' : 'archiving'
            for (const project of current.projects) {
                if ((await state('project', project.id)) === 'deleted') continue
                if (database.sql.dialect === 'postgres')
                    await rows('select id from projects where id=? for update', project.id)
                await run('delete from project_services where project_id=?', project.id)
                await cancel(project.id, Date.now())
                if (input.action === 'delete' || (await state('project', project.id)) === 'active')
                    await writeState(
                        'project',
                        project.id,
                        project.name,
                        next,
                        input.actorId,
                        await impact('project', project.id)
                    )
            }
            if (input.kind === 'workspace')
                await writeState(input.kind, input.id, current.name, next, input.actorId, current)
            await finalize()
            return (await impact(input.kind, input.id))!
        }
    )
    async function finalize() {
        for (const item of await rows<LifecycleRow>(
            "select * from resource_lifecycles where kind = 'project' and state in ('archiving', 'deleting')"
        )) {
            if (await running(item.resource_id)) continue
            await cancel(item.resource_id, Date.now())
            if (item.state === 'archiving')
                await writeState(
                    'project',
                    item.resource_id,
                    item.name,
                    'archived',
                    item.actor_id,
                    JSON.parse(item.impact_json)
                )
            else {
                // Browser session archives live in the sidecar, not the database.
                // Queue each archive id for the purge job (the queue holds no
                // key material) and drop the session rows now; the project row
                // itself stays until the purge job has deleted every archive
                // or capped its attempts as failed, so an interrupted purge
                // cannot strand an archive behind a deleted project forever
                // (SPEC-022 PR 2).
                const purgeNow = Date.now()
                await run(
                    `insert into browser_archive_purges (
                        archive_id, project_id, actor_user_id, name, cause, attempts, created_at, updated_at
                    )
                    select archive_id, project_id, ?3, name, 'project_deleted', 0, ?1, ?1
                    from project_browser_sessions where project_id = ?2
                    on conflict (archive_id) do nothing`,
                    purgeNow,
                    item.resource_id,
                    item.actor_id
                )
                await run(
                    'delete from project_browser_sessions where project_id = ?',
                    item.resource_id
                )
                const browserPurgesPending =
                    (await count(
                        'select count(*) as n from browser_archive_purges where project_id = ? and failed_at is null',
                        item.resource_id
                    )) > 0
                const objects = await rows<{ store_id: string; object_key: string }>(
                    'select distinct store_id, object_key from media_representations where project_id = ?',
                    item.resource_id
                )
                for (const object of objects)
                    await run(
                        'insert into resource_cleanup_objects (id, project_id, workspace_id, store_id, object_key, attempts, updated_at) values (?, ?, ?, ?, ?, 0, ?) on conflict do nothing',
                        createHash('sha256')
                            .update(
                                JSON.stringify([
                                    item.resource_id,
                                    object.store_id,
                                    object.object_key,
                                ])
                            )
                            .digest('hex'),
                        item.resource_id,
                        (await projects('project', item.resource_id))[0]?.workspace_id ?? null,
                        object.store_id,
                        object.object_key,
                        Date.now()
                    )
                // Original/derived media can cascade in either order. Keep FK enforcement
                // enabled, but validate the complete graph at the outer transaction commit.
                // While browser archives still wait for the purge job, the project row
                // stays: deleting it now would cascade the session rows away before
                // their archives are gone and lose the audit trail for the purge.
                if (!browserPurgesPending) {
                    await run(deferForeignKeysSql(sql.dialect))
                    await run('delete from projects where id = ?', item.resource_id)
                }
                if (
                    !browserPurgesPending &&
                    !(await count(
                        'select count(*) as n from resource_cleanup_objects where project_id = ?',
                        item.resource_id
                    ))
                )
                    await run(
                        "update resource_lifecycles set state = 'deleted' where kind = 'project' and resource_id = ?",
                        item.resource_id
                    )
            }
        }
        for (const item of await rows<LifecycleRow>(
            "select * from resource_lifecycles where kind = 'workspace' and state in ('archiving', 'deleting')"
        )) {
            if (item.state === 'archiving') {
                if (
                    await everySequential(
                        await projects('workspace', item.resource_id),
                        async project => (await state('project', project.id)) === 'archived'
                    )
                )
                    await run(
                        "update resource_lifecycles set state = 'archived' where kind = 'workspace' and resource_id = ?",
                        item.resource_id
                    )
            } else if (
                !(await projects('workspace', item.resource_id)).length &&
                !(await count(
                    'select count(*) as n from resource_cleanup_objects where workspace_id = ?',
                    item.resource_id
                ))
            ) {
                const workspace = (
                    await rows<{ organization_id: string }>(
                        'select organization_id from workspaces where id = ?',
                        item.resource_id
                    )
                )[0]
                await run(deferForeignKeysSql(sql.dialect))
                await run('delete from workspaces where id = ?', item.resource_id)
                if (workspace)
                    await run('delete from organization where id = ?', workspace.organization_id)
                await run(
                    "update resource_lifecycles set state = 'deleted' where kind = 'workspace' and resource_id = ?",
                    item.resource_id
                )
            }
        }
        await run(`
            delete from identity_images
            where ('/api/identity-images/' || sha256) not in (
                select image_url from projects where image_url is not null
                union
                select image_url from workspaces where image_url is not null
                union
                select image_url from channels where image_url is not null
            )
        `)
    }
    return {
        state,
        impact,
        async impacts(requests: readonly { kind: ResourceKind; id: string }[]) {
            return await impacts(requests)
        },
        async retired() {
            return (
                await rows<LifecycleRow>(
                    "select * from resource_lifecycles where state in ('archived', 'archiving', 'deleting') order by updated_at desc"
                )
            ).map(item => ({ kind: item.kind, id: item.resource_id }))
        },
        async canReadReceipt(kind: ResourceKind, id: string, actorId: string) {
            return database.sql.transaction(async () => {
                return (
                    (await record(kind, id))?.actor_id === actorId &&
                    !(
                        await rows(
                            `select id from ${kind === 'project' ? 'projects' : 'workspaces'} where id = ?`,
                            id
                        )
                    ).length
                )
            }, 'deferred')
        },
        /**
         * Batch form of `canReadReceipt` for list surfaces: the retired resources
         * whose removal this actor started and whose live row is already gone. One
         * receipts read and one existence read answer a whole page, keyed
         * `project:<id>` or `workspace:<id>`.
         */
        async readableReceipts(
            requests: readonly { readonly kind: ResourceKind; readonly id: string }[],
            actorId: string
        ): Promise<Set<string>> {
            const readable = new Set<string>()
            for (const kind of ['project', 'workspace'] as const) {
                const ids = [
                    ...new Set(requests.filter(item => item.kind === kind).map(item => item.id)),
                ]
                if (ids.length === 0) continue
                const started = new Set<string>()
                for (const chunk of chunksOf(ids)) {
                    const placeholders = chunk.map((_, index) => `?${index + 3}`).join(', ')
                    for (const row of await rows<{ id: string }>(
                        `select resource_id as id from resource_lifecycles
                          where kind = ?1 and actor_id = ?2 and resource_id in (${placeholders})`,
                        kind,
                        actorId,
                        ...chunk
                    ))
                        started.add(row.id)
                }
                if (started.size === 0) continue
                const present = new Set<string>()
                for (const chunk of chunksOf([...started])) {
                    const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ')
                    for (const row of await rows<{ id: string }>(
                        `select id from ${kind === 'project' ? 'projects' : 'workspaces'} where id in (${placeholders})`,
                        ...chunk
                    ))
                        present.add(row.id)
                }
                for (const id of started) if (!present.has(id)) readable.add(`${kind}:${id}`)
            }
            return readable
        },
        /**
         * Batch form of `state` for list surfaces. One query answers a whole
         * page, so a project list never pays a round trip per project; larger
         * id sets are read in bounded chunks, so no caller can build an `IN`
         * list past an engine's bind-parameter ceiling. Ids without a row are
         * absent from the map, exactly as `state` would report them as active.
         */
        async states(
            kind: ResourceKind,
            ids: readonly string[]
        ): Promise<Map<string, ResourceState>> {
            return await readStates(kind, ids)
        },
        async projectState(id: string): Promise<ResourceState> {
            return database.sql.transaction(async () => {
                const workspace = (await projects('project', id))[0]?.workspace_id
                const own = await state('project', id)
                return own !== 'active' ? own : workspace ? state('workspace', workspace) : own
            }, 'deferred')
        },
        async isInitiator(kind: ResourceKind, id: string, actorId: string) {
            return (await record(kind, id))?.actor_id === actorId
        },
        mutate: (input: Parameters<typeof mutate>[0]) => mutate.immediate(input),
        beginRequest(projectId: string) {
            live.requests.set(projectId, (live.requests.get(projectId) ?? 0) + 1)
            return () =>
                live.requests.set(projectId, Math.max(0, (live.requests.get(projectId) ?? 1) - 1))
        },
        wrapMedia(store: MediaStore): MediaStore {
            return {
                storeId: store.storeId,
                maxObjectBytes: store.maxObjectBytes,
                stat: store.stat.bind(store),
                open: store.open.bind(store),
                delete: store.delete.bind(store),
                async put(...args) {
                    const owner = (
                        await rows<{ project_id: string }>(
                            'select project_id from media_representations where object_key = ?',
                            args[0]
                        )
                    )[0]
                    if (owner && (await state('project', owner.project_id)) !== 'active')
                        throw new ResourceLifecycleError(
                            'resource_read_only',
                            'Resource retirement prevents new object writes'
                        )
                    live.writes++
                    try {
                        return await store.put(...args)
                    } finally {
                        live.writes--
                    }
                },
            }
        },
        async reconcile(store: MediaStore) {
            await database.sql.transaction(finalize, 'immediate')
            if (
                live.writes ||
                (await count(
                    'select count(*) as n from media_backup_fences where expires_at > ?',
                    Date.now()
                ))
            )
                return
            for (const object of await rows<{
                id: string
                store_id: string
                object_key: string
                project_id: string
            }>(
                'select * from resource_cleanup_objects where updated_at <= ? order by updated_at limit 50',
                Date.now() - cleanupGraceMs
            )) {
                if (
                    live.writes ||
                    (await count(
                        'select count(*) as n from media_backup_fences where expires_at > ?',
                        Date.now()
                    ))
                )
                    break
                if (object.store_id !== store.storeId) continue
                try {
                    await store.delete(object.object_key)
                    await run('delete from resource_cleanup_objects where id = ?', object.id)
                } catch {
                    await run(
                        'update resource_cleanup_objects set attempts = attempts + 1, updated_at = ? where id = ?',
                        Date.now(),
                        object.id
                    )
                }
            }
            await run(
                "update resource_lifecycles set state = 'deleted' where kind = 'project' and state = 'deleting' and not exists (select 1 from projects where id = resource_lifecycles.resource_id) and not exists (select 1 from resource_cleanup_objects where project_id = resource_lifecycles.resource_id)"
            )
        },
    }
}
export type ResourceLifecycleStore = ReturnType<typeof createResourceLifecycleStore>
