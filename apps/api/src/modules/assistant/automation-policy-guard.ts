import type { AgenticAutomationAction } from '@postdot/db'

import { assistantAllTools } from './assistant-tools'
import { designWriteToolNames } from './design-tools'
import { generateImageToolName } from './image-tools'
import { openToolsName } from './tool-loading'
import { generateVideoToolName } from './video-tools'
import { webFetchToolName, webSearchToolName } from './web-tools'

/**
 * The mid-run tool-level enforcement for agentic automation runs (issue 573
 * step 4). The runner's mission text only steers the model; this guard
 * decides, before any mutating tool executes, whether the call stays inside
 * the automation's live grant:
 *
 * - the granted action classes (`draft`, `schedule`, `publish`,
 *   `reply_comments`) — read-only tools always pass and never count;
 * - the channel scope, when the automation names channels;
 * - the per-run mutating-action cap;
 * - the installation kill switch and the automation's own status, re-read
 *   from storage before every mutating call, so pausing mid-run or revoking
 *   a grant stops the very next call.
 *
 * A refusal is returned to the model as the tool result and no side effect
 * runs. Granted mutating calls are counted once per tool-call id (a durable
 * replay of the same call never counts twice) and recorded so the runtime
 * can let them execute without parking for human approval: the grant the
 * owner saved at setup is the approval for these classes.
 *
 * Fail closed throughout: unknown tools, mutating tools outside the four
 * classes, unreadable live state and unresolvable channel scope all refuse.
 * The guard is deliberately not durable — an automation run lives in one
 * process turn, like the executor that drives it.
 */

export interface AutomationPolicyCall {
    readonly id: string
    readonly name: string
    readonly arguments: Record<string, unknown>
}

/** The slice of the stored automation the guard re-reads before each mutating call. */
export interface LiveAutomationGrant {
    readonly status: 'active' | 'paused'
    readonly allowedActions: readonly AgenticAutomationAction[]
    readonly channelIds: readonly string[] | null
    readonly maxActionsPerRun: number
}

export type AutomationPolicyDecision =
    | {
          readonly kind: 'allow'
          readonly action: AgenticAutomationAction | null
          readonly counted: boolean
      }
    | {
          readonly kind: 'block'
          readonly action: AgenticAutomationAction | null
          readonly reason: string
      }

export interface BlockedAutomationAttempt {
    readonly toolName: string
    readonly action: AgenticAutomationAction | null
    readonly reason: string
}

/**
 * Resolves the channel ids a mutating call targets, for tools whose
 * arguments name publications or posts instead of channels. Returns null
 * when the targets cannot be resolved; a scoped automation then refuses.
 */
export type AutomationChannelResolver = (
    call: AutomationPolicyCall
) => Promise<readonly string[] | null>

export interface AutomationPolicyGuardOptions {
    readonly automationId: string
    readonly projectId: string
    /** Re-reads the stored automation; null when it no longer exists. */
    readonly readAutomation: () => Promise<LiveAutomationGrant | null>
    /** Re-reads the installation kill switch; absent means no reader is wired. */
    readonly readAutomationsPaused?: () => Promise<boolean>
    readonly resolveChannelIds?: AutomationChannelResolver
}

/** Mutating tools and the automation action class each one belongs to. */
const toolActionClasses: Readonly<Record<string, AgenticAutomationAction>> = {
    create_draft: 'draft',
    duplicate_post: 'draft',
    attach_media: 'draft',
    edit_design: 'draft',
    export_design: 'draft',
    schedule_publications: 'schedule',
    submit_for_approval: 'schedule',
    mark_published: 'publish',
    retry_failed: 'publish',
    approve_publication_request: 'publish',
    add_post_comment: 'reply_comments',
}

const actionVerb: Record<AgenticAutomationAction, string> = {
    draft: 'create drafts',
    schedule: 'schedule posts',
    publish: 'publish posts',
    reply_comments: 'reply to comments',
}

const toolSpecs = new Map(assistantAllTools.map(tool => [tool.name, tool]))

type ToolClass = AgenticAutomationAction | 'mutating' | 'read-only' | 'unknown'

/**
 * Read-only tools registered outside `assistantAllTools`: the web reads
 * (SPEC-019) and the memory listing. Their write siblings stay unknown to
 * the guard and are refused in automation runs.
 */
