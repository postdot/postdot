import {
    defaultDeliveryMode,
    type DeliveryMode,
    type PublisherCredentialState,
    createActor,
    createProject,
    requireNonBlank,
    requireProjectTimeZone,
    requireTimestamp,
    type Actor,
    type Channel,
    type ChannelExecutionMode,
    type ChannelProfileDefinition,
    type Project,
} from '@postdot/core'

import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from '../client'
import { createWorkspaceActorStore } from '../workspace-actor-store'
import { createWorkspaceChannelStore } from '../workspace-channel-store'
import { parseProfile } from './content-codec'
import { toChannel, toProject } from './project-channel-mappers'
import type { ActorRow, ChannelRow, ProjectRow } from './rows'

/** Active-version metadata for channel list readers, without execution configuration. */
export interface ChannelListItem extends Channel {
    /** More than one project actively uses the channel. The number of projects is never exposed. */
    readonly shared: boolean
    readonly execution:
        | { readonly kind: 'manual' }
        | { readonly kind: 'declarative_http' }
        | { readonly kind: 'built_in'; readonly contractId: string }
    /** How publications leave Postdot; a manual profile is always published by hand. */
    readonly executionMode: ChannelExecutionMode
    /** What a publication created without a delivery mode gets on this channel. */
    readonly defaultDeliveryMode: DeliveryMode
    /** The active profile, for server-side checks only; routes do not return it. */
    readonly activeProfile?: ChannelProfileDefinition
}

export interface CreateProjectInput {
    readonly name: string
    readonly subjectId: string
    readonly displayName: string
    /** The workspace is the user-facing access boundary and owns attached channel resources. */
    readonly workspaceId: string
    readonly timeZone?: string
    /** Optional workspace client label; the caller has checked it belongs to the workspace. */
    readonly clientId?: string | null
}

export interface UpdateProjectTimeZoneInput {
    readonly projectId: string
    readonly subjectId: string
    readonly timeZone: string
}

export interface CreateChannelInput {
    readonly projectId: string
    readonly subjectId: string
    readonly name: string
    readonly profile?: ChannelProfileDefinition
    /** Defaults to `manual` for a manual profile and `automatic` otherwise (GH #146). */
    readonly executionMode?: ChannelExecutionMode
}

export interface CreatedProject {
    readonly project: Project
    readonly actor: Actor
}

export interface ProjectChannelStoreOptions {
    readonly now: () => number
    readonly createId: () => string
}

