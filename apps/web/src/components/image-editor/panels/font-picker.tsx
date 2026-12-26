import { foldSearchText } from '@postdot/core/settings-search'
import { type Font, type FontGroup, fontOf, FONTS } from '@postdot/image-model'
import { Input } from '@postdot/ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import * as m from '@/paraglide/messages.js'

const GROUPS: [FontGroup, () => string][] = [
    ['sans', () => m.image_font_sans_label()],
    ['serif', () => m.image_font_serif_label()],
    ['display', () => m.image_font_display_label()],
    ['hand', () => m.image_font_hand_label()],
    ['mono', () => m.image_font_mono_label()],
    ['arabic', () => m.image_font_arabic_label()],
]

/** The faces of the editor, each written in itself. A face loads when its row shows. */
export function FontPicker({
    value,
    onChange,
}: {
    readonly value: string
    readonly onChange: (id: string) => void
}) {
    const [query, setQuery] = useState('')
    const list = useRef<HTMLDivElement>(null)
    const wanted = foldSearchText(query.trim())
    const found = FONTS.filter(font => foldSearchText(font.name).includes(wanted))
    const groups = GROUPS.map(
        ([group, label]) => [label(), found.filter(font => font.group === group)] as const
    ).filter(([, fonts]) => fonts.length > 0)

    function onKeyDown(event: KeyboardEvent) {
        const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
        const options = [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])]
        const typing = event.target instanceof HTMLInputElement
        if (typing && event.key === 'Enter') options[0]?.click()
        if (step === 0 || options.length === 0) return
        event.preventDefault()
        const from = options.indexOf(document.activeElement as HTMLElement)
        const next = typing ? (step === 1 ? 0 : options.length - 1) : from + step
        options[Math.min(options.length - 1, Math.max(0, next))]?.focus()
    }

    return (
        <Popover onOpenChange={() => setQuery('')}>
            <PopoverTrigger
                render={
                    <button
                        type="button"
                        aria-label={`${m.image_font_label()}, ${fontOf(value).name}`}
                        data-image-font="true"
                        className="flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md bg-surface-inset px-3 text-xs outline-none hover:bg-surface-selected focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-surface-selected pointer-coarse:h-10"
                    />
                }>
                <span className="truncate">{fontOf(value).name}</span>
                <AltArrowDownIcon aria-hidden="true" className="size-4 text-muted-foreground" />
            </PopoverTrigger>
            <PopoverContent
                side="left"
                align="start"
                sideOffset={12}
                padded={false}
                className="flex w-64 flex-col"
                onKeyDown={onKeyDown}>
                <div className="p-2">
                    <Input
                        type="search"
                        aria-label={m.image_font_search_label()}
                        placeholder={m.image_font_search_label()}
                        className="h-8"
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                    />
                </div>
                <div
                    ref={list}
                    role="listbox"
                    aria-label={m.image_font_label()}
                    className="max-h-80 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
                    {groups.map(([label, fonts]) => (
                        <div key={label} role="group" aria-label={label}>
                            <p
                                aria-hidden="true"
                                className="sticky top-0 z-10 bg-popover px-2 py-1.5 text-xs text-muted-foreground">
                                {label}
                            </p>
                            {fonts.map(font => (
                                <FontRow
                                    key={font.id}
                                    font={font}
                                    selected={font.id === value}
                                    onPick={() => onChange(font.id)}
                                />
                            ))}
                        </div>
                    ))}
                    {found.length === 0 ? (
                        <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                            {m.image_font_empty()}
                        </p>
                    ) : null}
                </div>
            </PopoverContent>
        </Popover>
    )
}

function FontRow({
    font,
    selected,
    onPick,
}: {
    readonly font: Font
    readonly selected: boolean
    readonly onPick: () => void
}) {
    const row = useRef<HTMLDivElement>(null)
    const [shown, setShown] = useState(false)

    useEffect(() => {
        const node = row.current!
        if (selected) node.scrollIntoView({ block: 'center' })
        const observer = new IntersectionObserver(entries => {
            if (!entries.some(entry => entry.isIntersecting)) return
            setShown(true)
            observer.disconnect()
        })
        observer.observe(node)
        return () => observer.disconnect()
        // Only on opening: picking a face must not move the list under the pointer.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    return (
        <div
            ref={row}
            role="option"
            tabIndex={-1}
            aria-selected={selected}
            data-image-font-option={font.id}
            className={cn(
                'flex h-9 cursor-default items-center justify-between gap-2 rounded-md px-2 text-base outline-none hover:bg-surface-hover focus-visible:bg-surface-hover pointer-coarse:h-11',
                selected && 'bg-surface-selected'
            )}
            onClick={onPick}
            onKeyDown={event => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                onPick()
            }}>
            <span
                className="truncate"
                style={shown ? { fontFamily: `var(--font-canvas-${font.id})` } : undefined}>
                {font.name}
            </span>
            {selected ? <CheckIcon aria-hidden="true" className="size-4 shrink-0" /> : null}
        </div>
    )
}
