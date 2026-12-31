import { defaultProjectGuidelineLimits, type ProjectGuideline } from '@postdot/core'

import type { DatabaseHandle } from './client'

type GuidelineRow = Omit<ProjectGuideline, 'channelIds' | 'origins'> & {
    channelIds: string | null
    origins: string | null
}
type GuidelineWrite = Omit<
    ProjectGuideline,
    'createdByName' | 'updatedByName' | 'sourceConversationId' | 'origins'
> & {
    readonly origins?: ProjectGuideline['origins']
    readonly sourceConversationId?: string | null
}
type Limits = typeof defaultProjectGuidelineLimits

export function createProjectGuidelineStore({ sql }: DatabaseHandle) {
    const list = sql.statement<GuidelineRow, [string]>(
        `select g.id, g.project_id as "projectId", g.topic, g.statement, g.channel_ids as "channelIds",
            g.source, g.source_ref as "sourceRef",
            g.source_conversation_id as "sourceConversationId",
            g.basis_message_id as "basisMessageId", g.basis, g.origins,
            g.created_by as "createdBy", g.updated_by as "updatedBy",
            c.name as "createdByName", u.name as "updatedByName",
            g.revision, g.created_at as "createdAt", g.updated_at as "updatedAt"
         from project_guidelines g left join "user" u on g.updated_by = u.id
            left join "user" c on g.created_by = c.id
         where g.project_id = ?1 order by g.created_at, g.id`
    )
    const upsert = sql.statement<
        void,
        [
            string,
            string,
            string,
            string,
            string | null,
            string,
            string | null,
            string | null,
            string | null,
            string | null,
            string | null,
            string | null,
            number,
            number,
            number,
            string | null,
        ]
    >(
        `insert into project_guidelines (id, project_id, topic, statement, channel_ids, source,
            source_ref, source_conversation_id, basis_message_id, basis, created_by, updated_by,
            revision, created_at, updated_at, origins)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
         on conflict (id) do update set topic = excluded.topic, statement = excluded.statement,
             channel_ids = excluded.channel_ids, source = excluded.source, source_ref = excluded.source_ref,
             source_conversation_id = excluded.source_conversation_id,
             basis_message_id = excluded.basis_message_id, basis = excluded.basis,
             origins = excluded.origins,
             updated_by = excluded.updated_by, revision = excluded.revision, updated_at = excluded.updated_at
         where project_guidelines.project_id = excluded.project_id`
    )
    const remove = sql.statement<void, [string, string]>(
        'delete from project_guidelines where project_id = ?1 and id = ?2'
    )
    const readLimits = sql.statement<Limits, []>(
        `select max_entries as "maxEntries", max_characters as "maxCharacters"
         from installation_guideline_limits where id = 'default'`
    )
    const writeLimits = sql.statement<void, [number, number]>(
        `insert into installation_guideline_limits (id, max_entries, max_characters)
         values ('default', ?1, ?2)
         on conflict (id) do update set max_entries = excluded.max_entries,
            max_characters = excluded.max_characters`
    )

    return {
        transaction<T>(operation: () => Promise<T>): Promise<T> {
            return sql.transaction(operation, 'immediate')
        },
        async list(projectId: string): Promise<ProjectGuideline[]> {
            return (await list.all(projectId)).map(row => ({
                ...row,
                channelIds:
                    row.channelIds === null ? null : (JSON.parse(row.channelIds) as string[]),
                origins:
                    row.origins === null
                        ? []
                        : (JSON.parse(row.origins) as ProjectGuideline['origins']),
                revision: Number(row.revision),
                updatedAt: Number(row.updatedAt),
                createdAt: Number(row.createdAt),
            }))
        },
        async save(entry: GuidelineWrite): Promise<void> {
            await upsert.run(
                entry.id,
                entry.projectId,
                entry.topic,
                entry.statement,
                entry.channelIds === null ? null : JSON.stringify(entry.channelIds),
                entry.source,
                entry.sourceRef,
                entry.sourceConversationId ?? null,
                entry.basisMessageId,
                entry.basis,
                entry.createdBy,
                entry.updatedBy,
                entry.revision,
                entry.createdAt,
                entry.updatedAt,
                entry.origins?.length ? JSON.stringify(entry.origins) : null
            )
        },
        async remove(projectId: string, id: string): Promise<void> {
            await remove.run(projectId, id)
        },
        async limits(): Promise<Limits> {
            return (await readLimits.get()) ?? defaultProjectGuidelineLimits
        },
        async setLimits(limits: Limits): Promise<Limits> {
            await writeLimits.run(limits.maxEntries, limits.maxCharacters)
            return limits
        },
    }
}

export type ProjectGuidelineStore = ReturnType<typeof createProjectGuidelineStore>
