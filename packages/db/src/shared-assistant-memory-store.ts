import {
    assistantMemoryBasis,
    checkProjectGuidelineStatement,
    supersededSharedRules,
    withinSharedGuidelineBudget,
    type ProjectGuideline,
    type SharedProjectRule,
} from '@postdot/core'

import { createAccessStore } from './access-store'
import { createAssistantMemoryStore } from './assistant-memory-store'
import type { DatabaseHandle } from './client'
import { createProjectGuidelineStore } from './project-guideline-store'
import { createResourceLifecycleStore } from './resource-lifecycle-store'

/** The topics a shared project rule may carry. Personal workflow and scheduling stay personal. */
export const sharedProjectRuleTopics = [
    'language',
    'tone',
    'length',
    'format',
    'audience',
    'channels',
    'emoji',
    'vocabulary',
    'other',
] as const
export type SharedProjectRuleTopic = (typeof sharedProjectRuleTopics)[number]

/** Why recording a project rule wrote nothing. Reported to the model, never thrown at the turn. */
export type SharedRuleRefusal =
    | 'not_the_author'
    | 'outside_scope'
    | 'not_an_editor'
    | 'invalid_statement'
    | 'invalid_topic'
    | 'invalid_channels'
    | 'guidelines_full'

export type SharedRuleRecord =
    | {
          readonly kind: 'stored'
          readonly entry: ProjectGuideline
          /** The entry this write superseded, if the rule repeated an existing one. */
          readonly replaced: string | null
          /** The message already produced this entry; the stored row is returned unchanged. */
          readonly duplicate?: boolean
      }
    | { readonly kind: 'refused'; readonly reason: SharedRuleRefusal }

/**
 * The project's shared rules as a shared conversation maintains them (SPEC-021, ADR-106 §11a).
 *
 * The model records a rule with the `remember_project_rule` tool when a participant states a
 * lasting instruction for the project's content, in any language. Code grounds the call in the
 * author's own committed message (looked up by stored id, never from model-supplied text),
 * checks statement length and credentials, enforces the project-editor rule and the guideline
 * budget, and stamps provenance: author, conversation, source message and time. The same
 * editor rule gates editing and deleting in Studio, so whoever can write a rule through the
 * Assistant can also undo, edit or delete it there.
 */
