import {
    assistantMemoryBasis,
    checkProjectGuidelineStatement,
    extractSharedProjectRule,
    supersededSharedRules,
    withinSharedGuidelineBudget,
    type ProjectGuideline,
    type SharedProjectRule,
} from '@postdot/core'

import { createAccessStore } from './access-store'
import type { DatabaseHandle } from './client'
import { createProjectGuidelineStore } from './project-guideline-store'

/** Why a bounded extraction step wrote nothing. Reported, never thrown at the turn. */
export type SharedRuleSkip =
    | 'no_rule'
    | 'invalid_statement'
    | 'guidelines_full'
    | 'already_extracted'
    | 'not_a_member'
    | 'not_the_author'
    | 'foreign_reference'

export type SharedRuleExtraction =
    | {
          readonly kind: 'stored'
          readonly entry: ProjectGuideline
          /** The entry this write superseded, if the rule repeated an existing one. */
          readonly replaced: string | null
      }
    | { readonly kind: 'skipped'; readonly reason: SharedRuleSkip }

/**
 * The project's shared rules as a shared conversation maintains them (SPEC-021, and the ADR-106
 * §11 amendment).
 *
 * The write path is server-side only. No Assistant tool reaches it, it never runs on a tool result
 * or on provider output, and it reads the author's own committed message by its stored id. Each
 * entry keeps its provenance: the author, the conversation, the source message and the time.
 */
export function createSharedProjectMemoryStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number } = {}
) {
    const { sql } = database
    const guidelines = createProjectGuidelineStore(database)
    const access = createAccessStore(database)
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

    /** The entry a message already produced, whatever a manager has since made of it. */
    const extractedFor = sql.statement<{ id: string }, [string, string]>(
        `select id from project_guidelines
         where source_conversation_id = ?1 and basis_message_id = ?2`
    )

    /** The live role the author holds in the project, so a former member writes nothing. */
    async function authorRole(projectId: string, userId: string) {
        const memberships = await access.listProjectMembershipsForUser(userId)
        return memberships.find(membership => membership.projectId === projectId)?.role ?? null
    }

    /** The stored author of an entry, for its provenance. */
    async function authorName(userId: string | null) {
        if (userId === null) return null
        const row = await sql
            .statement<{ name: string }, [string]>('select name from "user" where id = ?')
            .get(userId)
        return row?.name ?? null
    }

    /** The ADR-106 §4 statement rules, applied before any write. */
    function checkedRule(rule: SharedProjectRule): SharedProjectRule | 'invalid_statement' {
        const statement = checkProjectGuidelineStatement(rule.statement)
        if (!statement.ok) return 'invalid_statement'
        return { topic: rule.topic, statement: statement.statement }
    }

    return {
        /** One project's shared rules, unfiltered; the caller applies the audience filter. */
        list(projectId: string): Promise<ProjectGuideline[]> {
            return guidelines.list(projectId)
        },

        limits: guidelines.limits,

        authorRole,

        /**
         * The bounded extraction step of one committed turn. It reads the author's own message,
         * writes at most one entry, and replaces the entry a repeated rule supersedes.
         */
        async extract(input: {
            readonly conversationId: string
            readonly messageId: string
            readonly projectId: string
            readonly channelIds?: readonly string[] | null
        }): Promise<SharedRuleExtraction> {
            const message = await authorMessage.get(input.conversationId, input.messageId)
            if (message === null || message.authorId === null)
                return { kind: 'skipped', reason: 'not_the_author' }
            if (message.scopeProjectId !== null && message.scopeProjectId !== input.projectId)
                return { kind: 'skipped', reason: 'foreign_reference' }
            if ((await authorRole(input.projectId, message.authorId)) === null)
                return { kind: 'skipped', reason: 'not_a_member' }

            const recognized = extractSharedProjectRule(message.content)
            if (recognized === null) return { kind: 'skipped', reason: 'no_rule' }
            const candidate = checkedRule(recognized)
            if (candidate === 'invalid_statement')
                return { kind: 'skipped', reason: 'invalid_statement' }

            const channelIds =
                input.channelIds === undefined || input.channelIds === null
                    ? null
                    : [...new Set(input.channelIds)].sort()
            const authorId = message.authorId
            const written = await guidelines.transaction(async () => {
                // One message produces one entry, ever. A re-claimed turn re-reads the same
                // message, and a manager may have edited or superseded the entry it produced, so
                // the supersede check alone no longer recognizes it: the unique index would then
                // reject a second row. Skip idempotently instead.
                if ((await extractedFor.get(input.conversationId, input.messageId)) !== null)
                    return { kind: 'skipped', reason: 'already_extracted' } as const

                const existing = await guidelines.list(input.projectId)
                const limits = await guidelines.limits()
                const superseded = supersededSharedRules(existing, candidate, channelIds).at(-1)
                const kept = existing.filter(entry => entry.id !== superseded?.id)
                const total =
                    [...candidate.statement].length +
                    kept.reduce((sum, entry) => sum + [...entry.statement].length, 0)
                if (kept.length + 1 > limits.maxEntries || total > limits.maxCharacters)
                    return { kind: 'skipped', reason: 'guidelines_full' } as const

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
            if (written.kind === 'skipped') return written
            const entry = (await guidelines.list(input.projectId)).find(
                row => row.id === written.id
            )
            if (entry === undefined) return { kind: 'skipped', reason: 'invalid_statement' }
            return { kind: 'stored', entry, replaced: written.replaced }
        },

        /** Entries with their provenance, for the manager's guidelines editor. */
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
