import type { SourcePage } from '@postdot/core'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'

import { AssistantMarkdown } from '@/components/assistant-markdown'
import { useAssistantWorkspaceOptional } from '@/components/assistant-workspace-context'
import { SlowLoading } from '@/components/slow-loading'
import { SourceIcon } from '@/components/sources/source-icon'
import { api } from '@/lib/api'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import { projectQueryKeys } from '@/lib/project-query-keys'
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

/** A source whose copy is private, or kept here: it opens inside Postdot. */
const opensInside = (page: SourcePage) =>
    page.private === true || page.kind === 'file' || page.kind === 'note'

/**
 * One reading copy, read inside Postdot: safe Markdown, no remote image, and
 * the cited passage set apart when the words that were read are still there.
 */
export function SourceDocumentView({
    projectId,
    sourceId,
    documentId,
    title,
    offset,
    length,
    onClose,
}: {
    readonly projectId: string
    readonly sourceId: string
    readonly documentId: string
    readonly title: string
    readonly offset?: number
    readonly length?: number
    readonly onClose?: () => void
}) {
    const query = useQuery({
        queryKey: [...projectQueryKeys.sources(projectId), sourceId, 'document', documentId],
        queryFn: () => api.getProjectSourceDocument(projectId, sourceId, documentId),
    })
    const passageRef = useRef<HTMLDivElement>(null)
    const body = query.data?.document.body
    const slice =
        offset !== undefined && body !== undefined && offset >= 0 && offset < body.length
            ? {
                  before: body.slice(0, offset),
                  passage: body.slice(offset, offset + (length ?? 0)),
                  after: body.slice(offset + (length ?? 0)),
              }
            : null
    useEffect(() => {
        if (slice !== null && slice.passage !== '')
            passageRef.current?.scrollIntoView({ block: 'center' })
    }, [documentId, body])
    return (
        <section aria-label={title} className="rounded-md bg-surface-raised p-3.5 shadow-overlay">
            <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="min-w-0 truncate text-sm font-medium">
                    <bdi>{title}</bdi>
                </h3>
                {onClose === undefined ? null : (
                    <button
                        type="button"
                        aria-label={m.common_close()}
                        onClick={onClose}
                        className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                        <CloseIcon aria-hidden="true" className="size-4" />
                    </button>
                )}
            </div>
            {query.isPending ? (
                <SlowLoading />
            ) : query.isError || body === undefined ? (
                <p role="alert" className="text-sm text-destructive-foreground">
                    {m.common_error_title()}
                </p>
            ) : (
                <div className="max-h-[60vh] overflow-y-auto pe-1">
                    {slice === null ? (
                        <AssistantMarkdown text={body} />
                    ) : (
                        <>
                            {slice.before.trim() === '' ? null : (
                                <AssistantMarkdown text={slice.before} />
                            )}
                            <div
                                ref={passageRef}
                                className="rounded-md bg-surface-hover px-2 py-1.5">
                                <AssistantMarkdown text={slice.passage} />
                            </div>
                            {slice.after.trim() === '' ? null : (
                                <AssistantMarkdown text={slice.after} />
                            )}
                        </>
                    )}
                </div>
            )}
        </section>
    )
}

/** One quiet line under an answer: the pages it stands on, opened in place. */
export function SourcePagesLine({ pages }: { readonly pages: readonly SourcePage[] }) {
    const [open, setOpen] = useState(false)
    const workspace = useAssistantWorkspaceOptional()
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
                    {pages.map(page => {
                        const title = titleOf(page)
                        const inside = opensInside(page) && workspace !== null
                        const href = assistantProjectPath(page.projectId, 'bots', {
                            source: page.sourceId,
                            doc: page.id,
                            ...(page.offset === undefined ? {} : { offset: String(page.offset) }),
                            ...(page.length === undefined ? {} : { length: String(page.length) }),
                        })
                        return (
                            <li key={page.id} className="flex gap-3">
                                <SourceIcon
                                    kind={page.kind}
                                    address={page.address}
                                    className="mt-0.5"
                                />
                                <div className="min-w-0 flex-1 text-[13px] text-muted-foreground">
                                    {inside ? (
                                        <button
                                            type="button"
                                            aria-label={`${m.source_read_in_postdot_button()}, ${title}`}
                                            onClick={() => void workspace.openBeside(href)}
                                            className="cursor-pointer text-left text-sm font-medium break-words text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                                            <bdi>{title}</bdi>
                                        </button>
                                    ) : (
                                        <p className="text-sm font-medium break-words text-foreground">
                                            <bdi>{title}</bdi>
                                        </p>
                                    )}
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
                                        aria-label={`${m.media_open_action()}, ${title}`}
                                        className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                                        <ArrowRightUpIcon
                                            aria-hidden="true"
                                            className="size-4 rtl:-scale-x-100"
                                        />
                                    </a>
                                )}
                            </li>
                        )
                    })}
                </ul>
            ) : null}
        </div>
    )
}