export function createSharedProjectMemoryStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number } = {}
) {
    const { sql } = database
    const guidelines = createProjectGuidelineStore(database)
    const access = createAccessStore(database)
    const memory = createAssistantMemoryStore(database)
    const lifecycle = createResourceLifecycleStore(database)
    const now = options.now ?? Date.now

    const authorMessage = sql.statement<
        { content: string; authorId: string | null; scopeProjectId: string | null },
        [string, string]
    >(
        `select m.content, t.author_id as "authorId", s.project_id as "scopeProjectId"
         from assistant_shared_messages m
         join assistant_shared_turns t
             on t.conversation_id = m.conversation_id and t.position = m.position
         left join assistant_shared_scopes s
             on s.conversation_id = m.conversation_id
            and s.position = (select max(position) from assistant_shared_scopes
                              where conversation_id = m.conversation_id)
         where m.conversation_id = ?1 and m.id = ?2 and m.role = 'user'`
    )

    /** The entry a message already produced, whatever an editor has since made of it. */
    const extractedFor = sql.statement<{ id: string }, [string, string]>(
        `select id from project_guidelines
         where source_conversation_id = ?1 and basis_message_id = ?2`
    )

    const authorNameStatement = sql.statement<{ name: string }, [string]>(
        'select name from "user" where id = ?'
    )

    /** The live role the author holds in the project, or null. */
    async function authorRole(projectId: string, userId: string) {
        const memberships = await access.listProjectMembershipsForUser(userId)
        return memberships.find(membership => membership.projectId === projectId)?.role ?? null
    }

    /**
     * The project-editor rule for shared rules, shared with the guidelines service in the API:
     * a project editor or owner, or a workspace manager, may write, edit, undo and delete
     * project rules. Viewers only read them.
     */
    async function canEditProject(userId: string, projectId: string): Promise<boolean> {
        // The same lifecycle gate as the guidelines service: an inactive project takes no
        // new rules on either path.
        if ((await lifecycle.projectState(projectId)) !== 'active') return false
        if (await access.canAccessProject(projectId, userId, 'editor')) return true
        const workspaceId = await access.getProjectWorkspaceId(projectId)
        return workspaceId !== null && (await access.canManageWorkspace(workspaceId, userId))
    }

    /** The stored author name of an entry, for its provenance. */
    async function authorName(userId: string | null) {
        if (userId === null) return null
        const row = await authorNameStatement.get(userId)
        return row?.name ?? null
    }

    return {
        /** One project's shared rules, unfiltered; the caller applies the audience filter. */
        list(projectId: string): Promise<ProjectGuideline[]> {
            return guidelines.list(projectId)
        },

        /** Deletes one entry. Studio Undo routes here through the guidelines service. */
        remove(projectId: string, id: string): Promise<void> {
            return guidelines.remove(projectId, id)
        },

        limits: guidelines.limits,

        authorRole,

        canEditProject,

        /**
         * Records one rule the model grounded in its author's committed message. It writes at
         * most one entry per message and replaces the entry a repeated rule supersedes.
         */
        async recordRule(input: {
            readonly conversationId: string
            readonly messageId: string
            readonly authorId: string
            readonly projectId: string
            readonly topic: string
            readonly statement: string
            readonly channelIds?: readonly string[] | null
        }): Promise<SharedRuleRecord> {
            if (!(sharedProjectRuleTopics as readonly string[]).includes(input.topic))
                return { kind: 'refused', reason: 'invalid_topic' }
            const checked = checkProjectGuidelineStatement(input.statement)
            if (!checked.ok) return { kind: 'refused', reason: 'invalid_statement' }
            const candidate: SharedProjectRule = {
                topic: input.topic as SharedProjectRuleTopic,
                statement: checked.statement,
            }

            const message = await authorMessage.get(input.conversationId, input.messageId)
            if (message === null || message.authorId !== input.authorId)
                return { kind: 'refused', reason: 'not_the_author' }
            if (message.scopeProjectId !== null && message.scopeProjectId !== input.projectId)
                return { kind: 'refused', reason: 'outside_scope' }
            if (!(await canEditProject(input.authorId, input.projectId)))
                return { kind: 'refused', reason: 'not_an_editor' }

            let channelIds: string[] | null = null
            if (input.channelIds !== undefined && input.channelIds !== null) {
                const unique = [...new Set(input.channelIds)].sort()
                if (unique.length > 10) return { kind: 'refused', reason: 'invalid_channels' }
                if (unique.length > 0) {
                    const available = new Set(
                        (await memory.projectChannels(input.projectId)).map(channel => channel.id)
                    )
                    if (unique.some(id => !available.has(id)))
                        return { kind: 'refused', reason: 'invalid_channels' }
                    channelIds = unique
                }
            }

            const authorId = input.authorId
            const written = await guidelines.transaction(async () => {
                // One message produces one entry, ever. A repeated tool call in the same turn
                // re-reads the same message, and an editor may have edited or superseded the
                // entry it produced, so the supersede check alone no longer recognizes it.
                const existingEntry = await extractedFor.get(input.conversationId, input.messageId)
                if (existingEntry !== null)
                    return {
                        kind: 'stored',
                        id: existingEntry.id,
                        replaced: null,
                        duplicate: true,
                    } as const

                const existing = await guidelines.list(input.projectId)
                const limits = await guidelines.limits()
                const superseded = supersededSharedRules(existing, candidate, channelIds).at(-1)
                const kept = existing.filter(entry => entry.id !== superseded?.id)
                const total =
                    [...candidate.statement].length +
                    kept.reduce((sum, entry) => sum + [...entry.statement].length, 0)
                if (kept.length + 1 > limits.maxEntries || total > limits.maxCharacters)
                    return { kind: 'refused', reason: 'guidelines_full' } as const

                const time = now()
                const id = superseded?.id ?? crypto.randomUUID()
                await guidelines.save({
                    id,
                    projectId: input.projectId,
                    topic: candidate.topic,
                    statement: candidate.statement,
                    channelIds,
                    source: 'assistant',
                    sourceRef: input.conversationId,
                    sourceConversationId: input.conversationId,
                    basisMessageId: input.messageId,
                    basis: assistantMemoryBasis(message.content),
                    createdBy: superseded?.createdBy ?? authorId,
                    updatedBy: authorId,
                    revision: (superseded?.revision ?? 0) + 1,
                    createdAt: superseded?.createdAt ?? time,
                    updatedAt: time,
                })
                return { kind: 'stored', id, replaced: superseded?.id ?? null } as const
            })
            if (written.kind === 'refused') return written
            const entry = (await guidelines.list(input.projectId)).find(
                row => row.id === written.id
            )
            if (entry === undefined) return { kind: 'refused', reason: 'invalid_statement' }
            return {
                kind: 'stored',
                entry,
                replaced: written.replaced,
                ...('duplicate' in written && written.duplicate ? { duplicate: true } : {}),
            }
        },

        /** Entries with their provenance, for the guidelines editor. */
        async listed(projectId: string) {
            return Promise.all(
                (await guidelines.list(projectId)).map(async entry => ({
                    ...entry,
                    provenance: {
                        authorId: entry.createdBy,
                        authorName: await authorName(entry.createdBy),
                        conversationId: entry.sourceConversationId,
                        sourceMessageId: entry.basisMessageId,
                        at: entry.createdAt,
                        updatedBy: entry.updatedBy,
                        updatedAt: entry.updatedAt,
                        source: entry.source,
                    },
                }))
            )
        },

        /** Entries in order while they fit the project budget. */
        async effective(projectId: string): Promise<ProjectGuideline[]> {
            return withinSharedGuidelineBudget(
                await guidelines.list(projectId),
                await guidelines.limits()
            )
        },
    }
}

export type SharedProjectMemoryStore = ReturnType<typeof createSharedProjectMemoryStore>
