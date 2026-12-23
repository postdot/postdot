import type { DatabaseHandle } from './client'

export interface AssistantConversationRow {
    readonly userId: string
    readonly id: string
    readonly title: string
    readonly connectionId: string
    readonly model: string
    readonly reasoningLevel: string | null
    readonly createdAt: number
    readonly updatedAt: number
    readonly lastMessageAt: number
    readonly pinned: number
    readonly named: number
    readonly pending: number
    /** The project of the newest message: a label for the history, never a permission. */
    readonly projectId: string | null
}

export function createAssistantConversationStore({ sql }: DatabaseHandle) {
    const columns = `user_id as "userId", id, title, connection_id as "connectionId", model,
        reasoning_level as "reasoningLevel", created_at as "createdAt",
        updated_at as "updatedAt", last_message_at as "lastMessageAt", pinned, named, pending,
        project_id as "projectId"`
    const read = sql.statement<AssistantConversationRow, [string, string]>(
        `select ${columns} from assistant_conversations where user_id = ?1 and id = ?2`
    )
    const list = sql.statement<AssistantConversationRow, [string, string]>(
        `select ${columns} from assistant_conversations where user_id = ?1
         and lower(title) like lower(?2) escape '!' order by pinned desc, updated_at desc, id`
    )
    const expired = sql.statement<AssistantConversationRow, [number]>(
        `select ${columns} from assistant_conversations where last_message_at < ?1`
    )
    const insert = sql.statement<void, [string, string, string, string, string | null, number]>(
        `insert into assistant_conversations (user_id, id, title, connection_id, model, reasoning_level, created_at, updated_at, last_message_at)
         values (?1, ?2, '', ?3, ?4, ?5, ?6, ?6, ?6) on conflict (user_id, id) do nothing`
    )
    const remove = sql.statement<void, [string, string]>(
        'delete from assistant_conversations where user_id = ?1 and id = ?2'
    )
    const patch = sql.statement<
        void,
        [
            string,
            string,
            string | null,
            number | null,
            string | null,
            string | null,
            number,
            string | null,
        ]
    >(
        `update assistant_conversations
         set title = coalesce(?3, title), named = case when ?3 is null then named else 1 end,
             pinned = coalesce(?4, pinned),
             connection_id = coalesce(?5, connection_id),
             model = coalesce(?6, model),
             reasoning_level = case when ?7 = 1 then ?8 else reasoning_level end
         where user_id = ?1 and id = ?2`
    )
    const provisional = sql.statement<void, [string, string, string]>(
        "update assistant_conversations set title = ?3 where user_id = ?1 and id = ?2 and title = ''"
    )
    /**
     * Replaces a provisional title without touching one a person chose, so a
     * run that stops for attention is recognizable in the history list.
     */
    const retitle = sql.statement<void, [string, string, string]>(
        'update assistant_conversations set title = ?3 where user_id = ?1 and id = ?2 and named = 0'
    )
    const name = sql.statement<void, [string, string, string]>(
        `update assistant_conversations set title = ?3, named = 1
         where user_id = ?1 and id = ?2 and named = 0`
    )
    const activity = sql.statement<void, [string, string, number]>(
        `update assistant_conversations set updated_at = ?3, last_message_at = ?3
         where user_id = ?1 and id = ?2 and last_message_at < ?3`
    )
    const place = sql.statement<void, [string, string, string]>(
        // Read back from the table: a project deleted a moment ago leaves the label empty.
        `update assistant_conversations set project_id = (select id from projects where id = ?3)
         where user_id = ?1 and id = ?2`
    )
    const approval = sql.statement<void, [string, string, number]>(
        'update assistant_conversations set pending = ?3 where user_id = ?1 and id = ?2'
    )
    return {
        read: (userId: string, id: string) => read.get(userId, id),
        list: (userId: string, title = '') =>
            list.all(userId, `%${title.replace(/[!%_]/g, '!$&')}%`),
        expired: (cutoff: number) => expired.all(cutoff),
        create: (
            userId: string,
            id: string,
            model: string,
            now: number,
            connectionId = '',
            reasoningLevel: string | null = null
        ) => insert.run(userId, id, connectionId, model, reasoningLevel, now),
        remove: (userId: string, id: string) => remove.run(userId, id),
        patch: (
            userId: string,
            id: string,
            values: {
                title?: string
                pinned?: boolean
                connectionId?: string
                model?: string
                reasoningLevel?: string | null
            }
        ) =>
            patch.run(
                userId,
                id,
                values.title ?? null,
                values.pinned === undefined ? null : Number(values.pinned),
                values.connectionId ?? null,
                values.model ?? null,
                values.reasoningLevel === undefined ? 0 : 1,
                values.reasoningLevel ?? null
            ),
        provisionalTitle: (userId: string, id: string, title: string) =>
            provisional.run(userId, id, title),
        retitle: (userId: string, id: string, title: string) => retitle.run(userId, id, title),
        name: (userId: string, id: string, title: string) => name.run(userId, id, title),
        activity: (userId: string, id: string, now: number) => activity.run(userId, id, now),
        place: (userId: string, id: string, projectId: string) => place.run(userId, id, projectId),
        approval: (userId: string, id: string, pending: boolean) =>
            approval.run(userId, id, Number(pending)),
    }
}

export type AssistantConversationStore = ReturnType<typeof createAssistantConversationStore>
