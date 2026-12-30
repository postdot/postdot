import {
    defaultAssistantMemoryLimits,
    type AssistantMemoryEntry,
    type AssistantMemoryLimits,
    type AssistantMemorySource,
    type AssistantMemoryTopic,
} from '@postdot/core'

import type { DatabaseHandle } from './client'

export interface AssistantMemoryRecord extends AssistantMemoryEntry {
    readonly userId: string
}

export interface AssistantMemoryInstallationConfig {
    readonly enabled: boolean
    /** Whether an administrator ever decided. Dots learn until memory is switched off (ADR-117). */
    readonly chosen: boolean
    readonly limits: AssistantMemoryLimits
}

export const defaultAssistantMemoryInstallationConfig: AssistantMemoryInstallationConfig = {
    enabled: false,
    chosen: false,
    limits: defaultAssistantMemoryLimits,
}

interface RawMemoryRow {
    readonly id: string
    readonly userId: string
    readonly projectId: string | null
    readonly topic: string
    readonly statement: string
    readonly channelIds: string | null
    readonly expiresAt: number | null
    readonly basisMessageId: string | null
    readonly basis: string | null
    readonly source: string
    readonly sourceRef: string | null
    readonly revision: number
    readonly createdAt: number
    readonly updatedAt: number
}

interface RawInstallationRow {
    readonly enabled: number
    readonly chosen: number
    readonly maxEntriesAll: number
    readonly maxEntriesProject: number
    readonly maxCharactersAll: number
    readonly maxCharactersProject: number
}

const columns = `id, user_id as "userId", project_id as "projectId", topic, statement,
    channel_ids as "channelIds", expires_at as "expiresAt",
    basis_message_id as "basisMessageId", basis, source, source_ref as "sourceRef", revision,
    created_at as "createdAt", updated_at as "updatedAt"`

function channelIdsOf(raw: string | null): readonly string[] | null {
    if (raw === null) return null
    try {
        const parsed: unknown = JSON.parse(raw)
        return Array.isArray(parsed) && parsed.every(item => typeof item === 'string')
            ? parsed
            : null
    } catch {
        return null
    }
}

function decode(row: RawMemoryRow): AssistantMemoryRecord {
    return {
        id: row.id,
        userId: row.userId,
        projectId: row.projectId,
        topic: row.topic as AssistantMemoryTopic,
        statement: row.statement,
        channelIds: channelIdsOf(row.channelIds),
        expiresAt: row.expiresAt === null ? null : Number(row.expiresAt),
        basisMessageId: row.basisMessageId,
        basis: row.basis,
        source: row.source as AssistantMemorySource,
        sourceRef: row.sourceRef,
        revision: Number(row.revision),
        createdAt: Number(row.createdAt),
        updatedAt: Number(row.updatedAt),
    }
}

/**
 * Assistant memory (ADR-106 §3): each person's confirmed preferences, for all their projects
 * (`project_id` null) or for one project, plus each person's switch and the installation's
 * switch and limits. Rules about wording, budget and replacement live in the API service;
 * this store only reads and writes rows.
 */
