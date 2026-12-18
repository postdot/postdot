import { setTimeout as wait } from 'node:timers/promises'

import { assistantPersonMentionIds, readAssistantBlock, type AssistantBlock } from '@postdot/core'

import type { DatabaseHandle } from './client'
import {
    createInstallationLabsSettingsStore,
    type InstallationLabsSettingsStore,
} from './installation-labs-settings-store'
import {
    readSharedAdmissionCeiling,
    type SharedAdmissionCeiling,
} from './shared-assistant-admission'
import { createSharedAssistantApprovalStore } from './shared-assistant-approval-store'
import { createSharedAssistantConversationStore } from './shared-assistant-conversation-store'
import { createSharedAssistantMentionStore } from './shared-assistant-mention-store'
import {
    createSharedAssistantPrincipalResolver,
    type SharedAssistantPrincipal,
} from './shared-assistant-principal'
import { createSharedAssistantSearchStore } from './shared-assistant-search-store'

type Status = 'queued' | 'running' | 'completed' | 'stopped' | 'failed' | 'review'

type Turn = {
    position: number
    authorId: string | null
    credentialId: string | null
    admissionCeiling: string
    status: Status
    runToken: string | null
    leaseUntil: number | null
}

type Event = {
    sequence: number
    position: number
    status: Status
}

type Message = {
    position: number
    role: 'user' | 'assistant'
    id: string
    content: string
    blocks: string | null
    createdAt: number
    authorId: string | null
    authorName: string
    replyToMessageId: string | null
    needsReview: number
    status: Status
}

type Run = {
    readonly conversationId: string
    readonly position: number
    readonly token: string
}

type Effect = {
    effectId: string
    stepKey: string
    state: 'admitted' | 'settled' | 'uncertain'
    checkpoint: string | null
}

const feature = 'shared-assistant-conversations'
const queueLimit = 5
const leaseDurationMs = 30_000
const pageSize = 100
const maxTextLength = 100_000

function intersect<T>(left: readonly T[], right: readonly T[] | null): readonly T[] {
    return right === null ? left : left.filter(value => right.includes(value))
}

/** The blocks stored on one answer, revalidated kind by kind. */
function readStoredBlocks(value: string | null): AssistantBlock[] {
    if (value === null) return []
    try {
        const parsed: unknown = JSON.parse(value)
        if (!Array.isArray(parsed)) return []
        return parsed.flatMap(item => {
            const block = readAssistantBlock(item)
            return block === undefined ? [] : [block]
        })
    } catch {
        return []
    }
}

