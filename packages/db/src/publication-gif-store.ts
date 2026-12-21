import type { GifDeliveryKind, GifOmissionReason, GifProvider, GifReference } from '@postdot/core'

import type { DatabaseHandle } from './client'

/**
 * The GIF one publication carries, and how that publication's channel receives it.
 *
 * A publication is already one channel's copy of a post, so this row is per channel by
 * construction. It stores provider references and the decision taken when the publication was
 * scheduled; the media itself is never kept here.
 */
export interface PublicationGifRecord {
    readonly publicationId: string
    readonly gif: GifReference
    readonly delivery: GifDeliveryKind
    readonly omittedReason: GifOmissionReason | null
}

export interface WritePublicationGifInput {
    readonly publicationId: string
    readonly gif: GifReference
    readonly delivery: GifDeliveryKind
    readonly omittedReason?: GifOmissionReason | null
}

export interface PublicationGifStore {
    /** One publication's GIF, or null when the post carries none. */
    get(publicationId: string): Promise<PublicationGifRecord | null>
    /** Several at once, for a page of publications. */
    list(publicationIds: readonly string[]): Promise<readonly PublicationGifRecord[]>
    write(input: WritePublicationGifInput): Promise<PublicationGifRecord>
    /** Records a different decision for a publication already carrying a GIF. */
    setDelivery(
        publicationId: string,
        delivery: GifDeliveryKind,
        omittedReason?: GifOmissionReason | null
    ): Promise<void>
    remove(publicationId: string): Promise<void>
}

interface PublicationGifRow {
    readonly publicationId: string
    readonly provider: string
    readonly gifId: string
    readonly url: string
    readonly title: string
    readonly previewUrl: string
    readonly width: number | null
    readonly height: number | null
    readonly delivery: string
    readonly omittedReason: string | null
}

export interface CreatePublicationGifStoreOptions {
    readonly now?: () => number
}

export function createPublicationGifStore(
    database: DatabaseHandle,
    options: CreatePublicationGifStoreOptions = {}
): PublicationGifStore {
    const now = options.now ?? Date.now
    const sql = database.sql
    const columns = `
        publication_id as "publicationId",
        provider,
        gif_id as "gifId",
        url,
        title,
        preview_url as "previewUrl",
        width,
        height,
        delivery,
        omitted_reason as "omittedReason"
    `
    const readStatement = sql.statement<PublicationGifRow, [publicationId: string]>(`
        select ${columns}
        from publication_gifs
        where publication_id = ?1
    `)
    const writeStatement = sql.statement<
        void,
        [
            publicationId: string,
            provider: string,
            gifId: string,
            url: string,
            title: string,
            previewUrl: string,
            width: number | null,
            height: number | null,
            delivery: string,
            omittedReason: string | null,
            createdAt: number,
        ]
    >(`
        insert into publication_gifs (
            publication_id,
            provider,
            gif_id,
            url,
            title,
            preview_url,
            width,
            height,
            delivery,
            omitted_reason,
            created_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
        on conflict (publication_id) do update set
            provider = excluded.provider,
            gif_id = excluded.gif_id,
            url = excluded.url,
            title = excluded.title,
            preview_url = excluded.preview_url,
            width = excluded.width,
            height = excluded.height,
            delivery = excluded.delivery,
            omitted_reason = excluded.omitted_reason,
            created_at = excluded.created_at
    `)
    const updateDeliveryStatement = sql.statement<
        void,
        [delivery: string, omittedReason: string | null, publicationId: string]
    >(`
        update publication_gifs
        set delivery = ?1, omitted_reason = ?2
        where publication_id = ?3
    `)
    const deleteStatement = sql.statement<void, [publicationId: string]>(
        `delete from publication_gifs where publication_id = ?1`
    )

    function record(row: PublicationGifRow): PublicationGifRecord {
        return {
            publicationId: row.publicationId,
            gif: {
                provider: row.provider as GifProvider,
                id: row.gifId,
                url: row.url,
                title: row.title,
                previewUrl: row.previewUrl,
                ...(row.width === null ? {} : { width: row.width }),
                ...(row.height === null ? {} : { height: row.height }),
            },
            delivery: row.delivery as GifDeliveryKind,
            omittedReason:
                row.omittedReason === null ? null : (row.omittedReason as GifOmissionReason),
        }
    }

    return {
        async get(publicationId) {
            const row = await readStatement.get(publicationId)
            return row === null ? null : record(row)
        },
        async list(publicationIds) {
            if (publicationIds.length === 0) return []
            const placeholders = publicationIds.map((_, index) => `?${index + 1}`).join(', ')
            const statement = sql.statement<PublicationGifRow, string[]>(`
                select ${columns}
                from publication_gifs
                where publication_id in (${placeholders})
            `)
            const rows = await statement.all(...publicationIds)
            return rows.map(record)
        },
        async write(input) {
            await writeStatement.run(
                input.publicationId,
                input.gif.provider,
                input.gif.id,
                input.gif.url,
                input.gif.title,
                input.gif.previewUrl,
                input.gif.width ?? null,
                input.gif.height ?? null,
                input.delivery,
                input.omittedReason ?? null,
                now()
            )
            return {
                publicationId: input.publicationId,
                gif: input.gif,
                delivery: input.delivery,
                omittedReason: input.omittedReason ?? null,
            }
        },
        async setDelivery(publicationId, delivery, omittedReason) {
            await updateDeliveryStatement.run(delivery, omittedReason ?? null, publicationId)
        },
        async remove(publicationId) {
            await deleteStatement.run(publicationId)
        },
    }
}
