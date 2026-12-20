import type { AssistantUsageSource, AssistantUsageStore } from '@postdot/db'

/**
 * Assistant budget enforcement and token metering (ADR-105 Phase 2, ISSUE-240).
 *
 * Monthly caps are checked before a new turn starts; a turn that would exceed
 * its person's cap or the installation cap never reaches the model. The
 * `automations_paused` kill switch blocks automation runs only, never an
 * interactive chat. `perRunTokenCap` is stored for automation runs (step 2):
 * a single interactive turn's size is only known after the provider answers,
 * so it is metered in the ledger rather than pre-blocked here.
 */

export type AssistantBudgetReason =
    | 'monthly_installation_cap'
    | 'monthly_user_cap'
    | 'automations_paused'

export class AssistantBudgetError extends Error {
    constructor(
        readonly reason: AssistantBudgetReason,
        message: string
    ) {
        super(message)
        this.name = 'AssistantBudgetError'
    }
}

const messages: Record<AssistantBudgetReason, string> = {
    monthly_installation_cap:
        'This month’s assistant budget for this installation is used up. An administrator can raise it in Settings.',
    monthly_user_cap:
        'Your assistant budget for this month is used up. An administrator can raise it in Settings.',
    automations_paused: 'Automations are paused by an administrator.',
}

/** Throws `AssistantBudgetError` when a new turn may not start for this person. */
export async function checkAssistantBudget(
    store: AssistantUsageStore,
    userId: string,
    options: { readonly source: AssistantUsageSource; readonly now?: number } = {
        source: 'chat',
    }
): Promise<void> {
    const budgets = await store.readBudgetSettings()
    if (options.source === 'automation' && budgets.automationsPaused) {
        throw new AssistantBudgetError('automations_paused', messages.automations_paused)
    }
    if (budgets.monthlyInstallationTokenCap === null && budgets.monthlyUserTokenCap === null) {
        return
    }
    const summary = await store.getAssistantUsageSummary({
        userId,
        ...(options.now === undefined ? {} : { now: options.now }),
    })
    if (
        budgets.monthlyInstallationTokenCap !== null &&
        summary.installation.totalTokens >= budgets.monthlyInstallationTokenCap
    ) {
        throw new AssistantBudgetError(
            'monthly_installation_cap',
            messages.monthly_installation_cap
        )
    }
    if (
        budgets.monthlyUserTokenCap !== null &&
        summary.user !== null &&
        summary.user.totalTokens >= budgets.monthlyUserTokenCap
    ) {
        throw new AssistantBudgetError('monthly_user_cap', messages.monthly_user_cap)
    }
}

export interface AssistantTokenCounts {
    readonly inputTokens: number
    readonly outputTokens: number
    readonly totalTokens: number
}

function tokenCount(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Normalizes a provider response's `usage` block (`input`, `output`, cache
 * counts, `totalTokens`) into ledger counts. Missing or malformed usage
 * reads as zeros instead of failing the turn.
 */
export function usageFromModelResponse(usage: unknown): AssistantTokenCounts {
    if (!isRecord(usage)) return { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    const input =
        tokenCount(usage.input) + tokenCount(usage.cacheRead) + tokenCount(usage.cacheWrite)
    const output = tokenCount(usage.output)
    return {
        inputTokens: input,
        outputTokens: output,
        totalTokens: tokenCount(usage.totalTokens) || input + output,
    }
}

export interface AssistantEntryUsage extends AssistantTokenCounts {
    readonly provider: string
    readonly model: string
    /** How many assistant messages carried usage. */
    readonly messages: number
}

/**
 * Sums the usage reported on stored assistant messages (one entry per model
 * response in a pi-durable conversation). Entries without a usage block —
 * error, aborted or deferred responses — contribute nothing.
 */
export function sumAssistantEntryUsage(
    entries: readonly { readonly kind: string; readonly model?: readonly unknown[] }[]
): AssistantEntryUsage {
    let inputTokens = 0
    let outputTokens = 0
    let totalTokens = 0
    let messages = 0
    let provider = ''
    let model = ''
    for (const entry of entries) {
        const message = entry.model?.[0]
        if (!isRecord(message) || message.role !== 'assistant' || !isRecord(message.usage)) {
            continue
        }
        if (
            message.stopReason === 'error' ||
            message.stopReason === 'aborted' ||
            message.stopReason === 'deferred'
        ) {
            continue
        }
        const counts = usageFromModelResponse(message.usage)
        if (counts.totalTokens === 0) continue
        messages++
        inputTokens += counts.inputTokens
        outputTokens += counts.outputTokens
        totalTokens += counts.totalTokens
        if (typeof message.provider === 'string') provider = message.provider
        if (typeof message.model === 'string') model = message.model
    }
    return { inputTokens, outputTokens, totalTokens, provider, model, messages }
}

/** Records one completed turn's model usage; a turn with no reported usage records nothing. */
export async function recordAssistantTurnUsage(
    store: AssistantUsageStore,
    input: {
        readonly userId: string
        readonly projectId?: string | null
        readonly conversationId?: string | null
        readonly source: AssistantUsageSource
        readonly entries: readonly {
            readonly kind: string
            readonly model?: readonly unknown[]
        }[]
    }
): Promise<boolean> {
    const usage = sumAssistantEntryUsage(input.entries)
    if (usage.messages === 0) return false
    await store.recordAssistantUsage({
        userId: input.userId,
        projectId: input.projectId ?? null,
        conversationId: input.conversationId ?? null,
        source: input.source,
        provider: usage.provider || 'unknown',
        model: usage.model || 'unknown',
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
    })
    return true
}
