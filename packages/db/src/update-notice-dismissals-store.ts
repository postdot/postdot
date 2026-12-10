import type { DatabaseHandle } from './client'

/** A release version Studio may hide for one person, such as `0.5.1`. */
export const updateNoticeVersionPattern = /^\d+\.\d+\.\d+$/

export interface UpdateNoticeDismissalsStore {
    /** Versions this person dismissed, newest first. */
    list(userId: string): Promise<readonly string[]>
    /** Records one dismissal and returns the person's dismissed versions. */
    dismiss(userId: string, version: string): Promise<readonly string[]>
}

interface VersionRow {
    readonly version: string
}

/**
 * A newer release carries a new version, so a dismissal never hides an upgrade the person has
 * not seen. Repeating a dismissal keeps the original time.
 */
export function createUpdateNoticeDismissalsStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number } = {}
): UpdateNoticeDismissalsStore {
    const now = options.now ?? Date.now
    const sql = database.sql
    const listStatement = sql.statement<VersionRow, [userId: string]>(`
        select version
        from update_notice_dismissals
        where user_id = ?1
        order by dismissed_at desc, version desc
    `)
    const dismissStatement = sql.statement<void, [userId: string, version: string, at: number]>(`
        insert into update_notice_dismissals (user_id, version, dismissed_at)
        values (?1, ?2, ?3)
        on conflict (user_id, version) do nothing
    `)

    async function list(userId: string): Promise<readonly string[]> {
        const rows = await listStatement.all(userId)
        return rows.map(row => row.version)
    }

    return {
        list,
        async dismiss(userId: string, version: string): Promise<readonly string[]> {
            if (!updateNoticeVersionPattern.test(version)) {
                throw new RangeError(`Unsupported release version: ${version}`)
            }
            await dismissStatement.run(userId, version, now())
            return await list(userId)
        },
    }
}
