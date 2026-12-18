import type { ProjectChannelSet } from '@postdot/core'

import type { DatabaseHandle } from './client'

type ChannelSetRow = Omit<ProjectChannelSet, 'channelIds'> & { channelIds: string }
type ChannelSetWrite = Omit<ProjectChannelSet, 'createdByName' | 'updatedByName'>

export function createProjectChannelSetStore({ sql }: DatabaseHandle) {
    const list = sql.statement<ChannelSetRow, [string]>(
        `select s.id, s.project_id as "projectId", s.name, s.channel_ids as "channelIds",
            s.created_by as "createdBy", s.updated_by as "updatedBy",
            c.name as "createdByName", u.name as "updatedByName",
            s.revision, s.created_at as "createdAt", s.updated_at as "updatedAt"
         from project_channel_sets s left join "user" u on s.updated_by = u.id
            left join "user" c on s.created_by = c.id
         where s.project_id = ?1 order by s.created_at, s.id`
    )
    const upsert = sql.statement<
        void,
        [string, string, string, string, string | null, string | null, number, number, number]
    >(
        `insert into project_channel_sets (id, project_id, name, channel_ids, created_by,
            updated_by, revision, created_at, updated_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         on conflict (id) do update set name = excluded.name,
             channel_ids = excluded.channel_ids, updated_by = excluded.updated_by,
             revision = excluded.revision, updated_at = excluded.updated_at
         where project_channel_sets.project_id = excluded.project_id`
    )
    const remove = sql.statement<void, [string, string]>(
        'delete from project_channel_sets where project_id = ?1 and id = ?2'
    )
    // Every channel still attached to the project, whatever its own state: a set may keep the
    // id of a channel that was archived after the set was written.
    const attachedChannels = sql.statement<
        { readonly id: string; readonly state: string },
        [string]
    >(
        `select channels.id as id, channels.state as state
         from project_channel_attachments as attachment
         join channels on channels.id = attachment.channel_id
         where attachment.project_id = ?1 and attachment.state = 'active'`
    )

    return {
        transaction<T>(operation: () => Promise<T>): Promise<T> {
            return sql.transaction(operation, 'immediate')
        },
        async list(projectId: string): Promise<ProjectChannelSet[]> {
            return (await list.all(projectId)).map(row => ({
                ...row,
                channelIds: JSON.parse(row.channelIds) as string[],
                revision: Number(row.revision),
                createdAt: Number(row.createdAt),
                updatedAt: Number(row.updatedAt),
            }))
        },
        async save(entry: ChannelSetWrite): Promise<void> {
            await upsert.run(
                entry.id,
                entry.projectId,
                entry.name,
                JSON.stringify(entry.channelIds),
                entry.createdBy,
                entry.updatedBy,
                entry.revision,
                entry.createdAt,
                entry.updatedAt
            )
        },
        async remove(projectId: string, id: string): Promise<void> {
            await remove.run(projectId, id)
        },
        async attachedChannels(
            projectId: string
        ): Promise<readonly { readonly id: string; readonly state: string }[]> {
            return attachedChannels.all(projectId)
        },
    }
}

export type ProjectChannelSetStore = ReturnType<typeof createProjectChannelSetStore>
