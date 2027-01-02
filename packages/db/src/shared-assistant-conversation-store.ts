import { createAccessStore, type AccessProjectRole } from './access-store'
import type { DatabaseHandle } from './client'
import { createResourceLifecycleStore } from './resource-lifecycle-store'
import { sharedAudienceSql, sharedViewerProjectIds } from './shared-assistant-audience'
import { jsonGroupArrayTextSql } from './sql/dialect'

export type SharedAssistantScope =
    | { readonly kind: 'project'; readonly projectId: string }
    | { readonly kind: 'channel'; readonly projectId: string; readonly channelId: string }
    | { readonly kind: 'cross_project'; readonly projectIds: readonly string[] }

export type SharedAssistantActor = {
    readonly userId: string
    /** The ceilings from the currently authenticated key. Omit for a human session. */
    readonly key?: {
        readonly projectIds: readonly string[] | null
        readonly actionAccess: 'all' | readonly string[]
    }
}

type Scope = SharedAssistantScope | { readonly kind: 'private'; readonly userId: string | null }
type Capability =
    | 'conversation:read'
    | 'conversation:write'
    | 'conversation:manage'
    | 'conversation:approve'

type Model = {
    readonly connectionId: string
    readonly model: string
    readonly reasoningLevel: string | null
}

type ConversationRow = Model & {
    readonly id: string
    readonly createdByUserId: string | null
    readonly createdByName: string
    readonly title: string
    readonly revision: number
    readonly state: 'active' | 'archived'
    readonly createdAt: number
    readonly updatedAt: number
    readonly lastActivityAt: number
    readonly archivedAt: number | null
}

type ListRow = ConversationRow & {
    readonly scopeKind: 'project' | 'channel' | 'cross_project' | 'private'
    readonly projectId: string | null
    readonly channelId: string | null
    readonly crossProjects: string | null
    readonly joined: number
}

type ScopeRow = {
    readonly position: number
    readonly kind: Scope['kind']
    readonly projectId: string | null
    readonly channelId: string | null
    readonly privateUserId: string | null
    readonly createdAt: number
    readonly changedByUserId: string | null
}

function scopeProjectIds(scope: Scope): readonly string[] {
    if (scope.kind === 'private') return []
    if (scope.kind === 'cross_project') return scope.projectIds
    return [scope.projectId]
}

function listScopeOf(row: {
    scopeKind: 'project' | 'channel' | 'cross_project' | 'private'
    projectId: string | null
    channelId: string | null
    crossProjects: string | null
}): SharedAssistantScope | { readonly kind: 'private' } {
    if (row.scopeKind === 'private') return { kind: 'private' }
    if (row.scopeKind === 'channel' && row.projectId !== null && row.channelId !== null)
        return { kind: 'channel', projectId: row.projectId, channelId: row.channelId }
    if (row.scopeKind === 'cross_project')
        return {
            kind: 'cross_project',
            projectIds: (JSON.parse(row.crossProjects ?? '[]') as string[]).sort(),
        }
    return { kind: 'project', projectId: row.projectId ?? '' }
}

/** Whether the authenticated credential is allowed to perform this shared action. */
export function sharedActorHasCapability(
    actor: SharedAssistantActor,
    capability: Capability
): boolean {
    if (actor.key === undefined) return true
    const ceiling = actor.key.actionAccess
    return ceiling === 'all' || ceiling.includes(capability)
}

const hasCapability = sharedActorHasCapability

