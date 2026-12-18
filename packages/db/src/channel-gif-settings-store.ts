import type { DatabaseHandle } from './client'

/**
 * Whether one channel asked Postdot to download a provider GIF at publish time and
 * re-upload it through the platform's media pipeline. Off unless the key holder turns it
 * on: the provider's terms prohibit it under a standard integration, so the choice stays
 * with the person who accepted them.
 */
export interface ChannelGifSettingsStore {
    read(channelId: string): Promise<boolean>
    write(channelId: string, reupload: boolean): Promise<boolean>
    /** Every channel id with the opt-in on, for a publish run over several channels. */
    listReuploadChannelIds(): Promise<readonly string[]>
}

export interface CreateChannelGifSettingsStoreOptions {
    readonly now?: () => number
}

export function createChannelGifSettingsStore(
    database: DatabaseHandle,
    options: CreateChannelGifSettingsStoreOptions = {}
): ChannelGifSettingsStore {
    const now = options.now ?? Date.now
    const sql = database.sql
    const readStatement = sql.statement<{ readonly reupload: number }, [channelId: string]>(`
        select reupload
        from channel_gif_settings
        where channel_id = ?1
    `)
    const upsertStatement = sql.statement<
        void,
        [channelId: string, reupload: number, updatedAt: number]
    >(`
        insert into channel_gif_settings (channel_id, reupload, updated_at)
        values (?1, ?2, ?3)
        on conflict (channel_id) do update set
            reupload = excluded.reupload,
            updated_at = excluded.updated_at
    `)
    const listStatement = sql.statement<{ readonly channelId: string }, []>(`
        select channel_id as "channelId"
        from channel_gif_settings
        where reupload = 1
        order by channel_id
    `)

    return {
        async read(channelId: string) {
            const row = await readStatement.get(channelId)
            return row?.reupload === 1
        },
        async write(channelId: string, reupload: boolean) {
            await upsertStatement.run(channelId, reupload ? 1 : 0, now())
            return reupload
        },
        async listReuploadChannelIds() {
            const rows = await listStatement.all()
            return rows.map(row => row.channelId)
        },
    }
}
