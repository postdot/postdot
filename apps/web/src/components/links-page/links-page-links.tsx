import type { LinksPageContentProblem, LinksPageLink } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { cn } from '@postdot/ui/lib/utils'
import { AddIcon } from '@solar-icons/react/linear/add'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { ReorderIcon } from '@solar-icons/react/linear/reorder'
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'

import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { moveLink } from '@/lib/links-page'
import { randomId } from '@/lib/random-id'
import * as m from '@/paraglide/messages.js'

/**
 * The links in their order. A row moves by its handle, dragged or with the arrow keys, and from
 * its menu. The list follows the pointer as it goes, so what is seen is what will be kept.
 */
export function LinksPageLinks({
    disabled,
    links,
    onChange,
    problems,
}: {
    readonly disabled: boolean
    readonly links: readonly LinksPageLink[]
    readonly onChange: (links: readonly LinksPageLink[]) => void
    /** What to correct, shown on a link once the person has left it. */
    readonly problems: readonly LinksPageContentProblem[]
}) {
    const { locale } = useLanguage()
    const list = useRef<HTMLUListElement>(null)
    const latest = useRef({ links, onChange })
    latest.current = { links, onChange }
    const [dragged, setDragged] = useState<string | null>(null)
    const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
    const [said, setSaid] = useState('')
    // Moving a row in the page takes the focus from it.
    const focus = useRef<{ id: string; part: 'handle' | 'label' } | null>(null)
    useLayoutEffect(() => {
        if (focus.current === null) return
        const { id, part } = focus.current
        focus.current = null
        list.current
            ?.querySelector<HTMLElement>(`[data-link="${CSS.escape(id)}"] [data-part="${part}"]`)
            ?.focus()
    }, [links])

    const nameOf = (link: LinksPageLink) => link.label.trim() || m.links_page_unnamed_label()

    function move(id: string, to: number, part?: 'handle') {
        const current = latest.current.links
        const from = current.findIndex(link => link.id === id)
        const next = moveLink(current, from, to)
        if (next === current) return
        if (part) focus.current = { id, part }
        setSaid(
            m.links_page_moved_message({
                name: nameOf(current[from]!),
                position: formatNumber(to + 1, locale),
                count: formatNumber(current.length, locale),
            })
        )
        latest.current.onChange(next)
    }

    function startDrag(event: PointerEvent, id: string) {
        if (event.button !== 0) return
        event.preventDefault()
        setDragged(id)
        const follow = (moved: globalThis.PointerEvent) => {
            const rows = [...(list.current?.children ?? [])]
            const from = latest.current.links.findIndex(link => link.id === id)
            // Past the middle of a neighbour, the row takes its place.
            const to = rows.reduce((place, row, index) => {
                const { top, height } = row.getBoundingClientRect()
                const middle = top + height / 2
                if (index < from && moved.clientY < middle) return Math.min(place, index)
                if (index > from && moved.clientY > middle) return Math.max(place, index)
                return place
            }, from)
            move(id, to)
        }
        const end = () => {
            setDragged(null)
            window.removeEventListener('pointermove', follow)
            window.removeEventListener('pointerup', end)
            window.removeEventListener('pointercancel', end)
        }
        window.addEventListener('pointermove', follow)
        window.addEventListener('pointerup', end)
        window.addEventListener('pointercancel', end)
    }

    const change = (id: string, patch: Partial<LinksPageLink>) =>
        onChange(links.map(link => (link.id === id ? { ...link, ...patch } : link)))

    function add() {
        const id = randomId()
        focus.current = { id, part: 'label' }
        onChange([...links, { id, label: '', url: '', featured: false }])
    }

    return (
        <div className="space-y-2">
            {links.length === 0 ? (
                <p className="text-sm text-muted-foreground">{m.links_page_links_empty()}</p>
            ) : (
                <ul ref={list} className="-mx-2">
                    {links.map((link, index) => {
                        const wrong = left.has(link.id)
                            ? problems.filter(
                                  problem => 'linkId' in problem && problem.linkId === link.id
                              )
                            : []
                        const label = wrong.some(problem => problem.field === 'label')
                        const url = wrong.some(problem => problem.field === 'url')
                        const errorId = `link-error-${link.id}`
                        return (
                            <li
                                key={link.id}
                                data-link={link.id}
                                className={cn(
                                    'rounded-md px-1 py-1.5',
                                    dragged === link.id && 'relative z-10 bg-surface-hover'
                                )}
                                onBlur={event => {
                                    if (!event.currentTarget.contains(event.relatedTarget))
                                        setLeft(current => new Set(current).add(link.id))
                                }}>
                                <div className="flex items-center gap-1.5">
                                    <IconButton
                                        data-part="handle"
                                        label={m.links_page_move_label({ name: nameOf(link) })}
                                        tooltip={false}
                                        className="cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
                                        disabled={disabled || links.length === 1}
                                        size="icon-sm"
                                        variant="ghost"
                                        onPointerDown={event => startDrag(event, link.id)}
                                        onKeyDown={event => {
                                            const step =
                                                event.key === 'ArrowUp'
                                                    ? -1
                                                    : event.key === 'ArrowDown'
                                                      ? 1
                                                      : 0
                                            if (step === 0) return
                                            event.preventDefault()
                                            move(link.id, index + step, 'handle')
                                        }}>
                                        <ReorderIcon aria-hidden="true" />
                                    </IconButton>
                                    <div className="grid min-w-0 flex-1 gap-1.5 page-sm:grid-cols-2">
                                        <Input
                                            data-part="label"
                                            aria-describedby={label ? errorId : undefined}
                                            aria-invalid={label || undefined}
                                            aria-label={m.signatures_text_label()}
                                            className={cn(link.featured && 'font-semibold')}
                                            dir="auto"
                                            disabled={disabled}
                                            placeholder={m.signatures_text_label()}
                                            value={link.label}
                                            onChange={event =>
                                                change(link.id, { label: event.target.value })
                                            }
                                        />
                                        <Input
                                            aria-describedby={url ? errorId : undefined}
                                            aria-invalid={url || undefined}
                                            aria-label={m.browser_address()}
                                            dir="ltr"
                                            disabled={disabled}
                                            inputMode="url"
                                            placeholder="https://"
                                            spellCheck={false}
                                            value={link.url}
                                            onChange={event =>
                                                change(link.id, { url: event.target.value })
                                            }
                                        />
                                    </div>
                                    <DropdownMenu>
                                        <DropdownMenuTrigger
                                            render={
                                                <IconButton
                                                    label={m.performance_more_actions()}
                                                    disabled={disabled}
                                                    size="icon-sm"
                                                    variant="ghost">
                                                    <MenuDotsIcon aria-hidden="true" />
                                                </IconButton>
                                            }
                                        />
                                        <DropdownMenuContent align="end">
                                            <DropdownMenuItem
                                                onClick={() =>
                                                    onChange(
                                                        links.map(other => ({
                                                            ...other,
                                                            featured:
                                                                other.id === link.id &&
                                                                !link.featured,
                                                        }))
                                                    )
                                                }>
                                                {link.featured
                                                    ? m.links_page_feature_remove_label()
                                                    : m.links_page_feature_label()}
                                            </DropdownMenuItem>
                                            {index > 0 ? (
                                                <DropdownMenuItem
                                                    onClick={() => move(link.id, index - 1)}>
                                                    {m.links_page_move_up_label()}
                                                </DropdownMenuItem>
                                            ) : null}
                                            {index < links.length - 1 ? (
                                                <DropdownMenuItem
                                                    onClick={() => move(link.id, index + 1)}>
                                                    {m.links_page_move_down_label()}
                                                </DropdownMenuItem>
                                            ) : null}
                                            <DropdownMenuItem
                                                variant="destructive"
                                                onClick={() =>
                                                    onChange(
                                                        links.filter(other => other.id !== link.id)
                                                    )
                                                }>
                                                {m.common_remove()}
                                            </DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                </div>
                                {link.featured ? (
                                    <p className="ms-9.5 mt-1 text-xs text-muted-foreground">
                                        {m.links_page_featured_label()}
                                    </p>
                                ) : null}
                                {label || url ? (
                                    <p
                                        id={errorId}
                                        role="alert"
                                        className="ms-9.5 mt-1 text-xs text-state-failed">
                                        {label
                                            ? m.links_page_text_message()
                                            : m.links_page_address_message()}
                                    </p>
                                ) : null}
                            </li>
                        )
                    })}
                </ul>
            )}
            <Button disabled={disabled} size="sm" type="button" variant="secondary" onClick={add}>
                <AddIcon aria-hidden="true" />
                {m.links_page_add_label()}
            </Button>
            <p aria-live="polite" className="sr-only">
                {said}
            </p>
        </div>
    )
}
