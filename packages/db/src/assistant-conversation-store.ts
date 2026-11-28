import type { DatabaseHandle } from './client'

export interface AssistantConversationRow {
    readonly userId: string
    readonly id: string
    readonly title: string
    readonly model: string
    readonly createdAt: number
    readonly updatedAt: number
    readonly lastMessageAt: number
    readonly pinned: number
    readonly named: number
    readonly pending: number
}

export function createAssistantConversationStore({ sql }: DatabaseHandle) {
    const columns = `user_id as "userId", id, title, model, created_at as "createdAt",
        updated_at as "updatedAt", last_message_at as "lastMessageAt", pinned, named, pending`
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
    const insert = sql.statement<void, [string, string, string, number]>(
        `insert into assistant_conversations (user_id, id, title, model, created_at, updated_at, last_message_at)
         values (?1, ?2, '', ?3, ?4, ?4, ?4) on conflict (user_id, id) do nothing`
    )
    const remove = sql.statement<void, [string, string]>(
        'delete from assistant_conversations where user_id = ?1 and id = ?2'
    )
    const preferences = sql.statement<{ model: string }, [string]>(
        'select model from assistant_model_preferences where user_id = ?1'
    )
    const choose = sql.statement<void, [string, string]>(
        `insert into assistant_model_preferences (user_id, model) values (?1, ?2)
         on conflict (user_id) do update set model = excluded.model`
    )
    const patch = sql.statement<
        void,
        [string, string, string | null, number | null, string | null]
    >(
        `update assistant_conversations
         set title = coalesce(?3, title), named = case when ?3 is null then named else 1 end,
             pinned = coalesce(?4, pinned), model = coalesce(?5, model)
         where user_id = ?1 and id = ?2`
    )
    const provisional = sql.statement<void, [string, string, string]>(
        "update assistant_conversations set title = ?3 where user_id = ?1 and id = ?2 and title = ''"
    )
    const name = sql.statement<void, [string, string, string]>(
        `update assistant_conversations set title = ?3, named = 1
         where user_id = ?1 and id = ?2 and named = 0`
    )
    const activity = sql.statement<void, [string, string, number]>(
        `update assistant_conversations set updated_at = ?3, last_message_at = ?3
         where user_id = ?1 and id = ?2 and last_message_at < ?3`
    )
    const approval = sql.statement<void, [string, string, number]>(
        'update assistant_conversations set pending = ?3 where user_id = ?1 and id = ?2'
    )
    return {
        read: (userId: string, id: string) => read.get(userId, id),
        list: (userId: string, title = '') =>
            list.all(userId, `%${title.replace(/[!%_]/g, '!$&')}%`),
        expired: (cutoff: number) => expired.all(cutoff),
        create: (userId: string, id: string, model: string, now: number) =>
            insert.run(userId, id, model, now),
        remove: (userId: string, id: string) => remove.run(userId, id),
        async lastChoice(userId: string) {
            return (await preferences.get(userId))?.model
        },
        choose: (userId: string, model: string) => choose.run(userId, model),
        patch: (
            userId: string,
            id: string,
            values: { title?: string; pinned?: boolean; model?: string }
        ) =>
            patch.run(
                userId,
                id,
                values.title ?? null,
                values.pinned === undefined ? null : Number(values.pinned),
                values.model ?? null
            ),
        provisionalTitle: (userId: string, id: string, title: string) =>
            provisional.run(userId, id, title),
        name: (userId: string, id: string, title: string) => name.run(userId, id, title),
        activity: (userId: string, id: string, now: number) => activity.run(userId, id, now),
        approval: (userId: string, id: string, pending: boolean) =>
            approval.run(userId, id, Number(pending)),
    }
}

export type AssistantConversationStore = ReturnType<typeof createAssistantConversationStore>