export function createSharedAssistantTurnStore(
    database: DatabaseHandle,
    options: {
        readonly now?: () => number
        readonly labs?: Pick<InstallationLabsSettingsStore, 'isEnabled'>
        /** Runs after a message commits, with the people its mentions actually notified. */
        readonly onMentionsDelivered?: (userIds: readonly string[]) => void
    } = {}
) {
    const { sql } = database
    const now = options.now ?? Date.now
    const labs = options.labs ?? createInstallationLabsSettingsStore(database)
    const conversations = createSharedAssistantConversationStore(database)
    const resolvePrincipal = createSharedAssistantPrincipalResolver(database)
    const search = createSharedAssistantSearchStore(database)
    const mentions = createSharedAssistantMentionStore(database, { now, labs })
    /** Stopping a turn also ends the cards it parked, so no decision outlives its effect. */
    const approvals = createSharedAssistantApprovalStore(database, { now })

    // Take the same write fence as lifecycle changes before deciding queue or run state.
    const lockConversation = sql.statement(
        'update assistant_shared_conversations set event_sequence = event_sequence where id = ?'
    )
    const updateActivity = sql.statement(
        `update assistant_shared_conversations
         set last_activity_at = case when last_activity_at < ?1 then ?1 else last_activity_at end
         where id = ?2`
    )
    const turnColumns = `position, author_id as "authorId", credential_id as "credentialId",
        admission_ceiling as "admissionCeiling", status, run_token as "runToken",
        lease_until as "leaseUntil"`
    const findTurn = sql.statement<Turn, [string, number]>(
        `select ${turnColumns} from assistant_shared_turns where conversation_id = ? and position = ?`
    )
    const pending = sql.statement<Turn, [string]>(
        `select ${turnColumns} from assistant_shared_turns
         where conversation_id = ? and status in ('running', 'queued') order by position`
    )
    const setStatus = sql.statement(
        `update assistant_shared_turns set status = ?, updated_at = ?
         where conversation_id = ? and position = ?`
    )
    const activeEffect = sql.statement<{ position: number; leaseUntil: number }, [string]>(
        `select e.position, t.lease_until as "leaseUntil" from assistant_shared_effects e
         join assistant_shared_turns t on t.conversation_id = e.conversation_id and t.position = e.position
         where e.conversation_id = ? and e.state = 'admitted'`
    )
    const latestEffect = sql.statement<Effect, [string, number]>(
        `select effect_id as "effectId", step_key as "stepKey", state, checkpoint from assistant_shared_effects
         where conversation_id = ? and position = ? order by step desc limit 1`
    )
    const pageEvents = sql.statement<Event, [string, number]>(
        `select sequence, position, status from assistant_shared_events
         where conversation_id = ? and sequence > ? order by sequence limit ${pageSize}`
    )
    const messageColumns = `m.position, m.id, m.role, m.content, m.blocks, m.created_at as "createdAt",
        t.author_id as "authorId", t.author_name as "authorName", t.status,
        case when m.role = 'assistant' then (
            select u.id from assistant_shared_messages u where u.conversation_id = m.conversation_id
                and u.position = m.position and u.role = 'user'
        ) end as "replyToMessageId",
        case when exists (
            select 1 from assistant_shared_effects e where e.conversation_id = m.conversation_id
                and e.position = m.position and e.state = 'uncertain'
        ) then 1 else 0 end as "needsReview"`
    const messageJoin = `from assistant_shared_messages m join assistant_shared_turns t
        on t.conversation_id = m.conversation_id and t.position = m.position`
    const historyPage = sql.statement<Message, [string, number, number, number]>(
        `select ${messageColumns} ${messageJoin}
         where m.conversation_id = ?1 and m.position in (
             select position from assistant_shared_turns where conversation_id = ?1
                 and position > ?2 and position <= ?3 order by position limit ${pageSize}
         )
           and (?4 = 1 or m.role = 'user' or t.status = 'completed')
         order by m.position, m.role desc`
    )
    const triggeringMessage = sql.statement<
        { id: string; content: string; name: string },
        [string, number]
    >(
        `select m.id, m.content, t.author_name as name ${messageJoin}
         where m.conversation_id = ? and m.position = ? and m.role = 'user'`
    )

    async function readAudience(principal: SharedAssistantPrincipal, id: string, time: number) {
        const actor = await resolvePrincipal(principal, time)
        return actor && conversations.read(actor, id)
    }

    async function reauthorize(turn: Turn, id: string, time: number) {
        if (turn.authorId === null) return false
        const principal = {
            userId: turn.authorId,
            ...(turn.credentialId === null ? {} : { credentialId: turn.credentialId }),
        }
        const actor = await resolvePrincipal(principal, time)
        const live = actor && (await conversations.read(actor, id))
        if (!live) {
            // A revoked key can no longer run work. The user's roster entry only
            // disappears if the user also lost their own access.
            if (!(await readAudience({ userId: turn.authorId }, id, time))) {
                await sql
                    .statement(
                        'delete from assistant_shared_participants where conversation_id = ? and user_id = ?'
                    )
                    .run(id, turn.authorId)
            }
            return false
        }
        if (!live.permissions.write) return false

        const ceiling = readSharedAdmissionCeiling(turn.admissionCeiling)
        // An unreadable ceiling grants nothing: the turn cannot run under a ceiling nobody can
        // read, and refusing here is the same answer as losing the access it encoded.
        if (ceiling === null) return false
        // A turn of a cross-project conversation may still have work left in one project, so this
        // check only needs an overlap. The effect's own project is checked where the effect is
        // admitted, because an editor of one project is a viewer of the other.
        if (
            live.scope.kind !== 'private' &&
            intersect(live.editableProjects, ceiling.projectIds).length === 0
        )
            return false
        if (!ceiling.key || !actor.key) return ceiling.key === actor.key
        const original = ceiling.key
        const current = actor.key
        const bounded = await conversations.read(
            {
                userId: actor.userId,
                key: {
                    projectIds:
                        current.projectIds === null
                            ? original.projectIds
                            : intersect(current.projectIds, original.projectIds),
                    actionAccess:
                        current.actionAccess === 'all'
                            ? original.actionAccess
                            : original.actionAccess === 'all'
                              ? current.actionAccess
                              : intersect(current.actionAccess, original.actionAccess),
                },
            },
            id
        )
        return bounded?.permissions.write === true
    }

    async function withinRun<T>(run: Run, operation: (time: number) => Promise<T>) {
        return sql.transaction(async () => {
            await lockConversation.run(run.conversationId)
            const time = now()
            const turn = await findTurn.get(run.conversationId, run.position)
            if (
                turn?.status !== 'running' ||
                turn.runToken !== run.token ||
                turn.leaseUntil! <= time
            ) {
                return null
            }
            if (
                !(await labs.isEnabled(feature)) ||
                !(await reauthorize(turn, run.conversationId, time))
            ) {
                await setStatus.run('stopped', time, run.conversationId, run.position)
                return null
            }
            return operation(time)
        }, 'immediate')
    }

    async function saveAnswer(run: Run, content: string, time: number, blocksJson: string | null) {
        const messageId = crypto.randomUUID()
        await sql
            .statement(
                `insert into assistant_shared_messages (conversation_id, position, role, id, content, blocks, created_at)
             values (?, ?, 'assistant', ?, ?, ?, ?)
             on conflict (conversation_id, position, role) do update set content = excluded.content,
                 blocks = coalesce(excluded.blocks, assistant_shared_messages.blocks)`
            )
            .run(run.conversationId, run.position, messageId, content, blocksJson, time)
        return messageId
    }

    function writeAnswer(
        run: Run,
        content: string,
        final: boolean,
        blocks?: readonly AssistantBlock[]
    ) {
        return withinRun(run, async time => {
            if (content.length > maxTextLength) {
                await setStatus.run('failed', time, run.conversationId, run.position)
                return false
            }
            if (final && (await activeEffect.get(run.conversationId))) return null

            const messageId = await saveAnswer(
                run,
                content,
                time,
                final && blocks !== undefined && blocks.length > 0 ? JSON.stringify(blocks) : null
            )
            if (final) {
                await setStatus.run('completed', time, run.conversationId, run.position)
                // Only a committed answer is searchable; a partial stream never reaches the index.
                await search.index({
                    conversationId: run.conversationId,
                    position: run.position,
                    role: 'assistant',
                    messageId,
                    text: content,
                })
            } else {
                await sql
                    .statement(
                        `update assistant_shared_turns set answer_revision = answer_revision + 1, updated_at = ?
                         where conversation_id = ? and position = ?`
                    )
                    .run(time, run.conversationId, run.position)
            }
            await updateActivity.run(time, run.conversationId)
            return true
        })
    }

    function attribute(messages: readonly Message[]) {
        return messages.map(({ authorId, authorName, needsReview, blocks, ...message }) => ({
            ...message,
            // Stored blocks are revalidated on the way out: a corrupt or
            // foreign-shaped payload degrades to no blocks, never a bad row.
            blocks: message.role === 'assistant' ? readStoredBlocks(blocks) : [],
            author: message.role === 'user' ? { userId: authorId, name: authorName } : null,
            incomplete: message.role === 'assistant' && message.status !== 'completed',
            needsReview: needsReview === 1,
        }))
    }

    async function readEvents(principal: SharedAssistantPrincipal, id: string, cursor: number) {
        return sql.transaction(async () => {
            if (!(await labs.isEnabled(feature)) || !(await readAudience(principal, id, now())))
                return null
            return pageEvents.all(id, cursor)
        }, 'deferred')
    }

    return {
        async admit(
            principal: SharedAssistantPrincipal,
            id: string,
            sendId: string,
            content: string
        ) {
            let deliveredMentionUserIds: readonly string[] = []
            const result = await sql.transaction(async () => {
                await lockConversation.run(id)
                const time = now()
                if (!(await labs.isEnabled(feature))) return { kind: 'disabled' } as const
                const actor = await resolvePrincipal(principal, time)
                const conversation = actor && (await conversations.read(actor, id))
                if (!actor || !conversation) return { kind: 'not_found' } as const
                if (!conversation.permissions.write) return { kind: 'forbidden' } as const
                if (
                    !sendId.trim() ||
                    sendId.length > 200 ||
                    !content.trim() ||
                    content.length > maxTextLength
                ) {
                    return { kind: 'invalid' } as const
                }
                const existing = await sql
                    .statement<
                        { position: number; status: Status; id: string; content: string },
                        [string, string, string]
                    >(
                        `select t.position, t.status, m.id, m.content ${messageJoin}
                     where t.conversation_id = ? and t.author_id = ? and t.send_id = ? and m.role = 'user'`
                    )
                    .get(id, actor.userId, sendId)
                if (existing) {
                    const { content: previous, ...turn } = existing
                    return previous === content
                        ? ({ kind: 'accepted', ...turn } as const)
                        : ({ kind: 'conflict' } as const)
                }
                const waiting = (await pending.all(id)).filter(turn => turn.status === 'queued')
                if (
                    waiting.length >= queueLimit ||
                    waiting.some(turn => turn.authorId === actor.userId)
                ) {
                    return { kind: 'busy' } as const
                }
                const last = await sql
                    .statement<{ position: number }, [string]>(
                        `select position from assistant_shared_turns where conversation_id = ?
                     order by position desc limit 1`
                    )
                    .get(id)
                const position = (last?.position ?? 0) + 1
                const messageId = crypto.randomUUID()
                const ceiling: SharedAdmissionCeiling = {
                    projectIds: conversation.editableProjects,
                    key: actor.key,
                }
                await sql
                    .statement(
                        `insert into assistant_shared_turns
                     (conversation_id, position, author_id, author_name, send_id, credential_id,
                      admission_ceiling, status, updated_at)
                     values (?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
                    )
                    .run(
                        id,
                        position,
                        actor.userId,
                        actor.name,
                        sendId,
                        principal.credentialId ?? null,
                        JSON.stringify(ceiling),
                        time
                    )
                await sql
                    .statement(
                        `insert into assistant_shared_messages (conversation_id, position, role, id, content, created_at)
                     values (?, ?, 'user', ?, ?, ?)`
                    )
                    .run(id, position, messageId, content, time)
                await search.index({
                    conversationId: id,
                    position,
                    role: 'user',
                    messageId,
                    text: content,
                })
                deliveredMentionUserIds = await mentions.record({
                    conversationId: id,
                    position,
                    messageId,
                    senderUserId: actor.userId,
                    recipientUserIds: assistantPersonMentionIds(content),
                    now: time,
                })
                await updateActivity.run(time, id)
                await conversations.join(actor, id, time)
                return { kind: 'accepted', position, id: messageId, status: 'queued' } as const
            }, 'immediate')
            if (result.kind === 'accepted' && deliveredMentionUserIds.length > 0) {
                try {
                    options.onMentionsDelivered?.(deliveredMentionUserIds)
                } catch {
                    // A failed wakeup never fails the committed message: the
                    // inbox stays readable and the visible fallback refreshes it.
                }
            }
            return result
        },

        /** Only the elected execution leader polls for work. The lease fences stale leaders. */
        async pendingConversations() {
            return (
                await sql
                    .statement<{ id: string }>(
                        `select conversation_id as id from assistant_shared_turns where status in ('queued', 'running')
                 union select conversation_id as id from assistant_shared_effects where state = 'admitted'
                 order by id`
                    )
                    .all()
            ).map(row => row.id)
        },

        /**
         * Claims the next runnable turn. `allowParked` names the one position a caller may claim
         * while its approval card is pending: only effect admission passes it, because the model
         * path must never resume a turn that is waiting for a person.
         */
        claimNext(id: string, options: { readonly allowParked?: number } = {}) {
            return sql.transaction(async () => {
                await lockConversation.run(id)
                const time = now()
                const enabled = await labs.isEnabled(feature)
                // A parked turn gave its lease back when its card was created, and it must not be
                // re-claimed into the model path: the next step is a person's decision, not a new
                // answer. An expired card stops blocking, so the turn can resume with a fresh call.
                const parked = new Set(
                    (
                        await sql
                            .statement<{ position: number }, [string, number]>(
                                `select distinct position from assistant_shared_approvals
                                 where conversation_id = ?1 and state = 'pending' and expires_at > ?2`
                            )
                            .all(id, time)
                    ).map(row => row.position)
                )
                const ready: Turn[] = []
                for (const turn of await pending.all(id)) {
                    if (parked.has(turn.position) && turn.position !== options.allowParked) continue
                    if (enabled && (await reauthorize(turn, id, time))) ready.push(turn)
                    else await setStatus.run('stopped', time, id, turn.position)
                }
                const effect = await activeEffect.get(id)
                if (effect) {
                    if (effect.leaseUntil > time) return null
                    await sql
                        .statement(
                            `update assistant_shared_effects set state = 'uncertain'
                         where conversation_id = ? and position = ? and state = 'admitted'`
                        )
                        .run(id, effect.position)
                    await sql
                        .statement(
                            `update assistant_shared_turns
                         set status = case when status = 'running' then 'review' else status end,
                             answer_revision = answer_revision + 1, updated_at = ?
                         where conversation_id = ? and position = ?`
                        )
                        .run(time, id, effect.position)
                }
                const running = ready.find(turn => turn.status === 'running')
                if (running?.leaseUntil && running.leaseUntil > time) return null
                const next =
                    running && running.position !== effect?.position
                        ? running
                        : ready.find(turn => turn.status === 'queued')
                if (!next) return null
                const token = crypto.randomUUID()
                await sql
                    .statement(
                        `update assistant_shared_turns set status = 'running', run_token = ?, lease_until = ?, updated_at = ?
                     where conversation_id = ? and position = ?`
                    )
                    .run(token, time + leaseDurationMs, time, id, next.position)
                const checkpoint = await latestEffect.get(id, next.position)
                return {
                    run: { conversationId: id, position: next.position, token } satisfies Run,
                    message: (await triggeringMessage.get(id, next.position))!,
                    checkpoint: checkpoint?.state === 'settled' ? checkpoint : null,
                    /** The principal and credential ceiling this turn is bound to. */
                    author: {
                        userId: next.authorId,
                        credentialId: next.credentialId,
                        admissionCeiling: next.admissionCeiling,
                    },
                }
            }, 'immediate')
        },

        renew(run: Run) {
            return withinRun(run, async time => {
                const leaseUntil = time + leaseDurationMs
                await sql
                    .statement(
                        'update assistant_shared_turns set lease_until = ? where conversation_id = ? and position = ?'
                    )
                    .run(leaseUntil, run.conversationId, run.position)
                return leaseUntil
            })
        },

        /** Allocate once for a stable step key. Dispatch after the outer transaction commits. */
        beginEffect(run: Run, stepKey: string) {
            if (!stepKey.trim() || stepKey.length > 200) return Promise.resolve(null)
            return withinRun(run, async () => {
                if (await activeEffect.get(run.conversationId)) return null
                const effectId = crypto.randomUUID()
                const inserted = await sql
                    .statement(
                        `insert into assistant_shared_effects (conversation_id, position, effect_id, step_key, step, state)
                     select ?1, ?2, ?3, ?4, coalesce(max(step), 0) + 1, 'admitted'
                     from assistant_shared_effects where conversation_id = ?1 and position = ?2
                     on conflict (conversation_id, position, step_key) do nothing`
                    )
                    .run(run.conversationId, run.position, effectId, stepKey)
                return inserted.changes === 1 ? effectId : null
            })
        },

        /** A late receipt resolves effect uncertainty without restarting the answer. */
        settleEffect(run: Run, effectId: string, checkpoint: string) {
            return sql.transaction(async () => {
                await lockConversation.run(run.conversationId)
                if (!(await labs.isEnabled(feature))) return false
                const turn = await findTurn.get(run.conversationId, run.position)
                if (turn?.runToken !== run.token) return false
                const effect = await sql
                    .statement<Pick<Effect, 'state' | 'checkpoint'>, [string, number, string]>(
                        `select state, checkpoint from assistant_shared_effects
                     where conversation_id = ? and position = ? and effect_id = ?`
                    )
                    .get(run.conversationId, run.position, effectId)
                if (!effect) return false
                if (effect.state === 'settled') return effect.checkpoint === checkpoint
                await sql
                    .statement(
                        `update assistant_shared_effects set state = 'settled', checkpoint = ?
                     where conversation_id = ? and position = ? and effect_id = ?`
                    )
                    .run(checkpoint, run.conversationId, run.position, effectId)
                if (effect.state === 'uncertain') {
                    await sql
                        .statement(
                            `update assistant_shared_turns
                         set status = case when status = 'review' then 'failed' else status end,
                             answer_revision = answer_revision + 1, updated_at = ?
                         where conversation_id = ? and position = ?`
                        )
                        .run(now(), run.conversationId, run.position)
                }
                return true
            }, 'immediate')
        },

        savePartial(run: Run, content: string) {
            return writeAnswer(run, content, false)
        },

        complete(run: Run, content: string, blocks?: readonly AssistantBlock[]) {
            return writeAnswer(run, content, true, blocks)
        },

        fail(run: Run) {
            return withinRun(run, async time => {
                if (await activeEffect.get(run.conversationId)) return null
                await setStatus.run('failed', time, run.conversationId, run.position)
                return true
            })
        },

        stop(principal: SharedAssistantPrincipal, id: string, position: number) {
            return sql.transaction(async () => {
                await lockConversation.run(id)
                const time = now()
                if (!(await labs.isEnabled(feature))) return false
                const audience = await readAudience(principal, id, time)
                if (!audience) return false
                const turn = await findTurn.get(id, position)
                if (!turn || !['queued', 'running', 'review'].includes(turn.status)) return false
                if (
                    !audience.canStopOthers &&
                    !(turn.authorId === principal.userId && audience.permissions.write)
                ) {
                    return false
                }
                await setStatus.run('stopped', time, id, position)
                // A stopped turn must not leave a decidable card behind: the effect it pinned has
                // no turn left to run in, so every pending card of this turn expires with it.
                await approvals.expireTurn(id, position)
                return true
            }, 'immediate')
        },

        /**
         * The live turn status a reader may see: the running turn, the bounded queue, the cards
         * waiting for their author and the durable event cursor to resume from.
         */
        status(principal: SharedAssistantPrincipal, id: string) {
            return sql.transaction(async () => {
                if (!(await labs.isEnabled(feature))) return null
                if ((await readAudience(principal, id, now())) === null) return null
                const active = await sql
                    .statement<
                        {
                            position: number
                            status: Status
                            authorId: string | null
                            authorName: string
                            credentialId: string | null
                        },
                        [string]
                    >(
                        `select position, status, author_id as "authorId", author_name as "authorName",
                            credential_id as "credentialId"
                         from assistant_shared_turns
                         where conversation_id = ? and status in ('running', 'queued')
                         order by position`
                    )
                    .all(id)
                const running = active.find(turn => turn.status === 'running') ?? null
                const cards = running === null ? [] : await approvals.pending(id, running.position)
                const cursor = await sql
                    .statement<{ sequence: number }, [string]>(
                        'select event_sequence as sequence from assistant_shared_conversations where id = ?'
                    )
                    .get(id)
                return {
                    running:
                        running === null
                            ? null
                            : {
                                  position: running.position,
                                  authorId: running.authorId,
                                  authorName: running.authorName,
                              },
                    queued: active
                        .filter(turn => turn.status === 'queued')
                        .map(turn => ({
                            position: turn.position,
                            authorId: turn.authorId,
                            authorName: turn.authorName,
                        })),
                    approvals: cards.map(card => ({
                        position: running!.position,
                        callId: card.callId,
                        tool: card.tool,
                        snapshot: card.snapshot,
                        expiresAt: card.expiresAt,
                        keyAuthored: running!.credentialId !== null,
                    })),
                    cursor: Number(cursor?.sequence ?? 0),
                }
            }, 'deferred')
        },

        history(principal: SharedAssistantPrincipal, id: string, afterPosition = 0) {
            return sql.transaction(async () => {
                if (!(await labs.isEnabled(feature)) || !(await readAudience(principal, id, now())))
                    return null
                return attribute(
                    await historyPage.all(id, afterPosition, Number.MAX_SAFE_INTEGER, 1)
                )
            }, 'deferred')
        },

        /** The execution view ends at its triggering message and omits unfinished answers. */
        historyForRun(run: Run, afterPosition = 0) {
            return withinRun(run, async () =>
                attribute(await historyPage.all(run.conversationId, afterPosition, run.position, 0))
            )
        },

        async subscribe(principal: SharedAssistantPrincipal, id: string, cursor = 0) {
            if (!Number.isSafeInteger(cursor) || cursor < 0) return null
            const allowed = await sql.transaction(
                async () =>
                    (await labs.isEnabled(feature)) &&
                    (await readAudience(principal, id, now())) !== null,
                'deferred'
            )
            if (!allowed) return null

            // Recheck before yielding each batch. No content or authorized batches
            // are buffered across a wait, and closing the iterator only affects the reader.
            return async function* events(signal: AbortSignal) {
                let position = cursor
                while (!signal.aborted) {
                    const batch = await readEvents(principal, id, position)
                    if (batch === null || signal.aborted) return
                    const last = batch.at(-1)
                    if (last) {
                        position = last.sequence
                        yield batch
                    } else {
                        try {
                            await wait(1_000, undefined, { signal })
                        } catch (error) {
                            if (!signal.aborted) throw error
                        }
                    }
                }
            }
        },
    }
}

export type SharedAssistantTurnStore = ReturnType<typeof createSharedAssistantTurnStore>
