import { PerformancePanel } from '@/components/performance/performance-panel'
import { formatDate, formatNumber } from '@/lib/format'
import * as m from '@/paraglide/messages.js'

export interface RankedPublication {
    readonly publicationId: string
    readonly postId: string
    readonly title: string | null
    readonly channelId: string
    readonly channelName: string
    readonly publishedAt: number
    readonly signal: {
        readonly label: string
        readonly value: number
    }
}

/** The ranked reading says which signal it used, in the reader's words, not the metric's. */
export function signalLabel(label: string): string {
    switch (label) {
        case 'interactions':
            return m.performance_interactions()
        case 'likes':
            return m.performance_likes()
        case 'comments':
            return m.performance_comments()
        case 'shares':
            return m.performance_shares()
        case 'saved':
            return m.performance_saved()
        case 'clicks':
            return m.performance_clicks()
        case 'views':
            return m.performance_views()
        default:
            return label
    }
}

/**
 * What worked: a ranked list, dividers only, no card per row.
 *
 * One rule ranks it, and each row names the signal it was ranked by, so the reader sees the
 * rule working instead of trusting a number. A post published here with no collected reading
 * is counted at the foot rather than drawn as a zero.
 */
export function TopPanel({
    publications,
    unmeasured,
    collectedAt,
    locale,
    timeZone,
    onOpenPost,
}: {
    readonly publications: readonly RankedPublication[]
    readonly unmeasured: number
    readonly collectedAt: number | null
    readonly locale: string
    readonly timeZone: string
    readonly onOpenPost: (postId: string) => void
}) {
    return (
        <PerformancePanel
            title={m.performance_what_worked_heading()}
            qualifier={m.performance_ranked_note()}>
            {publications.length === 0 ? (
                <p className="py-6 text-sm">{m.performance_empty_title()}</p>
            ) : (
                <ol className="flex flex-col">
                    {publications.map((publication, index) => (
                        <li
                            key={publication.publicationId}
                            className="flex min-w-0 items-baseline gap-3 border-t border-border py-2.5 first:border-t-0 first:pt-0">
                            <span className="w-5 shrink-0 text-xs text-muted-foreground tabular-nums">
                                {formatNumber(index + 1, locale)}
                            </span>
                            <div className="min-w-0 flex-1">
                                <button
                                    type="button"
                                    onClick={() => onOpenPost(publication.postId)}
                                    className="block max-w-full truncate text-start text-sm hover:underline">
                                    {publication.title ?? publication.publicationId}
                                </button>
                                <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                                    <span>{publication.channelName}</span>
                                    <span>
                                        {formatDate(publication.publishedAt, timeZone, locale)}
                                    </span>
                                    {collectedAt === null ? null : (
                                        <span>
                                            {m.performance_as_collected({
                                                date: formatDate(collectedAt, timeZone, locale),
                                            })}
                                        </span>
                                    )}
                                </p>
                            </div>
                            <p className="shrink-0 text-sm tabular-nums">
                                {formatNumber(publication.signal.value, locale)}{' '}
                                <span className="text-xs text-muted-foreground">
                                    {signalLabel(publication.signal.label)}
                                </span>
                            </p>
                        </li>
                    ))}
                </ol>
            )}
            {unmeasured > 0 ? (
                <p className="mt-2 border-t border-border pt-2 text-xs text-muted-foreground">
                    {m.performance_unmeasured_posts({ count: formatNumber(unmeasured, locale) })}
                </p>
            ) : null}
        </PerformancePanel>
    )
}