const extraReadOnlyTools: ReadonlySet<string> = new Set([
    webSearchToolName,
    webFetchToolName,
    'list_memories',
    openToolsName,
])

/**
 * Classifies a tool for automation enforcement: its action class when it
 * mutates inside a granted class, `mutating` when it mutates outside the
 * four classes, `read-only` when it never mutates, `unknown` when the
 * automation harness does not know the tool at all.
 */
export function classifyAutomationTool(name: string): ToolClass {
    // Image and video generation spend provider credits per call. Both stay out of
    // unattended runs entirely: fail closed as a mutating tool outside the grants.
    if (name === generateImageToolName || name === generateVideoToolName) return 'mutating'
    const mapped = toolActionClasses[name]
    if (mapped !== undefined) return mapped
    if (extraReadOnlyTools.has(name)) return 'read-only'
    const spec = toolSpecs.get(name)
    if (spec === undefined) return 'unknown'
    return spec.write === true ? 'mutating' : 'read-only'
}

/** Channel ids named directly in the call arguments, when it names any. */
function directChannelIds(args: Record<string, unknown>): readonly string[] {
    const ids: string[] = []
    if (typeof args.channelId === 'string' && args.channelId.length > 0) ids.push(args.channelId)
    for (const field of ['channelIds', 'channels'] as const) {
        const value = args[field]
        if (!Array.isArray(value)) continue
        for (const item of value) {
            if (typeof item === 'string' && item.length > 0) ids.push(item)
        }
    }
    return ids
}

export class AutomationPolicyGuard {
    readonly automationId: string
    readonly projectId: string
    private readonly readAutomation: AutomationPolicyGuardOptions['readAutomation']
    private readonly readAutomationsPaused:
        | AutomationPolicyGuardOptions['readAutomationsPaused']
        | undefined
    private readonly resolveChannelIds: AutomationChannelResolver | undefined
    private readonly countedCallIds = new Set<string>()
    private readonly blocked: BlockedAutomationAttempt[] = []

    constructor(options: AutomationPolicyGuardOptions) {
        this.automationId = options.automationId
        this.projectId = options.projectId
        this.readAutomation = options.readAutomation
        this.readAutomationsPaused = options.readAutomationsPaused
        this.resolveChannelIds = options.resolveChannelIds
    }

    /** Mutating actions counted so far in this run. */
    get mutatingActionsCount(): number {
        return this.countedCallIds.size
    }

    /** Every refused mutating attempt, in order, for the run trace. */
    get blockedAttempts(): readonly BlockedAutomationAttempt[] {
        return this.blocked
    }

    /** Whether this exact tool call was allowed and counted by the guard. */
    allows(callId: string): boolean {
        return this.countedCallIds.has(callId)
    }

    /** Records a refusal the runtime raised outside `check` (project scope). */
    noteBlocked(call: AutomationPolicyCall, reason: string): void {
        this.blocked.push({
            toolName: call.name,
            action: actionOf(classifyAutomationTool(call.name)),
            reason,
        })
    }

