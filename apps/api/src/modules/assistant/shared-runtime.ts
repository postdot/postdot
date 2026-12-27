import {
    appliesToSharedRequest,
    parseAssistantReferences,
    readAssistantBlock,
    sharedScopeProjectIds,
    type AssistantBlock,
    type ProjectGuideline,
    type AssistantApprovalSnapshot,
    type SharedConversationScope,
} from '@postdot/core'
import type {
    AssistantUsageStore,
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
    rememberProjectRuleToolName,
    sharedToolIsEffect,
    sharedToolsOfSubject,
    type SharedToolScope,
} from './shared-tools'
import { openToolsName } from './tool-loading'
import { AssistantBudgetError, checkAssistantBudget, usageFromModelResponse } from './usage'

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
    /** The provider response's usage block, when it reports one. */
    readonly usage?: unknown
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
        onPartial: (content: string) => Promise<boolean | null>,
        conversationId: string,
        /** Waiting tools this turn asked for, by name. */
        openedTools: ReadonlySet<string>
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
 * request from the allowlist in `shared-context.ts`, runs author-bound tools (recording a
 * project rule through `remember_project_rule` when the model grounds one in the author's own
 * message), and parks an effect for the turn's author before it can change anything.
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
    /** Token ledger and budget caps; absent disables metering and caps. */
    readonly usage?: AssistantUsageStore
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
        scope: SharedToolScope,
        author: SharedEffectAuthor
    ) => Promise<{ readonly text: string; readonly details?: unknown }>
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
        toolResults: readonly { readonly name: string; readonly text: string }[],
        eligibleChannelIds: readonly string[],
        currentMessageId: string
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
            eligibleChannelIds,
            currentMessageId,
            channelNames,
            now: now(),
        })
    }

    /**
     * Channels whose rules apply to a project-scope turn (SPEC-021): the channels the
     * triggering request itself makes eligible, by a server-resolved channel reference or by
     * naming the channel. Derived here from the author's message, never from model output.
     * A cross-project turn reads general rules only.
     */
    async function eligibleChannelsFor(
        conversation: SharedConversationView,
        projects: readonly NamedProject[],
        messageText: string
    ): Promise<readonly string[]> {
        if (conversation.scope.kind === 'channel') return [conversation.scope.channelId]
        if (conversation.scope.kind !== 'project' || projects[0] === undefined) return []
        const project = projects[0]
        const eligible = new Set(
            parseAssistantReferences(messageText)
                .filter(
                    reference => reference.kind === 'channel' && reference.projectId === project.id
                )
                .map(reference => reference.id)
        )
        // Exact names only: a channel named "news" is not named by "breaking-news". Tokens are
        // whitespace-separated words with edge punctuation trimmed, so a multi-word channel
        // name matches as a whole phrase and nothing matches by substring.
        const tokens = messageText
            .toLocaleLowerCase()
            .split(/\s+/u)
            .map(token => token.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gu, ''))
            .filter(token => token !== '')
        for (const channel of await options.channels(project.id)) {
            const name = channel.name.toLocaleLowerCase()
            const named =
                tokens.some(token => token === name) ||
                tokens.some((_, index) => {
                    const words = name.split(/\s+/u).length
                    return tokens.slice(index, index + words).join(' ') === name
                })
            if (named) eligible.add(channel.id)
        }
        return [...eligible]
    }

    /**
     * Runs one `remember_project_rule` call. The save is grounded in the turn's triggering
     * message and nothing else: the cited message must be that message, the store re-reads it
     * by id and copies its excerpt itself, and the statement passes the length and credential
     * checks. The statement text itself is model-written and cannot be verified against the
     * message across languages, so a save is accepted only before this turn has ingested any
     * tool result: once the model has read content other people wrote, an instruction planted
     * there could otherwise be restated as the author's rule. Style-only judgment (no personal
     * data) is the model's, per ADR-106 §11a.
     */
    async function recordProjectRule(
        call: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> },
        projectId: string,
        scope: SharedToolScope,
        author: SharedEffectAuthor,
        message: { readonly id: string },
        ingestedToolResult: boolean
    ): Promise<string> {
        if (ingestedToolResult)
            return refusalText(
                'a project rule must come straight from the author’s message, before any tool results. This turn already used tool results, so do not save a rule now; the author can state it again in a new message, or an editor can add it in project settings.'
            )
        const grounding = refusalText(
            'a project rule needs something the author said in this message.'
        )
        // A cited message must be this turn's triggering message. An omitted citation binds to
        // that same message, because the tool only ever runs inside its author's turn.
        if (
            call.arguments.basisMessageId !== undefined &&
            call.arguments.basisMessageId !== message.id
        )
            return grounding
        const topic = call.arguments.topic
        const statement = call.arguments.statement
        if (typeof topic !== 'string' || topic === '' || typeof statement !== 'string')
            return refusalText('name a topic and write the rule in one short statement.')
        const wanted = Array.isArray(call.arguments.channels)
            ? call.arguments.channels.filter(
                  (value): value is string => typeof value === 'string' && value.trim() !== ''
              )
            : []
        if (call.arguments.channels !== undefined && !Array.isArray(call.arguments.channels))
            return refusalText('name channels of that project, or none.')
        const available = await options.channels(projectId)
        const channelIds: string[] = []
        for (const entry of wanted) {
            const match =
                available.find(channel => channel.id === entry) ??
                available.find(
                    channel => channel.name.toLocaleLowerCase() === entry.trim().toLocaleLowerCase()
                )
            if (match === undefined)
                return refusalText(
                    `no channel ${entry} in that project. Name channels of the project.`
                )
            channelIds.push(match.id)
        }
        const confined = scope.channelId
        if (confined !== null && channelIds.some(id => id !== confined))
            return refusalText(
                'this conversation covers one channel. Start a conversation for the other channel.'
            )
        const recorded = await options.memory.recordRule({
            conversationId: scope.conversationId,
            messageId: message.id,
            authorId: author.userId,
            projectId,
            topic,
            statement,
            channelIds: confined !== null ? [confined] : channelIds,
        })
        if (recorded.kind === 'refused') {
            if (recorded.reason === 'not_the_author') return grounding
            if (recorded.reason === 'outside_scope')
                return refusalText('that project is not part of this conversation.')
            if (recorded.reason === 'not_an_editor')
                return refusalText(
                    'you can read that project but not change its rules. Ask someone who edits it.'
                )
            if (recorded.reason === 'invalid_statement')
                return refusalText(
                    'keep the rule under 300 characters and without passwords, keys or tokens.'
                )
            if (recorded.reason === 'invalid_topic')
                return refusalText('choose a topic for the rule.')
            if (recorded.reason === 'invalid_channels')
                return refusalText('name up to 10 channels of that project.')
            return refusalText(
                'the project guidelines are full. An editor can merge or remove one.'
            )
        }
        const saved =
            recorded.duplicate === true
                ? `That rule is already saved for this project: ${recorded.entry.statement}`
                : `Saved for this project: ${recorded.entry.statement}`
        return recorded.replaced === null
            ? saved
            : `${saved} It replaces an earlier rule on the same topic.`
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

            // Budget caps gate the turn before any model spend (ADR-105 Phase 2).
            if (options.usage !== undefined) {
                try {
                    await checkAssistantBudget(options.usage, principal.userId, {
                        source: 'chat',
                    })
                } catch (error) {
                    if (!(error instanceof AssistantBudgetError)) throw error
                    await options.turns.complete(run, error.message)
                    return { kind: 'completed', conversationId, text: error.message }
                }
            }

            const projects = await options.projects(sharedScopeProjectIds(conversation.scope))
            const channelId =
                conversation.scope.kind === 'channel' ? conversation.scope.channelId : null
            const eligibleChannelIds = await eligibleChannelsFor(
                conversation,
                projects,
                message.content
            )
            const guidelines = (
                await Promise.all(projects.map(project => options.memory.effective(project.id)))
            )
                .flat()
                .filter(entry =>
                    appliesToSharedRequest(entry, {
                        channelId,
                        eligibleChannelIds,
                    })
                )

            const toolResults: { name: string; text: string }[] = []
            // Display-tool blocks ride along with the answer so clients that
            // render them (Studio panel, phone) can show the rich card; the
            // committed text stays the fallback for every other client.
            const blocks: AssistantBlock[] = []
            // Once a shown tool result enters this turn, the model has read content other
            // people wrote there. A project rule may then no longer be saved in this turn:
            // it must come straight from the author's message (ADR-106 section 11a).
            let ingestedToolResult = false
            const history = await options.turns.historyForRun(run)
            if (history === null) {
                await options.turns.fail(run)
                return { kind: 'stopped', conversationId }
            }
            const transcript = transcriptEntries(history)
            const openedTools = new Set<string>()
            let rounds = maxToolRounds
            for (let round = 0; round <= rounds; round += 1) {
                const request = await requestFor(
                    conversation,
                    projects,
                    guidelines,
                    transcript,
                    toolResults,
                    eligibleChannelIds,
                    message.id
                )
                let reply: SharedModelReply
                try {
                    reply = await leased(run, () =>
                        options.model.complete(
                            request,
                            selection,
                            text => options.turns.savePartial(run, text),
                            conversationId,
                            openedTools
                        )
                    )
                } catch {
                    await options.turns.fail(run)
                    return { kind: 'stopped', conversationId }
                }
                if (options.usage !== undefined && reply.usage !== undefined) {
                    const counts = usageFromModelResponse(reply.usage)
                    if (counts.totalTokens > 0) {
                        await options.usage
                            .recordAssistantUsage({
                                userId: principal.userId,
                                projectId:
                                    conversation.scope.kind === 'private'
                                        ? null
                                        : conversation.scope.kind === 'cross_project'
                                          ? (conversation.scope.projectIds[0] ?? null)
                                          : conversation.scope.projectId,
                                conversationId,
                                source: 'chat',
                                provider: selection.provider,
                                model: selection.model,
                                ...counts,
                            })
                            .catch(() => undefined)
                    }
                }
                const calls = reply.toolCalls ?? []
                if (calls.length === 0) {
                    const text =
                        reply.text.length > 0
                            ? reply.text
                            : 'I could not produce an answer for this request.'
                    await options.turns.complete(run, text, blocks.length > 0 ? blocks : undefined)
                    return { kind: 'completed', conversationId, text }
                }
                const scope = scopeOf(conversation, projects)
                const openedBefore = openedTools.size
                for (const call of calls) {
                    if (call.name === openToolsName) {
                        const names = sharedToolsOfSubject(call.arguments.subject)
                        for (const name of names) openedTools.add(name)
                        toolResults.push({
                            name: call.name,
                            text:
                                names.length === 0
                                    ? refusalText('there are no tools for that subject here.')
                                    : `You now have ${names.join(', ')}.`,
                        })
                        continue
                    }
                    const effect = sharedToolIsEffect(call.name)
                    const decision = authorizeSharedTool(call.name, call.arguments, scope)
                    if (!decision.ok) {
                        toolResults.push({ name: call.name, text: decision.text })
                        continue
                    }
                    if (call.name === rememberProjectRuleToolName) {
                        // Project memory saves at once, with no approval card: Studio shows a
                        // saved note with Undo, and any project editor can undo, edit or
                        // delete the entry later.
                        try {
                            toolResults.push({
                                name: call.name,
                                text: await recordProjectRule(
                                    call,
                                    decision.projectId,
                                    scope,
                                    {
                                        ...principal,
                                        admissionCeiling: claimed.author.admissionCeiling,
                                    },
                                    message,
                                    ingestedToolResult
                                ),
                            })
                        } catch {
                            toolResults.push({
                                name: call.name,
                                text: refusalText('that rule could not be saved just now.'),
                            })
                        }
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
                            // No target revision is pinned: drift after approval is enforced by
                            // each tool's verifyPinned check at execution, not by the card.
                            targetRevision: null,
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
                        scope,
                        { ...principal, admissionCeiling: claimed.author.admissionCeiling }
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
                    const shownBlock = readAssistantBlock(
                        checked.value !== null &&
                            typeof checked.value === 'object' &&
                            !Array.isArray(checked.value)
                            ? (checked.value as { block?: unknown }).block
                            : undefined
                    )
                    if (shownBlock !== undefined && blocks.length < 10) blocks.push(shownBlock)
                    toolResults.push({ name: call.name, text: JSON.stringify(checked.value) })
                    ingestedToolResult = true
                }
                // Asking for tools is not a step of the work. It adds each subject once, so this ends.
                if (openedTools.size > openedBefore) rounds += 1
            }
            const truncated =
                'I stopped after several tool steps. Ask again with a narrower request.'
            await options.turns.complete(run, truncated, blocks.length > 0 ? blocks : undefined)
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
         * Effect admission: rechecks live author, original credential, exact target, lifecycle
         * and the Labs switch, then executes the pinned call. Drift between approval and
         * execution is enforced inside each tool by its verifyPinned check against the pinned
         * snapshot. A declined, expired or revoked approval returns a refusal and nothing runs.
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
            const fresh = authorizeSharedTool(pinned.name, pinned.arguments, scope)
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
                                targetRevision: null,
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
                targetRevision: null,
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
