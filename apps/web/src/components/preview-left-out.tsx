import type { ContentExclusion } from '@postdot/core'

import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * One quiet line naming what this channel will not publish, read from the same rules the
 * publish validation compiles (ADR-103 §8, ADR-091). Nothing is shown when everything
 * publishes, and the line never explains a mechanism: it names the consequence.
 */
export function PreviewLeftOut({
    exclusions,
}: {
    readonly exclusions: readonly ContentExclusion[]
}) {
    const { locale } = useLanguage()
    if (exclusions.length === 0) return null

    const items = exclusions.map(exclusion => {
        if (exclusion.kind === 'text_over_limit') {
            return m.preview_left_out_text(
                {
                    count: formatNumber(exclusion.count - exclusion.limit, locale),
                    limit: formatNumber(exclusion.limit, locale),
                },
                { locale }
            )
        }
        // Every message of a thread is its own post, so the line names the message whose own
        // attachments go past its limit.
        const number =
            exclusion.threadPosition === null
                ? null
                : formatNumber(exclusion.threadPosition + 2, locale)
        if (exclusion.kind === 'media_over_limit') {
            return number === null
                ? m.preview_left_out_media(
                      {
                          count: formatNumber(exclusion.dropped, locale),
                          limit: formatNumber(exclusion.limit, locale),
                      },
                      { locale }
                  )
                : m.preview_left_out_media_message(
                      {
                          count: formatNumber(exclusion.dropped, locale),
                          limit: formatNumber(exclusion.limit, locale),
                          number,
                      },
                      { locale }
                  )
        }
        return number === null
            ? m.preview_left_out_format(
                  { count: formatNumber(exclusion.dropped, locale) },
                  { locale }
              )
            : m.preview_left_out_format_message(
                  { count: formatNumber(exclusion.dropped, locale), number },
                  { locale }
              )
    })

    return (
        <p
            data-preview-left-out="true"
            className="mt-2 px-1 text-xs text-muted-foreground text-pretty">
            <span className="font-medium">{m.preview_left_out_label({}, { locale })}</span>{' '}
            {new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(items)}
        </p>
    )
}
