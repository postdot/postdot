import {
    defaultProjectGuidelineLimits,
    sameGuidelineEvidence,
    type ProjectGuideline,
} from '@postdot/core'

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
        /** A language note identifies the bot and the message it answered, even for older rules. */
        async closeLearned(entry: ProjectGuideline) {
            if (
                !entry.basis ||
                !entry.sourceRef ||
                !/^[a-f0-9-]+$/i.test(entry.sourceRef) ||
                entry.source !== 'assistant'
            )
                return
            const source = await sql
                .statement<{ dotId: string; messageId: number }, [string, string]>(
                    `select l.dot_id as "dotId", m.message_id as "messageId"
                from dot_lines l join dots d on d.id = l.dot_id
                join dot_messages m on m.dot_id = l.dot_id and m.message_id < l.id
                where d.user_id = ?1 and l.body = 'keep_language' and l.block like ?2
                and m.author = 'person' order by m.message_id desc limit 1`
                )
                .get(entry.updatedBy ?? '', `%"noteId":"${entry.sourceRef}"%`)
            if (!source) return
            const learned = await sql
                .statement<{ id: string; quote: string }, [string, number, string]>(
                    `select id, quote from dot_entries
                 where dot_id = ?1 and message_id = ?2 and (project_id = ?3 or project_id is null)
                 and quote is not null and source = 'message' and closed_at is null and private = 0
                 and kind in ('preference','decision')`
                )
                .all(source.dotId, source.messageId, entry.projectId)
            const at = Date.now()
            let changed = false
            for (const candidate of learned) {
                if (!sameGuidelineEvidence(entry.basis, candidate.quote)) continue
                await sql
                    .statement<void, [string, string, number]>(
                        `update dot_entries set closed_at = ?3, closed_as = 'corrected'
                     where dot_id = ?1 and id = ?2 and closed_at is null`
                    )
                    .run(source.dotId, candidate.id, at)
                changed = true
            }
            if (changed)
                await sql
                    .statement<void, [string, number]>(
                        'update dots set memory_changed_at = ?2 where id = ?1'
                    )
                    .run(source.dotId, at)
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
