import { formatBytes } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** How far a backup, a check or a restore is: one sentence, one line, and real sizes. */
export function BackupProgress({
    doneBytes,
    label,
    totalBytes,
}: {
    readonly doneBytes: number
    readonly label: string
    readonly totalBytes: number
}) {
    const { locale } = useLanguage()
    const known = totalBytes > 0
    const percent = known ? Math.min(100, Math.round((doneBytes / totalBytes) * 100)) : 0
    const amount = known
        ? m.backups_progress_label({
              done: formatBytes(Math.min(doneBytes, totalBytes), locale),
              total: formatBytes(totalBytes, locale),
          })
        : null
    return (
        <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
                <span aria-live="polite" className="font-medium">
                    {label}
                </span>
                {amount ? (
                    <span className="text-xs text-muted-foreground tabular-nums">{amount}</span>
                ) : null}
            </div>
            <div
                role="progressbar"
                aria-label={label}
                {...(known
                    ? {
                          'aria-valuemin': 0,
                          'aria-valuemax': 100,
                          'aria-valuenow': percent,
                          'aria-valuetext': amount ?? undefined,
                      }
                    : {})}
                className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
                <div
                    className={
                        known
                            ? 'h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none'
                            : 'h-full w-1/4 animate-pulse rounded-full bg-primary motion-reduce:animate-none'
                    }
                    style={known ? { width: `${Math.max(percent, 2)}%` } : undefined}
                />
            </div>
        </div>
    )
}
