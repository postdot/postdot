import {
    appliesToSharedRequest,
    sharedScopeProjectIds,
    type ProjectGuideline,
    type AssistantApprovalSnapshot,
    type SharedConversationScope,
} from '@postdot/core'
import type {
    SharedAssistantApprovalStore,
    SharedAssistantPrincipal,
    SharedAssistantTurnStore,
    SharedProjectMemoryStore,
} from '@postdot/db'

import {
    resolveAssistantSelection,
    type AssistantActiveConfig,
    type AssistantProviderConfig,
} from './settings'
import {
    buildSharedModelRequest,
    type SharedModelRequest,
    type SharedTranscriptEntry,
} from './shared-context'
import {
    authorizeSharedTool,
    filterSharedToolResult,
    refusalText,
    sharedToolIsEffect,
    type SharedToolScope,
} from './shared-tools'

/** How many tool rounds one shared answer may take before it is cut off. */
const maxToolRounds = 4

/**
 * How often an in-flight answer renews its lease. A provider that thinks for longer than one
 * lease must not lose the right to commit its answer.
 */
const leaseRenewMs = 10_000

/** What the model port returns. The runtime never talks to a provider itself. */
export interface SharedModelReply {
    readonly text: string
    readonly toolCalls?: readonly {
        readonly callId: string
        readonly name: string
        readonly arguments: Readonly<Record<string, unknown>>
    }[]
}

/** The single model boundary of a shared turn, injected so a test can capture the request. */
export interface SharedModelPort {
    complete(
        request: SharedModelRequest,
        selection: AssistantProviderConfig,
        onPartial: (content: string) => Promise<boolean | null>
    ): Promise<SharedModelReply>
}

export type SharedRunOutcome =
    | { readonly kind: 'idle' }
    | { readonly kind: 'model_unavailable'; readonly conversationId: string }
    | { readonly kind: 'completed'; readonly conversationId: string; readonly text: string }
    | { readonly kind: 'stopped'; readonly conversationId: string }
    | {
          readonly kind: 'awaiting_approval'
          readonly conversationId: string
          readonly position: number
          readonly callId: string
      }

export type SharedEffectOutcome =
    | {
          /** The card is consumed and the pinned call may run once at the effect boundary. */
          readonly kind: 'admitted'
          readonly tool: string
          readonly snapshot: string
          readonly decidedBy: string
          readonly decidedCredentialId: string | null
      }
    | { readonly kind: 'refused'; readonly reason: string; readonly text: string }
    | { readonly kind: 'gone' }

type SharedConversationView = {
    readonly id: string
    readonly title: string
    readonly connectionId: string
    readonly model: string
    readonly scope: SharedConversationScope
    readonly scopeHistory: readonly SharedConversationScope[]
    /** The projects of the current scope the author may change, not only read. */
    readonly editableProjects: readonly string[]
}

export type SharedEffectAuthor = SharedAssistantPrincipal & {
    readonly admissionCeiling: string
}

type NamedProject = { readonly id: string; readonly name: string }

/**
 * The shared execution path (SPEC-021 step 3). One leader claims a turn, builds an isolated
 * request from the allowlist in `shared-context.ts`, records at most one extracted project rule
 * from the author's own message, runs author-bound tools, and parks an effect for the turn's
 * author before it can change anything.
 *
 * It never reads personal memory, personal settings, the Studio page, a foreign summary or a
 * private provider session: every loader below is part of the allowlist, and the conversation is
 * read as its author.
 */
