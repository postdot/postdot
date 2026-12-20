import {
    createWorkspaceClient,
    DomainInvariantError,
    normalizeTaxonomyLabel,
    requireNonBlank,
    requireTimestamp,
    requireWorkspaceClientColor,
    type Project,
    type WorkspaceClient,
} from '@postdot/core'

import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { toProject } from './manual-store/project-channel-mappers'
import type { ProjectRow } from './manual-store/rows'
import { isUniqueConstraintError } from './sql/dialect'

interface ClientRow {
    readonly id: string
    readonly workspaceId: string
    readonly name: string
    readonly normalizedName: string
    readonly color: number | bigint | string | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface ClientGroupsStoreOptions {
    readonly now?: () => number
    readonly createId?: () => string
}

export interface CreateWorkspaceClientInput {
    readonly workspaceId: string
    readonly name: string
    readonly color?: number | null
}

export interface UpdateWorkspaceClientInput {
    readonly workspaceId: string
    readonly clientId: string
    /** Omit to keep the current name. */
    readonly name?: string
    /** Omit to keep the current color; null clears it back to the derived hue. */
    readonly color?: number | null
}

export interface DeleteWorkspaceClientInput {
    readonly workspaceId: string
    readonly clientId: string
}

export interface DeletedWorkspaceClient {
    readonly client: WorkspaceClient
    /** Projects that carried this client and now carry none. */
    readonly unassignedProjects: number
}

export interface SetProjectClientInput {
    readonly projectId: string
    readonly subjectId: string
    readonly clientId: string | null
}

function toClient(row: ClientRow): WorkspaceClient {
    return {
        id: row.id,
        workspaceId: row.workspaceId,
        name: row.name,
        normalizedName: row.normalizedName,
        color: row.color === null ? null : Number(row.color),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function clientConflict(name: string): DomainInvariantError {
    return new DomainInvariantError(
        'write_conflict',
        `A client with the normalized name "${name}" already exists in this workspace`
    )
}

/**
 * Workspace clients: a short list of labels a project can carry. Access checks
 * live in the routes (workspace membership to read, workspace managers to
 * change, project editors to assign); this store only keeps the rows and the
 * same-workspace invariant between a project and its client.
 */
export function createClientGroupsStore(
    database: DatabaseHandle,
    options: ClientGroupsStoreOptions = {}
) {
    const sql = database.sql
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())

    const loadProjectStatement = sql.statement<ProjectRow, [projectId: string]>(`
        select id,
               name,
               time_zone as timeZone,
               workspace_id as workspaceId,
               primary_category_id as primaryCategoryId,
               client_id as clientId,
               marketing_enabled as marketingEnabled,
               created_at as createdAt,
               updated_at as updatedAt
        from projects
        where id = ?1
    `)
    const loadActorStatement = sql.statement<
        { readonly id: string },
        [projectId: string, subjectId: string]
    >(`
        select id
        from actors
        where project_id = ?1
          and subject_id = ?2
          and kind in ('human', 'agent', 'api_token')
        order by created_at, id
        limit 1
    `)
    const listClientsStatement = sql.statement<ClientRow, [workspaceId: string]>(`
        select id,
               workspace_id as workspaceId,
               name,
               normalized_name as normalizedName,
               color,
               created_at as createdAt,
               updated_at as updatedAt
        from workspace_clients
        where workspace_id = ?1
        order by normalized_name, id
    `)
    const loadClientStatement = sql.statement<ClientRow, [clientId: string]>(`
        select id,
               workspace_id as workspaceId,
               name,
               normalized_name as normalizedName,
               color,
               created_at as createdAt,
               updated_at as updatedAt
        from workspace_clients
        where id = ?1
    `)
    const loadClientByNormalizedNameStatement = sql.statement<
        ClientRow,
        [workspaceId: string, normalizedName: string]
    >(`
        select id,
               workspace_id as workspaceId,
               name,
               normalized_name as normalizedName,
               color,
               created_at as createdAt,
               updated_at as updatedAt
        from workspace_clients
        where workspace_id = ?1
          and normalized_name = ?2
    `)
    const insertClientStatement = sql.statement<
        void,
        [
            id: string,
            workspaceId: string,
            name: string,
            normalizedName: string,
            color: number | null,
            now: number,
        ]
    >(`
        insert into workspace_clients (id, workspace_id, name, normalized_name, color, created_at, updated_at)
        values (?1, ?2, ?3, ?4, ?5, ?6, ?6)
    `)
    const updateClientStatement = sql.statement<
        { readonly changes: number },
        [
            name: string,
            normalizedName: string,
            color: number | null,
            updatedAt: number,
            clientId: string,
        ]
    >(`
        update workspace_clients
        set name = ?1,
            normalized_name = ?2,
            color = ?3,
            updated_at = ?4
        where id = ?5
    `)
    const unassignProjectsStatement = sql.statement<
        { readonly changes: number },
        [updatedAt: number, clientId: string]
    >(`
        update projects
        set client_id = null,
            updated_at = ?1
        where client_id = ?2
    `)
    const deleteClientStatement = sql.statement<void, [clientId: string]>(`
        delete from workspace_clients where id = ?1
    `)
    const setProjectClientStatement = sql.statement<
        { readonly changes: number },
        [clientId: string | null, updatedAt: number, projectId: string]
    >(`
        update projects
        set client_id = ?1,
            updated_at = ?2
        where id = ?3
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

    const createClientTransaction = defineTransaction(
        database,
        async (input: CreateWorkspaceClientInput): Promise<WorkspaceClient> => {
            const workspaceId = requireNonBlank(input.workspaceId, 'workspaceId')
            const label = normalizeTaxonomyLabel(input.name)
            if (
                (await loadClientByNormalizedNameStatement.get(
                    workspaceId,
                    label.normalizedName
                )) !== null
            ) {
                throw clientConflict(label.name)
            }
            const client = createWorkspaceClient({
                id: createId(),
                workspaceId,
                name: label.name,
                color: input.color ?? null,
                now: requireTimestamp(now(), 'now'),
            })
            try {
                await insertClientStatement.run(
                    client.id,
                    client.workspaceId,
                    client.name,
                    client.normalizedName,
                    client.color,
                    client.createdAt
                )
            } catch (error) {
                if (isUniqueConstraintError(error)) throw clientConflict(client.name)
                throw error
            }
            return client
        }
    )

    const updateClientTransaction = defineTransaction(
        database,
        async (input: UpdateWorkspaceClientInput): Promise<WorkspaceClient | null> => {
            const workspaceId = requireNonBlank(input.workspaceId, 'workspaceId')
            const clientId = requireNonBlank(input.clientId, 'clientId')
            const current = await loadClientStatement.get(clientId)
            if (current === null || current.workspaceId !== workspaceId) return null

            const label = input.name === undefined ? null : normalizeTaxonomyLabel(input.name)
            const name = label?.name ?? current.name
            const normalizedName = label?.normalizedName ?? current.normalizedName
            const color =
                input.color === undefined
                    ? current.color === null
                        ? null
                        : Number(current.color)
                    : requireWorkspaceClientColor(input.color)

            if (label !== null && normalizedName !== current.normalizedName) {
                const clash = await loadClientByNormalizedNameStatement.get(
                    workspaceId,
                    normalizedName
                )
                if (clash !== null && clash.id !== clientId) throw clientConflict(name)
            }

            const timestamp = requireTimestamp(now(), 'now')
            try {
                const update = await updateClientStatement.run(
                    name,
                    normalizedName,
                    color,
                    timestamp,
                    clientId
                )
                if (update.changes !== 1) return null
            } catch (error) {
                if (isUniqueConstraintError(error)) throw clientConflict(name)
                throw error
            }
            return {
                ...toClient(current),
                name,
                normalizedName,
                color,
                updatedAt: timestamp,
            }
        }
    )

    const deleteClientTransaction = defineTransaction(
        database,
        async (input: DeleteWorkspaceClientInput): Promise<DeletedWorkspaceClient | null> => {
            const workspaceId = requireNonBlank(input.workspaceId, 'workspaceId')
            const clientId = requireNonBlank(input.clientId, 'clientId')
            const current = await loadClientStatement.get(clientId)
            if (current === null || current.workspaceId !== workspaceId) return null

            const timestamp = requireTimestamp(now(), 'now')
            const unassigned = await unassignProjectsStatement.run(timestamp, clientId)
            await deleteClientStatement.run(clientId)
            return { client: toClient(current), unassignedProjects: unassigned.changes }
        }
    )

    const setProjectClientTransaction = defineTransaction(
        database,
        async (input: SetProjectClientInput): Promise<Project | null> => {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const actor = await loadActorStatement.get(projectId, subjectId)
            if (actor === null) return null

            const projectRow = await loadProjectStatement.get(projectId)
            if (projectRow === null) return null

            const clientId =
                input.clientId === null ? null : requireNonBlank(input.clientId, 'clientId')
            if (clientId !== null) {
                const client = await loadClientStatement.get(clientId)
                // A client from another workspace is indistinguishable from a
                // missing one: the label must stay inside the project's workspace.
                if (client === null || client.workspaceId !== projectRow.workspaceId) return null
            }

            const project = toProject(projectRow)
            if (project.clientId === clientId) return project

            const timestamp = requireTimestamp(now(), 'now')
            const update = await setProjectClientStatement.run(clientId, timestamp, projectId)
            if (update.changes !== 1) return null
            recordDatabaseCommitProject(database, projectId)
            await insertAuditEventStatement.run(
                createId(),
                projectId,
                actor.id,
                clientId === null ? 'project.client_cleared' : 'project.client_assigned',
                'project',
                projectId,
                JSON.stringify({ clientId }),
                timestamp
            )
            return { ...project, clientId, updatedAt: timestamp }
        }
    )

    return {
        async listClients(workspaceId: string): Promise<WorkspaceClient[]> {
            return (
                await listClientsStatement.all(requireNonBlank(workspaceId, 'workspaceId'))
            ).map(toClient)
        },

        async getClient(workspaceId: string, clientId: string): Promise<WorkspaceClient | null> {
            const row = await loadClientStatement.get(requireNonBlank(clientId, 'clientId'))
            if (row === null || row.workspaceId !== requireNonBlank(workspaceId, 'workspaceId')) {
                return null
            }
            return toClient(row)
        },

        async createClient(input: CreateWorkspaceClientInput): Promise<WorkspaceClient> {
            return createClientTransaction.immediate(input)
        },

        async updateClient(input: UpdateWorkspaceClientInput): Promise<WorkspaceClient | null> {
            return updateClientTransaction.immediate(input)
        },

        async deleteClient(
            input: DeleteWorkspaceClientInput
        ): Promise<DeletedWorkspaceClient | null> {
            return deleteClientTransaction.immediate(input)
        },

        async setProjectClient(input: SetProjectClientInput): Promise<Project | null> {
            return setProjectClientTransaction.immediate(input)
        },
    }
}

export type ClientGroupsStore = ReturnType<typeof createClientGroupsStore>
