import type { GifReference } from '@postdot/core'

import type { SqlDialect } from '../sql/port'

/**
 * The channel's opt-in to downloading a provider GIF at publish time and re-uploading it.
 *
 * It lives with the channel because the provider's terms bind the person who registered the
 * key, and they may accept the upload path on one channel and not another. Absent means off.
 */
export interface ChannelGifReuploadReader {
    readonly sql: {
        readonly dialect: SqlDialect
        statement<Row, Params extends readonly unknown[]>(
            text: string
        ): { get(...params: Params): Promise<Row | null> }
    }
}

export async function readChannelGifReupload(
    database: ChannelGifReuploadReader,
    channelId: string
): Promise<boolean> {
    const statement = database.sql.statement<{ readonly reupload: number }, [string]>(`
        select reupload
        from channel_gif_settings
        where channel_id = ?1
    `)
    const row = await statement.get(channelId)
    return row?.reupload === 1
}

export interface PinnedGif {
    readonly reference: GifReference
    readonly delivery: 'link' | 'reupload' | 'omitted'
    readonly omittedReason: string | null
}