export function createSharedAssistantRuntime(options: {
    readonly turns: SharedAssistantTurnStore
    readonly memory: SharedProjectMemoryStore
    readonly approvals: SharedAssistantApprovalStore
    readonly settings: { current(): AssistantActiveConfig | undefined }
    readonly model: SharedModelPort
    /** Reads the conversation for its author; the turn store has already reauthorized it. */
    readonly conversation: (
        author: SharedAssistantPrincipal,
        id: string
    ) => Promise<SharedConversationView | null>
    readonly projects: (ids: readonly string[]) => Promise<readonly NamedProject[]>
    readonly channels: (
        projectId: string
    ) => Promise<readonly { readonly id: string; readonly name: string }[]>
    /**
     * Runs a permitted read call as the author. Results are filtered after this returns, and only
     * structured `details` can be checked against the audience: a text-only result is withheld
     * rather than shown to every reader of the conversation.
     */
    readonly execute: (
        call: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> },
        scope: SharedToolScope
    ) => Promise<{ readonly text: string; readonly details?: unknown }>
    /**
     * The live revision of the exact target a call names, for approval drift. Required, so the
     * drift check cannot be switched off by leaving the port out; `null` means the target has no
     * revision an effect could move.
     */
    readonly targetRevision: (
        call: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> },
        scope: SharedToolScope
    ) => Promise<number | null>
    readonly effect?: {
        capture(
            call: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> },
            author: SharedEffectAuthor,
            scope: SharedToolScope,
            projectId: string
        ): Promise<AssistantApprovalSnapshot | null>
        apply(
            call: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> },
            author: SharedEffectAuthor,
            scope: SharedToolScope,
            snapshot: AssistantApprovalSnapshot,
            run: {
                readonly conversationId: string
                readonly position: number
                readonly token: string
            },
            admit: () => Promise<boolean>
        ): Promise<string>
    }
    readonly now?: () => number
}) {
    const now = options.now ?? Date.now

    function scopeOf(
        conversation: SharedConversationView,
        projects: readonly NamedProject[]
    ): SharedToolScope {
        return {
            conversationId: conversation.id,
            scope: conversation.scope,
            projectIds: sharedScopeProjectIds(conversation.scope),
            editableProjects: conversation.editableProjects,
            channelId: conversation.scope.kind === 'channel' ? conversation.scope.channelId : null,
            projects,
        }
    }

    function transcriptEntries(
        entries: readonly {
            readonly position: number
            readonly role: 'user' | 'assistant'
            readonly content: string
            readonly author: { readonly userId: string | null; readonly name: string } | null
            readonly incomplete: boolean
        }[]
    ): SharedTranscriptEntry[] {
        return entries.map(entry => ({
            position: entry.position,
            role: entry.role,
            content: entry.content,
            author: entry.author,
            incomplete: entry.incomplete,
        }))
    }

    /** Keeps the turn's lease alive while the provider works. */
    async function leased<T>(
        run: { readonly conversationId: string; readonly position: number; readonly token: string },
        operation: () => Promise<T>
    ): Promise<T> {
        const timer = setInterval(() => {
            void options.turns.renew(run).catch(() => undefined)
        }, leaseRenewMs)
        ;(timer as { unref?: () => void }).unref?.()
        try {
            return await operation()
        } finally {
            clearInterval(timer)
        }
    }

    function principalOf(author: {
        readonly userId: string | null
        readonly credentialId: string | null
    }): SharedAssistantPrincipal | null {
        if (author.userId === null) return null
        return {
            userId: author.userId,
            ...(author.credentialId === null ? {} : { credentialId: author.credentialId }),
        }
    }

    /** The isolated request of this turn, rebuilt with the tool results gathered so far. */
    async function requestFor(
        conversation: SharedConversationView,
        projects: readonly NamedProject[],
        guidelines: readonly ProjectGuideline[],
        transcript: readonly SharedTranscriptEntry[],
        toolResults: readonly { readonly name: string; readonly text: string }[]
    ): Promise<SharedModelRequest> {
        const channelId =
            conversation.scope.kind === 'channel' ? conversation.scope.channelId : null
        const channelNames =
            channelId === null || projects[0] === undefined
                ? []
                : (await options.channels(projects[0].id)).map(channel => ({
                      id: channel.id,
                      name: channel.name,
                  }))
        return buildSharedModelRequest({
            conversationId: conversation.id,
            title: conversation.title,
            scope: conversation.scope,
            scopeHistory: conversation.scopeHistory,
            projects,
            channel: channelNames.find(channel => channel.id === channelId) ?? null,
            guidelines,
            guidelineLimits: await options.memory.limits(),
            transcript,
            toolResults,
            channelNames,
            now: now(),
        })
    }

    return {
        /**
         * Claims the next turn of one conversation and runs it. Returns `idle` when there is none,
         * and `model_unavailable` without calling the model when the configured model is disabled.
         */
        async run(conversationId: string): Promise<SharedRunOutcome> {
            const claimed = await options.turns.claimNext(conversationId)
            if (claimed === null) return { kind: 'idle' }
            const { run, message } = claimed
            await options.approvals.expireOverdue()
            const principal = principalOf(claimed.author)
            if (principal === null) {
                await options.turns.fail(run)
                return { kind: 'stopped', conversationId }
            }
            const conversation = await options.conversation(principal, conversationId)
            if (conversation === null) {
                await options.turns.fail(run)
                return { kind: 'stopped', conversationId }
            }

            if (claimed.checkpoint?.checkpoint && options.effect) {
                const text = claimed.checkpoint.checkpoint
                await options.turns.complete(run, text)
                return { kind: 'completed', conversationId, text }
            }

            const active = options.settings.current()
            const selection =
                active === undefined
                    ? undefined
                    : resolveAssistantSelection(
                          active,
                          conversation.connectionId,
                          conversation.model
                      )
            if (selection === undefined) {
                // A disabled model needs a manager to choose a replacement. No request is built.
                await options.turns.fail(run)
                return { kind: 'model_unavailable', conversationId }
            }

            const projects = await options.projects(sharedScopeProjectIds(conversation.scope))
            const channelId =
                conversation.scope.kind === 'channel' ? conversation.scope.channelId : null
            const guidelines = (
                await Promise.all(projects.map(project => options.memory.effective(project.id)))
            )
                .flat()
                .filter(entry =>
                    appliesToSharedRequest(entry, {
                        channelId,
                        eligibleChannelIds: channelId === null ? [] : [channelId],
                    })
                )

            // One bounded extraction step over the author's own committed message. It lands for
            // the next turn, so a message never widens its own request.
            if (conversation.scope.kind === 'project' || conversation.scope.kind === 'channel')
                try {
                    await options.memory.extract({
                        conversationId,
                        messageId: message.id,
                        projectId: conversation.scope.projectId,
                        channelIds:
                            conversation.scope.kind === 'channel'
                                ? [conversation.scope.channelId]
                                : null,
                    })
                } catch {
                    // A project rule is a side benefit of the turn, never a condition of its
                    // answer (ADR-106 §11a). A store that cannot write it costs the rule and
                    // must not cost the person their answer.
                }

            const toolResults: { name: string; text: string }[] = []
            const history = await options.turns.historyForRun(run)
            if (history === null) {
                await options.turns.fail(run)
                return { kind: 'stopped', conversationId }
            }
            const transcript = transcriptEntries(history)
            for (let round = 0; round <= maxToolRounds; round += 1) {
                const request = await requestFor(
                    conversation,
                    projects,
                    guidelines,
                    transcript,
                    toolResults
                )
                let reply: SharedModelReply
                try {
                    reply = await leased(run, () =>
                        options.model.complete(request, selection, text =>
                            options.turns.savePartial(run, text)
                        )
                    )
                } catch {
                    await options.turns.fail(run)
                    return { kind: 'stopped', conversationId }
                }
                const calls = reply.toolCalls ?? []
                if (calls.length === 0) {
                    const text =
                        reply.text.length > 0
                            ? reply.text
                            : 'I could not produce an answer for this request.'
                    await options.turns.complete(run, text)
                    return { kind: 'completed', conversationId, text }
                }
                const scope = scopeOf(conversation, projects)
                for (const call of calls) {
                    const effect = sharedToolIsEffect(call.name)
                    const revision = effect ? await options.targetRevision(call, scope) : null
                    const decision = authorizeSharedTool(call.name, call.arguments, scope, revision)
                    if (!decision.ok) {
                        toolResults.push({ name: call.name, text: decision.text })
                        continue
                    }
                    if (effect) {
                        let display: AssistantApprovalSnapshot | null = null
                        if (options.effect) {
                            try {
                                display = await options.effect.capture(
                                    call,
                                    {
                                        ...principal,
                                        admissionCeiling: claimed.author.admissionCeiling,
                                    },
                                    scope,
                                    decision.projectId
                                )
                            } catch {
                                // A refused or unreadable target does not get an approval card.
                            }
                            if (display === null) {
                                toolResults.push({
                                    name: call.name,
                                    text: refusalText(
                                        'that action is unavailable in this conversation.'
                                    ),
                                })
                                continue
                            }
                        }
                        const parked = await options.approvals.request(run, {
                            callId: call.callId,
                            tool: call.name,
                            snapshot: JSON.stringify({
                                name: call.name,
                                arguments: call.arguments,
                                projectId: decision.projectId,
                                targetKey: decision.targetKey,
                                ...(display === null ? {} : { display }),
                            }),
                            targetKey: decision.targetKey,
                            targetRevision: decision.targetRevision,
                        })
                        if (parked === null) {
                            toolResults.push({
                                name: call.name,
                                text: refusalText('that action could not wait for approval.'),
                            })
                            continue
                        }
                        return {
                            kind: 'awaiting_approval',
                            conversationId,
                            position: run.position,
                            callId: call.callId,
                        }
                    }
                    const result = await options.execute(
                        { name: call.name, arguments: call.arguments },
                        scope
                    )
                    const checked = filterSharedToolResult(result.details, scope)
                    if (checked.kind === 'withheld') {
                        toolResults.push({
                            name: call.name,
                            text: refusalText(
                                checked.reason === 'foreign_root'
                                    ? 'that result belongs to a project or channel outside this conversation.'
                                    : 'that result cannot be shown here, because it is not structured data this conversation can check.'
                            ),
                        })
                        continue
                    }
                    toolResults.push({ name: call.name, text: JSON.stringify(checked.value) })
                }
            }
            const truncated =
                'I stopped after several tool steps. Ask again with a narrower request.'
            await options.turns.complete(run, truncated)
            return { kind: 'completed', conversationId, text: truncated }
        },

        /**
         * The author's decision on a parked effect. A session or a key holding
         * `conversation:approve` decides; no principal decides another person's effect.
         */
        decide(
            principal: SharedAssistantPrincipal,
            conversationId: string,
            position: number,
            callId: string,
            allow: boolean
        ) {
            return options.approvals.decide(principal, conversationId, position, callId, allow)
        },

        /** The cards a reader may see for a turn, with no key label or secret. */
        pending(conversationId: string, position: number) {
            return options.approvals.pending(conversationId, position)
        },

        /**
         * Effect admission: rechecks live author, original credential, exact target, pinned
         * revision, lifecycle and the Labs switch, then executes the pinned call. A declined,
         * expired, stale or revoked approval returns a refusal and nothing runs.
         */
        async executeApproved(input: {
            readonly conversationId: string
            readonly position: number
            readonly callId: string
        }): Promise<SharedEffectOutcome> {
            // The card's own turn is the one claim a pending approval may take: it runs the
            // pinned effect, never the model.
            const claimed = await options.turns.claimNext(input.conversationId, {
                allowParked: input.position,
            })
            if (claimed === null || claimed.run.position !== input.position) return { kind: 'gone' }
            const { run } = claimed
            const principal = principalOf(claimed.author)
            if (principal === null) {
                await options.turns.fail(run)
                return { kind: 'gone' }
            }
            const conversation = await options.conversation(principal, input.conversationId)
            if (conversation === null) {
                await options.turns.fail(run)
                return { kind: 'gone' }
            }
            const parked = await options.approvals.read(
                input.conversationId,
                input.position,
                input.callId
            )
            if (parked === null) return { kind: 'gone' }
            const pinned = JSON.parse(parked.snapshot) as {
                readonly name: string
                readonly arguments: Readonly<Record<string, unknown>>
                readonly display?: AssistantApprovalSnapshot
            }
            const projects = await options.projects(sharedScopeProjectIds(conversation.scope))
            const scope = scopeOf(conversation, projects)
            const revision = await options.targetRevision(
                { name: pinned.name, arguments: pinned.arguments },
                scope
            )
            const fresh = authorizeSharedTool(pinned.name, pinned.arguments, scope, revision)
            if (!fresh.ok) {
                if (options.effect) await options.turns.fail(run)
                return { kind: 'refused', reason: fresh.reason, text: fresh.text }
            }

            if (options.effect) {
                if (parked.state !== 'allowed' || pinned.display === undefined) {
                    const text = refusalText('this action was not approved.')
                    await options.turns.complete(run, text)
                    return { kind: 'refused', reason: parked.state, text }
                }
                try {
                    const text = await options.effect.apply(
                        pinned,
                        { ...principal, admissionCeiling: claimed.author.admissionCeiling },
                        scope,
                        pinned.display,
                        run,
                        async () => {
                            const decision = await options.approvals.admit(run, {
                                callId: input.callId,
                                targetKey: fresh.targetKey,
                                targetRevision: fresh.targetRevision,
                                projectId: fresh.projectId,
                            })
                            return decision.kind === 'admitted'
                        }
                    )
                    await options.turns.complete(run, text)
                    return {
                        kind: 'admitted',
                        tool: parked.tool,
                        snapshot: parked.snapshot,
                        decidedBy: parked.decidedByUserId ?? principal.userId,
                        decidedCredentialId: parked.decidedCredentialId,
                    }
                } catch {
                    const text = refusalText(
                        'the approved action could not be completed. Review the project before asking again.'
                    )
                    await options.turns.complete(run, text)
                    return { kind: 'refused', reason: 'failed', text }
                }
            }

            const admitted = await options.approvals.admit(run, {
                callId: input.callId,
                targetKey: fresh.targetKey,
                targetRevision: fresh.targetRevision,
                projectId: fresh.projectId,
            })
            if (admitted.kind === 'gone') return { kind: 'gone' }
            if (admitted.kind === 'refused')
                return {
                    kind: 'refused',
                    reason: admitted.reason,
                    text: refusalText(`this action is no longer approved (${admitted.reason}).`),
                }
            return {
                kind: 'admitted',
                tool: admitted.tool,
                snapshot: admitted.snapshot,
                decidedBy: admitted.decidedBy ?? principal.userId,
                decidedCredentialId: admitted.decidedCredentialId,
            }
        },
    }
}

export type SharedAssistantRuntime = ReturnType<typeof createSharedAssistantRuntime>
