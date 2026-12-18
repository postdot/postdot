import type { ProjectSignature } from '@postdot/core'

import type { DatabaseHandle } from './client'

type SignatureRow = Omit<ProjectSignature, 'isDefault'> & { isDefault: number }
type SignatureWrite = Omit<ProjectSignature, 'createdByName' | 'updatedByName'>

export function createProjectSignatureStore({ sql }: DatabaseHandle) {
    const list = sql.statement<SignatureRow, [string]>(
        `select s.id, s.project_id as "projectId", s.text, s.is_default as "isDefault",
            s.created_by as "createdBy", s.updated_by as "updatedBy",
            c.name as "createdByName", u.name as "updatedByName",
            s.revision, s.created_at as "createdAt", s.updated_at as "updatedAt"
         from project_signatures s left join "user" u on s.updated_by = u.id
            left join "user" c on s.created_by = c.id
         where s.project_id = ?1 order by s.created_at, s.id`
    )
    const upsert = sql.statement<
        void,
        [string, string, string, number, string | null, string | null, number, number, number]
    >(
        `insert into project_signatures (id, project_id, text, is_default, created_by,
            updated_by, revision, created_at, updated_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         on conflict (id) do update set text = excluded.text, is_default = excluded.is_default,
             updated_by = excluded.updated_by, revision = excluded.revision,
             updated_at = excluded.updated_at
         where project_signatures.project_id = excluded.project_id`
    )
    const remove = sql.statement<void, [string, string]>(
        'delete from project_signatures where project_id = ?1 and id = ?2'
    )
    // Setting a new default clears the previous one inside the same transaction; the partial
    // unique index project_signatures_one_default is the backstop on both engines.
    const clearDefault = sql.statement<void, [string, string]>(
        'update project_signatures set is_default = 0 where project_id = ?1 and id != ?2'
    )

    return {
        transaction<T>(operation: () => Promise<T>): Promise<T> {
            return sql.transaction(operation, 'immediate')
        },
        async list(projectId: string): Promise<ProjectSignature[]> {
            return (await list.all(projectId)).map(row => ({
                ...row,
                isDefault: row.isDefault === 1,
                revision: Number(row.revision),
                createdAt: Number(row.createdAt),
                updatedAt: Number(row.updatedAt),
            }))
        },
        async save(entry: SignatureWrite): Promise<void> {
            await upsert.run(
                entry.id,
                entry.projectId,
                entry.text,
                entry.isDefault ? 1 : 0,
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
        async clearDefault(projectId: string, exceptId: string): Promise<void> {
            await clearDefault.run(projectId, exceptId)
        },
    }
}

export type ProjectSignatureStore = ReturnType<typeof createProjectSignatureStore>