export function createAssistantMemoryStore(database: DatabaseHandle) {
    const { sql } = database

    const listAll = sql.statement<RawMemoryRow, [string]>(
        `select ${columns} from assistant_memories where user_id = ?1
         order by case when project_id is null then 0 else 1 end, project_id, created_at, id`
    )
    const listAllProjects = sql.statement<RawMemoryRow, [string]>(
        `select ${columns} from assistant_memories
         where user_id = ?1 and project_id is null order by created_at, id`
    )
    const listProject = sql.statement<RawMemoryRow, [string, string]>(
        `select ${columns} from assistant_memories
         where user_id = ?1 and project_id = ?2 order by created_at, id`
    )
    const effectiveAll = sql.statement<RawMemoryRow, [string, number]>(
        `select ${columns} from assistant_memories
         where user_id = ?1 and project_id is null and (expires_at is null or expires_at > ?2)
         order by created_at, id`
    )
    const effective = sql.statement<RawMemoryRow, [string, string, number]>(
        `select ${columns} from assistant_memories
         where user_id = ?1 and (project_id is null or project_id = ?2)
           and (expires_at is null or expires_at > ?3)
         order by case when project_id is null then 0 else 1 end, created_at, id`
    )
    const read = sql.statement<RawMemoryRow, [string, string]>(
        `select ${columns} from assistant_memories where user_id = ?1 and id = ?2`
    )
    const insert = sql.statement<
        void,
        [
            string,
            string,
            string | null,
            string,
            string,
            string | null,
            number | null,
            string | null,
            string | null,
            string,
            string | null,
            number,
            number,
            number,
        ]
    >(
        `insert into assistant_memories (
            id, user_id, project_id, topic, statement, channel_ids, expires_at,
            basis_message_id, basis, source, source_ref, revision, created_at, updated_at
         ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
         on conflict (id) do nothing`
    )
    const update = sql.statement<
        void,
        [string, string, string, string, string | null, number | null, string | null, number]
    >(
        `update assistant_memories
         set topic = ?3, statement = ?4, channel_ids = ?5, expires_at = ?6,
             project_id = ?7, revision = revision + 1, updated_at = ?8
         where user_id = ?1 and id = ?2`
    )
    const remove = sql.statement<void, [string, string]>(
        'delete from assistant_memories where user_id = ?1 and id = ?2'
    )
    const removeAll = sql.statement<void, [string]>(
        'delete from assistant_memories where user_id = ?1'
    )
    const removeProject = sql.statement<void, [string, string]>(
        'delete from assistant_memories where user_id = ?1 and project_id = ?2'
    )
    const removeEverything = sql.statement<void, []>('delete from assistant_memories')
    const removeExpired = sql.statement<void, [number]>(
        'delete from assistant_memories where expires_at is not null and expires_at <= ?1'
    )
    const countByUser = sql.statement<{ readonly userId: string; readonly count: number }, []>(
        `select user_id as "userId", count(*) as count from assistant_memories group by user_id`
    )
    const countUser = sql.statement<{ readonly count: number }, [string]>(
        'select count(*) as count from assistant_memories where user_id = ?1'
    )
    const countAll = sql.statement<{ readonly count: number }, []>(
        'select count(*) as count from assistant_memories'
    )
    const scopedPairs = sql.statement<{ readonly userId: string; readonly projectId: string }, []>(
        `select distinct user_id as "userId", project_id as "projectId" from assistant_memories
         where project_id is not null`
    )
    const readPerson = sql.statement<{ readonly enabled: number }, [string]>(
        'select enabled from assistant_memory_settings where user_id = ?1'
    )
    const writePerson = sql.statement<void, [string, number, number]>(
        `insert into assistant_memory_settings (user_id, enabled, updated_at) values (?1, ?2, ?3)
         on conflict (user_id) do update set enabled = excluded.enabled, updated_at = excluded.updated_at`
    )
    const readInstallation = sql.statement<RawInstallationRow, []>(
        `select memory_enabled as enabled, memory_chosen as chosen,
                memory_max_entries_all as "maxEntriesAll",
                memory_max_entries_project as "maxEntriesProject",
                memory_max_characters_all as "maxCharactersAll",
                memory_max_characters_project as "maxCharactersProject"
         from installation_assistant_config where id = 'default'`
    )
    const writeInstallation = sql.statement<
        void,
        [number, number, number, number, number, number]
    >(
        `update installation_assistant_config
         set memory_enabled = ?1, memory_max_entries_all = ?2, memory_max_entries_project = ?3,
             memory_max_characters_all = ?4, memory_max_characters_project = ?5,
             memory_chosen = case
                 when ?1 = 1 or ?6 = 1 or memory_enabled = 1 or memory_chosen = 1 then 1 else 0
             end
         where id = 'default'`
    )

    const projectName = sql.statement<{ readonly name: string }, [string]>(
        'select name from projects where id = ?1'
    )
    const projectChannels = sql.statement<{ readonly id: string; readonly name: string }, [string]>(
        `select channels.id as id, channels.name as name
         from project_channel_attachments as attachment
         join channels on channels.id = attachment.channel_id
         where attachment.project_id = ?1 and attachment.state = 'active'
           and channels.state = 'active'
         order by channels.name, channels.id`
    )

    return {
        /** The project's name, to show and inject entries by name instead of id. */
        async projectName(projectId: string): Promise<string | null> {
            return (await projectName.get(projectId))?.name ?? null
        },

        /** Active channels attached to the project, which project entries may name. */
        async projectChannels(
            projectId: string
        ): Promise<readonly { readonly id: string; readonly name: string }[]> {
            return projectChannels.all(projectId)
        },

        transaction<T>(operation: () => Promise<T>): Promise<T> {
            return sql.transaction(operation, 'immediate')
        },

        /** Every entry of the person, all-projects entries first, then by project. */
        async list(userId: string): Promise<AssistantMemoryRecord[]> {
            return (await listAll.all(userId)).map(decode)
        },

        /** Entries of one scope: `null` for all projects. */
        async scope(userId: string, projectId: string | null): Promise<AssistantMemoryRecord[]> {
            const rows =
                projectId === null
                    ? await listAllProjects.all(userId)
                    : await listProject.all(userId, projectId)
            return rows.map(decode)
        },

        /** Live entries for all projects, then for `projectId`, in injection order. */
        async effective(
            userId: string,
            projectId: string | null,
            now: number
        ): Promise<AssistantMemoryRecord[]> {
            const rows =
                projectId === null
                    ? await effectiveAll.all(userId, now)
                    : await effective.all(userId, projectId, now)
            return rows.map(decode)
        },

        async read(userId: string, id: string): Promise<AssistantMemoryRecord | null> {
            const row = await read.get(userId, id)
            return row === null ? null : decode(row)
        },

        async insert(record: AssistantMemoryRecord): Promise<void> {
            await insert.run(
                record.id,
                record.userId,
                record.projectId,
                record.topic,
                record.statement,
                record.channelIds === null ? null : JSON.stringify(record.channelIds),
                record.expiresAt,
                record.basisMessageId,
                record.basis,
                record.source,
                record.sourceRef,
                record.revision,
                record.createdAt,
                record.updatedAt
            )
        },

        async update(
            userId: string,
            id: string,
            values: {
                readonly projectId: string | null
                readonly topic: AssistantMemoryTopic
                readonly statement: string
                readonly channelIds: readonly string[] | null
                readonly expiresAt: number | null
            },
            now: number
        ): Promise<void> {
            await update.run(
                userId,
                id,
                values.topic,
                values.statement,
                values.channelIds === null ? null : JSON.stringify(values.channelIds),
                values.expiresAt,
                values.projectId,
                now
            )
        },

        async remove(userId: string, id: string): Promise<void> {
            await remove.run(userId, id)
        },

        async removeAll(userId: string): Promise<number> {
            return (await removeAll.run(userId)).changes
        },

        async removeProject(userId: string, projectId: string): Promise<number> {
            return (await removeProject.run(userId, projectId)).changes
        },

        async removeEverything(): Promise<number> {
            return (await removeEverything.run()).changes
        },

        async removeExpired(now: number): Promise<number> {
            return (await removeExpired.run(now)).changes
        },

        async countByUser(): Promise<ReadonlyMap<string, number>> {
            return new Map(
                (await countByUser.all()).map(row => [row.userId, Number(row.count)] as const)
            )
        },

        async countUser(userId: string): Promise<number> {
            return Number((await countUser.get(userId))?.count ?? 0)
        },

        async countAll(): Promise<number> {
            return Number((await countAll.get())?.count ?? 0)
        },

        /** Distinct person and project pairs holding project entries, optionally narrowed. */
        async projectScopes(filter: {
            readonly userId?: string
            readonly projectId?: string
        }): Promise<readonly { readonly userId: string; readonly projectId: string }[]> {
            return (await scopedPairs.all()).filter(
                pair =>
                    (filter.userId === undefined || pair.userId === filter.userId) &&
                    (filter.projectId === undefined || pair.projectId === filter.projectId)
            )
        },

        async personEnabled(userId: string): Promise<boolean> {
            return Number((await readPerson.get(userId))?.enabled ?? 0) === 1
        },

        async setPersonEnabled(userId: string, enabled: boolean, now: number): Promise<void> {
            await writePerson.run(userId, enabled ? 1 : 0, now)
        },

        /** The installation switch and limits; the defaults until the Assistant is saved once. */
        async installation(): Promise<AssistantMemoryInstallationConfig> {
            const row = await readInstallation.get()
            if (row === null) return defaultAssistantMemoryInstallationConfig
            return {
                enabled: Number(row.enabled) === 1,
                chosen: Number(row.chosen) === 1,
                limits: {
                    maxEntriesAllProjects: Number(row.maxEntriesAll),
                    maxEntriesPerProject: Number(row.maxEntriesProject),
                    maxCharactersAllProjects: Number(row.maxCharactersAll),
                    maxCharactersPerProject: Number(row.maxCharactersProject),
                },
            }
        },

        /** Saves the installation switch and limits; false when no Assistant settings row exists. */
        async writeInstallation(config: AssistantMemoryInstallationConfig): Promise<boolean> {
            const result = await writeInstallation.run(
                config.enabled ? 1 : 0,
                config.limits.maxEntriesAllProjects,
                config.limits.maxEntriesPerProject,
                config.limits.maxCharactersAllProjects,
                config.limits.maxCharactersPerProject,
                config.chosen ? 1 : 0
            )
            return result.changes > 0
        },
    }
}
export type AssistantMemoryStore = ReturnType<typeof createAssistantMemoryStore>
