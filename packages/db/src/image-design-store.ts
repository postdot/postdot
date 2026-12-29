import type { ImageDesign } from '@postdot/core'

import type { DatabaseHandle } from './client'

type DesignRow = Omit<ImageDesign, 'isTemplate' | 'hasPrevious'> & {
    readonly isTemplate: number
    readonly hasPrevious: number
}

export interface ImageDesignWrite extends Omit<ImageDesign, 'updatedByName' | 'hasPrevious'> {
    readonly documentJson: string
    /** The document before its last change. */
    readonly previousJson: string | null
    readonly preview: string | null
    /** The pictures of the document, all of this project. */
    readonly assetIds: readonly string[]
}

const columns = `d.id, d.project_id as "projectId", d.name, d.is_template as "isTemplate", d.revision,
    case when d.previous_json is null then 0 else 1 end as "hasPrevious",
    d.created_by as "createdBy", d.updated_by as "updatedBy", u.name as "updatedByName",
    d.created_at as "createdAt", d.updated_at as "updatedAt"`
const joined = 'image_designs d left join "user" u on d.updated_by = u.id'

export function createImageDesignStore({ sql }: DatabaseHandle) {
    const list = sql.statement<DesignRow, [string]>(
        `select ${columns} from ${joined} where d.project_id = ?1
         order by d.updated_at desc, d.id`
    )
    const get = sql.statement<
        DesignRow & {
            readonly documentJson: string
            readonly previousJson: string | null
            readonly preview: string | null
        },
        [string, string]
    >(
        `select ${columns}, d.document_json as "documentJson",
            d.previous_json as "previousJson", d.preview
         from ${joined} where d.project_id = ?1 and d.id = ?2`
    )
    const count = sql.statement<{ readonly total: number }, [string]>(
        'select count(*) as total from image_designs where project_id = ?1'
    )
    const upsert = sql.statement<
        void,
        [
            string,
            string,
            string,
            string,
            string | null,
            number,
            number,
            string | null,
            string | null,
            number,
            number,
            string | null,
        ]
    >(
        `insert into image_designs (id, project_id, name, document_json, preview, is_template,
            revision, created_by, updated_by, created_at, updated_at, previous_json)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         on conflict (id) do update set name = excluded.name,
             document_json = excluded.document_json, preview = excluded.preview,
             is_template = excluded.is_template, revision = excluded.revision,
             updated_by = excluded.updated_by, updated_at = excluded.updated_at,
             previous_json = excluded.previous_json
         where image_designs.project_id = excluded.project_id`
    )
    const forget = sql.statement<void, [string]>(
        'delete from image_design_media where design_id = ?1'
    )
    const remember = sql.statement<void, [string, string, string]>(
        'insert into image_design_media (design_id, project_id, asset_id) values (?1, ?2, ?3)'
    )
    const usable = sql.statement<{ readonly id: string }, [string, string]>(
        `select a.id from media_assets a
         join media_representations r on r.project_id = a.project_id and r.asset_id = a.id
         where a.project_id = ?1 and a.id = ?2 and a.state = 'ready' and a.archived_at is null
           and r.kind = 'original' and r.state = 'ready' and r.family = 'image'`
    )
    const setPreview = sql.statement<void, [string, string, string, number]>(
        'update image_designs set preview = ?3 where project_id = ?1 and id = ?2 and revision = ?4'
    )
    const remove = sql.statement<void, [string, string]>(
        'delete from image_designs where project_id = ?1 and id = ?2'
    )

    const read = (row: DesignRow): ImageDesign => ({
        id: row.id,
        projectId: row.projectId,
        name: row.name,
        isTemplate: Number(row.isTemplate) === 1,
        hasPrevious: Number(row.hasPrevious) === 1,
        revision: Number(row.revision),
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        updatedByName: row.updatedByName,
        createdAt: Number(row.createdAt),
        updatedAt: Number(row.updatedAt),
    })

    return {
        transaction<T>(operation: () => Promise<T>): Promise<T> {
            return sql.transaction(operation, 'immediate')
        },
        async list(projectId: string): Promise<ImageDesign[]> {
            return (await list.all(projectId)).map(read)
        },
        async count(projectId: string): Promise<number> {
            return Number((await count.get(projectId))?.total ?? 0)
        },
        async get(projectId: string, id: string) {
            const row = await get.get(projectId, id)
            return row === null
                ? null
                : {
                      design: read(row),
                      documentJson: row.documentJson,
                      previousJson: row.previousJson,
                      preview: row.preview,
                  }
        },
        /** Of these pictures, the ones this project still has. */
        async usableAssets(projectId: string, ids: readonly string[]): Promise<Set<string>> {
            const found = new Set<string>()
            for (const id of ids) if ((await usable.get(projectId, id)) !== null) found.add(id)
            return found
        },
        async save(entry: ImageDesignWrite): Promise<void> {
            await upsert.run(
                entry.id,
                entry.projectId,
                entry.name,
                entry.documentJson,
                entry.preview,
                entry.isTemplate ? 1 : 0,
                entry.revision,
                entry.createdBy,
                entry.updatedBy,
                entry.createdAt,
                entry.updatedAt,
                entry.previousJson
            )
            await forget.run(entry.id)
            for (const assetId of entry.assetIds)
                await remember.run(entry.id, entry.projectId, assetId)
        },
        async setPreview(
            projectId: string,
            id: string,
            preview: string,
            revision: number
        ): Promise<void> {
            await setPreview.run(projectId, id, preview, revision)
        },
        async remove(projectId: string, id: string): Promise<void> {
            await remove.run(projectId, id)
        },
    }
}

export type ImageDesignStore = ReturnType<typeof createImageDesignStore>
