import type { DatabaseHandle } from './client'
import {
    createSharedAssistantConversationStore,
    type SharedAssistantActor,
} from './shared-assistant-conversation-store'
import {
    createSharedAssistantPrincipalResolver,
    type SharedAssistantPrincipal,
} from './shared-assistant-principal'

/** How long a card waits for its author before it expires (bounded wait). */
export const sharedApprovalLifetimeMs = 15 * 60_000

export type SharedApprovalState = 'pending' | 'allowed' | 'declined' | 'expired' | 'consumed'

export type SharedApprovalRequest = {
    readonly conversationId: string
    readonly position: number
    readonly callId: string
    readonly tool: string
    /** The pinned card data. Execution reads this, never the model's later arguments. */
    readonly snapshot: string
    /** The exact target the approval covers, and its pinned revision. */
    readonly targetKey: string
    readonly targetRevision: number | null
}

/**
 * Why an approval could not be used. Every value is a refusal: a fresh request is needed.
 *
 * - `not_author` — only the turn's author decides their own effect.
 * - `no_capability` — the credential lacks `conversation:approve` or the author lost write access.
 * - `expired` — the bounded wait passed, the conversation stopped, or the labs switch closed.
 * - `stale` — the exact target moved since the snapshot was pinned.
 * - `gone` — the card is unknown, already used or the turn is no longer running.
 * - `refused_by_author` — the author declined, or the card sat past its bounded wait.
 * - `revoked` — the author's credential or access disappeared before execution.
 */
export type SharedApprovalRefusal =
    | 'not_author'
    | 'no_capability'
    | 'expired'
    | 'stale'
    | 'gone'
    | 'revoked'
    | 'refused_by_author'

type ApprovalRow = {
    readonly callId: string
    readonly tool: string
    readonly snapshot: string
    readonly targetKey: string
    readonly targetRevision: number | null
    readonly state: SharedApprovalState
    readonly decidedByUserId: string | null
    readonly decidedCredentialId: string | null
    readonly expiresAt: number
}

type TurnAuthor = {
    readonly authorId: string | null
    readonly credentialId: string | null
    readonly admissionCeiling: string
    readonly status: string
}

/**
 * Approvals for shared Assistant effects (SPEC-021). A shared turn is bound to its triggering
 * message's actor and credential reference; the author decides, through an authenticated Studio
 * session or a key holding `conversation:approve`, and execution rechecks the live principal.
 */
