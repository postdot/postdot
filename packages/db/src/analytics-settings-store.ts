import {
    defaultAnalyticsCollectionStepsHours,
    normalizeAnalyticsCollectionStepsHours,
} from '@postdot/core'

import type { DatabaseHandle } from './client'

/**
 * Scheduled engagement collection is runtime configuration: Studio, the API, MCP and the CLI
 * read and change the same two facts. One installation row holds the ladder and the switch;
 * a channel row exists only when somebody turned collection off for that channel, so the
 * common case costs no rows and a channel connected later is collected without any setup.
 *
 * Environment supplies initial values only. A saved row always wins, the way the Labs
 * switches and the assistant settings behave.
 */

export interface AnalyticsCollectionSetting {
    readonly enabled: boolean
    /** Hours after publish at which a post is read again. */
    readonly stepsHours: readonly number[]
    readonly updatedAt: number | null
}

export interface ChannelAnalyticsCollectionSetting {
    readonly channelId: string
    readonly enabled: boolean
    readonly updatedAt: number
}

export interface AnalyticsSettingsStoreOptions {
    readonly now?: () => number
    /** Seeds the switch before anybody saves one; a saved value wins. */
    readonly initialEnabled?: boolean
    /** Seeds the ladder before anybody saves one; a saved value wins. */
    readonly initialStepsHours?: readonly number[]
}

interface InstallationRow {
    readonly collectionEnabled: number
    readonly cadenceSteps: string | null
    readonly updatedAt: number
}

interface ChannelRow {
    readonly channelId: string
    readonly collectionEnabled: number
    readonly updatedAt: number
}

function parseSteps(text: string | null): readonly number[] {
    if (text === null) return defaultAnalyticsCollectionStepsHours
    try {
        const parsed: unknown = JSON.parse(text)
        if (!Array.isArray(parsed)) return defaultAnalyticsCollectionStepsHours
        return normalizeAnalyticsCollectionStepsHours(
            parsed.filter((value): value is number => typeof value === 'number')
        )
    } catch {
        return defaultAnalyticsCollectionStepsHours
    }
}

export function createAnalyticsSettingsStore(
    database: DatabaseHandle,
    options: AnalyticsSettingsStoreOptions = {}
) {
    const sql = database.sql
    const now = options.now ?? Date.now

    const readInstallationStatement = sql.statement<InstallationRow, []>(String.raw`
        select collection_enabled as collectionEnabled,
               cadence_steps as cadenceSteps,
               updated_at as updatedAt
        from installation_analytics_settings
        where id = 'default'
    `)
    const writeInstallationStatement = sql.statement<
        void,
        [enabled: number, steps: string, at: number]
    >(String.raw`
        insert into installation_analytics_settings (id, collection_enabled, cadence_steps, updated_at)
        values ('default', ?1, ?2, ?3)
        on conflict(id) do update set
            collection_enabled = excluded.collection_enabled,
            cadence_steps = excluded.cadence_steps,
            updated_at = excluded.updated_at
    `)
    const listChannelsStatement = sql.statement<ChannelRow, []>(String.raw`
        select channel_id as channelId,
               collection_enabled as collectionEnabled,
               updated_at as updatedAt
        from channel_analytics_settings
        order by channel_id
    `)
    const loadChannelStatement = sql.statement<ChannelRow, [channelId: string]>(String.raw`
        select channel_id as channelId,
               collection_enabled as collectionEnabled,
               updated_at as updatedAt
        from channel_analytics_settings
        where channel_id = ?1
    `)
    const writeChannelStatement = sql.statement<
        void,
        [channelId: string, enabled: number, at: number]
    >(String.raw`
        insert into channel_analytics_settings (channel_id, collection_enabled, updated_at)
        values (?1, ?2, ?3)
        on conflict(channel_id) do update set
            collection_enabled = excluded.collection_enabled,
            updated_at = excluded.updated_at
    `)
    const deleteChannelStatement = sql.statement<void, [channelId: string]>(String.raw`
        delete from channel_analytics_settings
        where channel_id = ?1
    `)

    const read = async (): Promise<AnalyticsCollectionSetting> => {
        const row = await readInstallationStatement.get()
        if (row === null) {
            return {
                enabled: options.initialEnabled ?? true,
                stepsHours: normalizeAnalyticsCollectionStepsHours(
                    options.initialStepsHours ?? defaultAnalyticsCollectionStepsHours
                ),
                updatedAt: null,
            }
        }
        return {
            enabled: row.collectionEnabled === 1,
            stepsHours: parseSteps(row.cadenceSteps),
            updatedAt: row.updatedAt,
        }
    }

    const write = async (input: {
        readonly enabled?: boolean
        readonly stepsHours?: readonly number[]
    }): Promise<AnalyticsCollectionSetting> => {
        const current = await read()
        const next: AnalyticsCollectionSetting = {
            enabled: input.enabled ?? current.enabled,
            stepsHours:
                input.stepsHours === undefined
                    ? current.stepsHours
                    : normalizeAnalyticsCollectionStepsHours(input.stepsHours),
            updatedAt: now(),
        }
        await writeInstallationStatement.run(
            next.enabled ? 1 : 0,
            JSON.stringify(next.stepsHours),
            next.updatedAt ?? now()
        )
        return next
    }

    return {
        read,
        write,

        /** Every channel that turned scheduled collection off, or back on. */
        async listChannels(): Promise<readonly ChannelAnalyticsCollectionSetting[]> {
            const rows = await listChannelsStatement.all()
            return rows.map(row => ({
                channelId: row.channelId,
                enabled: row.collectionEnabled === 1,
                updatedAt: row.updatedAt,
            }))
        },

        /** A channel without a row follows the installation switch. */
        async isChannelEnabled(channelId: string): Promise<boolean> {
            const row = await loadChannelStatement.get(channelId)
            return row === null ? true : row.collectionEnabled === 1
        },

        /**
         * Turns collection on or off for one channel. Turning it on removes the row instead of
         * saving `enabled`, so the table only ever holds exceptions and a later change to the
         * installation default is not silently overridden by a stale per-channel copy.
         */
        async writeChannel(input: {
            readonly channelId: string
            readonly enabled: boolean
        }): Promise<ChannelAnalyticsCollectionSetting> {
            const at = now()
            if (input.enabled) {
                await deleteChannelStatement.run(input.channelId)
                return { channelId: input.channelId, enabled: true, updatedAt: at }
            }
            await writeChannelStatement.run(input.channelId, 0, at)
            return { channelId: input.channelId, enabled: false, updatedAt: at }
        },
    }
}

export type AnalyticsSettingsStore = ReturnType<typeof createAnalyticsSettingsStore>
