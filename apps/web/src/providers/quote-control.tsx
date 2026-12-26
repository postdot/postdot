import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { useQuery } from '@tanstack/react-query'

import { api } from '@/lib/api'
import { createDateTimeFormatter } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import type { ProviderFieldProps } from './contract'

const OWN_POSTS = 5

/**
 * The post a channel version quotes: a pasted link, or one of this channel's own published
 * posts. Postdot checks the link with the platform before the post is scheduled.
 */
export default function QuoteControl({
    context,
    value,
    disabled,
    fieldId,
    onChange,
    error,
}: ProviderFieldProps) {
    const { locale } = useLanguage()
    const url = typeof value === 'string' ? value : ''
    const own = useQuery({
        queryKey: ['project', context?.projectId, 'quote-candidates', context?.channelId],
        queryFn: () =>
            api.listPublications(context!.projectId, {
                channelId: context!.channelId,
                state: 'published',
                sort: 'updated_desc',
                limit: 20,
            }),
        enabled: context !== undefined && !disabled,
        staleTime: 60_000,
    })
    const candidates = (own.data?.publications ?? [])
        .filter(item => item.externalUrl && item.externalUrl !== url)
        .slice(0, OWN_POSTS)
    const errorId = error ? `${fieldId}-error` : undefined
    return (
        <div className="min-w-0 space-y-3" data-quote-control>
            <div className="space-y-1.5">
                <label htmlFor={fieldId} className="text-sm font-medium">
                    {m.quote_target()}
                </label>
                <Input
                    id={fieldId}
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    value={url}
                    disabled={disabled}
                    maxLength={2048}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={[`${fieldId}-hint`, errorId].filter(Boolean).join(' ')}
                    onChange={event => onChange(event.target.value.trim() || undefined)}
                />
                <p id={`${fieldId}-hint`} className="text-xs text-muted-foreground">
                    {m.quote_target_hint()}
                </p>
                {error ? (
                    <p id={errorId} className="text-xs text-destructive-foreground">
                        {error}
                    </p>
                ) : null}
            </div>
            {candidates.length > 0 ? (
                <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">{m.quote_own_posts()}</p>
                    <ul className="space-y-0.5" aria-label={m.quote_own_posts()}>
                        {candidates.map(item => (
                            <li key={item.id}>
                                <button
                                    type="button"
                                    disabled={disabled}
                                    data-quote-candidate={item.externalUrl}
                                    onClick={() => onChange(item.externalUrl ?? undefined)}
                                    className="block w-full min-w-0 rounded-md px-2 py-1.5 text-start hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
                                    <span
                                        dir="auto"
                                        className="block w-fit max-w-full truncate text-sm">
                                        {item.sourceExcerpt || item.postTitle || item.externalUrl}
                                    </span>
                                    {item.publishedAt ? (
                                        <span className="block text-xs text-muted-foreground">
                                            {createDateTimeFormatter(locale, {
                                                dateStyle: 'medium',
                                            }).format(item.publishedAt)}
                                        </span>
                                    ) : null}
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {url ? (
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => onChange(undefined)}>
                    {m.quote_remove()}
                </Button>
            ) : null}
        </div>
    )
}
