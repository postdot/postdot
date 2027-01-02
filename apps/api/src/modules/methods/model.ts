import type { AssistantUsageStore } from '@postdot/db'

import { createModelAccess } from '../assistant/provider'
import {
    resolveAssistantSelection,
    type AssistantActiveConfig,
    type AssistantProviderConfig,
} from '../assistant/settings'
import { checkAssistantBudget, usageFromModelResponse } from '../assistant/usage'

/** One text from the model of a conversation, without its conversation. */

export class AssistantModelError extends Error {
    constructor() {
        super('The model did not answer')
    }
}

export interface ModelChoice {
    readonly connectionId: string
    readonly model: string
}

export function createWriter(options: {
    readonly settings: { current(): AssistantActiveConfig | undefined } | undefined
    readonly usage: AssistantUsageStore
    readonly now: () => number
}) {
    /** The model that was chosen, or the usual one; undefined when none is set up. */
    function configOf(choice?: ModelChoice): AssistantProviderConfig | undefined {
        const active = options.settings?.current()
        if (active === undefined) return undefined
        return (
            (choice === undefined
                ? undefined
                : resolveAssistantSelection(active, choice.connectionId, choice.model)) ??
            resolveAssistantSelection(active, active.defaultConnectionId, active.defaultModel)
        )
    }

    return {
        ready: () => configOf() !== undefined,
        writer(userId: string, choice?: ModelChoice) {
            const config = configOf(choice)
            if (config === undefined) return null
            return async (system: string, user: string): Promise<string> => {
                await checkAssistantBudget(options.usage, userId, {
                    source: 'composer',
                    now: options.now(),
                })
                const access = await createModelAccess(config)
                const effort = (['minimal', 'low'] as const).find(level =>
                    access.reasoningLevels.includes(level)
                )
                const result = await access.models.completeSimple(
                    access.model,
                    {
                        systemPrompt: system,
                        messages: [{ role: 'user', content: user, timestamp: Date.now() }],
                    },
                    {
                        signal: AbortSignal.timeout(60_000),
                        maxTokens: 6_000,
                        ...(effort === undefined ? {} : { reasoning: effort }),
                    }
                )
                const counts = usageFromModelResponse(result.usage)
                if (counts.totalTokens > 0)
                    await options.usage.recordAssistantUsage({
                        userId,
                        source: 'composer',
                        provider: config.provider,
                        model: config.model,
                        ...counts,
                    })
                if (result.stopReason === 'error' || result.stopReason === 'aborted')
                    throw new AssistantModelError()
                return result.content
                    .flatMap(part => (part.type === 'text' ? [part.text] : []))
                    .join('')
            }
        },
    }
}

export type MethodWriter = ReturnType<typeof createWriter>
