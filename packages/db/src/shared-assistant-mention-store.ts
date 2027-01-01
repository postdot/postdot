import { createAccessStore } from './access-store'
import type { DatabaseHandle } from './client'
import {
    createInstallationLabsSettingsStore,
    type InstallationLabsSettingsStore,
} from './installation-labs-settings-store'
import { sharedAudienceSql, sharedViewerProjectIds } from './shared-assistant-audience'
import {
    createSharedAssistantConversationStore,
    sharedActorHasCapability,
    type SharedAssistantActor,
} from './shared-assistant-conversation-store'
import { jsonEachTextFromSql } from './sql/dialect'

/** One delivered notice: a committed message that mentioned the viewer. */
export interface SharedMentionNotice {
    readonly conversationId: string
    readonly conversationTitle: string
    /** The stable anchor of the message in the conversation. */
    readonly messageId: string
    readonly position: number
    readonly createdAt: number
    readonly readAt: number | null
}

export interface SharedMentionRecord {
    readonly conversationId: string
    readonly position: number
    readonly messageId: string
    readonly senderUserId: string
    readonly recipientUserIds: readonly string[]
    readonly now: number
}

export interface SharedMentionInboxFilters {
    readonly limit?: number
    readonly unreadOnly?: boolean
}

type NoticeRow = {
    readonly conversationId: string
    readonly conversationTitle: string
    readonly messageId: string
    readonly position: number
    readonly createdAt: number
    readonly readAt: number | null
}

const feature = 'shared-assistant-conversations'
const defaultLimit = 50
const maximumLimit = 100
/** A message never notifies more people than this, so one send cannot flood an installation. */
export const sharedMentionLimit = 10

/**
 * People mentions and their in-app delivery (SPEC-021 step 4).
 *
 * A mention is recorded only for a person who could read the conversation when the message was
 * committed, and it is stored as the notice itself: one committed message creates at most one
 * row per person, never for its sender, and never for Assistant text. Reading the inbox,
 * counting it and marking it read all re-apply the live audience and the Labs switch, so a
 * revoked, detached or disabled conversation leaves nothing to see or count.
 *
 * Email, push, activity subscriptions and automated replies are deliberately absent.
 */
