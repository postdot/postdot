import { cn } from '@postdot/ui/lib/utils'

import { strictestTextMeasure } from '@/lib/composer-content-limits'
import type { countComposerText, getComposerTextFields } from '@/lib/composer-text-constraints'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** Short limits are always worth seeing; long ones only once the text approaches them. */
const ALWAYS_SHOWN_LIMIT = 500
const APPROACHING_RATIO = 0.8

/**
 * One counter for the strictest limit, shown only when it can matter (ADR-103 §1, audit P6):
 * never two counters, never "graphemes", never a limit nobody can reach.
 *
 * `channelName` names the channel whose limit applies when the text is shared with several
 * channels, so a warning says whose rule it is instead of appearing out of nowhere.
 */
export function PublicationTextCount({
    id,
    result,
    constraint,
    channelName,
}: {
    readonly id: string
    readonly result: ReturnType<typeof countComposerText>
    readonly constraint: NonNullable<ReturnType<typeof getComposerTextFields>['body']>
    readonly channelName?: string
}) {
    const { locale } = useLanguage()
    const measure = strictestTextMeasure(result, constraint)
    if (measure === null) return null
    const { count, limit } = measure
    if (!result.invalid && limit > ALWAYS_SHOWN_LIMIT && count < limit * APPROACHING_RATIO) {
        return null
    }
    return (
        <div className="px-4 pb-3">
            <p
                id={id}
                data-composer-text-count="true"
                className={cn(
                    'text-xs tabular-nums',
                    result.invalid ? 'text-destructive-foreground' : 'text-muted-foreground'
                )}>
                {channelName === undefined
                    ? m.composer_character_count({
                          count: formatNumber(count, locale),
                          limit: formatNumber(limit, locale),
                      })
                    : m.composer_character_count_channel({
                          channel: channelName,
                          count: formatNumber(count, locale),
                          limit: formatNumber(limit, locale),
                      })}
            </p>
        </div>
    )
}
