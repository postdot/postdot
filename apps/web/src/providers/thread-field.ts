import { splitThreadText } from '@postdot/core'

import * as m from '@/paraglide/messages.js'

import type { ProviderFieldDefinition } from './contract'
import type { ThreadMeasurement } from './thread-control'

export function threadField(
    provider: string,
    revisions: readonly string[],
    measure: ThreadMeasurement,
    inlineFields: readonly string[] = [],
    /** One message's attachment count, from the provider package that declares it. */
    maxMedia?: number
): ProviderFieldDefinition {
    return {
        kind: `provider:${provider}:thread`,
        path: '/thread',
        inlineFields,
        maxMedia,
        // The platform's own counting, so the split cuts exactly where publishing would.
        splitText: text => {
            const { limit, unit } = measure('')
            return splitThreadText(text, {
                measure: { count: value => measure(value).count, unit, limit },
            })
        },
        label: locale => m.thread_title({}, { locale }),
        supports(profile) {
            if (!profile || typeof profile !== 'object' || !('execution' in profile)) return false
            const execution = profile.execution as Record<string, unknown> | null
            return (
                execution?.kind === 'built_in' &&
                execution.contractId === provider &&
                revisions.includes(String(execution.revision))
            )
        },
        loadControl: () =>
            import('./thread-control').then(module => module.threadControl(measure, maxMedia)),
        summarize: value =>
            Array.isArray(value)
                ? value
                      .map(
                          (item, index) =>
                              `${index + 2}. ${typeof item?.text === 'string' ? item.text : ''}`
                      )
                      .join('\n\n')
                : '',
    }
}
