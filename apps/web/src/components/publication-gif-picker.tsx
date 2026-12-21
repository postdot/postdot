import { inputClassName } from '@postdot/ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'

import { api } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const searchDelayMs = 250

type GifItem = Awaited<ReturnType<typeof api.searchGifs>>['gifs'][number]

/**
 * The composer's GIF tab: search and trending through this installation's provider key.
 *
 * The key stays on the server, and results are provider addresses only. The list lives only
 * while the panel is open and is dropped when it closes, so Postdot keeps no provider media
 * cache. The provider's attribution travels with the results and is rendered beside them.
 */
export function PublicationGifPicker({
    enabled,
    disabled = false,
    triggerContainer,
    onInsert,
}: {
    readonly enabled: boolean
    readonly disabled?: boolean
    /** The composer's media toolbar, beside the attachment button. */
    readonly triggerContainer?: HTMLElement | null
    readonly onInsert: (gif: GifItem) => void
}) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const [settledQuery, setSettledQuery] = useState('')
    const [page, setPage] = useState(1)

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setSettledQuery(query.trim())
            setPage(1)
        }, searchDelayMs)
        return () => window.clearTimeout(timer)
    }, [query])

    const results = useQuery({
        queryKey: ['gif-picker', settledQuery, page],
        enabled: enabled && open,
        gcTime: 0,
        staleTime: 0,
        queryFn: ({ signal }) =>
            settledQuery === ''
                ? api.listTrendingGifs({ page }, signal)
                : api.searchGifs({ query: settledQuery, page }, signal),
    })

    const gifs = useMemo(() => results.data?.gifs ?? [], [results.data])
    const attribution = results.data?.attribution

    if (!enabled) return null

    const panel = (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                render={
                    <button
                        type="button"
                        className="rounded-md px-2 py-1 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-2 focus-visible:outline-primary"
                        data-gif-picker-trigger="true"
                        disabled={disabled}
                    />
                }>
                {m.publication_gif_tab()}
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[22rem] p-2" side="top">
                <div className="flex items-center gap-2 px-1 pb-2">
                    <MagnifierIcon aria-hidden className="size-4 text-muted-foreground" />
                    <input
                        aria-label={m.publication_gif_search()}
                        className={inputClassName}
                        // Klipy's terms name this placeholder verbatim.
                        placeholder={attribution?.searchPlaceholder ?? 'Search KLIPY'}
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                    />
                </div>
                {results.isError ? (
                    <p className="px-1 py-6 text-sm text-muted-foreground" role="alert">
                        {m.publication_gif_load_failed()}
                    </p>
                ) : results.isPending ? (
                    <p className="px-1 py-6 text-sm text-muted-foreground">{m.common_loading()}</p>
                ) : gifs.length === 0 ? (
                    <p className="px-1 py-6 text-sm text-muted-foreground">
                        {m.publication_gif_empty()}
                    </p>
                ) : (
                    <div className="grid max-h-72 grid-cols-3 gap-1 overflow-y-auto">
                        {gifs.map(gif => (
                            <button
                                key={gif.id}
                                type="button"
                                aria-label={
                                    gif.title === '' ? m.publication_gif_insert() : gif.title
                                }
                                className="aspect-square overflow-hidden rounded-md bg-surface-inset focus-visible:outline-2 focus-visible:outline-primary"
                                onClick={() => {
                                    onInsert(gif)
                                    setOpen(false)
                                }}>
                                {/* Loaded from Klipy's own address: no provider media is stored. */}
                                <img
                                    alt=""
                                    className="size-full object-cover"
                                    loading="lazy"
                                    src={gif.previewUrl}
                                />
                            </button>
                        ))}
                    </div>
                )}
                <div className="flex items-center justify-between gap-2 px-1 pt-2">
                    <a
                        className="text-xs text-muted-foreground underline underline-offset-2"
                        href={attribution?.siteUrl ?? 'https://klipy.com'}
                        rel="noreferrer"
                        target="_blank">
                        {m.publication_gif_caption({
                            provider: attribution?.siteName ?? 'KLIPY',
                        })}
                    </a>
                    {results.data?.hasNext === true ? (
                        <button
                            type="button"
                            className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                            onClick={() => setPage(current => current + 1)}>
                            {m.publication_gif_more()}
                        </button>
                    ) : null}
                </div>
            </PopoverContent>
        </Popover>
    )

    return triggerContainer === undefined || triggerContainer === null
        ? panel
        : createPortal(panel, triggerContainer)
}