export function createProjectChannelStore(
    database: DatabaseHandle,
    options: ProjectChannelStoreOptions
) {
    const sql = database.sql

    const loadProjectStatement = sql.statement<ProjectRow, [projectId: string]>(`
        select id,
               name,
               time_zone as timeZone,
               workspace_id as workspaceId,
               primary_category_id as primaryCategoryId,
               client_id as clientId,
               marketing_enabled as marketingEnabled,
               website_url as websiteUrl,
               image_url as imageUrl,
               image_source as imageSource,
               created_at as createdAt,
               updated_at as updatedAt
        from projects
        where id = ?1
    `)
    const loadActorStatement = sql.statement<ActorRow, [projectId: string, subjectId: string]>(`
        select id,
               project_id as projectId,
               kind,
               subject_id as subjectId,
               display_name as displayName,
               created_at as createdAt,
               updated_at as updatedAt
        from actors
        where project_id = ?1
          and subject_id = ?2
          and kind in ('human', 'agent', 'api_token')
        order by created_at, id
        limit 1
    `)
    const listProjectsStatement = sql.statement<ProjectRow, [subjectId: string]>(`
        select distinct projects.id,
               projects.name,
               projects.time_zone as timeZone,
               projects.workspace_id as workspaceId,
               projects.primary_category_id as primaryCategoryId,
               projects.client_id as clientId,
               projects.marketing_enabled as marketingEnabled,
               projects.website_url as websiteUrl,
               projects.image_url as imageUrl,
               projects.image_source as imageSource,
               projects.created_at as createdAt,
               projects.updated_at as updatedAt
        from projects
        inner join actors
            on actors.project_id = projects.id
           and actors.kind in ('human', 'agent', 'api_token')
           and actors.subject_id = ?1
        order by projects.created_at, projects.id
    `)
    const listWorkspaceProjectsStatement = sql.statement<ProjectRow, [workspaceId: string]>(`
        select projects.id,
               projects.name,
               projects.time_zone as timeZone,
               projects.workspace_id as workspaceId,
               projects.primary_category_id as primaryCategoryId,
               projects.client_id as clientId,
               projects.marketing_enabled as marketingEnabled,
               projects.website_url as websiteUrl,
               projects.image_url as imageUrl,
               projects.image_source as imageSource,
               projects.created_at as createdAt,
               projects.updated_at as updatedAt
        from projects
        where projects.workspace_id = ?1
        order by projects.created_at, projects.id
    `)
    const listChannelsStatement = sql.statement<
        ChannelRow & {
            readonly profileJson: string
            readonly shared: number
            readonly connectionState: PublisherCredentialState | null
        },
        [projectId: string]
    >(`
        select exists (
                   select 1
                   from project_channel_attachments as other
                   where other.channel_id = channels.id
                     and other.state = 'active'
                     and other.project_id <> channels.project_id
               ) as shared,
               channels.id,
               channels.project_id as projectId,
               channels.name,
               channel_profiles.profile_id as profileId,
               channel_profiles.profile_json as profileJson,
               channels.profile_version_id as profileVersionId,
               channels.state,
               channels.archived_at as archivedAt,
               channels.revision,
               channels.website_url as websiteUrl,
               channels.image_url as imageUrl,
               channels.image_source as imageSource,
               channels.execution_mode as executionMode,
               (
                   select credentials.state
                   from project_publisher_contexts as own_publishers
                   inner join project_publisher_connection_contexts as connections
                       on connections.project_id = own_publishers.project_id
                      and connections.publisher_id = own_publishers.id
                   inner join project_publisher_credential_contexts as credentials
                       on credentials.project_id = connections.project_id
                      and credentials.id = connections.credential_id
                   where own_publishers.project_id = channels.project_id
                     and own_publishers.channel_id = channels.id
                   limit 1
               ) as connectionState,
               channels.created_at as createdAt,
               channels.updated_at as updatedAt
        from project_channel_contexts as channels
        inner join project_channel_profile_contexts as channel_profiles
            on channel_profiles.project_id = channels.project_id
           and channel_profiles.channel_id = channels.id
           and channel_profiles.id = channels.profile_version_id
        where channels.project_id = ?1
          and channels.attachment_state = 'active'
        order by channels.created_at, channels.id
    `)
    const insertProjectStatement = sql.statement<
        void,
        [id: string, name: string, timeZone: string, workspaceId: string | null, now: number]
    >(`
        insert into projects (
            id,
            name,
            time_zone,
            workspace_id,
            created_at,
            updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?5)
    `)
    // Kept out of the insert so stores opened on a database migrated only up to
    // an older step (the migration tests) can still create projects.
    const setNewProjectClientStatement = sql.statement<void, [id: string, clientId: string]>(`
        update projects set client_id = ?2 where id = ?1
    `)
    const updateProjectTimeZoneStatement = sql.statement<
        { readonly changes: number },
        [timeZone: string, updatedAt: number, projectId: string]
    >(`
        update projects
        set time_zone = ?1,
            updated_at = ?2
        where id = ?3
    `)
    const insertActorStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            kind: Actor['kind'],
            subjectId: string | null,
            displayName: string,
            now: number,
        ]
    >(`
        insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
        values (?1, ?2, ?3, ?4, ?5, ?6, ?6)
    `)
    const insertAuditEventStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            actorId: string,
            action: string,
            entityType: string,
            entityId: string,
            metadataJson: string | null,
            createdAt: number,
        ]
    >(`
        insert into audit_events (
            id,
            project_id,
            actor_id,
            action,
            entity_type,
            entity_id,
            metadata_json,
            created_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
    `)

    const createProjectTransaction = defineTransaction(
        database,
        async (input: CreateProjectInput): Promise<CreatedProject> => {
            const timestamp = requireTimestamp(options.now(), 'now')
            const project = createProject({
                id: options.createId(),
                name: input.name,
                timeZone: input.timeZone,
                workspaceId: input.workspaceId,
                now: timestamp,
            })
            const actor = createActor({
                id: options.createId(),
                project,
                kind: 'human',
                subjectId: input.subjectId,
                displayName: input.displayName,
                now: timestamp,
            })
            const systemActor = createActor({
                id: `system:${project.id}`,
                project,
                kind: 'system',
                subjectId: null,
                displayName: 'Postdot Worker',
                now: timestamp,
            })

            await insertProjectStatement.run(
                project.id,
                project.name,
                project.timeZone,
                input.workspaceId,
                timestamp
            )
            if (input.clientId != null)
                await setNewProjectClientStatement.run(project.id, input.clientId)
            await insertActorStatement.run(
                actor.id,
                project.id,
                actor.kind,
                actor.subjectId,
                actor.displayName,
                timestamp
            )
            await insertActorStatement.run(
                systemActor.id,
                project.id,
                systemActor.kind,
                systemActor.subjectId,
                systemActor.displayName,
                timestamp
            )
            recordDatabaseCommitProject(database, project.id)
            await insertAuditEventStatement.run(
                options.createId(),
                project.id,
                actor.id,
                'project.created',
                'project',
                project.id,
                JSON.stringify({ name: project.name }),
                timestamp
            )

            return { project: { ...project, clientId: input.clientId ?? null }, actor }
        }
    )

    const updateProjectTimeZoneTransaction = defineTransaction(
        database,
        async (input: UpdateProjectTimeZoneInput): Promise<Project | null> => {
            const actor = await loadActorStatement.get(input.projectId, input.subjectId)
            const projectRow = await loadProjectStatement.get(input.projectId)
            if (actor === null || projectRow === null) return null

            const timeZone = requireProjectTimeZone(input.timeZone)
            const project = toProject(projectRow)
            if (project.timeZone === timeZone) return project

            const timestamp = requireTimestamp(options.now(), 'now')
            const update = await updateProjectTimeZoneStatement.run(timeZone, timestamp, project.id)
            if (update.changes !== 1) return null

            recordDatabaseCommitProject(database, project.id)
            await insertAuditEventStatement.run(
                options.createId(),
                project.id,
                actor.id,
                'project.timezone_updated',
                'project',
                project.id,
                JSON.stringify({ from: project.timeZone, to: timeZone }),
                timestamp
            )

            return { ...project, timeZone, updatedAt: timestamp }
        }
    )

    const workspaceActors = createWorkspaceActorStore(database, options)
    const workspaceChannels = createWorkspaceChannelStore(database, options)
    const createChannelTransaction = defineTransaction(
        database,
        async (input: CreateChannelInput): Promise<Channel | null> => {
            const actor = await loadActorStatement.get(input.projectId, input.subjectId)
            const projectRow = await loadProjectStatement.get(input.projectId)
            if (actor === null || projectRow === null || projectRow.workspaceId === null)
                return null
            const attribution = await workspaceActors.ensureFromProjectActor({
                workspaceId: projectRow.workspaceId,
                projectActorId: actor.id,
            })
            if (attribution === null) return null

            // The caller already authenticated the project actor; this port only admits that project.
            const created = await workspaceChannels.create(
                {
                    actorId: attribution.id,
                    contextProjectId: projectRow.id,
                    authorization: {
                        authorizeProject: async (projectId, action) =>
                            projectId === projectRow.id && action === 'create_channels',
                        authorizeProjects: async (projectIds, action) =>
                            new Map(
                                projectIds.map(projectId => [
                                    projectId,
                                    projectId === projectRow.id && action === 'create_channels',
                                ])
                            ),
                        authorizeWorkspace: async () => false,
                        authorizeSharing: async () => false,
                    },
                },
                {
                    projectId: input.projectId,
                    name: input.name,
                    profile: input.profile,
                    executionMode: input.executionMode,
                }
            )
            if (created.kind !== 'created') return null

            const channel = toChannel({ ...created.channel, projectId: projectRow.id })
            await insertAuditEventStatement.run(
                options.createId(),
                projectRow.id,
                actor.id,
                'channel.created',
                'channel',
                channel.id,
                JSON.stringify({
                    name: channel.name,
                    profileId: channel.profileId,
                    executionMode: channel.executionMode,
                }),
                channel.createdAt
            )
            return channel
        }
    )

    return {
        async createProject(input: CreateProjectInput): Promise<CreatedProject> {
            return createProjectTransaction.immediate({
                ...input,
                name: requireNonBlank(input.name, 'name'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
                displayName: requireNonBlank(input.displayName, 'displayName'),
            })
        },

        async getProject(projectId: string): Promise<Project | null> {
            const row = await loadProjectStatement.get(requireNonBlank(projectId, 'projectId'))
            return row === null ? null : toProject(row)
        },

        async listProjects(subjectId: string): Promise<Project[]> {
            return (await listProjectsStatement.all(requireNonBlank(subjectId, 'subjectId'))).map(
                toProject
            )
        },

        async listProjectsForWorkspace(workspaceId: string): Promise<Project[]> {
            return (
                await listWorkspaceProjectsStatement.all(
                    requireNonBlank(workspaceId, 'workspaceId')
                )
            ).map(toProject)
        },

        async countUpcomingScheduledPublications(
            projectIds: readonly string[]
        ): Promise<ReadonlyMap<string, number>> {
            const uniqueProjectIds = [
                ...new Set(projectIds.map(id => requireNonBlank(id, 'projectId'))),
            ]
            if (uniqueProjectIds.length === 0) return new Map()

            const timestamp = requireTimestamp(options.now(), 'now')
            const placeholders = uniqueProjectIds.map((_, index) => `?${index + 2}`).join(', ')
            const rows = await sql
                .statement<
                    { readonly projectId: string; readonly count: number | bigint | string },
                    [number, ...string[]]
                >(`
                    select project_id as projectId,
                           count(*) as count
                    from publications
                    where state in ('scheduled', 'ready')
                      and scheduled_at is not null
                      and scheduled_at > ?1
                      and project_id in (${placeholders})
                    group by project_id
                `)
                .all(timestamp, ...uniqueProjectIds)
            return new Map(rows.map(row => [row.projectId, Number(row.count)]))
        },

        async updateProjectTimeZone(input: UpdateProjectTimeZoneInput): Promise<Project | null> {
            return updateProjectTimeZoneTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
                timeZone: requireProjectTimeZone(input.timeZone),
            })
        },

        async createChannel(input: CreateChannelInput): Promise<Channel | null> {
            return createChannelTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
                name: requireNonBlank(input.name, 'name'),
            })
        },

        /**
         * Lists a project's channels. `includeActiveProfile` adds the full active profile,
         * execution configuration included, for callers that compare it with shipped presets;
         * other callers get only the execution summary.
         */
        async listChannels(
            projectId: string,
            subjectId: string,
            options: { readonly includeActiveProfile?: boolean } = {}
        ): Promise<ChannelListItem[] | null> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                const actor = await loadActorStatement.get(
                    normalizedProjectId,
                    requireNonBlank(subjectId, 'subjectId')
                )
                if (actor === null) return null

                return (await listChannelsStatement.all(normalizedProjectId)).map(row => {
                    const activeProfile = parseProfile(row.profileJson)
                    const execution = activeProfile.execution
                    return {
                        ...toChannel(row),
                        ...(options.includeActiveProfile === true ? { activeProfile } : {}),
                        shared: row.shared === 1,
                        executionMode:
                            execution.kind === 'manual'
                                ? ('manual' as const)
                                : (row.executionMode ?? 'automatic'),
                        defaultDeliveryMode: defaultDeliveryMode({
                            executionMode: row.executionMode,
                            executionKind: execution.kind,
                            connectionState: row.connectionState,
                        }),
                        execution:
                            execution.kind === 'built_in'
                                ? { kind: execution.kind, contractId: execution.contractId }
                                : { kind: execution.kind },
                    }
                })
            }, 'deferred')
        },
    }
}