    /**
     * Decides one tool call. Read-only calls pass without any live read.
     * Mutating calls re-read the grant first; an optional per-call resolver
     * overrides the guard's own for channel resolution (the runtime supplies
     * one backed by the owner's API access).
     */
    async check(
        call: AutomationPolicyCall,
        resolveChannelIds: AutomationChannelResolver | undefined = this.resolveChannelIds
    ): Promise<AutomationPolicyDecision> {
        if (call.name === generateImageToolName) {
            return this.block(
                call,
                null,
                'Not done: image generation spends provider credits, so it is refused in an automation run. Nothing was generated.'
            )
        }
        if (call.name === generateVideoToolName) {
            return this.block(
                call,
                null,
                'Not done: video generation spends provider credits, so it is refused in an automation run. Nothing was queued.'
            )
        }
        const toolClass = classifyAutomationTool(call.name)
        if (toolClass === 'read-only') return { kind: 'allow', action: null, counted: false }

        const action = actionOf(toolClass)
        const live = await this.readLive()
        if ('refusal' in live) return this.block(call, action, live.refusal)
        const grant = live.grant

        if (toolClass === 'unknown' || toolClass === 'mutating') {
            return this.block(
                call,
                null,
                'Not done: this tool changes things outside the actions granted to this automation, so it is refused in an automation run. Nothing was changed.'
            )
        }
        if (!grant.allowedActions.includes(toolClass)) {
            const granted =
                grant.allowedActions.length === 0
                    ? 'nothing'
                    : grant.allowedActions.map(item => actionVerb[item]).join('; ')
            return this.block(
                call,
                toolClass,
                `Not done: this automation may not ${actionVerb[toolClass]}; the “${toolClass}” action is not granted to it (granted: ${granted}). Refused without changes.`
            )
        }

        // A design belongs to the project and reaches no channel by itself.
        if (grant.channelIds !== null && !designWriteToolNames.has(call.name)) {
            const targets = await this.channelTargets(call, grant.channelIds, resolveChannelIds)
            if (targets === null) {
                return this.block(
                    call,
                    toolClass,
                    'Not done: the channels this call targets are outside this automation’s scope or cannot be verified as inside it, so it is refused. Nothing was changed.'
                )
            }
        }

        if (this.countedCallIds.has(call.id)) {
            return { kind: 'allow', action: toolClass, counted: false }
        }
        if (this.countedCallIds.size >= grant.maxActionsPerRun) {
            return this.block(
                call,
                toolClass,
                `Not done: this run already used its ${grant.maxActionsPerRun} action limit, so this call is refused. Nothing was changed.`
            )
        }
        this.countedCallIds.add(call.id)
        return { kind: 'allow', action: toolClass, counted: true }
    }

    private async readLive(): Promise<
        { readonly grant: LiveAutomationGrant } | { readonly refusal: string }
    > {
        let grant: LiveAutomationGrant | null
        try {
            grant = await this.readAutomation()
        } catch {
            return {
                refusal:
                    'Not done: this automation’s current grant could not be read, so the call is refused. Nothing was changed.',
            }
        }
        if (grant === null || grant.status !== 'active') {
            return {
                refusal:
                    'Not done: this automation was paused mid-run, so further changes are refused. Summarize what happened instead of acting.',
            }
        }
        if (this.readAutomationsPaused !== undefined) {
            let paused: boolean
            try {
                paused = await this.readAutomationsPaused()
            } catch {
                return {
                    refusal:
                        'Not done: the installation automation switch could not be read, so the call is refused. Nothing was changed.',
                }
            }
            if (paused) {
                return {
                    refusal:
                        'Not done: automations are paused installation-wide by an administrator, so further changes are refused. Nothing was changed.',
                }
            }
        }
        return { grant }
    }

    /**
     * The channel ids this call targets when every one is provably in scope,
     * else null. Direct ids in scope pass without a resolver; anything else
     * needs the resolver to prove scope.
     */
    private async channelTargets(
        call: AutomationPolicyCall,
        scopedChannelIds: readonly string[],
        resolveChannelIds: AutomationChannelResolver | undefined
    ): Promise<readonly string[] | null> {
        const allowed = new Set(scopedChannelIds)
        const direct = directChannelIds(call.arguments)
        if (direct.length > 0 && direct.every(id => allowed.has(id))) return direct
        if (resolveChannelIds === undefined) return null
        let resolved: readonly string[] | null
        try {
            resolved = await resolveChannelIds(call)
        } catch {
            return null
        }
        if (resolved === null || resolved.length === 0) return null
        return resolved.every(id => allowed.has(id)) ? resolved : null
    }

    private block(
        call: AutomationPolicyCall,
        action: AgenticAutomationAction | null,
        reason: string
    ): AutomationPolicyDecision {
        this.blocked.push({ toolName: call.name, action, reason })
        return { kind: 'block', action, reason }
    }
}

function actionOf(toolClass: ToolClass): AgenticAutomationAction | null {
    return toolClass === 'draft' ||
        toolClass === 'schedule' ||
        toolClass === 'publish' ||
        toolClass === 'reply_comments'
        ? toolClass
        : null
}

export function createAutomationPolicyGuard(
    options: AutomationPolicyGuardOptions
): AutomationPolicyGuard {
    return new AutomationPolicyGuard(options)
}