export function createSharedAssistantApprovalStore(
    database: DatabaseHandle,
    options: {
        readonly now?: () => number
        readonly lifetimeMs?: number
        readonly labsEnabled?: () => Promise<boolean>
    } = {}
) {
    const { sql } = database
    const now = options.now ?? Date.now
    const lifetime = options.lifetimeMs ?? sharedApprovalLifetimeMs
    const conversations = createSharedAssistantConversationStore(database)
    const resolvePrincipal = createSharedAssistantPrincipalResolver(database)

    const approvalColumns = `call_id as "callId", tool, snapshot, target_key as "targetKey",
        target_revision as "targetRevision", state, decided_by_user_id as "decidedByUserId",
        decided_credential_id as "decidedCredentialId", expires_at as "expiresAt"`
    const findApproval = sql.statement<ApprovalRow, [string, number, string]>(
        `select ${approvalColumns} from assistant_shared_approvals
         where conversation_id = ?1 and position = ?2 and call_id = ?3`
    )
    const findTurn = sql.statement<TurnAuthor, [string, number]>(
        `select author_id as "authorId", credential_id as "credentialId",
            admission_ceiling as "admissionCeiling", status
         from assistant_shared_turns where conversation_id = ? and position = ?`
    )
    const lockConversation = sql.statement(
        'update assistant_shared_conversations set event_sequence = event_sequence where id = ?'
    )
    const expireOne = sql.statement(
        `update assistant_shared_approvals set state = 'expired', decided_at = ?
         where conversation_id = ? and position = ? and call_id = ? and state = 'pending'`
    )
    const expireTurn = sql.statement(
        `update assistant_shared_approvals set state = 'expired', decided_at = ?
         where conversation_id = ? and position = ? and state = 'pending'`
    )
    const expireOverdue = sql.statement(
        `update assistant_shared_approvals set state = 'expired', decided_at = ?1
         where state = 'pending' and expires_at <= ?1`
    )

    async function turnAuthor(
        actor: SharedAssistantActor,
        conversationId: string,
        position: number
    ) {
        const turn = await findTurn.get(conversationId, position)
        if (turn === null || turn.authorId === null) return null
        // The card belongs to the turn's author, never to another participant.
        if (turn.authorId !== actor.userId) return null
        return turn
    }

    return {
        /**
         * Park one effect until its author decides. Idempotent by call id: a resumed turn finds its
         * existing card instead of creating a second one.
         */
        request(
            run: { readonly conversationId: string; readonly position: number },
            input: {
                readonly callId: string
                readonly tool: string
                readonly snapshot: string
                readonly targetKey: string
                readonly targetRevision?: number | null
            }
        ) {
            return sql.transaction(async () => {
                if (!input.callId.trim() || input.callId.length > 200) return null
                if (input.snapshot.length > 65_536) return null
                const turn = await findTurn.get(run.conversationId, run.position)
                if (turn?.status !== 'running' || turn.authorId === null) return null
                const time = now()
                const inserted = await sql
                    .statement(
                        `insert into assistant_shared_approvals
                        (conversation_id, position, call_id, tool, snapshot, target_key,
                         target_revision, created_at, expires_at)
                     values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                     on conflict (conversation_id, position, call_id) do nothing`
                    )
                    .run(
                        run.conversationId,
                        run.position,
                        input.callId,
                        input.tool,
                        input.snapshot,
                        input.targetKey,
                        input.targetRevision ?? null,
                        time,
                        time + lifetime
                    )
                const row = await findApproval.get(run.conversationId, run.position, input.callId)
                // A decided, expired or consumed card is never reused: a fresh request needs a
                // fresh call id, so a stale approval cannot come back to life.
                if (row === null || row.state !== 'pending') return null
                return {
                    callId: row.callId,
                    state: 'pending' as const,
                    snapshot: row.snapshot,
                    expiresAt: row.expiresAt,
                    created: inserted.changes === 1,
                }
            }, 'immediate')
        },

        /** The author decides their own effect, by session or by a key holding the capability. */
        decide(
            principal: SharedAssistantPrincipal,
            conversationId: string,
            position: number,
            callId: string,
            allow: boolean
        ) {
            return sql.transaction(async () => {
                await lockConversation.run(conversationId)
                const time = now()
                const actor = await resolvePrincipal(principal, time)
                if (actor === null) return { kind: 'refused', reason: 'revoked' } as const
                const live = await conversations.read(actor, conversationId)
                if (live === null) return { kind: 'gone' } as const
                const turn = await turnAuthor(actor, conversationId, position)
                if (turn === null) return { kind: 'refused', reason: 'not_author' } as const
                if (!live.permissions.write || !live.permissions.approve)
                    return { kind: 'refused', reason: 'no_capability' } as const

                const row = await findApproval.get(conversationId, position, callId)
                if (row === null || row.state !== 'pending') return { kind: 'gone' } as const
                if (row.expiresAt <= time) {
                    await expireOne.run(time, conversationId, position, callId)
                    return { kind: 'refused', reason: 'expired' } as const
                }
                const state = allow ? 'allowed' : 'declined'
                await sql
                    .statement(
                        `update assistant_shared_approvals
                         set state = ?1, decided_by_user_id = ?2, decided_credential_id = ?3,
                             decided_at = ?4
                         where conversation_id = ?5 and position = ?6 and call_id = ?7
                           and state = 'pending'`
                    )
                    .run(
                        state,
                        actor.userId,
                        principal.credentialId ?? null,
                        time,
                        conversationId,
                        position,
                        callId
                    )
                return {
                    kind: 'decided',
                    allow,
                    decidedBy: actor.userId,
                    credentialId: principal.credentialId ?? null,
                } as const
            }, 'immediate')
        },

        /**
         * Execution admission. Rechecks the live author, the original credential, the exact target
         * and its revision, the turn's lifecycle and the conversation's scope before returning the
         * pinned snapshot. Anything else refuses and needs a fresh request.
         */
        admit(
            run: { readonly conversationId: string; readonly position: number },
            input: {
                readonly callId: string
                readonly targetKey: string
                readonly targetRevision?: number | null
            }
        ) {
            return sql.transaction(async () => {
                await lockConversation.run(run.conversationId)
                const time = now()
                if (options.labsEnabled !== undefined && !(await options.labsEnabled())) {
                    await expireTurn.run(time, run.conversationId, run.position)
                    return { kind: 'refused', reason: 'expired' } as const
                }
                const turn = await findTurn.get(run.conversationId, run.position)
                if (turn === null || turn.authorId === null || turn.status !== 'running')
                    return { kind: 'gone' } as const

                // The original credential must still exist, unchanged and inside its ceiling.
                const principal: SharedAssistantPrincipal = {
                    userId: turn.authorId,
                    ...(turn.credentialId === null ? {} : { credentialId: turn.credentialId }),
                }
                const actor = await resolvePrincipal(principal, time)
                if (actor === null) return { kind: 'refused', reason: 'revoked' } as const
                const live = await conversations.read(actor, run.conversationId)
                if (live === null) return { kind: 'refused', reason: 'revoked' } as const
                if (!live.permissions.write || !live.permissions.approve)
                    return { kind: 'refused', reason: 'no_capability' } as const
                const ceiling = JSON.parse(turn.admissionCeiling) as {
                    readonly projectIds: readonly string[]
                }
                if (
                    live.scope.kind !== 'private' &&
                    !live.editableProjects.some(projectId => ceiling.projectIds.includes(projectId))
                )
                    return { kind: 'refused', reason: 'no_capability' } as const

                const row = await findApproval.get(run.conversationId, run.position, input.callId)
                if (row === null) return { kind: 'gone' } as const
                if (row.state === 'pending') {
                    if (row.expiresAt > time) return { kind: 'gone' } as const
                    await expireOne.run(time, run.conversationId, run.position, input.callId)
                    return { kind: 'refused', reason: 'expired' } as const
                }
                if (row.state === 'declined' || row.state === 'expired')
                    return { kind: 'refused', reason: 'refused_by_author' } as const
                if (row.state === 'consumed') return { kind: 'gone' } as const
                if (row.decidedByUserId !== turn.authorId)
                    return { kind: 'refused', reason: 'not_author' } as const
                if (row.expiresAt <= time) {
                    await expireOne.run(time, run.conversationId, run.position, input.callId)
                    return { kind: 'refused', reason: 'expired' } as const
                }
                if (row.targetKey !== input.targetKey)
                    return { kind: 'refused', reason: 'stale' } as const
                if ((row.targetRevision ?? null) !== (input.targetRevision ?? null))
                    return { kind: 'refused', reason: 'stale' } as const

                await sql
                    .statement(
                        `update assistant_shared_approvals set state = 'consumed'
                         where conversation_id = ? and position = ? and call_id = ? and state = 'allowed'`
                    )
                    .run(run.conversationId, run.position, input.callId)
                return {
                    kind: 'admitted',
                    snapshot: row.snapshot,
                    tool: row.tool,
                    decidedBy: row.decidedByUserId,
                    decidedCredentialId: row.decidedCredentialId,
                } as const
            }, 'immediate')
        },

        /** One card in any state, for effect admission and its rechecks. */
        read(conversationId: string, position: number, callId: string) {
            return findApproval.get(conversationId, position, callId)
        },

        /** The cards a reader may see, with the key's owner rather than the key. */
        pending(conversationId: string, position: number) {
            return sql
                .statement<ApprovalRow, [string, number, number]>(
                    `select ${approvalColumns} from assistant_shared_approvals
                     where conversation_id = ?1 and position = ?2 and state = 'pending'
                       and expires_at > ?3 order by call_id`
                )
                .all(conversationId, position, now())
        },

        /** Cancelling, archiving or closing Labs expires every unconsumed card. */
        expireTurn(conversationId: string, position: number) {
            return sql.transaction(
                () => expireTurn.run(now(), conversationId, position),
                'immediate'
            )
        },

        /** A bounded wait: the sweep runs on the leader's poll and on effect admission. */
        async expireOverdue() {
            const result = await sql.transaction(() => expireOverdue.run(now()), 'immediate')
            return result.changes
        },
    }
}

export type SharedAssistantApprovalStore = ReturnType<typeof createSharedAssistantApprovalStore>
