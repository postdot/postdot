import type { SourcePage } from '@postdot/core'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { useId, useState } from 'react'

import { SourceIcon } from '@/components/sources/source-icon'
import { documentTitle } from '@/lib/sources'
import * as m from '@/paraglide/messages.js'

const titleOf = ({ kind, address, title }: SourcePage) =>
    documentTitle({
        path:
            kind !== 'repository'
                ? ''
                : address?.endsWith('/issues')
                  ? '_issues.md'
                  : address?.endsWith('/releases')
                    ? '_releases.md'
                    : '',
        title,
    })

/** One quiet line under an answer: the pages it stands on, opened in place. */
export function SourcePagesLine({ pages }: { readonly pages: readonly SourcePage[] }) {
    const [open, setOpen] = useState(false)
    const id = useId()
    const [first] = pages
    if (first === undefined) return null
    return (
        <div className="flex max-w-[30rem] flex-col items-start gap-1.5" data-source-pages="true">
            <button
                type="button"
                aria-expanded={open}
                aria-controls={id}
                className="flex max-w-full items-center gap-1.5 rounded-sm text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10"
                onClick={() => setOpen(!open)}>
                <SourceIcon kind={first.kind} address={first.address} className="size-4" />
                <bdi className="min-w-0 truncate">
                    {pages.length === 1
                        ? titleOf(first)
                        : m.source_read_count({ count: pages.length })}
                </bdi>
                <AltArrowDownIcon
                    aria-hidden="true"
                    className={cn('size-3.5 shrink-0', open && 'rotate-180')}
                />
            </button>
            {open ? (
                <ul
                    id={id}
                    className="flex w-full flex-col gap-4 rounded-md bg-surface-raised p-3.5 shadow-overlay">
                    {pages.map(page => (
                        <li key={page.id} className="flex gap-3">
                            <SourceIcon
                                kind={page.kind}
                                address={page.address}
                                className="mt-0.5"
                            />
                            <div className="min-w-0 flex-1 text-[13px] text-muted-foreground">
                                <p className="text-sm font-medium break-words text-foreground">
                                    <bdi>{titleOf(page)}</bdi>
                                </p>
                                {page.sourceName === page.title ? null : (
                                    <p className="truncate">
                                        <bdi>{page.sourceName}</bdi>
                                    </p>
                                )}
                                {page.passage === '' ? null : (
                                    <q dir="auto" className="mt-1 block break-words">
                                        {page.passage}
                                    </q>
                                )}
                            </div>
                            {page.address === null ? null : (
                                <a
                                    href={page.address}
                                    target="_blank"
                                    rel="noopener noreferrer nofollow"
                                    aria-label={`${m.media_open_action()}, ${titleOf(page)}`}
                                    className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                                    <ArrowRightUpIcon
                                        aria-hidden="true"
                                        className="size-4 rtl:-scale-x-100"
                                    />
                                </a>
                            )}
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    )
}