export function createSharedAssistantConversationStore(database: DatabaseHandle) {
    const { sql } = database
    const access = createAccessStore(database)
    const lifecycle = createResourceLifecycleStore(database)
    const conversation = sql.statement<ConversationRow, [string]>(
        `select id, created_by_user_id as "createdByUserId", created_by_name as "createdByName",
            title, connection_id as "connectionId", model, reasoning_level as "reasoningLevel",
            revision, state, created_at as "createdAt", updated_at as "updatedAt",
            last_activity_at as "lastActivityAt", archived_at as "archivedAt"
         from assistant_shared_conversations where id = ?`
    )
    const historyRows = sql.statement<ScopeRow, [string]>(
        `select position, scope_kind as kind, project_id as "projectId", channel_id as "channelId",
            private_user_id as "privateUserId", created_at as "createdAt",
            changed_by_user_id as "changedByUserId"
         from assistant_shared_scopes where conversation_id = ? order by position`
    )
    const scopeProjects = sql.statement<{ position: number; projectId: string }, [string]>(
        `select position, project_id as "projectId" from assistant_shared_scope_projects
         where conversation_id = ? order by position, project_id`
    )
    const attachmentState = sql.statement<
        { attachment: string; channel: string },
        [string, string]
    >(
        `select a.state as attachment, c.state as channel from project_channel_attachments a
         join channels c on c.workspace_id = a.workspace_id and c.id = a.channel_id
         where a.project_id = ? and a.channel_id = ?`
    )

    async function readHistory(id: string) {
        const rows = await historyRows.all(id)
        const projectsByPosition = Map.groupBy(await scopeProjects.all(id), row => row.position)
        return rows.map(({ position, kind, projectId, channelId, privateUserId, ...audit }) => {
            let scope: Scope
            switch (kind) {
                case 'project':
                    scope = { kind, projectId: projectId! }
                    break
                case 'channel':
                    scope = { kind, projectId: projectId!, channelId: channelId! }
                    break
                case 'cross_project':
                    scope = {
                        kind,
                        projectIds: (projectsByPosition.get(position) ?? []).map(
                            row => row.projectId
                        ),
                    }
                    break
                case 'private':
                    scope = { kind, userId: privateUserId }
                    break
            }
            return { position, scope, ...audit }
        })
    }

    async function appendScope(
        id: string,
        position: number,
        scope: Scope,
        userId: string,
        now: number
    ) {
        const anchor = scope.kind === 'project' || scope.kind === 'channel' ? scope.projectId : null
        const workspaceId = anchor === null ? null : await access.getProjectWorkspaceId(anchor)
        await sql
            .statement(
                `insert into assistant_shared_scopes
                (conversation_id, position, scope_kind, workspace_id, project_id, channel_id,
                 private_user_id, changed_by_user_id, created_at)
             values (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                id,
                position,
                scope.kind,
                workspaceId,
                anchor,
                scope.kind === 'channel' ? scope.channelId : null,
                scope.kind === 'private' ? scope.userId : null,
                userId,
                now
            )
        if (scope.kind === 'cross_project') {
            for (const projectId of scope.projectIds) {
                await sql
                    .statement(
                        `insert into assistant_shared_scope_projects
                        (conversation_id, position, workspace_id, project_id)
                     values (?, ?, ?, ?)`
                    )
                    .run(id, position, await access.getProjectWorkspaceId(projectId), projectId)
            }
        }
    }

    async function resolveAudience(actor: SharedAssistantActor, scopes: readonly Scope[]) {
        if (!hasCapability(actor, 'conversation:read') || scopes.length === 0) return null

        const projectIds = [...new Set(scopes.flatMap(scopeProjectIds))]
        const keyProjects = actor.key?.projectIds ?? null
        if (keyProjects !== null && projectIds.some(id => !keyProjects.includes(id))) return null
        const memberships = await access.listProjectMembershipsForUser(actor.userId)
        const roles = new Map<string, AccessProjectRole>(
            memberships.map(membership => [membership.projectId, membership.role])
        )
        let parentsActive = true
        for (const id of projectIds) {
            if (!roles.has(id)) return null
            const state = await lifecycle.projectState(id)
            if (state === 'deleting' || state === 'deleted') return null
            if (state !== 'active') parentsActive = false
        }
        for (const scope of scopes) {
            if (scope.kind === 'private' && scope.userId !== actor.userId) return null
            if (scope.kind === 'cross_project' && scope.projectIds.length < 2) return null
            if (scope.kind === 'channel') {
                const state = await attachmentState.get(scope.projectId, scope.channelId)
                if (state?.attachment !== 'active') return null
                if (state.channel !== 'active') parentsActive = false
            }
        }
        return { roles, projectIds, parentsActive }
    }

    async function resolve(actor: SharedAssistantActor, id: string) {
        const row = await conversation.get(id)
        if (row === null) return null
        const scopeHistory = await readHistory(id)
        const current = scopeHistory.at(-1)
        if (!current) return null
        const audience = await resolveAudience(
            actor,
            scopeHistory.map(entry => entry.scope)
        )
        if (audience === null) return null

        const currentProjectIds = scopeProjectIds(current.scope)
        const editableProjects = currentProjectIds.filter(
            projectId => audience.roles.get(projectId) !== 'viewer'
        )
        const manage = hasCapability(actor, 'conversation:manage')
        const isPrivate = current.scope.kind === 'private'
        const canManage =
            manage && (isPrivate || editableProjects.length === currentProjectIds.length)
        const canParticipate =
            row.state === 'active' &&
            audience.parentsActive &&
            (isPrivate || editableProjects.length > 0)
        return {
            ...row,
            scope: current.scope,
            scopeHistory,
            editableProjects,
            canStopOthers:
                hasCapability(actor, 'conversation:write') &&
                currentProjectIds.some(projectId => audience.roles.get(projectId) === 'owner'),
            permissions: {
                write: canParticipate && hasCapability(actor, 'conversation:write'),
                approve: canParticipate && hasCapability(actor, 'conversation:approve'),
                manage: canManage,
                restore: canManage && row.state === 'archived' && audience.parentsActive,
                delete:
                    manage &&
                    (isPrivate ||
                        (row.state === 'archived' &&
                            currentProjectIds.every(
                                projectId => audience.roles.get(projectId) === 'owner'
                            ))),
            },
        }
    }

    function normalizeScope(scope: SharedAssistantScope): SharedAssistantScope | null {
        if (scope.kind === 'project' || scope.kind === 'channel') return scope
        if (scope.kind !== 'cross_project') return null
        const projectIds = [...new Set(scope.projectIds)].sort()
        return projectIds.length >= 2 ? { kind: 'cross_project', projectIds } : null
    }

    const listScope = (column: 'scope_kind' | 'project_id' | 'channel_id') =>
        `(select s.${column} from assistant_shared_scopes s
            where s.conversation_id = c.id order by s.position desc limit 1)`
    const listStatement = sql.statement<
        ListRow,
        [string, string, string, string, number, number | null, string | null, number]
    >(
        `select c.id, c.title, c.created_by_name as "createdByName", c.connection_id as "connectionId",
            c.model, c.reasoning_level as "reasoningLevel", c.revision, c.state,
            c.created_at as "createdAt", c.updated_at as "updatedAt",
            c.last_activity_at as "lastActivityAt", c.archived_at as "archivedAt",
            ${listScope('scope_kind')} as "scopeKind",
            ${listScope('project_id')} as "projectId",
            ${listScope('channel_id')} as "channelId",
            (select ${jsonGroupArrayTextSql(sql.dialect, 'sp.project_id')}
                from assistant_shared_scope_projects sp
                where sp.conversation_id = c.id
                  and sp.position = (select max(s.position) from assistant_shared_scopes s
                                     where s.conversation_id = c.id)) as "crossProjects",
            case when vp.user_id is null then 0 else 1 end as joined
        from assistant_shared_conversations c
        left join assistant_shared_participants vp
            on vp.conversation_id = c.id and vp.user_id = ?1
        where ${sharedAudienceSql(sql.dialect, {
            viewer: '?1',
            projects: '?2',
            projectFilter: '?3',
            channelFilter: '?4',
        })}
          and (?5 = 1 or c.state = 'active')
          and (
              cast(?6 as bigint) is null
              or c.last_activity_at < ?6
              or (c.last_activity_at = ?6 and c.id > ?7)
          )
        order by c.last_activity_at desc, c.id
        limit ?8`
    )

    function parseListCursor(cursor: string | undefined): {
        readonly lastActivityAt: number
        readonly id: string
    } | null {
        if (cursor === undefined || cursor === '') return null
        const split = cursor.indexOf(':')
        if (split <= 0 || split === cursor.length - 1) return null
        const lastActivityAt = Number(cursor.slice(0, split))
        const id = cursor.slice(split + 1)
        if (!Number.isSafeInteger(lastActivityAt) || id.length === 0) return null
        return { lastActivityAt, id }
    }

    async function listPage(
        actor: SharedAssistantActor,
        filters: {
            readonly projectId?: string
            readonly channelId?: string
            readonly includeArchived?: boolean
            readonly cursor?: string
            readonly limit?: number
        } = {}
    ) {
        if (!hasCapability(actor, 'conversation:read')) return null
        const memberships = await access.listProjectMembershipsForUser(actor.userId)
        const scoped = sharedViewerProjectIds(
            memberships.map(membership => membership.projectId),
            actor.key
        )
        const limit = Math.min(100, Math.max(1, Math.trunc(filters.limit ?? 100)))
        const parsedCursor = parseListCursor(filters.cursor)
        const rows = await listStatement.all(
            actor.userId,
            JSON.stringify(scoped),
            filters.projectId ?? '',
            filters.channelId ?? '',
            filters.includeArchived === true ? 1 : 0,
            parsedCursor?.lastActivityAt ?? null,
            parsedCursor?.id ?? null,
            limit + 1
        )
        const hasMore = rows.length > limit
        const pageRows = hasMore ? rows.slice(0, limit) : rows
        const last = pageRows.at(-1)
        const nextCursor =
            hasMore && last !== undefined ? `${last.lastActivityAt}:${last.id}` : null
        return {
            conversations: pageRows.map(
                ({ crossProjects, scopeKind, projectId, channelId, ...row }) => ({
                    ...row,
                    scope: listScopeOf({ crossProjects, scopeKind, projectId, channelId }),
                    joined: row.joined === 1,
                })
            ),
            nextCursor,
        }
    }

    return {
        read: (actor: SharedAssistantActor, id: string) =>
            sql.transaction(() => resolve(actor, id), 'deferred'),

        participants: (actor: SharedAssistantActor, id: string) =>
            sql.transaction(async () => {
                const current = await resolve(actor, id)
                if (current === null) return null
                const joined = await sql
                    .statement<{ id: string; name: string; image: string | null }, [string]>(
                        `select u.id, u.name, u.image from assistant_shared_participants p
                         join "user" u on u.id = p.user_id
                         join instance_memberships m on m.user_id = u.id and m.state = 'enabled'
                         where p.conversation_id = ? and p.joined_at is not null
                         and coalesce(u.banned, 0) = 0 order by u.name, u.id`
                    )
                    .all(id)
                const scopes = current.scopeHistory.map(entry => entry.scope)
                const people = []
                for (const person of joined) {
                    if (await resolveAudience({ userId: person.id }, scopes)) people.push(person)
                }
                return people
            }, 'deferred'),

        /**
         * Every conversation the viewer may read, in one statement. The audience predicate runs
         * inside it, so a list never reveals a conversation the viewer cannot read and never
         * resolves an audience per row.
         */
        listPage,

        async list(
            actor: SharedAssistantActor,
            filters: {
                readonly projectId?: string
                readonly channelId?: string
                readonly includeArchived?: boolean
            } = {}
        ) {
            const page = await listPage(actor, filters)
            return page?.conversations ?? null
        },

        create: (
            actor: SharedAssistantActor,
            input: Model & { readonly title: string; readonly scope: SharedAssistantScope },
            now: number
        ) =>
            sql.transaction(async () => {
                const scope = normalizeScope(input.scope)
                if (scope === null || !hasCapability(actor, 'conversation:write')) return null
                const audience = await resolveAudience(actor, [scope])
                if (
                    !audience?.parentsActive ||
                    !audience.projectIds.some(
                        projectId => audience.roles.get(projectId) !== 'viewer'
                    )
                )
                    return null
                const creator = await sql
                    .statement<{ name: string }, [string]>('select name from "user" where id = ?')
                    .get(actor.userId)
                if (creator === null) return null

                const id = crypto.randomUUID()
                await sql
                    .statement(
                        `insert into assistant_shared_conversations
                    (id, created_by_user_id, created_by_name, title, connection_id, model,
                     reasoning_level, created_at, updated_at, last_activity_at)
                 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?8)`
                    )
                    .run(
                        id,
                        actor.userId,
                        creator.name,
                        input.title,
                        input.connectionId,
                        input.model,
                        input.reasoningLevel,
                        now
                    )
                await appendScope(id, 1, scope, actor.userId, now)
                return id
            }, 'immediate'),

        changeScope: (
            actor: SharedAssistantActor,
            id: string,
            expectedRevision: number,
            next: SharedAssistantScope | { readonly kind: 'private' },
            now: number
        ) =>
            sql.transaction(async () => {
                const current = await resolve(actor, id)
                if (
                    !current?.permissions.manage ||
                    current.revision !== expectedRevision ||
                    current.scope.kind === 'private'
                )
                    return false
                const scope =
                    next.kind === 'private'
                        ? { kind: 'private' as const, userId: actor.userId }
                        : normalizeScope(next)
                if (!scope) return false
                const audience = await resolveAudience(actor, [scope])
                if (
                    !audience?.parentsActive ||
                    audience.projectIds.some(
                        projectId => audience.roles.get(projectId) === 'viewer'
                    )
                )
                    return false

                await appendScope(id, current.scopeHistory.length + 1, scope, actor.userId, now)
                await sql
                    .statement(
                        'update assistant_shared_conversations set revision = revision + 1, updated_at = ? where id = ?'
                    )
                    .run(now, id)
                return true
            }, 'immediate'),

        update: (
            actor: SharedAssistantActor,
            id: string,
            expectedRevision: number,
            change:
                | { readonly title: string }
                | { readonly selection: Model }
                | { readonly title: string; readonly selection: Model }
                | { readonly state: 'active' | 'archived' },
            now: number
        ) =>
            sql.transaction(async () => {
                const current = await resolve(actor, id)
                if (!current?.permissions.manage || current.revision !== expectedRevision)
                    return false
                const state = 'state' in change ? change.state : current.state
                if (
                    state === 'active' &&
                    current.state === 'archived' &&
                    !current.permissions.restore
                )
                    return false
                const selection = 'selection' in change ? change.selection : current
                await sql
                    .statement(
                        `update assistant_shared_conversations
                 set title = ?, connection_id = ?, model = ?, reasoning_level = ?, state = ?,
                     archived_at = ?, updated_at = ?, revision = revision + 1 where id = ?`
                    )
                    .run(
                        'title' in change ? change.title : current.title,
                        selection.connectionId,
                        selection.model,
                        selection.reasoningLevel,
                        state,
                        state === 'archived' ? (current.archivedAt ?? now) : null,
                        now,
                        id
                    )
                return true
            }, 'immediate'),

        join: (actor: SharedAssistantActor, id: string, now: number) =>
            sql.transaction(async () => {
                if (!(await resolve(actor, id))?.permissions.write) return false
                await sql
                    .statement(
                        `insert into assistant_shared_participants (conversation_id, user_id, joined_at)
                 values (?, ?, ?) on conflict (conversation_id, user_id)
                 do update set joined_at = coalesce(assistant_shared_participants.joined_at, excluded.joined_at)`
                    )
                    .run(id, actor.userId, now)
                return true
            }, 'immediate'),

        /** Leaving the roster removes no message and never removes project access. */
        leave: (actor: SharedAssistantActor, id: string) =>
            sql.transaction(async () => {
                if ((await resolve(actor, id)) === null) return false
                await sql
                    .statement(
                        'delete from assistant_shared_participants where conversation_id = ? and user_id = ?'
                    )
                    .run(id, actor.userId)
                return true
            }, 'immediate'),

        /** Transcript and replay rows cascade together. Work holding an effect receipt stays fenced. */
        async expireBefore(cutoff: number) {
            const result = await sql.transaction(
                () =>
                    sql
                        .statement(
                            `delete from assistant_shared_conversations
                 where last_activity_at < ?
                   and not exists (
                       select 1 from assistant_shared_turns t
                       where t.conversation_id = assistant_shared_conversations.id
                         and t.status in ('queued', 'running')
                   )
                   and not exists (
                       select 1 from assistant_shared_effects e
                       where e.conversation_id = assistant_shared_conversations.id and e.state = 'admitted'
                   )`
                        )
                        .run(cutoff),
                'immediate'
            )
            return result.changes
        },

        remove: (
            actor: SharedAssistantActor,
            id: string,
            confirmation: { readonly conversationId: string; readonly revision: number }
        ) =>
            sql.transaction(async () => {
                const current = await resolve(actor, id)
                if (
                    id !== confirmation.conversationId ||
                    current?.revision !== confirmation.revision ||
                    !current.permissions.delete
                )
                    return false
                await sql
                    .statement('delete from assistant_shared_conversations where id = ?')
                    .run(id)
                return true
            }, 'immediate'),
    }
}

export type SharedAssistantConversationStore = ReturnType<
    typeof createSharedAssistantConversationStore
>