export function createSharedAssistantMentionStore(
    database: DatabaseHandle,
    options: {
        readonly now?: () => number
        readonly labs?: Pick<InstallationLabsSettingsStore, 'isEnabled'>
    } = {}
) {
    const { sql } = database
    const now = options.now ?? Date.now
    const labs = options.labs ?? createInstallationLabsSettingsStore(database)
    const access = createAccessStore(database)
    const conversations = createSharedAssistantConversationStore(database)

    const audience = (viewer: string, projects: string) =>
        sharedAudienceSql(sql.dialect, { viewer, projects })

    const insert = sql.statement<never, [string, number, string, string, number]>(
        `insert into assistant_shared_mentions
            (conversation_id, position, message_id, mentioned_user_id, created_at)
         values (?1, ?2, ?3, ?4, ?5)
         on conflict (conversation_id, position, mentioned_user_id) do nothing`
    )

    const selectNotices = (unreadOnly: boolean) =>
        sql.statement<NoticeRow, [string, string, number]>(
            `select m.conversation_id as "conversationId", c.title as "conversationTitle",
            m.message_id as "messageId", m.position, m.created_at as "createdAt",
            m.read_at as "readAt"
         from assistant_shared_mentions m
         join assistant_shared_conversations c on c.id = m.conversation_id
         where m.mentioned_user_id = ?1
           ${unreadOnly ? 'and m.read_at is null' : ''}
           and ${audience('?1', '?2')}
         order by m.created_at desc, m.conversation_id, m.position
         limit ?3`
        )
    const notices = { all: selectNotices(false), unread: selectNotices(true) }

    const unreadStatement = sql.statement<{ count: number }, [string, string]>(
        `select count(*) as count
         from assistant_shared_mentions m
         join assistant_shared_conversations c on c.id = m.conversation_id
         where m.mentioned_user_id = ?1 and m.read_at is null
           and ${audience('?1', '?2')}`
    )

    const markStatement = sql.statement<never, [number, string, string]>(
        `update assistant_shared_mentions set read_at = ?1
         where mentioned_user_id = ?2 and read_at is null and conversation_id in (
             select c.id from assistant_shared_conversations c where ${audience('?2', '?3')}
         )`
    )
    const markOneStatement = sql.statement<never, [number, string, string, string, number]>(
        `update assistant_shared_mentions set read_at = ?1
         where mentioned_user_id = ?2 and read_at is null and conversation_id = ?4
           and position = ?5
           and conversation_id in (
               select c.id from assistant_shared_conversations c where ${audience('?2', '?3')}
           )`
    )

    /** The viewer's live project access, intersected with the key's ceiling. */
    async function viewerProjects(actor: SharedAssistantActor) {
        const memberships = await access.listProjectMembershipsForUser(actor.userId)
        return sharedViewerProjectIds(
            memberships.map(membership => membership.projectId),
            actor.key
        )
    }

    /** A notice is delivered once, to a person who could read the conversation when it was sent. */
    async function deliver(actor: SharedAssistantActor, record: SharedMentionRecord) {
        const recipients = [
            ...new Set(record.recipientUserIds.filter(id => id !== record.senderUserId)),
        ].slice(0, sharedMentionLimit)
        const delivered: string[] = []
        for (const userId of recipients) {
            if ((await conversations.read({ userId }, record.conversationId)) === null) continue
            const inserted = await insert.run(
                record.conversationId,
                record.position,
                record.messageId,
                userId,
                record.now
            )
            if (inserted.changes > 0) delivered.push(userId)
        }
        return delivered
    }

    async function readable(actor: SharedAssistantActor) {
        return (
            (await labs.isEnabled(feature)) && sharedActorHasCapability(actor, 'conversation:read')
        )
    }

    return {
        /** Records the mentions of one committed message, delivers their inbox notices, and returns the people actually notified. */
        record: (record: SharedMentionRecord) => deliver({ userId: record.senderUserId }, record),

        /** The viewer's inbox, after live access and the Labs switch are re-applied. */
        async inbox(actor: SharedAssistantActor, filters: SharedMentionInboxFilters = {}) {
            if (!(await readable(actor))) return null
            const limit = Math.min(Math.max(filters.limit ?? defaultLimit, 1), maximumLimit)
            const rows = await (filters.unreadOnly ? notices.unread : notices.all).all(
                actor.userId,
                JSON.stringify(await viewerProjects(actor)),
                limit
            )
            return rows
        },

        /** The unread badge, counted after exclusion so a hidden conversation never counts. */
        async unread(actor: SharedAssistantActor) {
            if (!(await readable(actor))) return null
            const row = await unreadStatement.get(
                actor.userId,
                JSON.stringify(await viewerProjects(actor))
            )
            return Number(row?.count ?? 0)
        },

        /** Marks one message's notice, or the whole readable inbox, as read. */
        async markRead(
            actor: SharedAssistantActor,
            notice?: { readonly conversationId: string; readonly position: number }
        ) {
            if (!(await readable(actor))) return null
            const scoped = JSON.stringify(await viewerProjects(actor))
            const result =
                notice === undefined
                    ? await markStatement.run(now(), actor.userId, scoped)
                    : await markOneStatement.run(
                          now(),
                          actor.userId,
                          scoped,
                          notice.conversationId,
                          notice.position
                      )
            return result.changes
        },

        /**
         * People who may be mentioned in this conversation: the intersection of the live members
         * of every project in its scope history. A name that is not offered resolves to nothing.
         */
        async candidates(actor: SharedAssistantActor, conversationId: string) {
            const conversation = await conversations.read(actor, conversationId)
            if (conversation === null) return null
            if (conversation.scope.kind === 'private') return []
            const projectIds = [
                ...new Set(
                    conversation.scopeHistory.flatMap(entry =>
                        entry.scope.kind === 'private'
                            ? []
                            : entry.scope.kind === 'cross_project'
                              ? entry.scope.projectIds
                              : [entry.scope.projectId]
                    )
                ),
            ]
            if (projectIds.length === 0) return []
            const members = new Map<string, number>()
            for (const projectId of projectIds) {
                for (const member of await access.listProjectMemberships(projectId, {
                    joined: true,
                }))
                    members.set(member.userId, (members.get(member.userId) ?? 0) + 1)
            }
            const eligible = [...members].filter(([, count]) => count === projectIds.length)
            if (eligible.length === 0) return []
            const rows = await sql
                .statement<{ id: string; name: string }, [string]>(
                    `select u.id, u.name from "user" u
                     join instance_memberships m on m.user_id = u.id and m.state = 'enabled'
                     where coalesce(u.banned, 0) = 0 and u.id in (
                         select candidate.value from ${jsonEachTextFromSql(sql.dialect, '?1', 'candidate')}
                     )
                     order by u.name, u.id limit 50`
                )
                .all(JSON.stringify(eligible.map(([userId]) => userId)))
            return rows
        },
    }
}

export type SharedAssistantMentionStore = ReturnType<typeof createSharedAssistantMentionStore>
